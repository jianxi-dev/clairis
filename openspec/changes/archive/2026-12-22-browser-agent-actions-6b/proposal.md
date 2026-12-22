# proposal — browser-agent-actions-6b

> 需求定义面：spec issue #3063（[链接](https://github.com/jianxi-dev/clairis/issues/3063)）。四要素：`docs/requirements/browser-agent-actions-6b/requirements.md`；输入包（一手证据）：`docs/requirements/browser-agent-actions-6b/input-package.md`。对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 4 项（§6.2 / §4.1 / §5.1.2 / §8.3）。

## Why

第一波 3 个 change 与第二波 `data-sources-local-index`、`format-fidelity-b`、`browser-agent-evidence-6a` 已交付并归档。6a 只落只读证据层：`tool_schemas()` 16 个工具中浏览器侧只有 `browser_tabs` / `browser_read`（`ai_agent.rs:617` / `:625`），明确不提供点击 / 输入 / 下载 / 导航工具；`current_browser_context` 声明「浏览器操作仅限只读提取，无点击/输入/下载/导航工具」（`ai_agent_cmd.rs:98`）；BrowserTask 面板只有取消按钮（`AgentSidebar.tsx:584`），`paused` 仅保留枚举；下载直接落系统下载目录（`browser_cmd.rs:1542` / `:1596`），无确认与目的地选择；下载完成通知只是纯文本（`App.tsx:857` → `notifyApp`，`AppNotice.tsx` 无交互）；现有 `data-ai-confirm-card`（`AiConversation.tsx:193`）只用于提交前视图确认。策略 §6.2 要求 6b 落 `browser_action` 分级权限与动作级确认；§8.2 要求浏览器动作安全审计与单步超时；§8.3 要求「6b 写动作需确认且下载不写 source root」。本 change 补齐浏览器 Agent 动作层。

## What Changes

- **`browser_action` 工具与分级权限**：工具面 16→17，新增单一 `browser_action({action, tabId?, ...})`；低风险免确认（`navigate` / `open` / `back` / `forward` / `reload` / `find` / `scroll`），高副作用必须确认（`click` / `type` / `download`）。`path` 一律拒绝；`url` 仅 http/https；`tabId` 限当前或已附加页签。
- **待确认动作队列与确认卡**：高副作用动作不直接执行：落 `user-state/browser-actions/<id>.json`（`status = pending`）并返回 `confirmation_required`；命令 `browser_pending_action_list` / `browser_pending_action_confirm(id, destination?)` / `browser_pending_action_reject(id)`；右侧 Agent 边栏确认卡 `[data-browser-confirm-card]` 展示 `selector` / 目标文本 / 目标 URL / 数据外发摘要 + 确认 / 拒绝按钮；Esc 先关闭确认卡；拒绝后执行次数 = 0、无残留。
- **click / type 执行桥**：`probe` 生成目标摘要；确认后经动作桥（`ACTION_JS` + `action` 回传消息经 requestId 关联 pending 表，5 秒超时）执行 `click`（`el.click()`）与 `type`（聚焦写值 + `input` / `change` 事件）；目标不存在 / selector 非法结构化错误且不落待确认。
- **下载目的地与 inbox staging**：`download` 必须经确认卡选择目的地——默认 `downloads`（系统下载目录），可选 `inbox`（`<app_config_dir>/inbox/` 独立显式可写 staging）；绝不写入任何 source root；文件名解码净化、重名自增；`sources.json` 字节不变、`index/` 不新增。
- **下载完成通知「用标月打开」**：成功下载且扩展名为 `docx` / `xlsx` / `pptx` 时下载完成通知提供 `[data-app-notice-action]`「用标月打开」，点击在标月打开该文件；其它类型不显示。
- **BrowserTask 暂停 / 继续**：`browser_task_pause(id)`（`running → paused` + `agent_cancel`）、`browser_task_resume(id)`（`paused → running`；终态不可恢复）；任务面板 running 显示 `[data-browser-task-pause]`、paused 显示 `[data-browser-task-resume]`；不提供自动重放、不自动重放旧步骤。
- **安全边界与动作审计**：`user-state/browser-actions/audit.jsonl` append-only 每条动作决策一行（`executed` / `confirmation_required` / `confirmed` / `rejected` / `denied`）；不读 cookie / 密码 / keyring；不提供 upload / submit / purchase / delete 专用动作；不自主绕过登录 / CAPTCHA；不跨源静默发送；单步超时 15 秒（工具级）+ 5 秒（桥级）。
- **验证与设计台账**：Rust 单测 + vitest `src/__tests__/browserAction.test.ts` + Playwright e2e `e2e/tauri/browser-agent-actions.spec.ts` 四态；每张 ui 票 `.artifacts/<票号>/state-coverage.json` ≥4 态；真机确认清单落 `.artifacts/browser-agent-actions-6b/`；QG-6 集成 checkpoint ×2；`docs/design/system/decisions.md` 追加两行台账（`浏览器动作确认卡`、`浏览器下载完成通知`）。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `browser-tab`: 新增「浏览器动作桥与分级执行」（`ACTION_JS` + `action` 请求-响应、probe / click / type / scroll / find、5 秒超时、错误零执行）与「浏览器动作下载目的地与 inbox staging」（目的地 `downloads` / `inbox`、不写 source root、文件名净化与重名自增）。
- `ai-agent`: `AI-1 三工具与多轮循环` 从 16 工具改为 17 工具（新增 `browser_action`；`path` 一律拒、`url` 仅 http/https、`tabId` 限当前/已附加）；新增「浏览器动作分级与确认」（低风险直接执行 / 高副作用待确认队列 / 确认后执行 / 拒绝零执行 / 下载目的地 / 安全边界 / 系统上下文）；`BrowserTask 记录与取消` 补 `browser_task_pause` / `browser_task_resume`、步骤可选 `action` 字段、仍无自动重放。
- `ai-entry`: `附加浏览器页签与浏览器任务面板` 补暂停 / 继续按钮与状态；新增「浏览器动作确认卡与下载通知」（确认卡字段 / 确认拒绝 / Esc 顺序 / 下载目的地选择 / 用标月打开）。
- `document-service`: `用户状态文件布局` 补 `browser-actions/<id>.json` 与 `browser-actions/audit.jsonl`；新增「浏览器动作审计与 inbox staging」（append-only 审计、inbox 路径与 source root 隔离、清索引不影响用户状态）。

