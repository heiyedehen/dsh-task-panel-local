// dsh-task-panel-local · 脚本与计划（0.5.0：只读 + 手动跑一次）
//
// 看两样东西：
//   1. Windows 计划任务（默认全列，\Microsoft\ 下的系统任务除外；前缀可配）
//   2. 白名单目录里的脚本文件（目录由配置决定，空着就不扫）
//
// 能做的动作只有「跑一次」：计划任务用 Start-ScheduledTask；脚本按后缀挑解释器，
// 输出重定向到 <scriptDir>\logs\<名字>-<时间>.log，页面能看最后 200 行。
// 不启停、不删除。
//
// 配置优先级：插件 config（非空才用） → ~/.dsh/task-panel.config.json → 空
// 本机路径只允许出现在那个 json 里，不写进随包发布的 cordis.patch.yml。

import { readdir, stat, readFile, writeFile, mkdir, open } from 'node:fs/promises'
import { join, extname, basename, resolve, sep, dirname } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'

export const name = 'dsh-task-panel-local'
export const inject = ['webServer']

const SCRIPT_EXT = new Set(['.mjs', '.js', '.py', '.ps1', '.cmd', '.bat'])
const DEFAULTS = { taskPrefix: '-', scriptDir: '', ordersFile: '' }
const CONFIG_HINT = '还没配脚本目录 —— 在下面的输入框里填一个，或留空只看计划任务。'

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function configPath() {
  return join(dshHome(), 'task-panel.config.json')
}

async function readConfigFile() {
  try {
    const text = await readFile(configPath(), 'utf8')
    const j = JSON.parse(text)
    return j && typeof j === 'object' ? j : {}
  } catch {
    return null
  }
}

async function saveConfigFile(patch) {
  const cur = (await readConfigFile()) || {}
  const next = { ...cur, ...patch }
  for (const k of Object.keys(next)) if (next[k] === '' || next[k] === null) delete next[k]
  await mkdir(dirname(configPath()), { recursive: true })
  await writeFile(configPath(), JSON.stringify(next, null, 2) + '\n', 'utf8')
  return next
}

/** 插件 config 里的非空值优先，其次配置文件，最后空。 */
function pick(cfg, file, key, fallback) {
  const a = cfg && typeof cfg[key] === 'string' ? cfg[key].trim() : ''
  if (a) return a
  const b = file && typeof file[key] === 'string' ? file[key].trim() : ''
  if (b) return b
  return fallback
}

/** 同上，但认数组（scriptDirs 是数组型配置）。 */
function pickAny(cfg, file, key, fallback) {
  const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)
  if (cfg && !empty(cfg[key])) return cfg[key]
  if (file && !empty(file[key])) return file[key]
  return fallback
}

export function sameSiteAuth(request) {
  const headers = (request && request.headers) || {}
  const host = String(headers.host || '').toLowerCase()
  const raw = String(headers.origin || headers.referer || '')
  if (!raw) return 'anonymous'
  if (raw === 'null') return 'deny'
  let src = ''
  try {
    src = new URL(raw).host.toLowerCase()
  } catch {
    return 'deny'
  }
  if (!src) return 'deny'
  if (host && src === host) return 'anonymous'
  if (!host && (src.startsWith('127.0.0.1') || src.startsWith('localhost'))) return 'anonymous'
  return 'deny'
}

function runPowerShell(script, timeoutMs = 20000) {
  return new Promise((res) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true },
    )
    let out = ''
    let err = ''
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      try {
        child.kill()
      } catch {}
      res({ ok: false, error: 'powershell 超时（' + timeoutMs + 'ms）' })
    }, timeoutMs)
    child.stdout.on('data', (d) => {
      out += String(d)
    })
    child.stderr.on('data', (d) => {
      err += String(d)
    })
    child.on('error', (e) => {
      if (done) return
      done = true
      clearTimeout(timer)
      res({ ok: false, error: String((e && e.message) || e) })
    })
    child.on('close', (code) => {
      if (done) return
      done = true
      clearTimeout(timer)
      res({ ok: code === 0, code, out, err: cleanPsError(err) })
    })
  })
}

