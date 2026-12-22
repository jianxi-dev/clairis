# design — browser-agent-actions-6b

spec issue: #3063（[链接](https://github.com/jianxi-dev/clairis/issues/3063)；`## 输入对账（15 条）` 已确认：全按默认）。输入：定稿方案 §1 第 6/9/10 项 / §4.1 / §4.2 / §5.1.2 / §5.3 / §6.1–6.3 / §7.1 / §8.2 第二波第 4 项 / §8.3（`docs/design/explorations/format-viewers-and-document-agent-strategy.md`，最终 v7）；`docs/requirements/browser-agent-actions-6b/{requirements,input-package}.md`（一手 `file:line` 证据）。

## Context / 现状

第一波 3 个 change 与第二波 `data-sources-local-index`、`format-fidelity-b`、`browser-agent-evidence-6a` 已归档；6a 只落只读证据层。一手证据（基线 `origin/main` `ef4be206`）：

- **工具面与 Agent 循环**：`ai_agent.rs:344` `tool_schemas()` 16 个工具（`:617` `browser_tabs`、`:625` `browser_read`，无 `browser_action`）；`:15` `MAX_TURNS = 8`、`:18` `TOOL_TIMEOUT_MS = 15000`、`:20` `MAX_TOOL_RESULT_BYTES = 8192`、`:22` `MAX_TURN_RESULT_BYTES = 40960`；`:1022` `reject_path`；`:2331` `dispatch_tool_with_scope`（`:2609` / `:2615` 只有 browser_tabs / browser_read 分支）；`:2656` `AgentReply` 6 键；`:2735` `record_browser_task_step_hook` 仅覆盖 `browser_tabs` / `browser_read`（`:3193`）。
- **桌面入口**：`commands/ai_agent_cmd.rs:63` `current_browser_context`（`:98`「浏览器操作仅限只读提取，无点击/输入/下载/导航工具」）；`:109` `browser_tool_scope`；`:152` `run_agent_turn`；`:247` 仅 `browser_read` 走 `dispatch_browser_read`。
- **浏览器命令（低风险动作能力已在，未接 Agent）**：`commands/browser_cmd.rs:277` `validate_url`（仅 http/https）；`:368` `browser_open`；`:2011` `browser_navigate`；`:2031` `browser_back`；`:2056` `browser_forward`；`:2098` `browser_reload`；`:1815` `browser_find`；`:1837` `browser_extract`。无 `browser_action` / click / type / scroll。
- **桥与请求-响应**：`browser_cmd.rs:432` `BRIDGE_SCHEME`；`:435` `BRIDGE_PAYLOAD_MAX`；`:437` `BRIDGE_JS`（仅 `post`）；`:514` `EXTRACT_JS`（`window.__biaoyueExtract.run(mode, requestId)` 只读 DOM）；`:798` `SELECTION_JS`；`:963` `extract_pending()`；`:977` `complete_extract`；`on_navigation` 只把 `msg.kind == "extract"` 路由进 pending 表。
- **下载**：`browser_cmd.rs:1209` `unique_path`；`:1234` `start_background_download`（GET → 流式写盘 → emit `browser://download`）；`:1542` 导航期下载扩展名直接落 `dirs::download_dir()`；`:1595-1614` `DownloadEvent::Requested` 同。无确认、无目的地选择、无 inbox。
- **BrowserTask**：`commands/browser_task_cmd.rs:20` `MAX_BROWSER_TASK_STEPS = 20`；`:211` `record_browser_task_step`（步骤无 `action` 字段）；`:308` `finish_browser_task`（仅 `running → terminal`）；`:328` `set_browser_task_status`；`:356` / `:362` list / get；`:368` `browser_task_cancel`。无 pause / resume。
- **前端确认卡（仅提交前视图确认）**：`AiConversation.tsx:193` `data-ai-confirm-card`、`:202` `data-ai-confirm-ok`、`:210` `data-ai-confirm-cancel`；`CommandOverlay.tsx:121` 同款。
- **右侧边栏**：`AgentSidebar.tsx:190` `ContextChips`（当前 + 已附加浏览器页签）；`:524` `BrowserTaskPanel`（`:532` / `:543` `data-browser-task-panel`、`:584` `data-browser-task-cancel`；无暂停 / 继续）。
- **前端状态**：`useAiEntry.ts:508` `submitCore`；`:788` `loadBrowserTasks`；`:804` `cancelBrowserTask`；无 pending actions。
- **下载通知**：`App.tsx:857` `listen("browser://download")` → `notifyApp`；`appNotice.ts:29` 纯文本；`AppNotice.tsx` 无交互按钮（2.6 秒自动消失）。
- **存储分层**：配置模块的 `DERIVED_INDEX_DIR = "index"`（行 554）、`USER_STATE_DIR = "user-state"`（行 556）、`user_state_dir`（行 566）与 `clear_data_at`（行 615）。无 `browser-actions/`、无 `inbox/`。
- **主规格**：`openspec/specs/ai-agent/spec.md` AI-1 16 工具；「浏览器只读工具」写无动作工具；「BrowserTask 记录与取消」写 `paused` 仅枚举；`ai-entry` 面板只有取消；`browser-tab` BR-13 下载到下载目录（保存位置对话框列为后续增强）；`document-service` 用户状态布局无 `browser-actions/`。
- **设计系统**：`docs/design/system/spec.md:331` §7.9 右侧 Agent 边栏尺寸；`decisions.md` 已有 `浏览器选区证据卡入口` / `浏览器任务面板` 两行（6a），无 `浏览器动作确认卡` / `浏览器下载完成通知`。

