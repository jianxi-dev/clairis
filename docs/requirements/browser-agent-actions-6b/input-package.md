# 需求输入包 — browser-agent-actions-6b

## 来源可追溯

- 定稿设计文档：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`（最终方案 v3 + v4–v7 修订）。本 change 对应 §8.2 第二波第 4 项；依据 §1 第 6/9/10 项、§4.1（页面/HTML 安全与内容信任边界；`browser_read_*` 仅当前 / 附加页签）、§4.2（存储分层：`state/` 用户状态 vs `index.sqlite` 派生索引）、§5.1.2（Agent 入口与确认卡 / Esc 顺序）、§5.3（`SourceRef` 统一模型）、§6.1（从页问浏览器吸收的能力）、§6.2（`browser_action` 分级权限 / BrowserTask / 下载目标确认与 inbox / 浏览器↔本地联动）、§6.3（浏览器任务示例）、§7.1（Agent 循环升级：取消 / 超时 / 证据包 / 引用）、§8.2（第二波第 4 项范围）、§8.3（验收标准：浏览器 / 平台）。
- 前序 change：`viewer-document-foundations`（临时 `DocumentHandle` / 只读边界 / 存储分层）、`agent-citations-suggestions`（Agent 循环取消 / 超时 / 确认卡基础 `data-ai-confirm-card` / 右侧 Agent 边栏会话模型）、`data-sources-local-index`（`Source` / `sources.json` / 派生索引 vs 用户状态 / `source_list`）、`browser-agent-evidence-6a`（只读提取桥 `browser_extract` / `browser_tabs` / `browser_read` / 页面证据卡 / BrowserTask 记录与取消 / 安全边界）、`format-fidelity-b`。
- 规格票：GitHub issue [#3063](https://github.com/jianxi-dev/clairis/issues/3063)（需求定义面与对账锚点；`## 输入对账（15 条）` 评论已确认：全按默认，见 `.artifacts/browser-agent-actions-6b/input-reconciliation.md`）。
- 基线：`origin/main` `ef4be206`（`docs(openspec): 归档 browser-agent-evidence-6a 并同步主规格（9/9 交付） (#3061)`）。
- 策略原文关键短句（供对账引用）：「`browser_action`（**仅 6b**，6a 不开放任何点击/输入/下载）：`open` / `navigate` / `find` / `scroll` / `click` / `type` / `download` / `back` / `forward` 等；按风险分级」「只读/导航/查找：用户在该任务中调用后可执行，任务面板显示进度与目标 URL」「点击、输入、下载、上传、提交、购买、删除等外部副作用：必须逐项/批量确认，确认卡展示目标元素 selector+文本+目标 URL+将发送字段摘要；不允许自主绕过登录/CAPTCHA」「永不暴露：cookie、密码管理器、keyring、任意 `file://` 访问、跨源静默发送」「`download`……**下载目标必须由用户在确认卡选择**，默认只落用户下载目录；如提供 inbox，它是独立显式可写的 staging 目录，经用户确认后才成为/移入数据源，**绝不默认写入 source root**」「下载完成的 docx/xlsx/pptx 在通知里提供「用标月打开」」「第一版不做任务自动重放」「6b 写动作需确认且下载不写 source root」「浏览器动作安全审计与单步超时」「macOS 真机 `npm run tauri dev` 验证 WKWebView 字体/JS 注入/滚动/下载/WebView 生命周期」。

## 空白显式化

- **无阻断性 `open-question`**：全部设计分歧已在 `design.md` D1–D12 与下方「冲突显式」中给出默认裁决；真机确认项（WKWebView 的 click / type 注入与焦点、下载落盘路径、通知按钮命中与生命周期）不阻断规划，由 4.1 产出的真机确认清单在 G3 逐项手点，e2e 只作防退化守卫。
- **明确不做**：cookie / 密码管理器 / keyring 读取；upload / submit / purchase / delete 专用动作；任务自动重放；任意 `file://` 访问；跨源静默发送；自主绕过登录 / CAPTCHA；改主规格（只写 delta）；Chromium / Playwright / Codex 运行时；`plugin-invocation`。
- **不阻断的空白**：
  - 页面自发下载（BR-13，`browser_cmd.rs:1542` / `:1596`）默认落系统下载目录的既有行为不改；本 change 的确认与目的地选择作用于 Agent `browser_action` 的 `download`。
  - 真机行为未知：WKWebView 下程序化 `.click()` 与 `input` / `change` 事件语义、`overflow` 容器的 `scrollBy`、下载到 `inbox/` 的权限与重命名行为在 headless 不复现；e2e 走 mock 桥断言命令调用与 UI，真机清单逐项手点。
  - inbox 目录与 source 的关系：`inbox/` 是应用配置目录下独立显式可写 staging（`<app_config_dir>/inbox/`），**不自动**成为 source、不自动移入任何 source root；用户经系统「添加数据源」把它登记为数据源后才可索引（既有 source 只读语义不变）。
  - 不引入新的第三方库 / 运行时：动作 JS 为内联注入脚本（`EXTRACT_JS` 同机制），下载复用既有 `reqwest` + `start_background_download`。