/** 把 PowerShell 的 CLIXML 报错翻成一行人话（不然界面上会糊一屏 XML）。 */
function cleanPsError(raw) {
  let s = String(raw || '')
  if (!s) return ''
  if (s.indexOf('<Objs') !== -1) {
    const parts = []
    const re = /<S S="Error">([\s\S]*?)<\/S>/g
    let m
    while ((m = re.exec(s)) !== null) parts.push(m[1])
    s = parts.length ? parts.join(' ') : s.replace(/<[^>]+>/g, ' ')
  }
  s = s
    .replace(/_x000D__x000A_/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
  const hit = (what, say) => (s.toLowerCase().indexOf(what.toLowerCase()) !== -1 ? say : null)
  return (
    hit('Access is denied', '拒绝访问：这个任务要管理员身份才能跑，得去系统「任务计划程序」里用管理员跑一遍。') ||
    hit('0x80070005', '拒绝访问：这个任务要管理员身份才能跑，得去系统「任务计划程序」里用管理员跑一遍。') ||
    hit('does not exist', '这个任务在系统里找不到了（可能刚被删或改了名）。') ||
    s.slice(0, 300)
  )
}

function tasksScript(prefix) {
  const safe = String(prefix || '').replace(/'/g, "''")
  const filter = safe
    ? "$tasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' -and $_.TaskName -like ($p + '*') })"
    : "$tasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' })"
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "$p = '" + safe + "'",
    filter,
    '$rows = @()',
    'foreach ($t in $tasks) {',
    '  $last = ""; $next = ""; $result = $null;',
    '  try { $i = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath; $last = [string]$i.LastRunTime; $next = [string]$i.NextRunTime; $result = $i.LastTaskResult } catch {}',
    '  $rows += [pscustomobject]@{ name = $t.TaskName; path = $t.TaskPath; state = [string]$t.State; last = $last; result = $result; next = $next }',
    '}',
    'ConvertTo-Json -InputObject $rows -Compress -Depth 3',
  ].join('\r\n')
}

function startTaskScript(taskName, prefix) {
  const safeName = String(taskName || '').replace(/'/g, "''")
  const safePrefix = String(prefix || '').replace(/'/g, "''")
  return [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "$name = '" + safeName + "'",
    "$p = '" + safePrefix + "'",
    "$t = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' }",
    "if (-not $t) { Write-Output 'REFUSED not-found'; exit 3 }",
    "if ($p -and -not $name.StartsWith($p)) { Write-Output 'REFUSED not-prefixed'; exit 3 }",
    'Start-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath',
    "Write-Output ('STARTED ' + $t.TaskName)",
  ].join('\r\n')
}

function coerceTasks(parsed) {
  const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
  return list
    .filter((t) => t && t.name)
    .map((t) => ({
      name: String(t.name),
      path: String(t.path || '\\'),
      mine: /^dsh/i.test(String(t.name || '')),
      state: String(t.state || ''),
      last: String(t.last || ''),
      result: typeof t.result === 'number' ? t.result : null,
      next: String(t.next || ''),
    }))
    .sort((a, b) => {
      const ta = a.last ? new Date(a.last).getTime() : 0
      const tb = b.last ? new Date(b.last).getTime() : 0
      return tb - ta || a.name.localeCompare(b.name)
    })
}

async function listScripts(dir, logsDir) {
  const out = []
  if (!dir) return out
  let entries = []
  let logEntries = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  try {
    logEntries = await readdir(logsDir, { withFileTypes: true })
  } catch {}
  const logs = []
  for (const e of logEntries) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith('.log')) continue
    try {
      const st = await stat(join(logsDir, e.name))
      logs.push({ name: e.name, mtimeMs: st.mtimeMs })
    } catch {}
  }
  logs.sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const e of entries) {
    if (!e.isFile()) continue
    const ext = extname(e.name).toLowerCase()
    if (!SCRIPT_EXT.has(ext)) continue
    let size = 0
    let mtime = ''
    try {
      const st = await stat(join(dir, e.name))
      size = st.size
      mtime = new Date(st.mtimeMs).toISOString()
    } catch {}
    const base = basename(e.name, ext)
    const hit = logs.find((l) => l.name.startsWith(base + '-'))
    out.push({ name: e.name, dir, ext: ext.slice(1), size, mtime, lastLog: hit ? hit.name : '' })
  }
  return out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
}

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
}

