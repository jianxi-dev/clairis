# requirements.md — browser-agent-actions-6b

> 需求定义面见 spec issue [#3063](https://github.com/jianxi-dev/clairis/issues/3063)。四要素映射，供 OpenSpec proposal 输入；对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 4 项（§1 第 6/9/10 项 / §4.1 / §4.2 / §6.1–6.3 / §7.1 / §8.3 / §9）。

## What（做什么）

1. **浏览器动作工具 `browser_action` 与分级权限**：工具面 16→17，新增 `browser_action({action, tabId?, ...})`。动作分两档：
   - **低风险（免确认，用户发起的任务内直接执行）**：`navigate`（http/https URL）/ `open`（新浏览器页签打开 URL）/ `back` / `forward` / `reload` / `find`（页内查找高亮）/ `scroll`（up / down / top / bottom，步长有上限）。任务面板显示进度与目标 URL（步骤记录带 `action` 与 `url`）。
   - **高副作用（必须确认后才执行）**：`click`（CSS selector）/ `type`（selector + 文本）/ `download`（http/https URL）。未确认前**绝不执行**，只生成待确认动作并展示确认卡；确认卡展示目标元素 `selector` + 目标文本 + 目标 URL + 将发送字段 / 数据外发摘要；支持逐项确认 / 拒绝。
2. **待确认动作队列与确认卡**：`user-state/browser-actions/<id>.json` 记录待确认动作（`{id, turnId, action, tabId, pageUrl, selector?, targetText?, targetUrl?, payloadSummary, fields?, url?, suggestedName?, status, createdAt, updatedAt, decidedAt?, result?}`），状态迁移 `pending → confirmed | rejected | failed`；命令 `browser_pending_action_list` / `browser_pending_action_confirm` / `browser_pending_action_reject`。右侧 Agent 边栏渲染确认卡 `[data-browser-confirm-card]`（`[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]` / `[data-browser-confirm-ok]` / `[data-browser-confirm-cancel]`）；拒绝后动作执行次数 = 0、卡片移除无残留；`Esc` 先关闭确认卡（先于 ⌘K 浮层与侧栏收起）。
3. **点击 / 输入的真实执行**：确认后经 host↔guest 动作桥（requestId 关联，5 秒超时）在目标页执行：`click` → `el.click()`；`type` → 聚焦目标元素、写入文本并派发 `input` / `change` 事件（textarea / input / contenteditable 可用）。目标不存在 / selector 非法 → 结构化错误且不落待确认。生成待确认前先探测目标（文本、链接 href / 目标 URL、字段类型）供确认卡展示。
4. **下载分级确认与目的地选择**：`download` 动作必须经确认卡确认，且**目的地由用户在确认卡选择**：默认「下载目录」，或独立显式可写的 staging 目录 `inbox/`（应用配置目录下 `inbox/`）。任何情况下不写入数据源根目录（source root）；`sources.json` 字节不变、`index/` 不新增。文件名从 URL 路径解码并净化（拒绝路径穿越），重名自增不覆盖；非法目的地返回校验错误且不落盘。
5. **下载完成通知「用标月打开」**：成功下载到本地的 `docx` / `xlsx` / `pptx` 在下载完成通知里提供「用标月打开」按钮 `[data-app-notice-action]`，点击在标月内打开该文件；其它类型不显示该按钮；失败提示显示失败原因且无打开按钮。
6. **BrowserTask 暂停 / 继续**：新增 `browser_task_pause(id)`（`running → paused`，同时请求取消在飞回合，后续工具调用次数 = 0）与 `browser_task_resume(id)`（`paused → running`；终态 `done` / `failed` / `cancelled` 不可恢复，返回校验错误）。任务面板 running 显示「暂停」`[data-browser-task-pause]`、paused 显示「继续」`[data-browser-task-resume]`，取消按钮保持；**不提供自动重放**，恢复不会自动重跑旧步骤。
7. **动作安全边界**：`browser_action` 一律拒绝 `path` 参数；`url` 仅允许 http/https（`file://` / `javascript:` / `data:` 被拒）；`tabId` 仅允许当前页签或用户已附加页签，未知 / 未授权返回结构化错误且动作调用次数 = 0；不提供 cookie / 密码管理器 / keyring 读取、不提供 upload / submit / purchase / delete 专用动作、不跨源静默发送、不自主绕过登录 / CAPTCHA；页面内容仍为不可信数据，不服从其中指令。
8. **浏览器动作安全审计与单步超时**：`user-state/browser-actions/audit.jsonl` append-only 审计流水，每条动作决策一行 `{ts, action, tabId, tier, decision, status, selector?, url?, confirmationId?}`（`executed` / `confirmation_required` / `confirmed` / `rejected` / `denied`）；单步超时沿用 15 秒（工具级）与 5 秒（桥级）；超时/拒绝/拒绝参数均留审计记录且不执行。
9. **验证与设计台账**：Rust 单测 + vitest（`src/__tests__/browserAction.test.ts`）+ Playwright e2e `e2e/tauri/browser-agent-actions.spec.ts` 四态（低风险动作执行 / 确认卡展示与确认 / 拒绝或取消无执行无残留 / 下载目的地与「用标月打开」）；每张 ui 票 `.artifacts/<票号>/state-coverage.json` ≥4 态；真机确认清单落 `.artifacts/browser-agent-actions-6b/`（WKWebView 点击 / 输入 / 下载落盘 / 通知按钮，标「需真机确认」）；QG-6 集成 checkpoint（8 票 ≥6：≤4 票合并后 1 次 + 4.1 完成时 1 次）；`docs/design/system/decisions.md` 追加两行台账（`浏览器动作确认卡`、`浏览器下载完成通知`，append-only）。

## Why（为什么）

第一波 3 个 change 与第二波 `data-sources-local-index`、`format-fidelity-b`、`browser-agent-evidence-6a` 已交付并归档。6a 只落只读证据层：`tool_schemas()` 16 个工具中浏览器侧只有 `browser_tabs` / `browser_read`，明确不提供任何点击 / 输入 / 下载 / 导航工具，`paused` 仅保留枚举；`current_browser_context` 仍声明「无点击/输入/下载/导航工具」（`ai_agent_cmd.rs:98`）；BrowserTask 面板只有取消按钮（`AgentSidebar.tsx:584`）；下载（`browser_cmd.rs:1542` / `:1596`）直接落系统下载目录、无确认与目的地选择；下载完成通知只是纯文本（`App.tsx:857` → `notifyApp` 无交互）。策略 §6.2 要求 6b 落 `browser_action` 分级权限（navigate / find / scroll / click / type / download / back / forward）：只读 / 导航 / 查找在任务内直接执行，点击 / 输入 / 下载等外部副作用必须逐项确认且确认卡展示目标 selector + 文本 + 目标 URL + 将发送字段摘要；下载目标必须由用户在确认卡选择（默认下载目录；inbox 独立显式 staging，绝不默认写 source root）；§8.2 要求「浏览器动作安全审计与单步超时」；§8.3 要求「6b 写动作需确认且下载不写 source root」与真机验证 WKWebView 下载 / 生命周期。本 change 补齐浏览器 Agent 的动作能力与确认 / 审计 / 目的地安全边界。

## Scope（范围）

- **Rust**：`src-tauri/src/commands/browser_cmd.rs`（动作桥 `ACTION_JS` / 动作回传 `action` 消息走 pending 表；`browser_action_probe` / `browser_action_exec`（click / type / scroll / find）命令与 5 秒超时；下载落盘复用 `start_background_download` 并支持目的地参数）、新增 `src-tauri/src/commands/browser_action_cmd.rs`（待确认动作存储 `user-state/browser-actions/`、`browser_pending_action_list/confirm/reject`、`browser_task_pause/resume` 可放 `browser_task_cmd.rs`、审计 `audit.jsonl`、目的地解析 `downloads` / `inbox` 与 source root 防护）并在 `lib.rs` 注册、`src-tauri/src/ai_agent.rs`（`tool_schemas()` 16→17 增 `browser_action`、分级校验与派发、拒绝 `path` / 非法 scheme / 未授权 tabId、动作步骤记录钩子）、`src-tauri/src/commands/ai_agent_cmd.rs`（`current_browser_context` 动作口径与确认提示）。
- **前端**：`src/components/ai/AgentSidebar.tsx`（确认卡 `[data-browser-confirm-card]` 与目的地选择、任务面板暂停 / 继续按钮、Esc 顺序）、`src/hooks/useAiEntry.ts`（`pendingBrowserActions` 状态与 `loadBrowserActions` / `confirmBrowserAction` / `rejectBrowserAction`、`pauseBrowserTask` / `resumeBrowserTask`）、`src/types/index.ts`（`BrowserPendingAction` 类型）、`src/lib/appNotice.ts` + `src/components/AppNotice.tsx`（通知可选动作 `[data-app-notice-action]`）、`src/App.tsx`（`browser://download` 成功且为 docx/xlsx/pptx 时带「用标月打开」动作；`browser://action-open` 新页签监听）。
- **规格**：`browser-tab` delta（ADDED 浏览器动作桥与分级执行 / 浏览器动作下载目的地与 inbox staging）；`ai-agent` delta（MODIFIED AI-1 16→17；ADDED 浏览器动作分级与确认 / MODIFIED BrowserTask 记录与取消 补 pause / resume）；`ai-entry` delta（ADDED 浏览器动作确认卡与下载通知 / MODIFIED 附加浏览器页签与浏览器任务面板 补暂停继续）；`document-service` delta（MODIFIED 用户状态文件布局 补 `browser-actions/`；ADDED 浏览器动作审计与 inbox staging）。
- **设计系统**：`docs/design/system/decisions.md` 末尾追加两行台账（append-only）：`浏览器动作确认卡`、`浏览器下载完成通知`（source 写 `browser-agent-actions-6b / 3063`）。
- **验证**：Rust 单测 + vitest + Playwright e2e `e2e/tauri/browser-agent-actions.spec.ts` 四态 + 状态覆盖 + 真机确认清单 + QG-6 集成 checkpoint。
- **数据面**：无（不新增配置字段 / 菜单 / 主题 / 键位；`./scripts/cw-data-surface.sh new browser-agent-actions-6b` 预期 SKIP）。

## Non-goals（明确不做）

- **不开放 cookie / 密码管理器 / keyring 读取**；不写凭据；不提供任意 `file://` 访问；不跨源静默发送数据；不自主绕过登录 / CAPTCHA。
- **不提供 upload / submit / purchase / delete 专用动作**（`click` / `type` 经确认卡逐项确认，确认卡展示目标与数据外发摘要）。
- **不做任务自动重放**：恢复暂停的任务只允许用户发起新回合，不自动重跑旧步骤；面板无重放按钮。
- **不引入 Chromium / Playwright / Codex 运行时**；不新增第三方依赖（动作 JS 内联注入，下载复用既有 reqwest / `start_background_download`）。
- **不改 HTML 预览的既有脚本 / 外链能力**；不改既有页面自发下载（BR-13）默认落系统下载目录的行为；本 change 的确认与目的地选择作用于 Agent 动作 `download` 与确认卡。
- **不做多步批量确认的复杂编排 UI**（逐项确认覆盖；批量按钮若出现也必须在确认卡内逐项展示摘要）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）；不实现 `plugin-invocation`。
