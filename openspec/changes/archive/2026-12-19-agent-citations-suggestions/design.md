# design — agent-citations-suggestions

> 输入：spec issue #2855（含 `## 输入对账` 14 条，用户 2026-12-18 确认「全按默认」）；`docs/requirements/agent-citations-suggestions/{requirements,input-package}.md`；总方案 §7.1 / §7.2 / §5.1.2 / §5.3 / §8.3 / §9-6；现行 `ai-agent` / `ai-entry` / `navigation` / `document-service` 规格；已归档 `viewer-document-foundations` / `format-fidelity-a` / `rail-hover-overlay`。基线 main `13d3a5f9`（worktree `clairis-format-viewer`）。

## Context

- 现状（一手证据见 input-package）：`ai_agent.rs` `tool_schemas()` 7 工具、`AgentReply { text, turns, tool_calls }`（snake_case）、`run_loop_with_limit` 顺序循环、无 turnId / 取消 / 超时 / 裁剪 / 进度；`commands/ai_agent_cmd.rs` `run_agent_turn(messages)` 无 turnId。`document_service.rs` 仅 `document_read_handle` 文本读；结构读命令（`read_docx_structure_document` / `read_xlsx_model` / `read_drawio_pages`）收 `path: String`。`config.rs` `USER_STATE_DIR = "user-state"`。`useAiEntry` 的 `AiForm = "bubble" | "docked"` 仅内存态；`AiBubble`、`AiDockedPane`、`StatusBar` 的 `data-ai-entry` 星芒在；`App.tsx` `dismiss-layer` Esc 顺序无 `⌘K` / 右栏项；`CommandOverlay` capture 阶段吞 Esc；`keybindings.default.json` `global-ai-bubble`（label 已是「切换右侧 Agent 边栏」，command `toggle-ai-form`）。
- 规格矛盾：`navigation`「AI 两形态」（状态栏星芒 / 小窗 285×260 / 停靠 leaf / `⌘⇧A` AI 小窗）与「左右栏切换图标」（右图标切右侧 Agent 边栏）并存；`ai-agent` AI-1 写死七工具与 `tool_schemas()` 单测；`state/state.json` 是派生状态。
- 约束：中文优先；模式切换不 remount；新 CSS 禁裸 `px`；`cm-*` CSS manifest；API key 只存 keyring；新增 Tauri 命令须 `npm run acl:fix` + `lib.rs` 注册；UI 验收 `npm run tauri dev` 真机项标注。

## Goals / Non-Goals

**Goals**

- 结构化引用闭环：证据包 → 模型 `[[ev:ID]]` → 后端白名单校验 → `citations` / `warnings` / `toolCalls` / `turnId` → 引用 chip → 定位锚点（未知降级提示）。
- Agent 循环可治理：`turnId`、`agent_cancel`、单工具 15s 超时、8KB/次·40KB/轮裁剪、并发 = 1、阶段/工具进度事件、前端进度与取消。
- 当前文档问答（docx/xlsx/drawio/markdown）走临时 `DocumentHandle` + 结构锚点，不依赖 source / 索引；证据卡落用户状态。
- Markdown Pending Suggestion 事务：用户状态文件、live revision/anchor 校验防 stale、CM6 单事务、append-only 审计、batch / 单 hunk、目标关闭结构化失败。
- 右侧 Agent 边栏成为唯一持久宿主：多会话 / 任务、上下文 chips、引用 / 建议卡、会话恢复；移除旧两形态；`⌘⇧A` 与 Esc 顺序；keybindings 数据面同步。
- 先行兼容 spike 产出结论；设计条款与 approved 勘误同步。

**Non-Goals**

- `workspace_search` / `table_query` / 正式数据源管理 / 索引 worker / CJK FTS5 / 向量检索（`data-sources-local-index`）。
- PPTX / EXCALIDRAW 问答（`format-fidelity-b`）；Office / PDF 写入；多 OS 窗口 / 多浮窗；浏览器 6a / 6b；`plugin-invocation`；逐 token 流式回答。

## Decisions

### D1 AgentReply 结构化引用（camelCase）