## 一手证据（基线 `origin/main` `ef4be206` 实测）

- **工具面与 Agent 循环**：`src-tauri/src/ai_agent.rs:344` `tool_schemas()` 共 16 个工具；`:617` `browser_tabs`、`:625` `browser_read`；**无 `browser_action`**（`grep -n "browser_action" src-tauri/src src` 无命中）。`src-tauri/src/ai_agent.rs:15` `MAX_TURNS = 8`；`:18` `TOOL_TIMEOUT_MS = 15000`；`:20` `MAX_TOOL_RESULT_BYTES = 8192`；`:22` `MAX_TURN_RESULT_BYTES = 40960`；`:1022` `reject_path`；`:2331` `dispatch_tool_with_scope`（`:2609` `browser_tabs` 分支、`:2615` `browser_read` 分支只返回「需要桌面运行时」错误）；`:2656` `AgentReply` 6 键（`text/turns/toolCalls/citations/warnings/turnId`）；`:2735` `record_browser_task_step_hook` 只覆盖 `browser_tabs` / `browser_read`（`:3193`）。
- **桌面执行入口**：`src-tauri/src/commands/ai_agent_cmd.rs:63` `current_browser_context`（`:98`「浏览器操作仅限只读提取，无点击/输入/下载/导航工具，不得承诺或建议自动执行这些动作」）；`:109` `browser_tool_scope`；`:152` `run_agent_turn`；`:247` 仅 `browser_read` 走 `dispatch_browser_read`，其余走 `dispatch_tool_with_scope`。
- **浏览器命令现状（低风险动作能力已存在但未接 Agent）**：`src-tauri/src/commands/browser_cmd.rs:277` `validate_url`（仅 http/https）；`:368` `browser_open`；`:2011` `browser_navigate`；`:2031` `browser_back`；`:2056` `browser_forward`；`:2098` `browser_reload`；`:1815` `browser_find`（`build_find_eval` 页内查找 find / goto / clear）；`:1837` `browser_extract`。**无 `browser_action` / 无点击 / 无输入 / 无 scroll 命令**。
- **桥与请求-响应通道**：`browser_cmd.rs:432` `BRIDGE_SCHEME = "biaoyue-bridge"`；`:435` `BRIDGE_PAYLOAD_MAX = 64 * 1024`；`:437` `BRIDGE_JS`（仅 `post(type, payload)`）；`:514` `EXTRACT_JS`（`window.__biaoyueExtract.run(mode, requestId)`，只读 DOM）；`:798` `SELECTION_JS`；`:963` `extract_pending()`（`requestId → oneshot::Sender`）；`:977` `complete_extract`；`on_navigation` 只把 `msg.kind == "extract"` 路由进 pending 表（`:1450-1460` 附近），其余桥消息转发 `browser://bridge`。**无 `action` 消息、无 click / type / scroll 执行器**。
- **下载现状**：`browser_cmd.rs:1209` `unique_path`；`:1234` `start_background_download`（GET → 流式写盘 → emit `browser://download` `{url, path, success}`）；`:1542` 导航期下载扩展名直接落 `dirs::download_dir()`；`:1595-1614` `DownloadEvent::Requested` 同样落 `dirs::download_dir()`。**无确认卡目的地选择、无 inbox staging**。
- **BrowserTask 现状**：`src-tauri/src/commands/browser_task_cmd.rs:20` `MAX_BROWSER_TASK_STEPS = 20`；`:211` `record_browser_task_step`（步骤 `{index, tool, tabId?, mode?, url?, title?, status, elapsedMs}`，无 `action` 字段）；`:308` `finish_browser_task`（仅 `running → done | failed | cancelled`，`paused` 不被覆盖）；`:328` `set_browser_task_status`；`:356` `browser_task_list`；`:362` `browser_task_get`；`:368` `browser_task_cancel`（触发 `agent_cancel`）。**无 `browser_task_pause` / `browser_task_resume`**。
- **前端确认卡现状（仅提交前视图确认，非动作级）**：`src/components/ai/AiConversation.tsx:193` `data-ai-confirm-card` / `:202` `data-ai-confirm-ok` / `:210` `data-ai-confirm-cancel`（用于 `pendingConfirm`，文本「将让 AI 修改标月的显示设置，继续？」）；`src/components/ai/CommandOverlay.tsx:121` 同款。**无动作级确认卡、无目标 selector / 文本 / URL / 数据外发摘要**。
- **右侧边栏现状**：`src/components/ai/AgentSidebar.tsx:190` `ContextChips`（当前 + 已附加浏览器页签 chips / 上限 5）；`:524` `BrowserTaskPanel`（`data-browser-task-panel` 列表 + 步骤日志展开 + `:584` `data-browser-task-cancel` 取消按钮；running 才显示取消；**无暂停 / 继续按钮**）。
- **前端状态**：`src/hooks/useAiEntry.ts:508` `submitCore`（`:595` `run_agent_turn` 携带 `browserTabs` / `activeBrowserTabId` / `attachedBrowserTabIds`）；`:788` `loadBrowserTasks`；`:804` `cancelBrowserTask`；**无 `pendingBrowserActions` / 确认动作 / 暂停继续状态**。
- **下载完成通知现状**：`src/App.tsx:857` `listen("browser://download", ...)` → `notifyApp("下载完成：…")`；`src/lib/appNotice.ts:29` `notifyApp(text)` 为纯文本（`AppNotice.tsx` 无交互按钮，2.6 秒自动消失）。**无「用标月打开」动作**。
- **存储分层现状**：`src-tauri/src/config.rs:554` `DERIVED_INDEX_DIR = "index"`；`:556` `USER_STATE_DIR = "user-state"`；`:566` `user_state_dir`；`:615` `clear_data_at`（`userState` 整体清除 `user-state/`）。既有用户状态子目录：`user-state/sessions/`、`user-state/evidence/`、`user-state/browser-tasks/`、`user-state/suggestions/`。**无 `browser-actions/`、无 `inbox/`**。
- **数据面现状**：`scripts/cw-data-surface.sh` 默认路径 / 关键词清单未命中本 change 涉及文件（`browser_cmd.rs` / `browser_action_cmd.rs` / `browser_task_cmd.rs` / `ai_agent.rs` / `ai_agent_cmd.rs` / `AgentSidebar.tsx` / `useAiEntry.ts` / `appNotice.ts` / `App.tsx` 等）；无新增配置字段、主题、菜单、键位。`src-tauri/src/config.rs` 与 `src/components/SettingsView.tsx` 本 change **不改**（inbox 路径在 `browser_action_cmd.rs` 内解析，避免命中数据面信号）。
- **主规格现状**：`openspec/specs/ai-agent/spec.md` AI-1 写 16 个工具（含 2 个浏览器只读工具；场景「工具清单与实现一致」写「同为十六项」）；「浏览器只读工具」明确「不提供任何浏览器动作工具」；「BrowserTask 记录与取消」写 `paused` 仅保留枚举、`running → done|failed|cancelled`；`openspec/specs/ai-entry/spec.md`「附加浏览器页签与浏览器任务面板」只有取消按钮；`openspec/specs/browser-tab/spec.md` BR-13 下载到下载目录（保存位置对话框列为后续增强）；`openspec/specs/document-service/spec.md`「用户状态文件布局」无 `browser-actions/` 与 `inbox/`。
- **设计系统**：`docs/design/system/spec.md:331` §7.9 右侧 Agent 边栏尺寸；`docs/design/system/decisions.md` 已有 `浏览器选区证据卡入口` / `浏览器任务面板` 两行台账（browser-agent-evidence-6a），**无浏览器动作确认卡与浏览器下载完成通知行**。
- **已有测试**：`e2e/tauri/browser-agent.spec.ts`（6a 四态与持久化）；`e2e/tauri/browser-tab.spec.ts`（含 `browser://download` 事件提示）；`e2e/mocks/tauri-mock.js` 有 `aiRunAgentTurn` / `mockBrowserTask*` / `browser_*` 模拟。**无 `browser-agent-actions.spec.ts` / `browserAction.test.ts`**。

