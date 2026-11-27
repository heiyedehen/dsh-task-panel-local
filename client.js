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
      wrap: { padding: '14px 16px', fontSize: 13, color: C.text, display: 'flex', flexDirection: 'column', gap: 12, height: '100%', boxSizing: 'border-box', overflow: 'auto', background: C.bg },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      dim: { color: C.dim, fontSize: 12 },
      btn: { border: '1px solid ' + C.line, borderRadius: 7, background: '#fff', color: C.text, fontSize: 12, padding: '3px 9px', cursor: 'pointer' },
      btnTiny: { border: '1px solid ' + C.line, borderRadius: 6, background: '#fff', color: C.dim, fontSize: 11, padding: '1px 7px', cursor: 'pointer' },
      input: { border: '1px solid ' + C.line, borderRadius: 7, padding: '3px 8px', fontSize: 12, color: C.text, minWidth: 320 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: { textAlign: 'left', color: C.dim, fontWeight: 400, padding: '6px 8px', borderBottom: '1px solid ' + C.line },
      td: { padding: '6px 8px', borderBottom: '1px solid ' + C.line, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      card: { border: '1px solid ' + C.line, borderRadius: 10, padding: '10px 12px', background: C.card },
      chip: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid ' + C.line, background: '#fff', color: C.dim },
      chipOk: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid #bfe3d6', background: '#eef8f4', color: C.ok },
      chipWarn: { fontSize: 11, padding: '1px 7px', borderRadius: 9, border: '1px solid #f0d9b3', background: '#fdf6ea', color: C.warn },
      pre: { margin: 0, padding: '8px 10px', border: '1px solid ' + C.line, borderRadius: 8, background: '#0f141b', color: '#d6e2f0', fontSize: 11, lineHeight: 1.5, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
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
    const resultText = (r) =>
      r === null || r === undefined ? '—' : r === 0 ? '0 · 成功' : r === 267009 ? String(r) + ' · 正在运行' : String(r)
    const isFail = (r) => typeof r === 'number' && r !== 0 && r !== 267009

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

      const load = async () => {
        setBusy(true)
        try {
          const r = await fetch('/dsh-task-panel.json', { cache: 'no-store' })
          const j = await r.json()
          setData(j)
          setErr(j && j.ok ? '' : '读取失败')
          if (!scopeTouched && j && (j.taskScope === 'all' || j.taskScope === 'mine')) setTaskScope(j.taskScope)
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
          setNote(j && j.ok ? (j.note || '好了') : '没成：' + String((j && j.error) || '未知原因'))
          if (j && j.ok) setTimeout(load, 1500)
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
          ? h('table', { style: { ...S.table, tableLayout: 'auto' } },
              h('tbody', null, recent.map((r) =>
                h('tr', { key: r.log },
                  h('td', { style: { ...S.td, width: 120, color: C.dim } }, fmtTime(r.at)),
                  h('td', { style: { ...S.td, width: '30%', whiteSpace: 'normal', wordBreak: 'break-all' }, title: r.script }, r.script),
                  h('td', { style: { ...S.td, color: C.dim, whiteSpace: 'normal', wordBreak: 'break-all', maxWidth: 360 }, title: r.lastLine || '' }, r.lastLine || '（没有输出）'),
                  h('td', { style: { ...S.td, width: 56 } },
                    h('button', { style: S.btnTiny, onClick: () => showLog(r.log, r.dir) }, '看日志'),
                  ),
                ))),
            )
          : h('div', { style: S.dim }, '还没有跑过任何脚本。'),
      )

      const recentTasks = ((data && data.recentTasks) || []).slice().sort((a, b) => ts(b.last) - ts(a.last))
      const recentTaskCard = h('div', { style: S.card },
        h('div', { style: { ...S.dim, marginBottom: 6 } }, '最近跑过的计划任务'),
        recentTasks.length
          ? h('table', { style: { ...S.table, tableLayout: 'auto' } },
              h('tbody', null, recentTasks.map((r) =>
                h('tr', { key: r.name },
                  h('td', { style: { ...S.td, width: 120, color: C.dim } }, fmtTime(r.last)),
                  h('td', { style: { ...S.td, whiteSpace: 'normal', wordBreak: 'break-all' }, title: r.path + r.name }, r.name),
                  h('td', { style: { ...S.td, width: 110 } }, resultText(r.result)),
                  h('td', { style: { ...S.td, width: 90 } },
                    h('button', { style: S.btnTiny, onClick: () => post({ kind: 'task', name: r.name }) }, '立即跑一次'),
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
      const failed = tasks.filter((t) => isFail(t.result))

      const failedCard = failed.length
        ? h('div', { style: { ...S.card, borderColor: '#f0c4c4', background: '#fffafa' } },
            h('div', { style: { ...S.dim, marginBottom: 6, color: '#c0392b' } }, '有 ' + failed.length + ' 个任务上次没跑成功'),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
              failed.map((t) =>
                h('div', { key: 'f' + t.name, style: { display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 12, whiteSpace: 'normal', wordBreak: 'break-all' } },
                  h('span', { style: { color: '#c0392b', fontWeight: 600 } }, String(t.result)),
                  h('span', { style: { flex: 1 } }, t.name),
                  h('span', { style: { color: C.dim } }, fmtTime(t.last)),
                  h('button', { style: S.btnTiny, onClick: () => post({ kind: 'task', name: t.name }) }, '立即跑一次'),
                ),
              ),
            ),
          )
        : null

      const prefix = String((data && data.prefix) || '')
      const taskTable = tasks.length
        ? h('table', { style: { ...S.table, tableLayout: 'auto' } },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '任务'),
              h('th', { style: { ...S.th, width: 64 } }, '状态'),
              h('th', { style: S.th }, '上次 / 下次'),
              h('th', { style: { ...S.th, width: 96 } }, ''),
            )),
            h('tbody', null, tasks.map((t) =>
              h('tr', { key: t.name, style: isFail(t.result) ? { background: '#fff4f4' } : undefined },
                h('td', { style: { ...S.td, whiteSpace: 'normal', wordBreak: 'break-all' }, title: t.path + t.name }, t.name),
                h('td', { style: S.td }, stateChip(t.state)),
                h('td', { style: { ...S.td, whiteSpace: 'normal', lineHeight: 1.5 } },
                  h('div', null, '上次 ' + fmtTime(t.last) + '　结果 ',
                    h('span', { style: isFail(t.result) ? { color: '#c0392b', fontWeight: 600 } : undefined }, resultText(t.result))),
                  h('div', { style: { color: C.dim } }, '下次 ' + fmtTime(t.next)),
                ),
                h('td', { style: S.td },
                  h('button', { style: S.btnTiny, onClick: () => post({ kind: 'task', name: t.name }), title: '现在就跑一次' }, '立即跑一次'),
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
        ? h('table', { style: { ...S.table, tableLayout: 'auto' } },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '脚本'),
              multiDir ? h('th', { style: { ...S.th, width: 130 } }, '目录') : null,
              h('th', { style: { ...S.th, width: 60 } }, '大小'),
              h('th', { style: { ...S.th, width: 120 } }, '修改时间'),
              h('th', { style: { ...S.th, width: 150 } }, ''),
            )),
            h('tbody', null, scripts.map((s) =>
              h('tr', { key: (s.dir || '') + '|' + s.name },
                h('td', { style: { ...S.td, whiteSpace: 'normal', wordBreak: 'break-all' }, title: s.name }, s.name),
                multiDir ? h('td', { style: { ...S.td, color: C.dim, whiteSpace: 'normal', wordBreak: 'break-all' }, title: s.dir || '' }, s.dirLabel || '') : null,
                h('td', { style: S.td }, fmtSize(s.size)),
                h('td', { style: S.td }, fmtTime(s.mtime)),
                h('td', { style: S.td },
                  h('button', { style: S.btnTiny, onClick: () => post({ kind: 'script', name: s.name, dir: s.dir }), title: '跑一次，输出写进 logs' }, '立即跑一次'),
                  ' ',
                  h('button', { style: { ...S.btnTiny, opacity: s.lastLog ? 1 : 0.45 }, onClick: () => s.lastLog && showLogOf(s), title: s.lastLog ? '看最近一次日志' : '还没有日志，先跑一次' }, '看日志'),
                ),
              ))),
          )
        : h('div', { style: S.dim }, '这些目录里没有 .ps1 / .py / .mjs / .cmd / .bat 脚本。脚本在别的文件夹？把路径贴到下面「新增目录」。')

      const needConfig = !!(data && data.needConfig)
      const configCard = h('div', { style: { ...S.card, borderColor: needConfig ? '#f0d9b3' : C.line, background: needConfig ? '#fdf9f1' : C.card } },
        h('div', { style: { ...S.dim, marginBottom: 6 } }, needConfig ? '还没加脚本目录' : '配置'),
        h('div', { style: S.row },
          h('span', { style: S.dim }, '脚本目录'),
          h('textarea', {
            style: { ...S.input, minHeight: 62, resize: 'vertical', lineHeight: 1.5, fontFamily: 'inherit' },
            value: dirDraft,
            placeholder: '一行一个目录，比如\nD:\\dsh work\\toolkit\nC:\\tools\\scripts',
            onChange: (e) => setDirDraft(e.target.value),
          }),
          h('button', { style: S.btn, onClick: () => saveConfig({ scriptDirs: dirDraft.split(/[\r\n;]+/).map((s) => s.trim()).filter(Boolean) }) }, '保存'),
          h('button', { style: S.btn, onClick: () => { setDirDraft(''); saveConfig({ scriptDirs: [] }) } }, '清空'),
        ),
        h('div', { style: { ...S.row, marginTop: 8 } },
          h('span', { style: S.dim }, '新增目录'),
          h('input', {
            style: { ...S.input, minWidth: 140 },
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
          h('span', { style: S.dim }, '「只看 DSH」＝名字带 Dsh 的那些，也就是我自己的；选哪个会记住。'),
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
        note ? h('div', { style: { fontSize: 12, color: C.accent } }, note) : null,
        h('div', { style: { ...S.dim, marginTop: -2 } },
          '计划任务列全部（不碰 \\Microsoft 下的系统任务）；脚本只列下面「脚本目录」里的。别人把脚本放在别的文件夹，点「新增目录」加一行就行。'),
        h('div', { style: { ...S.dim, marginTop: -2 } },
          '启停与删除不在这个面板里——要真的停掉或删掉，请在系统「任务计划程序」里做（这里所有按钮都只读、只跑一次）。'),
        problems.length ? h('div', { style: { color: C.warn, fontSize: 12 } }, problems.join('；')) : null,
        err ? h('div', { style: { color: '#c0392b', fontSize: 12 } }, '读不到：' + err) : null,
        configCard,
        recentCard,
        recentTaskCard,
        failedCard,
        h('div', { style: S.card },
          h('div', { style: { ...S.row, marginBottom: 6 } },
            h('div', { style: S.dim }, taskScope === 'mine' ? 'Windows 计划任务（只看名字带 DSH 的，不碰 \\Microsoft 下的系统任务）' : 'Windows 计划任务（全部，不碰 \\Microsoft 下的系统任务）'),
            h('div', { style: { flex: 1 } }),
            h('button', {
              style: S.btnTiny,
              onClick: () => { setScopeTouched(true); setTaskScope(taskScope === 'mine' ? 'all' : 'mine'); saveConfig({ taskScope: taskScope === 'mine' ? 'all' : 'mine' }) },
              title: '切换就在上面「配置」里，这里是同一个开关',
            }, taskScope === 'mine' ? '看全部' : '只看 DSH'),
          ),
          taskTable,
        ),
        scriptDirs.length
          ? h('div', { style: S.card },
              h('div', { style: { ...S.dim, marginBottom: 6 } },
                scriptDirs.length === 1 ? '脚本（' + String(scriptDirs[0]) + '）' : '脚本（' + scriptDirs.length + ' 个目录，日志各写各的）'),
              scriptTable,
            )
          : null,
        logView
          ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,14,22,0.92)', display: 'flex', flexDirection: 'column', gap: 8, padding: '16px 18px', boxSizing: 'border-box' } },
              h('div', { style: S.row },
                h('div', { style: { flex: 1, color: '#d6e2f0', fontSize: 12 } }, '日志：' + logView.file + '（最后 200 行 · Esc 关掉）'),
                h('button', { style: { ...S.btnTiny, color: '#d6e2f0', background: 'transparent', borderColor: '#3a4657' }, onClick: () => setLogView(null) }, '关闭'),
              ),
              h('pre', { style: { ...S.pre, flex: 1, maxHeight: 'none' } }, logView.text || '（空）'),
            )
          : null,
        h('div', { style: S.dim }, '不启停、不删除：这两个动作误点代价大，要的话在命令行里做（停任务用 Stop-ScheduledTask，删脚本先挪进 archive\\ 再删）。'),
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