- `#[serde(rename_all = "camelCase")] pub struct AgentReply { text: String, turns: usize, tool_calls: Vec<ToolCallSummary>, citations: Vec<Citation>, warnings: Vec<String>, turn_id: String }` → 序列化键 `text / turns / toolCalls / citations / warnings / turnId`。
- `ToolCallSummary { name, argsSummary, durationMs, resultBytes, truncated }`（`argsSummary` 截断到 200 字符、不含密钥）。
- `Citation { evidenceId, sourceRef }`（`sourceRef` 为既有 `SourceRef` 契约）。
- 引用解析：模型文本中 `[[ev:<id>]]`；白名单 = 本次 turn 证据包 `evidenceId` 集合。合法 → 进 `citations`（去重、保序）并保留文本中的引用占位供 UI 渲染；非法 / 找不到 → 从展示文本剥离（不留原始 `[[ev:...]]` 残留）并追加 `warnings`（含 id 与原因）；整条回答无任何合法引用且含结论 → 追加 `warnings`（类型 `no-citation`，不阻断）。
- 文本里出现非 `ev` 前缀的 `[[...]]` 不做引用解析，原样保留。
- **兼容**：`tool_calls: string[]` 改为 `toolCalls: ToolCallSummary[]` 为有意的破坏性改动（唯一消费方是前端 `useAiEntry`，同步改 `WRITE_TOOLS` 判定为 `toolCalls.some(c => WRITE_TOOLS.has(c.name))`；旧前端不兼容，无外部契约）。

### D2 工具治理（turnId / 取消 / 超时 / 裁剪 / 进度）

- `run_agent_turn(app, messages, turn_id: Option<String>)`：前端生成并传入 `turnId`（缺省后端生成）；后端把该 turn 的取消标志注册进进程级 `Mutex<HashSet<String>>`（或 map），结束（成功 / 错误 / 取消）即移除。`agent_cancel(turn_id)` 置标志并在返回 `{cancelled:true}`；回合在「每次请求模型前」与「每个工具执行前」检查，命中返回 `AgentError::Cancelled { turn_id }`（`kind: "cancelled"`）。
- 单工具超时：`TOOL_TIMEOUT = 15s`，用 `tokio::time::timeout` 包裹工具执行（工具本身为同步本地读，`spawn_blocking`/直调）；超时返回结构化工具错误 `{"ok":false,"error":"timeout","tool":"<name>","timeoutMs":15000}`，不中止整轮。
- 并发上限：`MAX_CONCURRENT_TOOL_CALLS = 1`（顺序执行 `for call in &response.tool_calls`）；不引入并行调度。
- 结果裁剪：`MAX_TOOL_RESULT_BYTES = 8192`、`MAX_TURN_RESULT_BYTES = 40960`。按 UTF-8 字符边界截断；被截断结果替换为合法 JSON：`{"ok": <原始 ok 布尔，可解析时>, "truncated": true, "originalBytes": N, "keptBytes": K, "summary": "<工具名 + 原大小 + 截断>", "preview": "<截断后前缀>"}`；每轮累计 `resultBytes` 超过 40KB 后的后续结果只保留 `summary + preview`（≤ 剩余预算；预算耗尽时 preview 为空）。`toolCalls[].truncated` 标 `true`。
- 进度：`agent_turn_progress` 事件 payload `{ turnId, phase: "prepare" | "model" | "tool" | "tool_done" | "done" | "cancelled" | "error", toolName?, callIndex?, elapsedMs?, error? }`；前端监听（`@tauri-apps/api/event`）显示进度文本与取消按钮；取消按钮调用 `agent_cancel(turn_id)`。逐 token 流式回答不做。

### D3 上下文快照与 `panelId + tabId` 路由

- 提交瞬间由 UI 组装并冻结 `ContextSnapshot { panelId, tabId, activeTabId, sourceId?, docKey?, path?, baseRevision?, selection?, beforeText? }`：
  - `panelId` = 发起格（当前聚焦 pane 或右栏关联的 pane 记录）；`tabId` = 该格当前页签 id；`activeTabId` 同 `tabId`（保留语义字段）。
  - `path` = `Tab.documentHandle?.canonicalPath ?? tab.path`；`baseRevision` = `Tab.documentHandle?.revision ?? null`；`selection` = `{from, to}` 字符偏移；`beforeText` = 选区原文或当前文档全文（受 8KB 上限截断）。
