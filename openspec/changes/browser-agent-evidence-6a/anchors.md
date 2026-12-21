# 验收锚点 — browser-agent-evidence-6a

> 无原型 change（无 `baseline/*.png`）；锚点来源为定稿方案条款（§4.1 / §4.2 / §5.1.2 / §5.3 / §6.1–6.3 / §7.1 / §8.2–8.3 / §9-3）、`docs/requirements/browser-agent-evidence-6a/input-package.md` 一手 `file:line` 观察与 `design.md` 决策 D1–D12。全部 `exact` / `state-machine`，无 `perceptual` 锚点。断言含具体 token（数字 / 引号串 / `#hex` / 状态迁移关键词）。R-1…R-8，31 条（exact / state-machine，无 perceptual），对应 `tasks.md` 任务组。

## R-1 浏览器只读提取桥（browser_extract）

host↔guest 请求-响应提取桥、selection / page 两模式、校验与 64KB 负载截断。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | browser_extract 支持 selection / page 两模式并校验 tabId/mode | 模式枚举含 selection 与 page 2 项；未知 mode 返回校验错误 1 条、读取页面数 = 0 | 策略 §6.2;决策 D1 |
| A-1.2 | exact | selection 返回选区文本 + rect + 标题 + URL | 返回键含 text / rect / title / url 4 项；rect 含 x / y / w / h 4 键 | 策略 §6.2;决策 D2 |
| A-1.3 | exact | page 返回 blocks + 质量评分 + gaps | blocks 数组长度 ≥1；quality ∈ [0,1]；iframe 命中时 gaps 字符串数组长度 ≥1 | 策略 §6.2/§9-3;决策 D2 |
| A-1.4 | exact | 桥负载 ≤ 64KB，超限截断并记 gap | 提取负载字节数 ≤ 65536；超限时 gaps 含 truncated 且截断标识数 ≥1 | 一手观察 browser_cmd.rs:435;决策 D1 |

## R-2 附加页签与 browser_tabs

默认仅当前页签可见；显式附加 ≤5；取消附加后工具不再返回；chips 区分当前 / 已附加。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 默认仅当前页签可见 | browser_tabs 返回数组长度 = 1（仅当前页签 tabId） | 策略 §6.2;决策 D3 |
| A-2.2 | exact | 显式附加 ≤5，第 6 个被拒 | 已附加 5 个时再加第 6 个 → 校验错误 1 条、已附加数保持 5 | 策略 §6.2;决策 D3 |
| A-2.3 | exact | 取消附加后工具不再返回 | 取消附加的 tabId 在 browser_tabs 结果中出现次数 = 0 | 策略 §6.2;决策 D3 |
| A-2.4 | exact | 上下文 chips 区分当前页签 / 已附加页签 | `[data-agent-chip="browser-tab"]` 数 = 1 + 已附加数；取消后残留 chip 数 = 0 | 策略 §5.1.2;决策 D3 |

## R-3 browser_read 工具与引用

工具面 14→16；`browser_read` 包装 `evidenceId` + `sourceRef`；`revision` 为内容 sha256；合法引用进入 `citations`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 工具面 14→16 且含 browser_tabs / browser_read | tool_schemas() 长度 = 16；含 2 个浏览器工具名；browser_read schema 中 path/url 字段数 = 0 | 策略 §7.1;决策 D4 |
| A-3.2 | exact | browser_read 结果包装 evidenceId + sourceRef | 结果含 evidenceId（ev- 前缀）与 sourceRef；sourceRef.kind = "web"；docKey 以 "web:" 开头 | 策略 §6.2/§5.3;决策 D5 |
| A-3.3 | exact | sourceRef.revision 为内容 sha256 | revision 形如 sha256:<64位hex>；同内容两次提取 diff = 0 | 策略 §5.3;决策 D5 |
| A-3.4 | exact | 合法引用进入 citations | 回答含 [[ev:ev-1]] 且 ev-1 在证据包时 citations 长度 = 1、文本含引用占位 | 策略 §7.1;决策 D4 |

## R-4 页面选区与证据卡