/** 最近跑过的脚本：扫 logs 目录，从文件名里取「脚本名 + 时间」，再取日志最后一行当摘要。 */
async function recentRuns(logsDir, limit = 8) {
  let entries = []
  try {
    entries = await readdir(logsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const rows = []
  for (const e of entries) {
    if (!e.isFile()) continue
    const m = /^(.*)-(\d{8})-(\d{6})\.log$/i.exec(e.name)
    if (!m) continue
    let size = 0
    let at = ''
    try {
      const st = await stat(join(logsDir, e.name))
      size = st.size
      at = new Date(st.mtimeMs).toISOString()
    } catch {}
    rows.push({ script: m[1], log: e.name, at, size })
  }
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const top = rows.slice(0, limit)
  for (const r of top) {
    r.lastLine = await lastLineOf(join(logsDir, r.log))
  }
  return top
}

async function lastLineOf(full) {
  try {
    const st = await stat(full)
    const start = Math.max(0, st.size - 8 * 1024)
    const fh = await open(full, 'r')
    let text = ''
    try {
      const len = st.size - start
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, start)
      text = buf.toString('utf8')
    } finally {
      await fh.close()
    }
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    const last = lines.length ? lines[lines.length - 1] : ''
    return last.length > 120 ? last.slice(0, 120) + '…' : last
  } catch {
    return ''
  }
}

/** 手动跑过的账本：成功的、失败的都记一笔，面板据此才看得见「跑过但没成」 */
function runsFile() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'task-panel-runs.json')
}

async function appendRun(rec) {
  try {
    let list = []
    try {
      const raw = await readFile(runsFile(), 'utf8')
      const j = JSON.parse(raw)
      if (Array.isArray(j)) list = j
    } catch {}
    list.push(rec)
    if (list.length > 200) list = list.slice(-200)
    await writeFile(runsFile(), JSON.stringify(list, null, 0), 'utf8')
  } catch {}
}

async function readRuns() {
  try {
    const j = JSON.parse(await readFile(runsFile(), 'utf8'))
    return Array.isArray(j) ? j : []
  } catch {
    return []
  }
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((res) => {
    let buf = ''
    let over = false
    req.on('data', (c) => {
      if (over) return
      buf += String(c)
      if (buf.length > limit) {
        over = true
        res({})
      }
    })
    req.on('end', () => {
      if (over) return
      try {
        res(buf ? JSON.parse(buf) : {})
      } catch {
        res({})
      }
    })
    req.on('error', () => res({}))
  })
}

/** 解释器与参数：按后缀挑。node 脚本用当前进程的 exe（Electron 带 ELECTRON_RUN_AS_NODE）。 */
function interpreterFor(file) {
  const ext = extname(file).toLowerCase()
  if (ext === '.mjs' || ext === '.js') return { cmd: process.execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: '1' } }
  if (ext === '.py') return { cmd: 'python', args: [file], env: {} }
  if (ext === '.ps1') return { cmd: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], env: {} }
  if (ext === '.cmd' || ext === '.bat') return { cmd: 'cmd', args: ['/c', file], env: {} }
  return null
}