- 快照随用户消息写入会话（`messages[].snapshot` 或 `turns[]`）；会话绑定发起 `panelId + tabId`。
- 读文档 / 建议应用：`getEditorView(panelId)`（**不得**用 `getPanelEditorView` 的 active-view 回退分支；若目标不存在返回结构化 `targetClosed`）。`flushTabContent`: 保存/刷新走既有编辑器 → store 的同步路径，取 live `EditorView.state.doc` 文本与 revision（`Tab.documentHandle.revision` 或内容 hash）。
- 多 pane 校验：e2e 覆盖两 pane 分别发起，建议只写回发起格。

### D4 证据包（Context Capsule）与证据卡

- `EvidenceUnit { evidenceId: "ev-<n>", sourceRef: SourceRef, unitKind: UnitKind, text: String, score: f64, gaps: Vec<String> }`；`UnitKind` 闭集：`heading | paragraph | table | list | sheet-range | page | selection`（docx `table`/`list`/`paragraph`/`heading`；xlsx `sheet-range`；drawio `page`；markdown `heading`/`paragraph`/`selection`）。
- `sourceRef` 构造：`sourceId` = `"local-doc"`（临时句柄场景占位，非正式 source）；`docKey` = `doc:${sha256(canonicalPath) 前 16}` 或 `tabId`? 采用 `docKey = "doc:" + canonicalPath` 的归一化短 key（不入索引，只作引用身份）；`kind` = fileKind；`title` = tab 标题 / 文件名；`locator`：docx `{unitId: blockKey}`、xlsx `{sheet, range}`、drawio `{unitId: pageId, shapeId?: nodeId}`、md `{headingPath}`；`quote` = 文本前 ≤200 字；`revision` = handle.revision；`capturedAt` = ISO 时间。
- `score`：无检索器时按词项命中比例（0..1，默认 `1.0`）；`gaps`：无法覆盖的缺口说明（如「文档仅解析前 N 单元」）。
- prompt 只拼接证据包 + 用户问题（系统指令保持既有 `build_system_context`，不注入整篇文档）；证据包总字节受 40KB 约束（单单元 text 截断 ≤8KB）。
- 证据卡：`evidence_save`（或 `save_evidence_card`）命令把 `EvidenceUnit` 写 `user-state/evidence/<evidenceId>.json`（字段：`evidenceId, sourceRef, unitKind, text, score, gaps, capturedAt`），`evidence_list` 读取；UI 在右栏展示证据卡列表 / 证据包卡上的「存为证据卡」按钮。绝不写 `index/`。

### D5 当前文档结构读取（句柄路由）与 11 工具

- 新工具：`doc_outline({ handleId, limit? })`、`doc_read_units({ handleId, unitIds?: string[], limit? })`、`suggestion_create({ docRef?, anchor, beforeText, afterText, batchId?, contextBefore?, contextAfter? })`、`suggestion_list({ docRef? })`。
- 句柄路由：`document_service` 新增 `outline_via_handle(handle_id)` / `read_units_via_handle(handle_id, unitIds)`（或新 Tauri 命令 `document_outline_handle` / `document_read_units_handle`）；按 `handle_id` 查注册表拿 canonical path（复核文件身份 / 可选 revision），复用 `docx_viewer::read_docx_structure` / `xlsx_viewer::read_xlsx_model` / `drawio_viewer::parse_drawio_pages_document`；Markdown 按标题 / 段落切分。**不**向模型暴露任何 `path` 参数；`doc_outline`/`doc_read_units` 的 schema 无 `path`，若模型传入 `path` 字段 → 参数校验错误且不读文件。
- 工具集：7 既有 + 4 新增 = 11；`AI-1` MODIFIED 同步；`tool_schemas()` 单测改为 11 且名称集合断言。

### D6 Markdown Pending Suggestion 事务