浏览器页选区保存入口；页面证据卡落 `user-state/evidence/<evidenceId>.json`；源联动与不写索引；Markdown 引用块与过滤。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 浏览器页选中文本出现存为证据卡入口 | 选区非空时 `[data-browser-evidence-save]` 可见数 = 1；清空选区后数 = 0 | 策略 §6.2;决策 D7 |
| A-4.2 | exact | 证据卡落 user-state/evidence/<evidenceId>.json 且字段齐全 | 文件存在；含 url / title / capturedAt / text / revision / extraction 6 字段；extraction = "selection" | 策略 §6.2/§4.2;决策 D5 |
| A-4.3 | exact | 源联动与不写索引 | sourceRef.sourceId 等于当前源 id（无源时 = "web"）；index/ 下新增文件数 = 0 | 策略 §6.2/§4.2;决策 D5 |
| A-4.4 | exact | Markdown 引用块与证据卡过滤 | 生成引用块含 > 引用行与 URL 1 条；按关键词过滤后命中卡片数 ≥1 | 策略 §6.2;决策 D7 |

## R-5 证据卡入证据包与网页引用定位

已存页面证据卡可在下次提问被引用；点击网页引用 chip 激活 / 打开对应浏览器页签；未知锚点降级。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 已存页面证据卡可在下次提问被引用 | 提交时证据包含已存卡 evidenceId ≥1；回答 citations 含该 id | 策略 §6.2/§7.1;决策 D5 |
| A-5.2 | exact | 点击网页引用 chip 激活/打开对应浏览器页签 | 页签激活数 = 1（URL 匹配）；向该页签的提取调用次数 ≥1 | 策略 §7.1;决策 D8 |
| A-5.3 | state-machine | 未知锚点降级 | 定位失败 → 打开/激活页签并显示提示 1 条，不静默失败；关闭后 DOM 无残留提示 | 策略 §7.1;决策 D8 |

## R-6 BrowserTask 记录 / 步骤日志 / 取消

使用浏览器工具时创建任务并落 `user-state/browser-tasks/<id>.json`；追加步骤；取消运行中任务；步骤上限与无自动重放。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 使用浏览器工具时创建任务并落 user-state/browser-tasks/<id>.json | 文件字段含 id / title / goal / status / steps / tabs / evidenceRefs / createdAt / updatedAt 9 项；status = "running" 或终态 | 策略 §6.2;决策 D6 |
| A-6.2 | exact | 每步浏览器工具调用追加一条步骤 | steps 长度 = 浏览器工具调用次数；单步 status ∈ {"ok","error"} 2 值 | 策略 §6.2;决策 D6 |
| A-6.3 | state-machine | 取消运行中任务 | 取消后 status 变为 "cancelled"；后续工具调用次数 = 0 | 策略 §6.2/§8.2;决策 D6 |
| A-6.4 | exact | 步骤上限与无自动重放 | 单任务 steps 长度 ≤ 20；面板重放动作按钮数 = 0；应用重启后任务文件数不变 | 策略 §6.1/§6.2;决策 D6 |

## R-7 网页↔本地对照与信任边界

网页 + 本地文档双来源引用；只读对照不改源文件；未授权 tabId 被拒；页面内容以不可信数据标注。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 网页 + 本地文档双来源引用 | citations 长度 ≥ 2，sourceRef.kind 集合含 "web" 与文档 kind 各 ≥1 | 策略 §6.2/§6.3;决策 D7 |
| A-7.2 | exact | 只读对照不改源文件 | 源文件字节变化数 = 0；browser_action 工具数 = 0 | 策略 §6.2/§8.2;决策 D9 |
| A-7.3 | exact | 未授权 tabId 被拒 | 读取未附加/未知 tabId → 错误 1 条；读取页面数 = 0 | 策略 §4.1;决策 D3 |
| A-7.4 | exact | 页面内容以不可信数据标注 | 证据 text 前缀含「不可信」；系统上下文含「不可信数据」字样 ≥1 次 | 策略 §4.1;决策 D9 |

## R-8 e2e / 状态覆盖 / 真机 / QG-6

浏览器 Agent e2e 四态；每个 ui 票状态覆盖 ≥4 态；QG-6 集成 checkpoint 次数；真机确认清单落档。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 浏览器 Agent e2e 四态 | 覆盖 打开 / 选区或正文提取 / 证据卡或引用 / 取消或关闭 4 态，缺失态数 = 0 | 策略 §8.3;决策 D10 |
| A-8.2 | exact | 每个 ui 票状态覆盖态数 | .artifacts/<票号>/state-coverage.json 中 states 长度 ≥ 4 | QG-5;决策 D10 |
| A-8.3 | exact | QG-6 集成 checkpoint 次数 | 9 票 ≥6 → checkpoint 次数 = 2（≤4 票合并后 1 次 + 4.1 完成时 1 次） | QG-6;决策 D10 |
| A-8.4 | exact | 真机确认清单落档 | .artifacts/browser-agent-evidence-6a/ 下清单文件数 ≥1 且非空 | 策略 §8.3;决策 D10 |
