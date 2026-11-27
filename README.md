# 脚本与计划 · dsh-task-panel-local

看一眼这台机器上**有哪些计划任务和脚本在跑**。只读，不改任何东西。

计划任务就是「几点该谁干活」——所以叫班表。

**默认只看两样：DSH 自己的脚本，和 Windows 计划任务里名字带 `Dsh` 的。**

别的目录（你自己放脚本的地方）要自己加——设置页「脚本目录」一行填一个，不加就看不到。

## 它看什么

- **Windows 计划任务**：默认只列名字以 `Dsh` 开头的（前缀可配，填 `-` 看全部），`\Microsoft\` 下的系统任务一条都不列
- **脚本**：只列你配的那几个目录里的 `.mjs/.js/.py/.ps1/.cmd/.bat`（一行一个目录，装完在设置页填一次；不填就只看任务）

每行给：任务名 / 状态（就绪·运行中·已停用）/ 上次运行时间 / 上次结果码 / 下次运行时间；脚本给大小和修改时间。

## 能做的事：立即跑一次

- **计划任务**：点「立即跑一次」就是 `Start-ScheduledTask`——只认配置过前缀的任务、且不在 `\Microsoft\` 下的，其它一律拒绝（`not-prefixed` / `not-found`）
- **脚本**：按后缀挑解释器，输出重定向到 `<该脚本所在目录>\logs\<名字>-<时间>.log`
  - `.mjs/.js` → 当前 DSH 的 node（`ELECTRON_RUN_AS_NODE=1`），不写死路径
  - `.py` → `python`　`.ps1` → `powershell -ExecutionPolicy Bypass -File`　`.cmd/.bat` → `cmd /c`
  - 「看日志」按钮看最近一次输出的最后 200 行

脚本名只认文件名（不接受路径），解析后必须仍在脚本目录里。

## 刻意不做的

- **启停**：误点一下就会静默停掉守护任务，代价比便利大；需要时在命令行做（`Stop-ScheduledTask`），还能顺手记一笔为什么
- **删除**：同上。真要删，任务先 `Export-ScheduledTask > 名字.xml` 存一份，脚本先挪进 `archive\` 再删

## 不管什么

- DSH 自己的 `schedule_*` 定时任务和「鱼的心跳」——它们已经有工具，这里再管就是两套状态打架
- `\Microsoft\` 下的任何系统任务
- 进程管理

## 装

```bash
dsh plugin add dsh-task-panel-local
```

装上后进「设置 → 脚本与计划」，先填脚本目录——一行一个，脚本散在几个目录里就都写上（留空就只看计划任务）。

## 配置

面板上改完会写进 `~/.dsh/task-panel.config.json`（不用重载插件，下一次刷新就生效）：

```json
{ "taskPrefix": "Dsh", "scriptDirs": ["D:\\你的\\脚本目录", "C:\\另一个\\目录"] }
（老版本只认单目录的 `scriptDir`；现在两样都认，`scriptDirs` 优先）
```

优先级：插件自身 config（非空才用） → 这个 json → 空。空着的时候页面只显示一句「还没配脚本目录」，不报红。

## 开发

```bash
node --check index.js && node --check client.js
```

`client.js` 里注册的 id 必须等于包名，否则客户端整块不挂载。

MIT · 作者 鹿野