## 决策

### D1 动作工具与分级

工具面 16→17：新增单一 `browser_action({action, tabId?, ...})`，不新增独立 `browser_click` / `browser_type` 等工具。风险分档：

- **低风险（免确认，直接执行）**：`navigate`（`url` http/https）、`open`（`url`，新浏览器页签打开）、`back`、`forward`、`reload`、`find`（`query`）、`scroll`（`direction ∈ up|down|top|bottom`，`amount` 钳制 ≤2000）。执行入口复用既有 `browser_navigate` / `browser_back` / `browser_forward` / `browser_reload` / `browser_find` 与动作桥 `scroll`；`open` 经 `browser://action-open` 事件让前端 `newBrowserTab(url)`。
- **高副作用（必须确认后执行）**：`click`（`selector`）、`type`（`selector` + `text`）、`download`（`url` http/https）。
- 参数校验：`path` 字段一律拒绝；`url` 仅 http/https（`file://` / `javascript:` / `data:` 拒绝，走 `validate_url`）；`tabId` 只允许当前或已附加页签；未知动作 / 缺参返回结构化校验错误且动作执行次数 = 0。

### D2 动作桥（probe / click / type / scroll / find）

在既有注入桥上补 `ACTION_JS`（与 `EXTRACT_JS` 同类内联脚本）：暴露 `window.__biaoyueAction.run(op, requestId, payload)`，经 `window.__biaoyueBridge.post('action', {requestId, ok, ...})` 回传；`on_navigation` 把 `msg.kind == "action"` 经 requestId 路由进既有 pending 表（`complete_extract` 复用或同构 `complete_action`）；超时 5 秒（`ACTION_TIMEOUT_SECS = 5`，与 `EXTRACT_TIMEOUT_SECS` 对齐）。

- `probe`：按 `selector` 查目标，返回 `{found, targetText(≤80), targetUrl(href 或当前页 URL), fieldType(input/textarea/contenteditable/tag/`none`), pageUrl}`；目标不存在 / selector 非法返回 `ok:false`（不落待确认）。
- `click`：`el.click()`；返回 `{ok, clicked:true}`。
- `type`：`el.focus()`，`input` / `textarea` 写 `value`，`contenteditable` 写 `textContent`，并派发 `input` 与 `change` 事件；返回 `{ok, written:字符数}`。
- `scroll`：`up` / `down` 用 `window.scrollBy(0, ±amount)`（默认 600，钳制 ≤2000）；`top` / `bottom` 用 `window.scrollTo`。
- `find`：调用既有 `window.__biaoyueFind.run('find', query)`（复用 BR-14）。

命令：`browser_action_probe(tab_id, selector)`、`browser_action_exec(tab_id, action, selector?, text?, direction?, amount?, query?)` 放 `browser_cmd.rs`（或 `browser_action_cmd.rs` 内调用 `browser_cmd` 的 pending 基础设施），在 `lib.rs` 注册。既有 `browser_extract` 与 `extract` 消息不改。

### D3 待确认动作队列

