# 验收锚点 — browser-agent-actions-6b

> 无原型 change（无 `baseline/*.png`）；锚点来源为定稿方案条款（§4.1 / §4.2 / §5.1.2 / §6.2 / §6.3 / §8.2 / §8.3）、`docs/requirements/browser-agent-actions-6b/input-package.md` 一手 `file:line` 观察与 `design.md` 决策 D1–D12。全部 `exact` / `state-machine`，无 `perceptual` 锚点。断言含具体 token（数字 / 引号串 / `#hex` / 状态迁移关键词）。R-1…R-8，34 条（exact / state-machine，无 perceptual），对应 `tasks.md` 任务组。

## R-1 浏览器动作工具与分级

新增 `browser_action`（16→17 工具），两类分级、参数与授权拒绝。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 工具面 16→17 且含 browser_action | tool_schemas() 长度 = 17；含 browser_action；schema 中 path 字段数 = 0；低风险枚举含 navigate / open / back / forward / reload / find / scroll 7 项，确认档含 click / type / download 3 项 | 策略 §6.2/§7.1;决策 D1 |
| A-1.2 | exact | 拒绝 path 与非 http(s) url | 传 path 或 `file:///etc/passwd` / `javascript:alert(1)` / `data:text/html` 均返回校验错误 1 条且动作执行次数 = 0 | 策略 §4.1/§6.2;决策 D1/D8 |
| A-1.3 | exact | 未授权 tabId 被拒且零调用 | 未附加或未知 tabId 返回结构化错误 1 条、动作调用次数 = 0 | 策略 §4.1;决策 D8 |
| A-1.4 | exact | 低风险动作直达真实命令 | navigate 调 browser_navigate 1 次；open 触发新浏览器页签 1 个；scroll 传入 amount=99999 时钳制 ≤2000 | 策略 §6.2;决策 D1/D2 |

## R-2 低风险动作与任务步骤

低风险动作免确认；任务面板显示进度与目标 URL。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 低风险动作任务步骤含 action 与 url | 步骤 tool = "browser_action" 且 action 与 url 非空；status ∈ ok / error | 策略 §6.2;决策 D7|
| A-2.2 | exact | 导航类动作映射到既有命令 | back / forward / reload / find 各调 browser_back / browser_forward / browser_reload / browser_find 1 次 | 策略 §6.2;决策 D1 |
| A-2.3 | state-machine | 低风险动作不应入待确认队列 | 低风险动作执行后待确认动作文件新增数 = 0 | 策略 §6.2;决策 D1 |

## R-3 待确认动作队列

高副作用动作只生成 pending 记录；confirm / reject 状态迁移；重复决策被拒。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 高副作用动作进入待确认且零执行 | click 首次调用落 user-state/browser-actions/<id>.json 且 status 严格等于 "pending"、12 键齐全；工具结果 confirmation_required 且含 confirmationId；执行次数 = 0 | 策略 §6.2;决策 D3 |
| A-3.2 | state-machine | pending → confirmed | confirm 后 status 变为 "confirmed"、decidedAt 非空、执行次数 = 1 | 策略 §6.2;决策 D3 |
| A-3.3 | state-machine | pending → rejected | reject 后 status 变为 "rejected"、执行次数 = 0、卡片节点数 = 0 | 策略 §6.2;决策 D3/D4 |
| A-3.4 | exact | 重复 confirm / reject 被拒 | 已决动作再次 confirm 或 reject 返回校验错误 1 条且执行次数不增 | 策略 §6.2;决策 D3 |
| A-3.5 | exact | 待确认记录 12 键齐全 | 记录含 id / turnId / action / tabId / pageUrl / selector / targetText / targetUrl / payloadSummary / status / createdAt / updatedAt 共 12 键 | 策略 §6.2;决策 D3 |

## R-4 确认卡与 Esc 顺序

确认卡字段齐全、确认 / 拒绝动作、Esc 先关确认卡。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 确认卡展示目标字段 | 待确认动作存在时 `[data-browser-confirm-card]` 数 = 1；`[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]` 节点各 ≥1 | 策略 §6.2;决策 D4 |
| A-4.2 | exact | 数据外发摘要文案 | type 的 payloadSummary 含 "输入" 与字数（N 字）；click 的 payloadSummary 含 "targetUrl" 与目标文本；download 的 payloadSummary 含文件名与 URL（2 项） | 策略 §6.2;决策 D4 |
| A-4.3 | state-machine | 确认后卡片移除 | 点击 `[data-browser-confirm-ok]` 后 `[data-browser-confirm-card]` 节点数变为 0 且确认调用次数 = 1 | 策略 §6.2;决策 D4 |
| A-4.4 | state-machine | 拒绝或 Esc 零执行且无残留 | 点击 `[data-browser-confirm-cancel]` 或按 Esc 后卡片节点数变为 0、拒绝调用次数 = 1、执行次数 = 0、残留节点数 = 0；⌘K 浮层节点数 ≥1 不被同时关闭 | 策略 §5.1.2/§6.2;决策 D4 |