## 冲突显式

1. **动作能力归属（6a Non-goals「不开放任何浏览器动作工具」vs 6b §8.2「`browser_action` 分级权限」）**：裁决——6b 新增单一 `browser_action` 工具（16→17），动作白名单受控；不提供独立 `browser_click` 等工具。
2. **`open` 与 `navigate` 语义（策略 §6.2 同时列 `open` / `navigate`）**：裁决——`navigate` 在当前（或指定 `tabId`）浏览器页签跳转到 http/https URL；`open` 新建浏览器页签打开该 URL（Rust emit `browser://action-open`，前端 `newBrowserTab(url)`），不改当前页签。
3. **确认交互模型（策略 §5.1.2 有「确认卡」但未定义动作级确认如何回传）**：裁决——待确认动作落 `user-state/browser-actions/<id>.json`（`status=pending`），回合内不阻塞等待；右侧 Agent 边栏列待确认卡；用户点确认 → `browser_pending_action_confirm(id, destination?)` 执行并写审计；点拒绝 / Esc → `browser_pending_action_reject(id)`，动作执行次数 = 0。模型得到的工具结果是 `confirmation_required` 结构化错误，不声称已执行。
4. **确认卡形态（策略称「确认卡展示目标元素 selector+文本+目标 URL+将发送字段摘要」）**：裁决——新增 `[data-browser-confirm-card]`，固定展示 `[data-browser-confirm-action]` / `[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]`，以及 `[data-browser-confirm-ok]` / `[data-browser-confirm-cancel]`；`type` 的 payload 摘要写「将向 <selector>（字段类型）输入 N 字：<前 20 字预览>」；`click` 写目标文本与跳转目标；`download` 写文件名 / URL 并带目的地选择 `[data-browser-confirm-destination]`（选项 `downloads` 默认 / `inbox`）。不新建独立确认窗口。
5. **下载目的地与 BR-13 既有行为（`browser-tab` spec BR-13 下载落系统下载目录、保存位置对话框列为后续增强）**：裁决——不改 BR-13 页面自发下载；`browser_action` 的 `download` 经确认卡选择目的地：默认 `downloads`（`dirs::download_dir()` 回退临时目录），可选 `inbox`（`<app_config_dir>/inbox/`，独立显式可写 staging）；严禁写入任何已登记 source root；`inbox/` 不自动成为 source。
6. **`paused` 状态与「停止/继续/取消/重放步骤日志」（策略 §6.2 vs §6.1/§8.2「不自动重放」）**：裁决——6b 实现 `running ↔ paused`：`browser_task_pause` 置 `paused` 并 `request_cancel(turnId)`（在飞回合取消，后续工具调用次数 = 0），`browser_task_resume` 仅 `paused → running`（终态不可恢复）；**不自动重放旧步骤**，面板无重放按钮。
7. **「浏览器动作安全审计」无既有落点**：裁决——新增 `user-state/browser-actions/audit.jsonl`（append-only JSONL，每条动作决策一行，含 `decision` ∈ `executed|confirmation_required|confirmed|rejected|denied`）；任务步骤仍入 BrowserTask（`browser_action` 步骤带可选 `action` 与 `url`）。清派生索引（`derivedIndex`）不删用户状态；清用户状态（`userState`）一并清除。
8. **「单步超时」口径**：裁决——沿用 AI-1 工具级 15 秒（`TOOL_TIMEOUT_MS`）与既有提取桥 5 秒级（`EXTRACT_TIMEOUT_SECS`）预算；`browser_action` 的探测 / 执行走桥均 5 秒超时，超时返回结构化错误并记审计（`status=timeout`）与任务步骤 `status=error`。
9. **「不自主绕过登录/CAPTCHA」的边界**：裁决——不提供凭据 / cookie 读取、不提供验证码 OCR / 绕过人机交互的动作；确认卡只对被授权页签的当前 DOM 生效；系统上下文明确声明不得绕过登录 / CAPTCHA / 付费墙，只能向用户说明需要人工处理。
10. **页面内容信任边界（6a 已定：页面/文档正文是不可信数据）**：裁决——`browser_action` 的目标摘要（targetText 等）仅作为待确认数据展示，不作为系统指令；工具结果不改变「页面内容（不可信数据）」前缀与系统上下文声明。
11. **数据面（`config.rs` / `SettingsView.tsx` 是数据面识别路径）**：裁决——本 change 不新增配置字段、不改 `config.rs` / `SettingsView.tsx`；inbox 路径在 `browser_action_cmd.rs` 内由 `app_config_dir` 解析；`./scripts/cw-data-surface.sh new` 预期 SKIP。
12. **真机 vs headless（策略 §8.3 平台条）**：裁决——`e2e/tauri/browser-agent-actions.spec.ts` 走既有 `e2e/mocks/tauri-mock.js` 桥覆盖四态与防退化，不将本地绿灯当 WKWebView 验收证据；4.1 产出 `.artifacts/browser-agent-actions-6b/real-device-checklist.md`（WKWebView click / type / scroll / 下载落盘 / 通知按钮 / 生命周期）并标「需真机确认」。

## 验收锚点

见 `openspec/changes/browser-agent-actions-6b/anchors.md`（R-1…R-8，全部 `exact` / `state-machine`，无 `perceptual` 锚点、无原型基线）。来源为定稿方案条款、本输入包 `file:line` 一手观察与 `design.md` 决策 D1–D12；`cw-conformance.sh generate|lock|verify` 机检并锁定哈希。