- 存储：`user-state/suggestions/<turnId>.json`（`turnId` 目录名/slug 校验 `[A-Za-z0-9._-]+`），字段按 §7.2；`status` 状态机：`pending → accepted | rejected | stale | superseded`；`superseded` 由同一锚点新建议覆盖旧建议时置。
- `anchor = { kind: "range", from, to, headingPath, beforeHash }`；`beforeHash` = `sha256(beforeText)` 前 16 位；`contextBefore/contextAfter` 各 ≤100 字符。
- 接受流程（前端编排 + 后端状态命令）：
  1. 按会话快照的 `panelId + tabId` 找 EditorView（无回退）；不存在 → `{kind: "targetClosed"}` 结构化失败。
  2. `flushTabContent`（把编辑器 live 内容同步到 store / 保证无防抖丢失），取 live 文本与 live revision（`Tab.documentHandle.revision` 若存在，否则内容 sha256）。
  3. 校验 `liveRevision === baseRevision` 且 anchor 匹配唯一（`headingPath` 同段、`contextBefore/after` 与 `beforeText` 在 `from..to` 唯一出现）。不一致 / 不唯一 / 已被用户编辑 → 后端 `suggestion_mark_stale`（`status = "stale"`）并返回结构化 stale 结果；**绝不写入文档**。
  4. 一致 → 在单次 `view.dispatch({ changes: {from, to, insert: afterText}, annotations: ... })` 应用；记录 `undoRecord`（before/after/opId）并置 `accepted`，写审计行。
  5. 拒绝 → 只改 `status = "rejected"` + `decidedAt`，不动文档。
  6. 多 hunk：`batch` 下每个 hunk 是一个 suggestion（同 `batchId`，独立 `anchor`）；支持 `suggestion_accept({ id, hunks?: number[] })` 部分接受（每 hunk 独立校验，通过的才应用）；`audit.jsonl` 逐事件追加（`created / accepted / rejected / stale`）。
- `suggestion_create` 工具由模型产出（只对 Markdown 生效）；对其他格式返回结构化错误（`suggestion_markdown_only`）。
- 建议卡 UI 复用 `DiffView` 显示 before/after，带「接受 / 拒绝」按钮；不受 `aiConfirmDensity` 静默档影响（`AE-4` 修订：只适用于配置/视图改写）。

### D7 右侧 Agent 边栏会话模型

- 状态：`agentSidebarOpen: boolean`、`activeSessionId: string | null`、`sessions: Record<sessionId, AgentSession>`；删除 `form` / `bubbleOpen` / `bubbleRect`；`useAiEntryStore` 保留兼容导出（过渡期）供测试引用。
- `AgentSession { id, title, createdAt, updatedAt, messages: AgentMessage[], context: ContextSnapshot | null, evidence: EvidenceUnit[], suggestions: SuggestionRef[], state: "idle" | "running" | "cancelled" | "error" }`；会话切换不共享上下文。
- 布局：右侧栏为全局列（与 pane 根并列的 flex 列，不在 pane 树里）；宽度用 CSS 变量（`--agent-sidebar-width`，默认与范围见 design-system §7.9）+ 拖拽调整并持久化（`localStorage` / 用户配置，按现有 rail 宽度记忆方式，但注意：不新增 config schema 字段——达不达？宽度记忆若持久化则属用户偏好；按对账「与会话存储不落 config」→ 存 `localStorage["biaoyue.agentSidebar.width"]`，与图像缩略图 sizing 先例一致）。
- 会话持久化：`user-state/sessions/<sessionId>.json`（消息 + 上下文快照 + 时间戳；不含密钥/原始凭据），`sessions_list/sessions_save/sessions_delete` 命令；启动加载最近会话或新建空会话。旧内存态迁移：`useAiEntry` 的 `messages/snapshots/undo*` 在首次切到新 store 时并入当前会话（单次迁移逻辑，旧 `bubbleRect` 丢弃）。
- 多会话：右栏顶部会话条（新建 / 切换 / 关闭）；同一时刻一个前台会话可输入；运行中会话切走后台继续，进度在会话项上显示；取消按钮按 session 的 `turnId`。
- 上下文 chips：当前文档（tab 标题 + 图标）、选区（`选中 N 字`）、附加浏览器页签（browser tab 标题，可移除）；无 source 时数据源 chip 隐藏（第二波启用）；chips 只读显示快照来源，不可跨会话串。
- `⌘K` 浮层：保留；AI 结果可点「在右侧继续」→ 新会话（或当前会话）打开右侧栏并带入该次对话；`Esc` 关浮层。