高副作用动作在工具执行时不直接执行：`dispatch_browser_action` 先经 `probe` 取目标摘要（`click` / `type`），生成待确认记录并落 `user-state/browser-actions/<id>.json`（`id = ba-<n>`，进程内自增，合法 slug），返回 `{ok:false, error:{kind:"confirmation_required", confirmationId, action, summary}}` 结构化结果。记录字段（camelCase，12 键）：

```json
{
  "id": "ba-1",
  "turnId": "…",
  "action": "click",
  "tabId": "t1",
  "pageUrl": "https://example.com/page",
  "selector": "#buy",
  "targetText": "立即购买",
  "targetUrl": "https://example.com/checkout",
  "payloadSummary": "点击目标「立即购买」（#buy）→ https://example.com/checkout",
  "fields": [{ "selector": "#buy", "fieldType": "a", "summary": "…" }],
  "status": "pending",
  "createdAt": "…",
  "updatedAt": "…",
  "decidedAt": null,
  "result": null
}
```

（`fields` / `url` / `suggestedName` / `decidedAt` / `result` 可选；`download` 的 `targetUrl = url`、`payloadSummary` 含文件名与 URL。）状态迁移 `pending → confirmed | rejected | failed`；已决动作再次 confirm / reject 返回校验错误 1 条且执行次数不增。命令（`browser_action_cmd.rs`，`lib.rs` 注册）：

- `browser_pending_action_list()`：待确认（`pending`）按 `createdAt` 倒序返回。
- `browser_pending_action_confirm(id, destination?)`：校验 `pending` → `click` 走 `browser_action_exec(tab, "click", selector)`、`type` 走 `browser_action_exec(tab, "type", selector, text)`、`download` 走目的地解析 + 下载；成功置 `confirmed`（失败置 `failed` 并返回结构化错误），写 `decidedAt` / `result` 与审计。
- `browser_pending_action_reject(id)`：`pending → rejected`，**不执行**，写审计 `decision = rejected`。
- 回合不阻塞等待确认；模型得到 `confirmation_required`，不得声称已执行。待确认记录跨重启保留（落用户状态）。

### D4 确认卡 UI 与 Esc 顺序

`AgentSidebar.tsx` 新增待确认动作区（`BrowserConfirmPanel`，与 `BrowserTaskPanel` 并列）：每条 pending 渲染 `[data-browser-confirm-card]`（`data-browser-confirm-id={id}`、`data-browser-confirm-action={action}`）：

- `[data-browser-confirm-action]` 动作名（中文可读标签）；`[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]` 固定展示（缺失字段显示「—」，不允许整卡缺字段）。
- `type` 的 `payloadSummary` 为「将向 <selector>（字段类型）输入 N 字：<前 20 字预览>」；`click` 为「点击目标「<targetText>」（<selector>）→ <targetUrl>」；`download` 为「下载 <文件名>（<url>）；目的地由下方选择（默认下载目录）」。
- `download` 卡片含 `[data-browser-confirm-destination]`（单选/下拉：`downloads` 默认选中 / `inbox`）。
- 按钮 `[data-browser-confirm-ok]`（确认）/ `[data-browser-confirm-cancel]`（拒绝）；确认调 `confirmBrowserAction(id, destination)` → Rust `browser_pending_action_confirm`；拒绝调 `rejectBrowserAction(id)` → `browser_pending_action_reject`。确认 / 拒绝后重新拉取 list，卡片节点数 = 0、无残留。
- `useAiEntry.ts`：新增 `pendingBrowserActions`、`loadBrowserActions`（`browser_pending_action_list`，在 `submitCore` 结束后与挂载 / 切换会话时调用）、`confirmBrowserAction`、`rejectBrowserAction`。
- Esc：确认卡存在时按 Esc 先拒绝 / 关闭当前待确认卡（调 `rejectBrowserAction`，不执行），且不继续触发 ⌘K 浮层关闭与侧栏收起（满足 §5.1.2 Esc 顺序「确认卡 → ⌘K 浮层 → 右侧栏……」，在现有 ⌘K / 侧栏 Esc 监听之前以 capture 阶段处理并 `stopPropagation`）。

### D5 下载目的地与 inbox staging

`download` 动作必须经确认卡确认；确认时 `destination` 可选值仅 `downloads`（默认）与 `inbox`，其它值返回校验错误 1 条且落盘文件数 = 0：