## Impact

- 规格：`openspec/specs/browser-tab/spec.md`（delta：ADDED 两项）；`openspec/specs/ai-agent/spec.md`（delta：MODIFIED AI-1；ADDED 浏览器动作分级与确认；MODIFIED BrowserTask 记录与取消）；`openspec/specs/ai-entry/spec.md`（delta：MODIFIED 附加浏览器页签与浏览器任务面板；ADDED 浏览器动作确认卡与下载通知）；`openspec/specs/document-service/spec.md`（delta：MODIFIED 用户状态文件布局；ADDED 浏览器动作审计与 inbox staging）。
- 代码（Rust）：`src-tauri/src/commands/browser_cmd.rs`（`ACTION_JS`、`action` 回传路由、`browser_action_probe` / `browser_action_exec` / `browser_action_download`、5 秒超时）、新增 `src-tauri/src/commands/browser_action_cmd.rs`（待确认动作存储、confirm/reject、审计、目的地与 source root 防护，并在 `lib.rs` 注册）、`src-tauri/src/commands/browser_task_cmd.rs`（pause / resume）、`src-tauri/src/ai_agent.rs`（`tool_schemas()` 17 项、`browser_action` 分级校验与派发、步骤记录钩子、系统上下文）、`src-tauri/src/commands/ai_agent_cmd.rs`（`browser_action` 桌面执行连接、`current_browser_context` 动作口径）。
- 代码（前端）：`src/components/ai/AgentSidebar.tsx`（确认卡、目的地选择、暂停 / 继续按钮）、`src/hooks/useAiEntry.ts`（`pendingBrowserActions` / confirm / reject / pause / resume）、`src/types/index.ts`（`BrowserPendingAction`）、`src/lib/appNotice.ts` + `src/components/AppNotice.tsx`（通知可选动作）、`src/App.tsx`（`browser://download` 带「用标月打开」；`browser://action-open` 新页签监听）。
- 测试：Rust 单测、`src/__tests__/browserAction.test.ts`、`e2e/tauri/browser-agent-actions.spec.ts`；每张 ui 票 `.artifacts/<票号>/state-coverage.json` ≥4 态；真机确认清单 `.artifacts/browser-agent-actions-6b/real-device-checklist.md`。
- 设计系统：`docs/design/system/decisions.md` 末尾追加两行台账（append-only）：`浏览器动作确认卡`、`浏览器下载完成通知`（来源 `browser-agent-actions-6b / 3063`）。
- 数据面：无（`./scripts/cw-data-surface.sh new browser-agent-actions-6b` 机检 SKIP，原始输出录于 design.md）。
- 依赖：不新增第三方依赖（动作 JS 内联注入；下载复用既有 reqwest / `start_background_download`）。
- **明确不做**：cookie / 密码管理器 / keyring 读取；upload / submit / purchase / delete 专用动作；任务自动重放；任意 `file://` 访问；跨源静默发送；自主绕过登录 / CAPTCHA；Chromium / Playwright / Codex 运行时；改 BR-13 页面自发下载；`plugin-invocation`；不改 `openspec/specs/` 主规格（只写本 change delta，归档时 sync）。