### D8 旧形态移除、快捷键与 Esc 顺序

- 删除 `src/components/ai/AiBubble.tsx`、`src/components/ai/AiDockedPane.tsx`；`PaneTreeView.tsx` 移除 `kind === "ai"` 的 leaf 渲染 / header / 停靠菜单项；`stores/index.ts` 移除/停用 `dockAiPane` / `undockAiPane` / `AI_PANE_ID` 的 AI leaf 用法（保留导出需谨慎，若无调用方一并删）；`StatusBar.tsx` 移除 `data-ai-entry` 星芒按钮；`App.tsx` 移除 `<AiBubble />`；`useAiEntry` 移除 `dock/undock/toggleForm`（改为 `toggleAgentSidebar`）。
- 入口：`PaneToggleRight` 点击 → `toggleAgentSidebar()`；`⌘⇧A` → 同一命令。`keybindings.default.json`：`global-ai-bubble` → `global-agent-sidebar`（keys 不变 `⌘⇧A`，command `toggle-agent-sidebar`，label 保留「切换右侧 Agent 边栏」）；`commands.default.json`：`toggle-ai-form` → `toggle-agent-sidebar`；`appDispatch.ts` `APP_FALLBACK_COMMANDS` 同步；`shortcuts.ts` `FALLBACK_SHORTCUTS` 的 `id` / command 同步。
- Esc 顺序（全局 `dismiss-layer` + `CommandOverlay` capture 合流）：
  1. 快捷键总览（`shortcutsOpen`，现状最先）
  2. 确认卡（`pendingConfirm` / 建议确认卡）
  3. `⌘K` 浮层（`overlayOpen`）
  4. 右侧栏收起（关闭 `agentSidebarOpen`，保留会话）
  5. 全屏（`fullscreenPaneId`）
  6. 沉浸（`readingMode`）
  - `CommandOverlay` 的 capture Esc 只处理「确认卡 → 关浮层」并保留 `stopPropagation`，不跨级。

### D9 用户状态存储布局

- `user-state/` 下新增子目录：`suggestions/<turnId>.json` + `audit.jsonl`；`evidence/<evidenceId>.json`；`sessions/<sessionId>.json`。沿用 `config.rs::user_state_dir(base)`；新增辅助 `user_state_subdir(base, name)` 或直接 `user_state_dir(base).join(...)`；清数据 `UserState` 作用域一并清理（既有语义）；绝不写 `index/` 或 `state/state.json`。
- 原子写：临时文件 + rename；`suggestions` 状态更新先读后写并校验 revision（防并发覆盖）。

### D10 数据面与规格同步

- 数据面六栏表见下节；`design.md` / `proposal.md` / `tasks.md` 命中的「快捷键 / 图标 / 开关」关键词由 `cw-data-surface.sh new` / `tickets` / `diff` 机检。
- `docs/design/system/spec.md` 追加 `### 7.9 右侧 Agent 边栏尺寸`（宽度默认 360px、可拖拽 280–560，取 token 名 `--agent-sidebar-width` / `--agent-sidebar-min-width` / `--agent-sidebar-max-width`；与既有 §3 / §5 规则一致）——由 1.2 落。
- `docs/design/approved/layout-portal/spec.md` §9.1/§11 勘误 + `docs/design/approved/README.md` 勘误索引一行（旧 AI 两形态被右侧 Agent 边栏会话模型取代）。
- 规格 delta：`ai-agent`（MODIFIED AI-1 + ADDED 5 条）、`ai-entry`（MODIFIED AE-4 + ADDED 右侧 Agent 边栏会话模型）、`navigation`（REMOVED AI 两形态 + ADDED 右侧 Agent 边栏（全局列））、`document-service`（MODIFIED 派生索引与用户状态分层 + ADDED 用户状态文件布局）。