- `downloads` → `dirs::download_dir()`，回退 `std::env::temp_dir()`；
- `inbox` → `<app_config_dir>/inbox/`（`app.path().app_config_dir()`，`create_dir_all`）；独立显式可写 staging，**不自动**成为数据源、不自动移入任何 source root；用户另行通过「添加数据源」登记后才可被索引。
- **source root 防护**：解析目标目录后与已登记 sources 的 roots 逐条比较（规范化前缀），目标落在任一 source root 内即拒绝（`destination_forbidden`），不落盘；`sources.json` 字节变化数 = 0、`index/` 新增文件数 = 0。
- 文件名：URL 路径末段 `percent_decode`，剥去 `/` `\` 与 `..` 及控制字符，空回落 `download`；`unique_path` 重名自增（`name (1).ext`）不覆盖；复用 `start_background_download` 落盘并 emit `browser://download`。
- `download` 待确认记录 `payloadSummary` 含文件名与 URL；确认后 `result = {destination, path}`。

### D6 下载完成通知「用标月打开」

`appNotice.ts`：`notifyApp(text, action?)` 支持可选 `action: {label, path}`（`current` 变为 `{text, seq, action?}`；去重键仍按文本；`resetAppNotice` 清空）。`AppNotice.tsx` 在 `action` 存在时渲染按钮 `[data-app-notice-action]`（文案 `action.label`），点击调用打开文件流程（`open_file_direct({path})` → `store.openFile(result.path, result.content)`，复用既有路径），随后 `clearAppNotice()`。`App.tsx` 的 `browser://download` 监听：成功且路径扩展名 ∈ {`docx`, `xlsx`, `pptx`}（大小写不敏感）时 `notifyApp("下载完成：<path>", {label: "用标月打开", path})`；其它扩展名或失败保持纯文本、无按钮。`App.tsx` 另新增 `browser://action-open` 监听 → `useStore.getState().newBrowserTab(url)`（D1 的 `open` 动作）。

### D7 BrowserTask 暂停 / 继续

`browser_task_cmd.rs` 新增：

- `browser_task_pause(id)`：仅 `running → paused`，置 `paused` 后 `request_cancel(id)`（在飞回合在下一个检查点返回 cancelled，`finish_browser_task` 只改 `running`，不再覆盖 `paused`）；非 `running` 返回校验错误 1 条。
- `browser_task_resume(id)`：仅 `paused → running`；终态 `done` / `failed` / `cancelled` 返回校验错误 1 条且状态不变；**不**自动重放旧步骤（无重放按钮、无自动执行）。
- `record_browser_task_step` 增可选 `action: Option<&str>`（第 13 个参数或在 step 中写入 `action`）；`browser_action` 步骤 `{index, tool:"browser_action", action, tabId?, url?, status, elapsedMs}`；仍上限 20。
- 面板（`AgentSidebar.tsx` `BrowserTaskPanel`）：running 显示 `[data-browser-task-pause]`「暂停」与既有 `[data-browser-task-cancel]`「取消」；paused 显示 `[data-browser-task-resume]`「继续」；`useAiEntry.ts` 增 `pauseBrowserTask` / `resumeBrowserTask` 调对应命令并重拉 list；重放按钮数 = 0。

### D8 安全边界

- `browser_action` 一律拒绝 `path` 字段（`reject_path` 覆盖新工具并覆盖 `browser_tabs` / `browser_read` 既有拒绝）。
- `navigate` / `open` / `download` 的 `url` 经 `validate_url`（仅 http/https）校验；`file://` / `javascript:` / `data:` 返回校验错误且执行次数 = 0、审计 `decision = denied`。
- `tabId` 仅当前或已附加页签（复用 `authorized_browser_tab_ids` / `resolve_browser_read_tab`）；未授权 / 未知返回结构化错误且动作调用次数 = 0、审计 `denied`。
- 不提供 cookie / 密码管理器 / keyring 读取；不提供 upload / submit / purchase / delete 专用动作；不跨源静默发送（`type` 只作用当前页已加载 DOM，不发起网络请求）；不自主绕过登录 / CAPTCHA（系统上下文明确写「登录 / CAPTCHA / 付费墙只能提示用户人工处理」）。
- `current_browser_context` 改为同时声明动作能力与确认 / 边界：低风险动作可直接调用；`click` / `type` / `download` 需用户在确认卡确认后才执行，未确认前不得声称已执行；不得绕过登录 / CAPTCHA；不得读取 cookie / keyring。
- 任务记录、待确认记录、审计与 inbox 均不写 `index/`、`sources.json` 或任何 source root。

