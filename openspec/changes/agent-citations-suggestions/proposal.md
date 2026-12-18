# proposal — agent-citations-suggestions

> 需求定义面：spec issue [#2855](https://github.com/jianxi-dev/clairis/issues/2855)（含 `## 输入对账` 评论 14 条，用户 2026-12-18 确认「全按默认」）；四要素：`docs/requirements/agent-citations-suggestions/requirements.md`；输入包（L-1 五契约）：`docs/requirements/agent-citations-suggestions/input-package.md`。

## Why

标月的 Agent 目前只覆盖配置 / 数据面读写：`run_agent_turn` 返回 `AgentReply { text, turns, tool_calls }`——没有结构化引用、没有 `turnId`、不可取消、无单工具超时 / 结果上限 / 进度；7 个工具里没有能读取当前文档结构（DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页）的工具；AI 前端仍是「小窗 `AiBubble` + 分栏停靠 leaf `AiDockedPane` + 状态栏星芒入口」的两形态，与已落地的「右侧 Agent 边栏」图标语义互相矛盾；计划文中的 `state/suggestions/...` 与已落地的用户状态目录 `user-state/` 命名不一致。

总方案（`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.1 第一波第 3 项，v3 终稿）要求在第一波补齐：Agent 结构化引用、工具治理（取消 / 超时 / 结果上限 / 进度）、上下文快照与证据包、当前文档问答（基于临时 `DocumentHandle` + 结构锚点，不含 `workspace_search`）、证据卡提取、Markdown Pending Suggestion 事务、右侧 Agent 边栏会话模型。前置三个 change（`viewer-document-foundations` / `format-fidelity-a` / `rail-hover-overlay`）已归档，`DocumentHandle`、`SourceRef`、`user-state/` 分层、DOCX `blockKey` 锚点（spike 14/14）、XLSX 模型、DRAWIO 多页、左右栏图标与 `⌘⇧A` shell 均在 main（`13d3a5f9`）。

## What Changes

- **AgentReply 结构化引用**：`AgentReply` 增 `citations[{evidenceId, sourceRef}]` / `warnings[]` / `toolCalls[{name, argsSummary, durationMs, resultBytes, truncated?}]` / `turnId`（camelCase）；模型用 `[[ev:<id>]]` 引用本次证据包；后端仅保留合法 ID（非法引用剥离 + warning；无合法引用结论记 warning）；对话流引用 chip 可点击 → 打开来源并定位锚点（DOCX `data-biaoyue-anchor=blockKey` / XLSX `sheet+range` / DRAWIO 页 / Markdown 标题；未知锚点降级文档顶部 + 提示）。
- **工具治理与进度**：回合带 `turnId`；新增 `agent_cancel(turnId)`；单工具超时 15s（不中止整轮）；工具结果 8KB/次、40KB/轮顺序累计裁剪并返回 `{truncated:true, originalBytes, keptBytes}` 与摘要；并发上限 = 1（顺序执行）；`agent_turn_progress` 阶段 / 工具调用进度事件 + 前端进度与取消按钮（逐 token 流式不在本 change）。
- **上下文快照 + 证据包（Context Capsule） + 证据卡**：发送瞬间冻结 `{panelId, tabId, activeTabId, sourceId?, docKey?, path, baseRevision, selection/range, beforeText}` 存会话；多 pane 按发起 `panelId + tabId` 路由（禁全局最近聚焦）；证据包 `{evidenceId, sourceRef, unitKind, text, score, gaps}`（`ev-<n>`、`unitKind` 闭集、`score` 0..1、`gaps: string[]`）；prompt 只含证据包 + 问题；选区 / 证据单元可「存为证据卡」→ `user-state/evidence/<evidenceId>.json`。
- **当前文档问答**：新增 `doc_outline` / `doc_read_units` / `suggestion_create` / `suggestion_list`（合计 11 个工具）；基于临时 `DocumentHandle` 经后端注册表做句柄路由结构读取（DOCX `blockKey` 单元 / XLSX `sheet+range` / DRAWIO 页 / Markdown 标题结构）；模型参数只用内部引用（handleId / unitId / anchor），绝不接受路径；不要求先注册 source / 索引；`workspace_search` / `table_query` 不启用。
- **Markdown Pending Suggestion 事务**：`user-state/suggestions/<turnId>.json`（绝不进 `index.sqlite`）；字段含 `id / docKey / sourceId? / baseRevision / batchId / anchor{kind:"range", from, to, headingPath, beforeHash} / contextBefore / contextAfter / beforeText / afterText / status(pending/accepted/rejected/stale/superseded) / createdAt / decidedAt / undoRecord?`；接受前按 `panelId+tabId` 找 EditorView 并 flush，读 live revision / anchor 校验（不一致 / 不唯一 → `stale`，不覆盖新编辑）；一致 → 单次 CM6 transaction 应用；拒绝只改状态；append-only 审计 `user-state/suggestions/audit.jsonl`；支持 batch / 单 hunk 接受；目标页签已关 → 结构化失败；首版只操作 Markdown；建议卡不走 `aiConfirmDensity` 静默档。
- **右侧 Agent 边栏会话模型**：右侧栏为唯一持久宿主（`agentSidebarOpen + activeSessionId`）——多会话 / 任务并存与切换（独立消息 / 上下文 / 快照 / 证据 / 建议）、上下文 chips（当前文档 / 选区 / 附加浏览器页签；数据源 chip 无 source 时隐藏）、对话流、工具 / 任务进度与取消、引用 chip、Pending Suggestion / 确认卡、历史与会话恢复（`user-state/sessions/<sessionId>.json`）；移除 `AiBubble` / `AiDockedPane`（分栏树 AI leaf）/ 状态栏星芒；`⌘⇧A` 默认键位改指右侧栏开关；Esc 顺序：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸；旧对话 / 快照 / 撤销态迁入会话结构不丢历史。
- **Agent 兼容先行 spike + 数据面**：§9-6 先行实测 `[[ev:ID]]` 遵循率 / 失败模式（本机 OpenAI；不可用则如实记阻塞 + 离线解析回归）；`⌘⇧A` 键位改名走 `keybindings` 数据面（`global-ai-bubble` / `toggle-ai-form` → `global-agent-sidebar` / `toggle-agent-sidebar`，同步 `commands.default.json`），`design.md` 写六栏表并三处机检；右侧栏宽度条款补入 `docs/design/system/spec.md`（§7.9），approved `layout-portal` §9.1/§11 勘误登记。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `ai-agent`：MODIFIED `AI-1 三工具与多轮循环`（工具集 7 → 11、句柄路由结构读、路径参数禁止）；ADDED `AgentReply 结构化引用`、`工具治理：取消、超时、裁剪与进度`、`证据包与证据卡`、`当前文档结构与证据卡工具`、`Markdown Pending Suggestion 事务`。
- `ai-entry`：MODIFIED `AE-4 确认密度`（建议卡不受静默档管理）；ADDED `右侧 Agent 边栏会话模型`（唯一持久宿主 / 多会话 / chips / 旧形态移除 / Esc 顺序 / 会话持久化）。
- `navigation`：REMOVED `AI 两形态`（小窗 + 停靠 leaf + 状态栏星芒）；ADDED `右侧 Agent 边栏（全局列）`（非 pane leaf、不参与分栏与文件页签、右栏图标唯一）。
- `document-service`：MODIFIED `派生索引与用户状态分层`（建议 / 证据卡 / 会话落 `user-state/`，不进 `index.sqlite`）；ADDED `用户状态文件布局`。

## Impact

- 规格：`openspec/specs/{ai-agent,ai-entry,navigation,document-service}/spec.md`（delta 在 change 内，合并后 sync）。`application-shell` 不改（左右栏图标要求在 foundations 已落）。
- 代码（前端）：`src/components/ai/*`（右侧 Agent 边栏、会话列表、chips、引用 chip、建议卡；删 `AiBubble.tsx` / `AiDockedPane.tsx`）、`src/hooks/useAiEntry.ts`（`agentSidebarOpen + activeSessionId`、sessions）、`src/components/StatusBar.tsx`（移除星芒）、`src/components/Content/PaneTreeView.tsx`（移除 AI leaf 分支与停靠菜单）、`src/App.tsx`（Esc 顺序、`⌘K` 升级、命令分发）、`src/lib/shortcuts.ts` / `src/lib/keybindings/appDispatch.ts` / `src-tauri/src/resources/{keybindings,commands}.default.json`、`src/editors/editorRef.ts`、`src/lib/docxRender.ts`（已有锚点）及 xlsx/drawio 锚点定位、样式（token/rem，无裸 px）。
- 代码（Rust）：`src-tauri/src/ai_agent.rs`（AgentReply / 引用解析 / 工具治理 / 新工具 / 句柄结构读 / 建议事务）、`src-tauri/src/commands/ai_agent_cmd.rs`（turnId / 取消 / 进度事件）、`src-tauri/src/document_service.rs`（结构句柄读 + 用户状态文件命令）、`src-tauri/src/config.rs`（`user_state_dir` 子路径辅助）、`src-tauri/src/lib.rs` 注册 + `npm run acl:fix`（`app-commands.toml`）。
- 数据面：keybindings / commands / icons（移除星芒不删 `sparkle` 注册）；`design.md` `## 数据面` 六栏表；G0 阶段二 / G0-POST / G1 出口跑 `./scripts/cw-data-surface.sh new|tickets|diff agent-citations-suggestions`。
- 测试与证据：Rust 单测、vitest（`src/__tests__/**`）、Playwright e2e（`e2e/`，mock 桥 + 夹具）；ui-surface 票 `.artifacts/<票号>/state-coverage.json` ≥4 态；§9-6 spike 原始输出落 `.artifacts/`；WKWebView 相关项标注「需真机确认」。
- **明确不做**：`workspace_search` / `table_query` / 正式数据源与索引（第二波）；PPTX / EXCALIDRAW 问答（`format-fidelity-b`）；Office / PDF 写入；多 OS 窗口 / 多浮窗；浏览器 6a/6b；`plugin-invocation`；逐 token 流式回答。