### D11 兼容 spike（§9-6）

- 先行票 1.1：用本机 `biaoyue/openai` keyring（`~/Library/Application Support/dev.biaoyue.app/user/settings.json`：`openaiEndpoint=https://api.openai.com`、`openaiModel=gpt-4o-mini`）构造 3 组提示 + 证据包，统计模型输出 `[[ev:ID]]` 的遵循率与失败模式（未知 ID / 漏引用 / 变体格式 / 输出路径）；原始响应与统计落 `.artifacts/agent-citations-suggestions/`（不落密钥）。若 key / 网络不可用 → 记录 blocker 并跑离线解析回归（不虚报遵循率）。结论若要求改默认策略（如增加一次重试），在票上记录并同步 D1。

## 数据面

> 触发信号：`DATA_SURFACE_KEYWORDS` 含「快捷键」「图标」「开关」（本 change 改 `⌘⇧A` 键位 / 右侧栏入口 / 命令目录）；`DATA_SURFACE_PATHS` 含 `src/ui/icons.ts` 等（`sparkle` 保留注册）。不新增 `config.rs` 字段（宽度记忆走既有前端本地存储；会话 / 建议 / 证据走 `user-state/`）。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.9 | — | 右侧 Agent 边栏宽度 / 布局条款（1.2 先补；票面视觉锚点引用条款号，不写裸像素） |
| 存储 | src-tauri/src/resources/keybindings.default.json | keybindings | `global-agent-sidebar`（`⌘⇧A` → `toggle-agent-sidebar`）替换 `global-ai-bubble`；`commands.default.json` 同步 `toggle-agent-sidebar`；未知项过滤并聚合告警 |
| 校验 | src-tauri/src/surfaces.rs | validate_keybinding_item | 键位项字段 / 类型 / 三修饰键 / 冲突校验；未知 command 被拒 |
| 桥接 | src/lib/keybindings/appDispatch.ts | APP_FALLBACK_COMMANDS | 键位 → command 映射全量校验、原子替换与回读；`global-agent-sidebar` → `toggle-agent-sidebar` |
| 消费 | src/lib/shortcuts.ts | FALLBACK_SHORTCUTS | 显示与派发读数据面当前有效键位；`toggle-agent-sidebar` 由 `App.tsx` 派发到 `toggleAgentSidebar` |
| 回滚 | snapshots/ | restore_surface_snapshot | 写前快照（最近 10 份），`restore_surface_snapshot` 一步回退快照 |

`./scripts/cw-data-surface.sh new agent-citations-suggestions` 的原始输出（G0 阶段二）见下：

```
==> 数据面六栏（new）: agent-citations-suggestions
  ✅ 六栏齐全
```

## 判定面（面 × 状态）

| 消费面 | 首开 | 切换 / 交互 | 取消 / 关闭 | 重启 | 备注 |
|---|---|---|---|---|---|
| 右侧 Agent 边栏（会话宿主） | 右栏默认关；点右图标 / `⌘⇧A` 打开 | 多会话切换、新建、重命名 | 收起保留会话；`Esc` 按层级 | `user-state/sessions/` 恢复历史 | 非 pane leaf；宽度拖拽记忆 |
| 上下文 chips | 打开文档显示当前文档 chip | 切换文档 / 选区更新 chips | 移除附加浏览器页签 chip | —— | 数据源 chip 第二波启用 |
| Agent 回合（进度 / 取消） | 发送后显示阶段进度 | 工具调用进度更新 | 点取消 → `agent_cancel` → 无后续工具调用 | —— | 逐 token 不在本 change |
| 引用 chip / 锚点定位 | 回答出现引用 chip | 点击 → 来源定位（docx/xlsx/drawio/md） | 未知锚点 → 顶部 + 提示，无残留异常 | —— | 跨文档打开目标页签 |
| 当前文档问答（docx/xlsx/drawio/md） | 打开文档即可提问（无 source/索引） | 不同格式结构读（blockKey / sheet+range / page / heading） | 无引用结论 → warning | —— | 11 工具；拒绝路径参数 |
| 证据卡 | 选区 / 证据包卡「存为证据卡」 | 右栏证据卡列表查看 / 引用 | —— | `user-state/evidence/` 恢复 | 绝不进 index |
| Pending Suggestion | 模型产出 → 建议卡（diff） | 接受 → 单 CM6 事务；批量 / 单 hunk | 拒绝只改状态；stale 不覆盖；目标关闭结构化失败 | `user-state/suggestions/` 状态恢复 | `audit.jsonl` append-only |
| 旧 AI 形态 | `AiBubble` / `AiDockedPane` / 状态栏星芒数 = 0 | —— | —— | —— | e2e 迁移为新模型 |
| keybindings / icons 数据面 | `⌘⇧A` 默认项新 id | 用户覆盖键位生效 | 恢复默认 | 读 `keybindings.json` 合并 | `cw-data-surface.sh diff` 通过 |