### D9 动作审计

`user-state/browser-actions/audit.jsonl` 文件 append-only，每条动作决策一行 JSON：`{ts, action, tabId, tier, decision, status, selector?, url?, confirmationId?}`：

- `decision ∈ executed | confirmation_required | confirmed | rejected | denied`（5 值）；`status` 含 `ok | error | timeout | pending | confirmed | rejected`。
- 低风险执行写 `executed`；高副作用入队写 `confirmation_required`；确认执行写 `confirmed`；拒绝写 `rejected`；参数 / 授权 / 目的地拒绝写 `denied`；桥超时记 `status = "timeout"`。
- 审计写入失败不中止动作，但仅记 DEV 日志；测试核对行数与首行字节不变（append-only）。

### D10 验证

- **Rust 单测**：`browser_action` 分级 / schema 17 项 / 无 `path`、拒绝 `path` 与非法 scheme、未授权 tabId 零调用、probe / click / type / scroll / find 动作桥脚本与超时、待确认队列 12 字段 / 状态迁移 / 重复 confirm 拒绝、目的地解析与 source root 防护 / 文件名净化 / 重名自增、审计 append-only、`browser_task_pause` / `resume` 状态迁移与终态拒绝。更新既有 `tool_schemas` 长度断言（16→17）与 BrowserTask 步骤签名调用。
- **vitest**：`src/__tests__/browserAction.test.ts`（分级标签、payloadSummary 文案、pending 状态 store、`pause` / `resume` 标签、通知 action 模型）。
- **e2e（Playwright，tauri mock 桥）**：新增 `e2e/tauri/browser-agent-actions.spec.ts` 四态：① 低风险动作执行（navigate / scroll / find 调用与任务步骤）② 高副作用确认（确认卡字段 → 确认执行 → 卡片移除）③ 拒绝 / Esc（执行次数 = 0、卡片移除无残留）④ 下载目的地选择（downloads / inbox）+「用标月打开」通知。断言落在文本 / 计算样式 / 选择器计数 / 调用次数。
- **状态覆盖**：每张 ui 票 `.artifacts/<票号>/state-coverage.json` ≥4 态（`{state, screenshot, assertion}`）。
- **真机确认**：`npm run tauri dev` 手点关键路径；清单落 `.artifacts/browser-agent-actions-6b/real-device-checklist.md`（WKWebView 的 click / type 焦点与事件、scroll、下载落盘路径、通知按钮 hitTest、WebView 生命周期）；e2e 标「需真机确认」。
- **机检**：`./scripts/cw-data-surface.sh new browser-agent-actions-6b`（SKIP）；`./scripts/cw-conformance.sh generate|lock|verify browser-agent-actions-6b`；`openspec validate browser-agent-actions-6b --strict`。

### D11 视觉锚点 / 台账

可见 UI 票视觉锚点：确认卡（2.2 / 3.1 / 4.1）`ledger:浏览器动作确认卡`；下载通知（3.2 / 4.1）`ledger:浏览器下载完成通知`；任务面板暂停继续（3.3 / 4.1）`ledger:浏览器任务面板`（既有）；其它 ui 票用 `design-system:§7.9`；no-ui-impact 票为 `—`。`docs/design/system/decisions.md` 追加两行台账（append-only）：
- `浏览器动作确认卡（browser-agent-actions-6b）`：来源 `browser-agent-actions-6b / 3063`，只引用 token 名（`--app-surface` / `--app-border` / `--app-accent` / `--app-sunken` / `--app-text` / `--app-text-2` / `--app-text-3` / `--radius-8` / `--space-8` / `--space-16` / `--fs-12` / `--agent-sidebar-width`），不写死像素。
- `浏览器下载完成通知（browser-agent-actions-6b）`：来源 `browser-agent-actions-6b / 3063`，只引用 token 名，不写死像素。

### D12 数据面与机检

本 change 不触及可设置面：不新增配置字段、主题、菜单、图形、键位；不改配置模块与设置页（inbox 路径在 `browser_action_cmd.rs` 内解析）。`./scripts/cw-data-surface.sh new browser-agent-actions-6b` 机检原始输出：