## R-5 click / type 动作桥

probe 摘要、确认后 click / type 真实执行、5 秒超时零执行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | probe 返回 4 键摘要 | probe 结果含 targetText / targetUrl / fieldType / pageUrl 4 键且 targetText 长度 ≤80 | 策略 §6.2;决策 D2 |
| A-5.2 | exact | 确认 click 执行 1 次 | 确认后目标元素点击调用次数 = 1；目标不存在时返回结构化错误 1 条且点击次数 = 0、不落 pending | 策略 §6.2;决策 D2/D3 |
| A-5.3 | exact | 确认 type 写入并派发事件 | 元素 value 写入文本 1 次且 input / change 事件各派发 1 次 | 策略 §6.2;决策 D2 |
| A-5.4 | exact | 动作桥 5 秒超时 | 5 秒无回传返回结构化错误 1 条、执行次数 = 0；审计 status = "timeout" | 策略 §8.2;决策 D2/D9 |

## R-6 下载目的地与 inbox staging

确认卡目的地选择、默认下载目录、inbox staging、不写 source root、文件名安全。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 默认目的地 downloads | 不传 destination 时返回 path 位于系统下载目录（回退临时目录）且 `[data-browser-confirm-destination]` 默认选中值严格等于 "downloads" | 策略 §6.2;决策 D5 |
| A-6.2 | exact | inbox 落独立 staging | destination = "inbox" 时返回 path 前缀严格等于 `<app_config_dir>/inbox/`；不在任何 source root 内 | 策略 §6.2;决策 D5 |
| A-6.3 | exact | 非法目的地被拒 | destination = "source-root" 或其他非法值返回校验错误 1 条、落盘文件数 = 0 | 策略 §6.2;决策 D5 |
| A-6.4 | exact | 文件名净化与索引隔离 | URL 末段 `..%2F..%2Fevil.xlsx` 净化后不含 "/" 与 ".."；重名自增 name (1).ext 不覆盖；sources.json 字节变化数 = 0、index/ 新增文件数 = 0 | 策略 §6.2/§4.2;决策 D5 |

## R-7 下载通知与 BrowserTask 暂停继续

office 三格式下载通知带「用标月打开」；任务暂停 / 继续与终态拒绝。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | office 三格式下载通知带用标月打开 | `browser://download` 成功且扩展名 ∈ {docx, xlsx, pptx} 时 `[data-app-notice-action]` 数 = 1、文本「用标月打开」，点击后文件打开次数 = 1 | 策略 §6.2;决策 D6 |
| A-7.2 | exact | 其它扩展名 / 失败无按钮 | `.zip` 成功事件与失败事件下 `[data-app-notice-action]` 节点数 = 0 | 策略 §6.2;决策 D6 |
| A-7.3 | state-machine | 暂停与继续状态迁移 | browser_task_pause 使 running 变为 "paused" 并触发 agent_cancel（后续工具调用次数 = 0）；browser_task_resume 使 paused 变为 "running" | 策略 §6.2/§6.1;决策 D7 |
| A-7.4 | exact | 终态不可恢复且无重放 | done / failed / cancelled 调 browser_task_resume 返回校验错误 1 条且状态不变；面板重放按钮数 = 0 | 策略 §6.1/§8.2;决策 D7 |

## R-8 审计、安全边界与验收

动作审计 append-only；安全边界；系统上下文；四态 e2e、状态覆盖、真机清单与 QG-6。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 每条动作决策追加一行审计 | `user-state/browser-actions/audit.jsonl` 每决策 1 行、含 ts / action / tier / decision / status 5 键；首行字节不变（append-only） | 策略 §8.2;决策 D9 |
| A-8.2 | exact | decision 五值枚举 | decision 枚举严格等于 executed / confirmation_required / confirmed / rejected / denied 5 值；拒绝参数 / 未授权记 denied | 策略 §8.2;决策 D9/D8 |
| A-8.3 | exact | 无 cookie / keyring / 专用写动作 | 工具清单中 cookie / keyring / upload / submit / purchase / delete 动作名匹配数 = 0；browser_action schema 中 path 属性数 = 0 | 策略 §4.1/§6.2;决策 D8 |
| A-8.4 | exact | 系统上下文声明信任与确认边界 | 系统上下文含「不可信数据」≥1 次、含「确认」≥1 次、含「CAPTCHA」≥1 次、含「cookie」≥1 次 | 策略 §4.1/§6.2;决策 D8 |
| A-8.5 | exact | 四态 e2e 与状态覆盖与真机清单 | `e2e/tauri/browser-agent-actions.spec.ts` 四态缺失态数 = 0；每张 ui 票 `.artifacts/<票号>/state-coverage.json` 状态数 ≥4；真机确认清单文件数 ≥1 且非空 | 策略 §8.3;决策 D10 |
| A-8.6 | exact | QG-6 集成 checkpoint 次数 | 集成 checkpoint 记录次数 ≥2（≤4 票合并后 1 次 + 4.1 完成时 1 次） | 策略 §8.3;决策 D10 |