## Migration Plan

- `AgentReply`：`tool_calls: string[]` → `toolCalls: ToolCallSummary[]`（唯一消费方 `useAiEntry`，同一票内改造；无外部消费方 / 无持久化历史）。
- `useAiEntry` store：`form/bubbleOpen/bubbleRect/dock/undock/toggleForm` 删除；`messages/snapshots/undo*` 迁入活动会话对象（内存态一次迁移）；`AiForm` 类型删除。
- 快捷键：`keybindings.default.json` / `commands.default.json` 旧 id `global-ai-bubble` / `toggle-ai-form` 替换为新 id；若用户 `user/keybindings.json` 仍含旧 id（未知 command）→ 校验过滤并聚合告警（既有 `validate_keybinding_item` 语义），不迁移旧覆盖。
- `AI_PANE_ID` / `kind: "ai"` 的 leaf：`dockAiPane` / `undockAiPane` 调用点清空；旧持久化的 pane 布局若含 `kind:"ai"` → 归一为普通空 pane 或丢弃（实现时在 restore 路径做防御）。
- 数据迁移：无磁盘历史会话；`user-state/` 三子目录为首次创建；清 `UserState` 作用域会一并清（既有行为，UI 明示）。
- 回滚：`git revert <merge-commit>`；数据面写前快照 + `restore_surface_snapshot`。

## Risks / Trade-offs

| 风险 | 处置 |
|---|---|
| `AgentReply` 字段破坏性变更（`tool_calls` → `toolCalls`） | 同一票内改前后端；`WRITE_TOOLS` 判定改 `some(c => ...)`；Rust/前端单测覆盖；无外部调用方 |
| 引用解析误删用户文本（模型输出包含 `[[ev:` 非引用用途） | 只处理 `[[ev:<id>]]` 完整模式；无 `ev-` 前缀的方括号原样保留；e2e 断言无残留 `[[ev:` |
| 多 pane 路由取错格 | 禁止 `getPanelEditorView` 回退；快照冻结 `panelId+tabId`；e2e 两 pane 对测 |
| 建议过期覆盖用户新编辑 | 接受前 flush + live revision/anchor 双重校验；不一致直接 stale 不写；单测 + e2e 反事实 |
| 用户状态与派生态混淆 | 全部落 `user-state/` 子目录；清数据作用域测试；断言 `index/` 无新增 |
| 移除旧 AI 形态导致既有 e2e 大面积红 | 同票迁移 `ai-forms.spec.ts` / `acceptance-walkthrough.spec.ts` / `pane-toggles.spec.ts` 的旧断言为新模型断言（不删覆盖） |
| keybindings 旧用户覆盖残留旧 command | 校验过滤 + 聚合告警；新默认项生效需重启/热载（既有 `surface:changed` 路径） |
| 右栏宽度无设计条款 → 票面写裸数值 | 1.2 先补 design-system §7.9（条款号引用）；实现前 CI 自检 |
| WKWebView 渲染/焦点差异 | headless e2e 作为守卫；交付说明标「需真机确认」清单（3.1 汇总） |
| 大 change（11 票）集成漂移 | 按依赖顺序串行；每完成 ≤4 票做 QG-6 集成 checkpoint（浏览器打开一次记录「用户现在能看到什么」）；3.1 全链汇验 |
