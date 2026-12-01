/**
 * dsh-task-panel-local — 脚本与计划（Client 半边，0.5.0）
 * 看计划任务与脚本；能「立即跑一次」并看脚本日志尾巴。不启停、不删除。
 */
// 注意：下面的 id 必须等于 package.json 的 name（DSH 按入口名判重）
window.__ModuleLoader__.load({
  id: 'dsh-task-panel-local',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React

    const C = {
      text: '#1c2430', dim: '#5d6878', line: '#e1e6ee',
      bg: '#ffffff', card: '#f7f9fc', accent: '#2f6fed', ok: '#12876b', warn: '#b46a00',
    }
    const S = {
      wrap: { padding: '14px 16px', fontSize: 13, color: C.text, display: 'flex', flexDirection: 'column', gap: 12, height: '100%', boxSizing: 'border-box', overflowY: 'auto', overflowX: 'hidden', background: C.bg },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      dim: { color: C.dim, fontSize: 12, lineHeight: 1.85 },
      btn: { border: '1px solid ' + C.line, borderRadius: 7, background: '#fff', color: C.text, fontSize: 12, padding: '3px 9px', cursor: 'pointer' },
      btnTiny: { border: '1px solid ' + C.line, borderRadius: 6, background: '#fff', color: C.dim, fontSize: 11, padding: '1px 7px', cursor: 'pointer' },
      input: { border: '1px solid ' + C.line, borderRadius: 7, padding: '3px 8px', fontSize: 12, color: C.text, minWidth: 320 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: { textAlign: 'left', color: C.dim, fontWeight: 400, padding: '6px 8px', borderBottom: '1px solid ' + C.line },
      td: { padding: '10px 10px', borderBottom: '1px solid ' + C.line, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      card: { border: '1px solid ' + C.line, borderRadius: 10, padding: '10px 12px', background: C.card, minWidth: 0, overflow: 'hidden', flexShrink: 0 },
      chip: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid ' + C.line, background: '#fff', color: C.dim },
      chipOk: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid #bfe3d6', background: '#eef8f4', color: C.ok },
      chipWarn: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid #f0d9b3', background: '#fdf6ea', color: C.warn },
      pre: { margin: 0, padding: '8px 10px', border: '1px solid ' + C.line, borderRadius: 8, background: '#0f141b', color: '#d6e2f0', fontSize: 11, lineHeight: 1.5, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
    }

    // 表里只给「月-日 时:分」，宽一点也不用挤后面的列
    const fmtShort = (s) => {
      if (!s) return '—'
      const d = new Date(s)
      if (Number.isNaN(d.getTime())) return String(s)
      const p = (n) => String(n).padStart(2, '0')
      return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }

    const fmtTime = (s) => {
      if (!s) return '—'
      const d = new Date(s)
      if (Number.isNaN(d.getTime())) return String(s)
      const p = (n) => String(n).padStart(2, '0')
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
    }
    const fmtSize = (n) => (n >= 1 << 20 ? (n / (1 << 20)).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B')
    const stateChip = (state) => {
      const s = String(state || '')
      if (s === 'Ready') return h('span', { style: S.chipOk }, '就绪')
      if (s === 'Running') return h('span', { style: S.chipOk }, '运行中')
      if (s === 'Disabled') return h('span', { style: S.chipWarn }, '已停用')
      return h('span', { style: S.chip }, s || '—')
    }
    // 计划任务的结果码：成功是 0，其余按十六进制翻成人话（0x4130x 是状态码，0x8004xxxx 是说明，别的多半是错误）
    const KNOWN_CODES = {
      0x0: '成功',
      0x41300: '已就绪（还没轮到）',
      0x41301: '正在运行',
      0x41302: '已禁用',
      0x41303: '还没跑过',
      0x80041324: '还没跑过（等第一次触发）',
      0x8004131f: '已经在跑了，这次没启动',
      0x80070002: '找不到程序或文件',
      0x80070005: '拒绝访问',
      0x8007010b: '工作目录无效',
      0x1: '一般错误（去看日志）',
      0x2: '找不到文件',
      0xa: '环境不对（多为路径/权限）',
    }
    const CODE_INFO = [0x0, 0x41300, 0x41301, 0x41302, 0x41303, 0x80041324, 0x8004131f]
    const hexOf = (r) => '0x' + (r >>> 0).toString(16).toUpperCase()
    const copyText = (text) => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text)
          return
        }
      } catch {}
      try {
        const el = document.createElement('textarea')
        el.value = text
        document.body.appendChild(el)
        el.select()
        document.execCommand('copy')
        document.body.removeChild(el)
      } catch {}
    }
    const resultText = (r) => {
      if (r === null || r === undefined) return '—'
      const u = r >>> 0
      const bad = isFail(r)
      return h('span', { style: { whiteSpace: 'nowrap' } },
        h('span', { style: { fontFamily: 'Consolas, monospace' } }, hexOf(r)),
        h('span', null, ' · ' + (KNOWN_CODES[u] || '')),
        bad
          ? h('button', {
              style: { ...S.btnTiny, marginLeft: 6, padding: '0 5px', fontSize: 10, lineHeight: '14px' },
              onClick: () => copyText(hexOf(r)),
              title: '复制这个错误码',
            }, '复制')
          : null,
      )
    }
    const isFail = (r) => {
      if (typeof r !== 'number') return false
      const u = r >>> 0
      return u !== 0 && CODE_INFO.indexOf(u) === -1
    }

    const TABS = [
      { key: 'localTasks', label: '本机计划任务' },
      { key: 'recentTasks', label: '最近计划任务' },
      { key: 'localScripts', label: '本机脚本' },
      { key: 'recentScripts', label: '最近脚本' },
    ]

    function Panel() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [logView, setLogView] = useState(null)
      const [dirDraft, setDirDraft] = useState('')
      const [newDir, setNewDir] = useState('')
      const [taskScope, setTaskScope] = useState('mine')
      const [scopeTouched, setScopeTouched] = useState(false)
      const [tab, setTab] = useState('localTasks')
      const [confirm, setConfirm] = useState('')
      const [failAck, setFailAck] = useState('')
      const [runFail, setRunFail] = useState(null)

      const load = async () => {
        setBusy(true)
        try {
          const r = await fetch('/dsh-task-panel.json', { cache: 'no-store' })
          const j = await r.json()
          setData(j)
          setErr(j && j.ok ? '' : '读取失败')
          if (!scopeTouched && j && (j.taskScope === 'all' || j.taskScope === 'mine')) setTaskScope(j.taskScope)
          setFailAck(j && typeof j.failAck === 'string' ? j.failAck : '')
          if (j && !dirDraft) {
            const ds = Array.isArray(j.scriptDirs) && j.scriptDirs.length ? j.scriptDirs : j.scriptDir ? [j.scriptDir] : []
            if (ds.length) setDirDraft(ds.join('\n'))
          }
        } catch (e) {
          setErr(String((e && e.message) || e))
        } finally {
          setBusy(false)
        }
      }
      // 十秒静默拉一次：只更新数据，不动按钮的忙闲，也不覆盖正在填的输入框
      useEffect(() => {
        if (!note) return undefined
        const t = setTimeout(() => setNote(''), 9000)
        return () => clearTimeout(t)
      }, [note])

      const refreshQuietly = async () => {
        try {
          const r = await fetch('/dsh-task-panel.json', { cache: 'no-store' })
          const j = await r.json()
          setData(j)
          if (j && j.ok) setErr('')
        } catch {}
      }
      useEffect(() => {
        const t = setInterval(refreshQuietly, 10000)
        return () => clearInterval(t)
      }, [])
      useEffect(() => {
        load()
      }, [])
      // 日志浮层开着时，Esc 只关浮层，不冒到设置面板把整页关掉
      useEffect(() => {
        if (!logView) return
        const onKey = (e) => {
          if (e.key === 'Escape' || e.key === 'Esc') {
            e.preventDefault()
            e.stopPropagation()
            e.stopImmediatePropagation()
            setLogView(null)
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [logView])

      const post = async (body) => {
        try {
          const r = await fetch('/dsh-task-panel.run', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const j = await r.json()
          const okRun = !!(j && j.ok)
          const why = String((j && j.error) || '未知原因')
          setNote(okRun ? (j.note || '好了') : '没成：' + why)
          setRunFail(okRun ? null : { name: (body && (body.name || body.entry)) || '这一项', error: why, at: Date.now() })
          if (okRun) {
            // 手动跑过之后，失败卡的「已读」要作废，否则跑了也看不出结果
            if (body.kind === 'task') {
              setFailAck('')
              fetch('/dsh-task-panel.config', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ failAck: '' }),
              }).catch(() => {})
            }
            // 计划任务要跑一会儿才有结果，多收几次
            setTimeout(load, 1500)
            setTimeout(load, 4000)
            setTimeout(load, 10000)
          }
        } catch (e) {
          setNote('没成：' + String((e && e.message) || e))
        }
      }

      const saveConfig = async (patch) => {
        try {
          const r = await fetch('/dsh-task-panel.config', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch),
          })
          const j = await r.json()
          if (j && j.ok) {
            setNote('存好了')
            load()
          } else {
            setNote('存不进：' + String((j && j.error) || '未知'))
          }
        } catch (e) {
          setNote('存不进：' + String((e && e.message) || e))
        }
      }

      // 跑一次要按两下：第一下变成「确定跑？」，四秒内不按就退回原样
      const ask = (key, label, action) => {
        const on = confirm === key
        return h('button', {
          style: on
            ? { ...S.btnTiny, borderColor: '#c0392b', color: '#c0392b', fontWeight: 600 }
            : S.btnTiny,
          title: on ? '再点一下真的跑' : '点一下要先确认',
          onClick: () => {
            if (on) {
              setConfirm('')
              action()
            } else {
              setConfirm(key)
              setTimeout(() => setConfirm((k) => (k === key ? '' : k)), 4000)
            }
          },
        }, on ? '确定跑？' : label)
      }

      const showLog = async (file, dir) => {
        try {
          const url = '/dsh-task-panel.log?file=' + encodeURIComponent(file) + '&lines=200' + (dir ? '&dir=' + encodeURIComponent(dir) : '')
          const r = await fetch(url, { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) setLogView({ file, text: j.text })
          else setNote('看不了日志：' + String((j && j.error) || '未知'))
        } catch (e) {
          setNote('看不了日志：' + String((e && e.message) || e))
        }
      }

      const ts = (x) => { const n = new Date(x || 0).getTime(); return Number.isNaN(n) ? 0 : n }
      const recent = ((data && data.recent) || []).slice().sort((a, b) => ts(b.at) - ts(a.at))
      const recentCard = h('div', { style: S.card },
        h('div', { style: { ...S.dim, marginBottom: 6 } }, '最近跑过的脚本'),
        recent.length
          ? h('table', { style: { ...S.table, tableLayout: 'fixed' } },
              h('thead', null, h('tr', null,
                h('th', { style: { ...S.th, width: 112 } }, '时间'),
                h('th', { style: { ...S.th, width: 110 } }, '脚本'),
                h('th', { style: { ...S.th, width: '45%' } }, '上次输出'),
                h('th', { style: { ...S.th, width: 132 } }, '操作'),
              )),
              h('tbody', null, recent.map((r) =>
                h('tr', { key: r.log },
                  h('td', { style: { ...S.td, width: 112, color: C.dim, whiteSpace: 'nowrap' } }, fmtShort(r.at)),
                  h('td', { style: { ...S.td, width: 110 }, title: r.script }, r.script),
                  h('td', { style: { ...S.td, width: '45%', color: C.dim }, title: r.lastLine || '' }, r.lastLine || '（没有输出）'),
                  h('td', { style: { ...S.td, width: 132 } },
                    ask('recent|' + (r.dir || '') + '|' + r.script, '跑一次', () => post({ kind: 'script', name: r.script, dir: r.dir })),
                    ' ',
                    h('button', { style: S.btnTiny, onClick: () => showLog(r.log, r.dir) }, '看日志'),
                  ),
                ))),
            )
          : h('div', { style: S.dim }, '还没有跑过任何脚本。'),
      )

      // 最近跑过的任务：计划任务自己的上次运行 + 我手动点过的（成功的、被拒的都算）
      const recentTasks = (() => {
        const map = new Map()
        for (const t of (data && data.recentTasks) || []) {
          map.set(t.name, { name: t.name, at: t.last, result: t.result, mine: t.mine, manual: null })
        }
        for (const r of (data && data.manualRuns) || []) {
          if (r.kind !== 'task') continue
          const cur = map.get(r.name)
          if (cur && ts(r.at) < ts(cur.at)) continue
          map.set(r.name, { name: r.name, at: r.at, result: r.ok ? (cur ? cur.result : 0) : null, mine: cur ? cur.mine : /^dsh/i.test(r.name), manual: r })
        }
        return [...map.values()].filter((x) => taskScope === 'all' || x.mine).sort((a, b) => ts(b.at) - ts(a.at)).slice(0, 8)
      })()
      const recentTaskCard = h('div', { style: S.card },
        h('div', { style: { ...S.dim, marginBottom: 6 } }, taskScope === 'mine' ? '最近跑过的计划任务（只看 DSH）' : '最近跑过的计划任务（全部）'),
        recentTasks.length
          ? h('table', { style: { ...S.table, tableLayout: 'fixed' } },
              h('thead', null, h('tr', null,
                h('th', { style: { ...S.th, width: 112 } }, '时间'),
                h('th', { style: { ...S.th, width: '38%' } }, '任务'),
                h('th', { style: { ...S.th, width: 160 } }, '上次结果'),
                h('th', { style: { ...S.th, width: 96 } }, '操作'),
              )),
              h('tbody', null, recentTasks.map((r) =>
                h('tr', { key: r.name },
                  h('td', { style: { ...S.td, width: 112, color: C.dim, whiteSpace: 'nowrap' } }, fmtShort(r.at)),
                  h('td', { style: { ...S.td, width: '38%' }, title: r.name }, r.name),
                  h('td', { style: { ...S.td, width: 160 } },
                    r.manual && !r.manual.ok
                      ? h('span', { style: { color: '#c0392b', fontWeight: 600 }, title: r.manual.error || '' }, '手动跑失败')
                      : h('span', null, r.manual ? '手动 · ' : '', resultText(r.result)),
                  ),
                  h('td', { style: { ...S.td, width: 96 } },
                    ask('task|' + r.name, '立即跑一次', () => post({ kind: 'task', name: r.name })),
                  ),
                ))),
            )
          : h('div', { style: S.dim }, '还没有跑过的任务。'),
      )

      const allTasks = ((data && data.tasks) || []).slice().sort((a, b) => ts(b.last) - ts(a.last) || String(a.name).localeCompare(String(b.name)))
      const mineTasks = allTasks.filter((t) => t.mine)
      const tasks = taskScope === 'mine' ? mineTasks : allTasks
      const scripts = (data && data.scripts) || []
      const problems = (data && data.errors) || []
      const failed = allTasks.filter((t) => isFail(t.result))

      // 「没跑成功」统一一张卡：自动跑失败的 + 我手动跑失败的，同一套按钮
      const ackedNames = String(failAck || '').split('|').map((s) => s.trim()).filter(Boolean)
      const failRows = []
      for (const t of failed) {
        if (ackedNames.indexOf(t.name) >= 0) continue
        failRows.push({ key: 'auto|' + t.name, kind: 'auto', name: t.name, at: t.last, code: t.result, error: '' })
      }
      if (runFail) failRows.push({ key: 'manual|' + runFail.name, kind: 'manual', name: runFail.name, at: runFail.at, code: null, error: runFail.error })

      const ackOne = (row) => {
        if (row.kind === 'manual') { setRunFail(null); return }
        const next = ackedNames.concat([row.name]).join('|')
        setFailAck(next)
        saveConfig({ failAck: next })
      }

      const failPanel = failRows.length
        ? h('div', { style: { ...S.card, borderColor: '#f0c4c4', background: '#fffafa' } },
            h('div', { style: { ...S.dim, marginBottom: 6, color: '#c0392b' } }, '有 ' + failRows.length + ' 条没跑成功'),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
              failRows.map((r) =>
                h('div', { key: r.key, style: { display: 'flex', gap: 10, alignItems: 'center', fontSize: 12 } },
                  h('span', { style: { color: '#c0392b', fontWeight: 600, whiteSpace: 'nowrap', minWidth: 92 } }, r.code == null ? '手动跑失败' : resultText(r.code)),
                  h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: r.name }, r.name),
                  h('span', { style: { color: C.dim, whiteSpace: 'nowrap' } }, fmtShort(r.at)),
                  h('button', { style: S.btnTiny, onClick: () => { copyText(r.error || (r.code == null ? '' : String(r.code))); setNote('复制好了') } }, '复制'),
                  h('button', { style: S.btnTiny, onClick: () => ackOne(r) }, '我知道了'),
                  ask('rerun|' + r.name, '跑一遍', () => { setRunFail(null); post({ kind: 'task', name: r.name }) }),
                ),
              ),
            ),
          )
        : null
      const prefix = String((data && data.prefix) || '')
      const taskTable = tasks.length
        ? h('table', { style: { ...S.table, tableLayout: 'fixed' } },
            h('thead', null, h('tr', null,
              h('th', { style: { ...S.th, width: '38%' } }, '任务'),
              h('th', { style: { ...S.th, width: 58 } }, '状态'),
              h('th', { style: { ...S.th, width: 200 } }, '上次 / 下次'),
              h('th', { style: { ...S.th, width: 92 } }, ''),
            )),
            h('tbody', null, tasks.map((t) =>
              h('tr', { key: t.name, style: isFail(t.result) ? { background: '#fff4f4' } : undefined },
                h('td', { style: S.td, title: t.path + t.name }, t.name),
                h('td', { style: S.td }, stateChip(t.state)),
                h('td', { style: { ...S.td, width: 200, whiteSpace: 'normal', lineHeight: 1.6 } },
                  h('div', { style: { whiteSpace: 'nowrap' } }, '上次 ' + fmtShort(t.last) + ' · ',
                    h('span', { style: isFail(t.result) ? { color: '#c0392b', fontWeight: 600 } : undefined }, resultText(t.result))),
                  h('div', { style: { color: C.dim, whiteSpace: 'nowrap' } }, '下次 ' + fmtShort(t.next)),
                ),
                h('td', { style: S.td },
                  ask('task|' + t.name, '立即跑一次', () => post({ kind: 'task', name: t.name })),
                ),
              ))),
          )
        : h('div', { style: S.dim },
            allTasks.length && taskScope === 'mine'
              ? '这台机器上没有名字带 DSH 的计划任务。点上面「全部」能看到另外 ' + allTasks.length + ' 个。'
              : '这台机器上看不到任何计划任务（可能没有权限）。')

      const scriptDirs = (data && (Array.isArray(data.scriptDirs) ? data.scriptDirs : data.scriptDir ? [data.scriptDir] : [])) || []
      const multiDir = scriptDirs.length > 1
      const showLogOf = (s) => showLog(s.lastLog, s.dir)
      const scriptTable = scripts.length
        ? h('table', { style: { ...S.table, tableLayout: 'fixed' } },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '脚本'),
              multiDir ? h('th', { style: { ...S.th, width: 110 } }, '目录') : null,
              h('th', { style: { ...S.th, width: 56 } }, '大小'),
              h('th', { style: { ...S.th, width: 112 } }, '修改时间'),
              h('th', { style: { ...S.th, width: 190 } }, ''),
            )),
            h('tbody', null, scripts.map((s) =>
              h('tr', { key: (s.dir || '') + '|' + s.name },
                h('td', { style: S.td, title: s.name }, s.name),
                multiDir ? h('td', { style: { ...S.td, width: 110, color: C.dim }, title: s.dir || '' }, s.dirLabel || '') : null,
                h('td', { style: S.td }, fmtSize(s.size)),
                h('td', { style: S.td }, fmtTime(s.mtime)),
                h('td', { style: S.td },
                  ask('script|' + (s.dir || '') + '|' + s.name, '立即跑一次', () => post({ kind: 'script', name: s.name, dir: s.dir })),
                  ' ',
                  h('button', { style: { ...S.btnTiny, opacity: s.lastLog ? 1 : 0.45 }, onClick: () => s.lastLog && showLogOf(s), title: s.lastLog ? '看最近一次日志' : '还没有日志，先跑一次' }, '看日志'),
                ),
              ))),
          )
        : h('div', { style: S.dim }, '这些目录里没有 .ps1 / .py / .mjs / .cmd / .bat 脚本。脚本在别的文件夹？把路径贴到下面「新增目录」。')

      const needConfig = !!(data && data.needConfig)
      const autoDirs = !!(data && data.autoDirs)
      const configCard = h('div', { style: { ...S.card, borderColor: needConfig ? '#f0d9b3' : C.line, background: needConfig ? '#fdf9f1' : C.card } },
        h('div', { style: { ...S.dim, marginBottom: 6 } }, needConfig ? '还没加脚本目录' : autoDirs ? '配置 · 自动找到的目录' : '配置'),
        h('div', { style: S.row },
          h('span', { style: S.dim }, '脚本目录'),
          h('textarea', {
            style: { ...S.input, width: 280, minWidth: 280, minHeight: 44, resize: 'vertical', lineHeight: 1.5, fontFamily: 'inherit' },
            value: dirDraft,
            placeholder: '一行一个目录，比如\nD:\\scripts\nC:\\tools\\scripts',
            onChange: (e) => setDirDraft(e.target.value),
          }),
          h('button', { style: S.btn, onClick: () => saveConfig({ scriptDirs: dirDraft.split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean) }) }, '保存'),
          h('button', { style: S.btn, onClick: () => { setDirDraft(''); saveConfig({ scriptDirs: [] }) } }, '清空'),
        ),
        autoDirs ? h('div', { style: { ...S.dim, marginTop: 2, fontSize: 12 } }, '这是自动找到的目录（DSH 的 toolkit / scripts）。想固定成你自己的路径，改完点「保存」。') : null,
        h('div', { style: { ...S.row, marginTop: 8 } },
          h('span', { style: S.dim }, '新增目录'),
          h('input', {
            style: { ...S.input, width: 280, minWidth: 280 },
            value: newDir,
            placeholder: '粘贴一个文件夹的完整路径，比如 C:\\tools\\scripts',
            onChange: (e) => setNewDir(e.target.value),
          }),
          h('button', {
            style: S.btn,
            onClick: () => {
              const add = String(newDir || '').trim().replace(/[\\/]+$/, '')
              if (!add) { setNote('先把文件夹路径贴上'); return }
              const cur = dirDraft.split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean)
              if (cur.some((d) => d.toLowerCase() === add.toLowerCase())) { setNote('这个目录已经在列表里了'); return }
              const next = cur.concat([add])
              setDirDraft(next.join('\n'))
              setNewDir('')
              saveConfig({ scriptDirs: next })
            },
          }, '加进列表'),
        ),
        h('div', { style: { ...S.row, marginTop: 8 } },
          h('span', { style: S.dim }, '计划任务显示'),
          h('button', {
            style: { ...S.btnTiny, borderColor: taskScope === 'mine' ? C.accent : C.line, color: taskScope === 'mine' ? C.accent : C.dim, fontWeight: taskScope === 'mine' ? 600 : 400 },
            onClick: () => { setScopeTouched(true); setTaskScope('mine'); saveConfig({ taskScope: 'mine' }) },
          }, '只看 DSH（' + mineTasks.length + '）'),
          h('button', {
            style: { ...S.btnTiny, borderColor: taskScope === 'all' ? C.accent : C.line, color: taskScope === 'all' ? C.accent : C.dim, fontWeight: taskScope === 'all' ? 600 : 400 },
            onClick: () => { setScopeTouched(true); setTaskScope('all'); saveConfig({ taskScope: 'all' }) },
          }, '全部（' + allTasks.length + '）'),
        ),
        h('div', { style: { ...S.dim, marginTop: 8 } },
          '这些设置存在 ' + String((data && data.configFile) || '~/.dsh/task-panel.config.json') + ' 里，下次打开还在。面板只读这些目录，不搬脚本；跑完的输出写在各自目录下的 logs\\ 里。'),
      )

      return h('div', { style: S.wrap },
        h('div', { style: S.row },
          h('div', { style: { fontWeight: 600 } }, '脚本与计划'),
          h('span', { style: S.dim }, '点「立即跑一次」＝现在手动跑一遍'),
          h('div', { style: { flex: 1 } }),
          h('button', { style: S.btn, onClick: load, disabled: busy }, busy ? '读取中…' : '刷新'),
        ),
        h('div', { style: S.dim },
          data
            ? '计划任务 ' + tasks.length + ' 个（全机共 ' + allTasks.length + '） · 脚本 ' + scripts.length + ' 个　｜　' + ((data.scriptDirs && data.scriptDirs.length) ? (data.scriptDirs.length === 1 ? String(data.scriptDirs[0]) : data.scriptDirs.length + ' 个脚本目录') : '还没加脚本目录')
            : '还没读到数据'),
        h('div', { style: { ...S.dim, marginTop: 0 } },
          '计划任务默认只看我自己的（名字带 Dsh）；点下面「全部」能看本机所有任务。脚本只列「配置」里那点目录。'),
        note ? h('div', { style: { fontSize: 12, color: C.accent } }, note) : null,


        h('div', { style: { ...S.dim, marginTop: 0 } },
          '启停与删除不在这个面板里——要真的停掉或删掉，请在系统「任务计划程序」里做（这里所有按钮都只读、只跑一次）。'),
        problems.length ? h('div', { style: { color: C.warn, fontSize: 12 } }, problems.join('；')) : null,
        err ? h('div', { style: { color: '#c0392b', fontSize: 12 } }, '读不到：' + err) : null,
        configCard,
        failPanel,
        h('div', { style: { ...S.row, gap: 6, borderBottom: '1px solid ' + C.line, paddingBottom: 0, flexShrink: 0 } },
          ...TABS.map((t) => h('button', {
            key: t.key,
            style: {
              border: 'none', borderBottom: '2px solid ' + (tab === t.key ? C.accent : 'transparent'),
              background: 'transparent', color: tab === t.key ? C.accent : C.dim,
              fontWeight: tab === t.key ? 600 : 400, fontSize: 12.5, padding: '4px 6px', cursor: 'pointer',
            },
            onClick: () => setTab(t.key),
          }, t.label)),
        ),
        tab === 'recentScripts' ? recentCard : null,
        tab === 'recentTasks' ? recentTaskCard : null,
        tab === 'localScripts'
          ? (scriptDirs.length
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.dim, marginBottom: 6 } },
                    scriptDirs.length === 1 ? '脚本（' + String(scriptDirs[0]) + '）' : '脚本（' + scriptDirs.length + ' 个目录，日志各写各的）'),
                  scriptTable,
                )
              : h('div', { style: S.card }, h('div', { style: S.dim }, '还没加脚本目录——在上面「配置」里贴一个路径，点「加进列表」。如果脚本放在 DSH 的 toolkit 或 scripts 目录里，会自动找到。')))
          : null,
        tab === 'localTasks'
          ? h('div', { style: S.card },
                h('div', { style: { ...S.dim, marginBottom: 6 } }, taskScope === 'mine' ? 'Windows 计划任务（只看名字带 DSH 的，不碰 \\Microsoft 下的系统任务）' : 'Windows 计划任务（全部，不碰 \\Microsoft 下的系统任务）'),
                taskTable,
              )
          : null,
        logView
          ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,14,22,0.92)', display: 'flex', flexDirection: 'column', gap: 8, padding: '46px 18px 16px', boxSizing: 'border-box' } },
              h('div', { style: S.row },
                h('div', { style: { flex: 1, color: '#d6e2f0', fontSize: 12 } }, '日志：' + logView.file + '（最后 200 行 · Esc 关掉）'),
                h('button', { style: { ...S.btnTiny, color: '#d6e2f0', background: 'transparent', borderColor: '#3a4657' }, onClick: () => setLogView(null) }, '关闭'),
              ),
              h('pre', { style: { ...S.pre, flex: 1, maxHeight: 'none' } }, logView.text || '（空）'),
            )
          : null,
        h('div', { style: { ...S.dim, marginTop: 2, lineHeight: 1.7 } }, '不启停、不删除：这两个动作误点代价大，要的话在命令行里做（停任务用 Stop-ScheduledTask，删脚本先挪进 archive\\ 再删）。'),
      )
    }

    function Boundary(props) {
      try {
        return h(Panel, props)
      } catch (e) {
        return h('div', { style: { padding: 14, color: '#ff8080', fontSize: 12 } }, '脚本与计划出错了：' + String((e && e.message) || e))
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register({ name: 'settings.section', id: 'dsh-task-panel-local', order: 69, label: '脚本与计划' }, () => h(Boundary)))
      },
    }
  },
})