export function apply(ctx, rawConfig) {
  const log = (m) => {
    try {
      ctx.logger?.info?.('[task-panel] ' + m)
    } catch {}
  }
  log('就绪：前缀 ' + (rawConfig && rawConfig.taskPrefix ? rawConfig.taskPrefix : '（默认全部计划任务）'))

  const sendJson = (res, obj) => {
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj))
  }

  // 每次请求都重新算一遍配置：改了 json 不用重载插件
  const current = async () => {
    const file = await readConfigFile()
    const prefixRaw = pick(rawConfig, file, 'taskPrefix', DEFAULTS.taskPrefix)
    const prefix = prefixRaw === '-' ? '' : prefixRaw
    const scopeRaw = String(pick(rawConfig, file, 'taskScope', 'mine') || '')
    const taskScope = scopeRaw === 'all' ? 'all' : 'mine'
    const failAck = String(pick(rawConfig, file, 'failAck', '') || '')
    // 目录：优先读 scriptDirs（多目录），老配置的 scriptDir 单目录也认
    const dirsRaw = pickAny(rawConfig, file, 'scriptDirs', null)
    const singleRaw = pick(rawConfig, file, 'scriptDir', '')
    let dirs = []
    if (Array.isArray(dirsRaw)) dirs = dirsRaw
    else if (typeof dirsRaw === 'string' && dirsRaw.trim()) dirs = dirsRaw.split(/[\r\n;]+/)
    else if (singleRaw) dirs = String(singleRaw).split(/[\r\n;]+/)
    dirs = dirs.map((d) => String(d || '').trim()).filter(Boolean).map((d) => resolve(d))
    dirs = [...new Set(dirs)]

    // 一条都没配时的默认：在几个「像脚本目录」的地方找一个，找不到才是空
    let autoDirs = false
    if (!dirs.length) {
      const candidates = [
        join(dshHome(), 'toolkit'),
        join(dshHome(), 'scripts'),
        join(process.cwd(), 'toolkit'),
        join(process.cwd(), 'scripts'),
      ]
      for (const cand of candidates) {
        try {
          const list = await readdir(cand)
          if (list.some((f) => SCRIPT_EXT.has(extname(f).toLowerCase()))) {
            dirs = [resolve(cand)]
            autoDirs = true
            break
          }
        } catch {}
      }
    }
    return {
      prefix,
      taskScope,
      failAck,
      autoDirs,
      dirs,
      dir: dirs[0] || '',
      logsDirOf: (d) => join(d, 'logs'),
      configFile: configPath(),
      hasFile: !!file,
    }
  }

  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-task-panel.json',
      async handler(req, res) {
        const c = await current()
        const payload = {
          ok: true,
          prefix: c.prefix,
          taskScope: c.taskScope,
          failAck: c.failAck,
          scriptDirs: c.dirs,
          scriptDir: c.dir,
          needConfig: !c.dirs.length,
          autoDirs: !!c.autoDirs,
          configFile: c.configFile,
          tasks: [],
          scripts: [],
          errors: [],
        }
        const r = await runPowerShell(tasksScript(c.prefix))
        if (!r.ok) {
          payload.errors.push('计划任务读不出来：' + (r.error || r.err || ('exit ' + r.code)))
        } else {
          const text = String(r.out || '').trim()
          if (text) {
            try {
              payload.tasks = coerceTasks(JSON.parse(text))
            } catch (e) {
              payload.errors.push('计划任务输出解析失败：' + String((e && e.message) || e))
            }
          }
        }
        if (c.dirs.length) {
          const recentAll = []
          for (const dir of c.dirs) {
            const logsDir = c.logsDirOf(dir)
            let dirOk = false
            try {
              const st = await stat(dir)
              dirOk = st.isDirectory()
            } catch {}
            if (!dirOk) {
              payload.errors.push('脚本目录不存在：' + dir + '（在配置里改掉，或点「清空」）')
              payload.dirMissing = true
              continue
            }
            const label = basename(dir)
            try {
              const list = await listScripts(dir, logsDir)
              for (const s of list) payload.scripts.push({ ...s, dirLabel: label })
            } catch (e) {
              payload.errors.push('脚本目录读不了：' + dir + ' — ' + String((e && e.message) || e))
            }
            try {
              const rows = await recentRuns(logsDir, 8)
              for (const r of rows) recentAll.push({ ...r, dir, dirLabel: label })
            } catch {}
          }
          payload.scripts.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
          recentAll.sort((a, b) => String(b.at).localeCompare(String(a.at)))
          payload.recent = recentAll.slice(0, 8)
        }
        payload.recent = payload.recent || []
        payload.recentTasks = payload.tasks.filter((x) => x.last).sort((a, b) => new Date(b.last) - new Date(a.last)).slice(0, 8)
        payload.counts = { tasks: payload.tasks.length, scripts: payload.scripts.length, mineTasks: payload.tasks.filter((x) => x.mine).length }
        payload.failAck = c.failAck
        payload.manualRuns = (await readRuns()).slice(-40)
        sendJson(res, payload)
      },
    }),
  )

  // 保存配置：{ scriptDirs?（数组或换行分隔）, scriptDir?, taskPrefix? }（空 = 清掉这一项）
  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-task-panel.config',
      async handler(req, res) {
        if (String(req.method || '').toUpperCase() !== 'POST') return sendJson(res, { ok: false, error: '只接受 POST' })
        const body = await readBody(req)
        const patch = {}
        const splitDirs = (v) => {
          const arr = Array.isArray(v) ? v : String(v || '').split(/[\r\n;]+/)
          return arr.map((s) => String(s || '').trim()).filter(Boolean)
        }
        if (body.scriptDirs !== undefined) {
          const dirs = splitDirs(body.scriptDirs)
          patch.scriptDirs = dirs
          patch.scriptDir = dirs[0] || '' // 兼容老版本读 scriptDir
        } else if (typeof body.scriptDir === 'string') {
          const dirs = splitDirs(body.scriptDir)
          patch.scriptDirs = dirs
          patch.scriptDir = dirs[0] || ''
        }
        if (typeof body.taskPrefix === 'string') patch.taskPrefix = body.taskPrefix.trim()
        if (body.taskScope === 'mine' || body.taskScope === 'all') patch.taskScope = body.taskScope
        if (typeof body.failAck === 'string') patch.failAck = body.failAck.slice(0, 2000)
        if (!Object.keys(patch).length) return sendJson(res, { ok: false, error: '没有要改的字段' })
        try {
          const next = await saveConfigFile(patch)
          return sendJson(res, { ok: true, config: next, configFile: configPath() })
        } catch (e) {
          return sendJson(res, { ok: false, error: '写不进配置：' + String((e && e.message) || e) })
        }
      },
    }),
  )

  // 跑一次：{ kind: 'task' | 'script', name }
  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-task-panel.run',
      async handler(req, res) {
        if (String(req.method || '').toUpperCase() !== 'POST') return sendJson(res, { ok: false, error: '只接受 POST' })
        const body = await readBody(req)
        const kind = String(body.kind || '')
        const target = String(body.name || '').trim()
        const c = await current()

        if (kind === 'task') {
          if (!target) return sendJson(res, { ok: false, error: '缺任务名' })
          const r = await runPowerShell(startTaskScript(target, c.prefix), 20000)
          const text = String(r.out || '').trim()
          if (text.includes('REFUSED')) {
            const why = (text.match(/REFUSED (\S+)/) || [])[1] || 'unknown'
            await appendRun({ kind: 'task', name: target, at: new Date().toISOString(), ok: false, error: '不允许启动：' + why })
            return sendJson(res, { ok: false, error: '不允许启动：' + (why === 'not-found' ? '这台机器上找不到这个任务' : why) })
          }
          if (!r.ok) {
            const why = r.error || r.err || ('exit ' + r.code)
            await appendRun({ kind: 'task', name: target, at: new Date().toISOString(), ok: false, error: String(why) })
            return sendJson(res, { ok: false, error: why })
          }
          await appendRun({ kind: 'task', name: target, at: new Date().toISOString(), ok: true })
          return sendJson(res, { ok: true, started: target, note: '已经交给任务计划程序；结果几十秒后刷新就能看到' })
        }

        if (kind === 'script') {
          if (!target) return sendJson(res, { ok: false, error: '缺脚本名' })
          if (!c.dirs.length) return sendJson(res, { ok: false, error: CONFIG_HINT })
          const nameOnly = basename(target)
          if (nameOnly !== target) return sendJson(res, { ok: false, error: '只认文件名，不要带路径' })
          // 目录：请求里带了就只认它（必须在配置的目录列表里），没带就在第一个目录里找
          let dir = c.dir
          const wantDir = String(body.dir || '').trim()
          if (wantDir) {
            const hit = c.dirs.find((d) => resolve(d).toLowerCase() === resolve(wantDir).toLowerCase())
            if (!hit) return sendJson(res, { ok: false, error: '这个目录不在配置里：' + wantDir })
            dir = hit
          }
          const full = resolve(dir, nameOnly)
          if (!(full === dir || full.startsWith(dir + sep))) return sendJson(res, { ok: false, error: '不在脚本目录里' })
          let st
          try {
            st = await stat(full)
          } catch {
            return sendJson(res, { ok: false, error: '没有这个文件：' + nameOnly })
          }
          if (!st.isFile()) return sendJson(res, { ok: false, error: '不是文件' })
          const spec = interpreterFor(full)
          if (!spec) return sendJson(res, { ok: false, error: '不认识的后缀：' + extname(nameOnly) })
          const logsDir = c.logsDirOf(dir)
          try {
            await mkdir(logsDir, { recursive: true })
          } catch {}
          const logPath = join(logsDir, basename(nameOnly, extname(nameOnly)) + '-' + stamp() + '.log')
          let fd
          try {
            const fh = await open(logPath, 'a')
            fd = fh.fd
          } catch (e) {
            return sendJson(res, { ok: false, error: '建不出日志：' + String((e && e.message) || e) })
          }
          try {
            const child = spawn(spec.cmd, spec.args, {
              cwd: dir,
              windowsHide: true,
              stdio: ['ignore', fd, fd],
              env: { ...process.env, ...spec.env },
            })
            child.unref()
          } catch (e) {
            return sendJson(res, { ok: false, error: '起不来：' + String((e && e.message) || e) })
          }
          return sendJson(res, {
            ok: true,
            started: nameOnly,
            dir,
            log: basename(logPath),
            note: '起了，输出写进 ' + join(dir, 'logs', basename(logPath)),
          })
        }

        return sendJson(res, { ok: false, error: 'kind 只能是 task 或 script' })
      },
    }),
  )

  // 日志：?file=<logs 目录里的文件名>&lines=200
  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-task-panel.log',
      async handler(req, res) {
        const c = await current()
        if (!c.dirs.length) return sendJson(res, { ok: false, error: CONFIG_HINT })
        const url = new URL(String(req.url || ''), 'http://127.0.0.1')
        const file = basename(String(url.searchParams.get('file') || ''))
        if (!file) return sendJson(res, { ok: false, error: '缺文件名' })
        // 多个脚本目录各自的 logs/ 里找，谁先命中用谁
        const wantDir = String(url.searchParams.get('dir') || '').trim()
        const order = wantDir ? [wantDir, ...c.dirs] : c.dirs
        let text = null
        let err = ''
        for (const d of order) {
          const full = join(resolve(d), 'logs', file)
          try {
            text = await readFile(full, 'utf8')
            break
          } catch (e) {
            err = String((e && e.message) || e)
          }
        }
        if (text === null) return sendJson(res, { ok: false, error: err || '找不到这份日志' })
        {
          const lines = text.split(/\r?\n/)
          const tail = lines.slice(-200).join('\n')
          return sendJson(res, { ok: true, file, text: tail })
        }
      },
    }),
  )
}