```
SKIP 数据面（未命中信号）: browser-agent-actions-6b
```

故无六栏表；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## 数据面

本 change 不触及可设置面路径清单内文件、不新增持久化配置字段、不改外观 / 入口类设置面（动作确认、审计与 inbox 均非设置项）。`./scripts/cw-data-surface.sh new browser-agent-actions-6b` 机检输出 `SKIP 数据面（未命中信号）: browser-agent-actions-6b`（见 D12）。无六栏表。

## 风险与权衡

| 风险 | 处置 |
|---|---|
| 误点 / 误输入造成外部副作用（提交表单、删除、购买） | 高副作用动作绝不直接执行：只能待确认，确认卡展示 selector / 目标文本 / 目标 URL / 数据外发摘要；逐项确认；拒绝零执行；系统上下文声明不绕登录 / CAPTCHA |
| 下载落到 source root 或覆盖用户文件 | 确认卡目的地只允许 `downloads` / `inbox`；解析后拒绝任何 source root；文件名净化 + `unique_path` 重名自增；`sources.json` 不变 |
| prompt injection 诱导动作 | 页面文本仍为不可信数据；动作只能从模型工具调用发起且高副作用需真人确认；`path` 拒绝；`url` 仅 http/https；不读 cookie / keyring |
| WKWebView 注入差异（`.click()` / `input` 事件 / `scrollBy`） | e2e 走 mock 桥防退化；4.1 真机确认清单逐项手点，交付说明标「需真机确认」 |
| 确认队列跨重启 / 并发 turn | 待确认记录落用户状态按 `id` 单文件原子写；`status` 状态机防重复 confirm；`turnId` 关联 |
| 测试假绿 | 断言落计算样式 / 选择器计数 / 调用次数 / 文件行数；每 ui 票 ≥4 态状态覆盖；QG-6 集成 checkpoint ×2 |

## 明确不做

- cookie / 密码管理器 / keyring 读取；任何凭据写入。
- upload / submit / purchase / delete 专用动作（`click` / `type` 经确认卡逐项确认）。
- 任务自动重放；resume 不重放旧步骤。
- 任意 `file://` 访问；跨源静默发送；自主绕过登录 / CAPTCHA。
- 改 BR-13 页面自发下载（页面点击下载链接仍落系统下载目录）。
- 引入 Chromium / Playwright / Codex 运行时；新增第三方依赖。
- 改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）；`plugin-invocation`。

## 验证策略

- **Rust 单测**：见 D10 第一条；既有 16 工具断言更新为 17。
- **vitest**：`src/__tests__/browserAction.test.ts` 与在 `src/__tests__/browserAgent.test.ts` 补 pause / resume / 确认卡文案断言。
- **e2e**：`e2e/tauri/browser-agent-actions.spec.ts` 四态；mock 桥新增 `browser_action` 回合分支、`browser_pending_action_*`、`browser_task_pause/resume`、`browser_action_probe/exec`、`browser://action-open` 事件、下载完成通知。
- **状态覆盖**：每张 ui 票 `.artifacts/<票号>/state-coverage.json` ≥4 态。
- **真机确认**：`.artifacts/browser-agent-actions-6b/real-device-checklist.md`（标「需真机确认」）。
- **机检**：`cw-data-surface.sh new`（SKIP）、`cw-conformance.sh generate|lock|verify`、`openspec validate --strict`。

## 开放问题

- 无阻断性开放问题。真机确认项：WKWebView 下程序化 `.click()` 与 `input` / `change` 事件语义、`overflow` 容器 `scrollBy`、下载落 `inbox/` 与下载目录的权限 / 重命名、通知按钮 hitTest 与 2.6 秒消失前的可点击窗口（由 4.1 真机清单手点确认，不阻断规划）。
- 批量确认（一次确认多个待确认动作）首版不做，逐项确认覆盖；若后续需要按「确认卡内逐项摘要 + 一次性确认」扩展，另立 change。

## 判定面

- 规格双形态：人读层（proposal / design / tasks / specs delta）+ 机读层（`anchors.md` → `conformance.json` / `conformance.lock`）。
- 验收面：`anchors.md` R-1…R-8（34 条 `exact` / `state-machine`，无 `perceptual`）。
