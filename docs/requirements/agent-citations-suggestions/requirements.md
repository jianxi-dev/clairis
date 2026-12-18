# requirements.md — agent-citations-suggestions

> 需求定义面见 spec issue [#2855](https://github.com/jianxi-dev/clairis/issues/2855)（含 `## 输入对账` 评论 14 条，用户 2026-12-18 确认「全按默认」）。四要素映射，供 OpenSpec proposal 输入。来源：`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.1 第一波第 3 项 + §7 / §5.1.2 / §5.3 / §9-6 / §8.3。

## What（做什么）

1. **AgentReply 结构化引用**：`AgentReply` 增加 `citations[{evidenceId, sourceRef}]` / `warnings[]` / `toolCalls[]`（参数摘要 / 耗时 / 结果大小 / 截断标识）/ `turnId`；模型用 `[[ev:<id>]]` 引用本次证据包，后端只保留合法 ID（非法引用剥离 + warning；无合法引用结论记 warning）；引用 chip 可点击 → 打开来源并定位锚点（未知锚点降级文档顶部 + 提示）。
2. **工具超时 / 取消 / 结果上限 / 进度**：回合带 `turnId`；新增 `agent_cancel(turnId)`；单工具超时 15s（不中止整轮）；并发上限 = 1（顺序执行）；工具结果 8KB/次、40KB/轮裁剪并返回结构化截断标识与摘要；`agent_turn_progress` 阶段/工具调用进度事件 + 取消（逐 token 流式不在本 change）。
3. **上下文快照**：发送指令瞬间冻结 `{panelId, tabId, activeTabId, sourceId?, docKey?, path, baseRevision, selection/range, beforeText}` 存会话；多 pane 按发起的 `panelId + tabId` 路由到该格 EditorView（禁全局最近聚焦 / 防抖 store）；文档引用取 `Tab.documentHandle`。
4. **证据包（Context Capsule）与证据卡**：证据单元 `{evidenceId, sourceRef, unitKind, text, score, gaps}`（`ev-<n>` 本轮有效、不暴露路径；`unitKind` 闭集；`score` 0..1；`gaps: string[]`）；prompt 只含证据包 + 问题；证据包受 8KB/次·40KB/轮约束；选区/证据单元可「存为证据卡」落 `user-state/evidence/<evidenceId>.json`。
5. **当前文档问答**：既有 7 工具 + `doc_outline` / `doc_read_units` / `suggestion_create` / `suggestion_list`（共 11 个）；基于临时 `DocumentHandle` 经后端注册表读结构（DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页 / Markdown 标题结构）；模型只用内部引用（handleId / unitId / anchor），绝不接受路径；不要求先注册 source/索引；`workspace_search` / `table_query` 不做。
6. **Markdown Pending Suggestion 事务**：`user-state/suggestions/<turnId>.json`（绝不进 `index.sqlite`）；字段 `id, docKey, sourceId?, baseRevision, batchId, anchor{kind:"range", from, to, headingPath, beforeHash}, contextBefore, contextAfter, beforeText, afterText, status(pending/accepted/rejected/stale/superseded), createdAt, decidedAt, undoRecord?`；接受前按 `panelId+tabId` 找 EditorView 并 flush，校验 live revision/anchor（不一致/不唯一 → `stale` 不覆盖）；一致 → 单次 CM6 transaction；拒绝只改状态；append-only 审计 `user-state/suggestions/audit.jsonl`；支持 batch / 单 hunk 接受；目标页签已关 → 结构化失败；首版仅 Markdown；建议卡不走 `aiConfirmDensity` 静默档。
7. **右侧 Agent 边栏会话模型**：右侧栏为唯一持久宿主（`agentSidebarOpen + activeSessionId`）——多会话/任务并存与切换（独立消息 / 上下文 / 快照 / 证据 / 建议）、上下文 chips（当前文档 / 选区 / 附加浏览器页签；数据源 chip 无 source 时隐藏）、对话流、工具/任务进度与取消、引用 chip、Pending Suggestion / 确认卡、历史与会话恢复（`user-state/sessions/<sessionId>.json`）；移除 `AiBubble` / `AiDockedPane`（分栏树 AI leaf）/ 状态栏星芒；`⌘⇧A` 默认键位保留并指右侧栏开关（keybinding 默认项 `global-agent-sidebar` / `toggle-agent-sidebar`）；Esc 顺序：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸；旧对话/快照/撤销态迁入会话结构不丢历史。
8. **Agent 兼容先行 spike**：用本机已配置 provider（`biaoyue/openai` keyring + `https://api.openai.com` / `gpt-4o-mini`）实测 `[[ev:ID]]` 遵循率 / 未知 ID / 漏引用 / 格式变体 / 路径参数输出；不可用则如实记录并只跑离线解析回归；结论决定引用校验与重试默认策略。
9. **规格同步 + 数据面**：`ai-agent` / `ai-entry` / `navigation` / `document-service` / 必要时 `application-shell` 的 delta 与主规格同步；approved `layout-portal` §9.1/§11 勘误登记；keybindings / commands / icons 数据面与 `design.md` 六栏表；`cw-data-surface.sh new|tickets|diff` 三处机检。

## Why（为什么）

- 总方案把「Agent 引用与循环升级」「Pending Suggestion 事务」「右侧 Agent 边栏会话模型」定为第一波第 3 项：没有结构化引用与证据包，Agent 的回答不可核验；没有取消 / 超时 / 结果上限，慢工具会拖死回合且无界上下文；没有 Pending Suggestion 事务，AI 改文档会绕过用户确认直接覆盖；没有右侧栏会话宿主，多会话 / 上下文 chips / 引用 / 建议卡无处承载，且现状「小窗 + 停靠 leaf + 状态栏星芒」与已落地的「右侧 Agent 边栏」口径矛盾。
- 基座已就位：`DocumentHandle` 只读边界、`SourceRef` 契约、`user-state/` 分层、DOCX `blockKey` 锚点（spike 14/14 通过）、XLSX 模型、DRAWIO 多页、左右栏图标与 `⌘⇧A` 宿主 shell 均已在 main（`13d3a5f9`）。

## Scope（范围）

- 后端（Rust）：`ai_agent.rs` / `commands/ai_agent_cmd.rs`（引用解析、工具集扩至 11、取消/超时/裁剪/进度、`AgentError` 扩展）；`document_service.rs`（句柄路由结构读：docx/xlsx/drawio/md 结构）；新增用户状态文件命令族（suggestions / evidence / sessions，`user-state/`）；`lib.rs` 注册 + `app-commands.toml`（`npm run acl:fix`）。
- 前端：`src/components/ai/*`（右侧 Agent 边栏、会话列表/消息流/进度/引用 chip/证据卡/Pending Suggestion 卡、移除 AiBubble/AiDockedPane）、`src/hooks/useAiEntry.ts`（`agentSidebarOpen + activeSessionId` + sessions 模型）、`StatusBar.tsx`（移除星芒）、`PaneTreeView.tsx`（移除 AI leaf/停靠菜单项、保留右栏图标）、`App.tsx`（Esc 顺序 / `⌘K` 继续入口 / 命令分发）、`src/lib/shortcuts.ts` / `keybindings` 数据面 / `appDispatch.ts` / `commands.default.json`、`src/editors/editorRef.ts`（按 panelId 路由的无回退取用）、`src/lib/docxRender.ts`（已有锚点）与 xlsx/drawio 定位实现、样式（token/rem，无裸 px）。
- 规格：`openspec/specs/{ai-agent,ai-entry,navigation,document-service}/spec.md`（delta 在 change 内，合并后 sync）；`docs/design/approved/layout-portal/spec.md` 勘误索引登记。
- 测试与证据：Rust 单测 / vitest（`src/__tests__/**`）/ Playwright e2e（`e2e/`，mock 桥）+ ui-surface 票 `state-coverage.json` ≥4 态；§9-6 spike 原始输出落 `.artifacts/`。
- 数据面：`design.md` `## 数据面` 六栏表 + 票面 `**数据面**` 字段；G0 阶段二 / G0-POST / G1 出口机检。

## Non-goals（明确不做）

- `workspace_search` / `table_query` 与正式数据源 / 索引 / CJK FTS5 / 向量检索（第二波 `data-sources-local-index`）。
- 数据源管理 UI、`sources.json`、索引 worker。
- PPTX / EXCALIDRAW 当前文档问答（`format-fidelity-b`）。
- Office / PDF 原文件写入（只读；建议只落 Markdown 正文）。
- 多 OS 窗口 / 可拖出多浮窗、后台多 Agent 自动重放。
- 浏览器 Agent 注入桥 / 页面证据卡（6a）与浏览器动作（6b）。
- 插件调用入口 / 全局命令面板（`plugin-invocation`）。
- 逐 token 流式回答（仅阶段与工具调用进度）。
- 向量 / 嵌入检索。
