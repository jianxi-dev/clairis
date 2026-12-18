# 需求输入包 — agent-citations-suggestions

## 来源可追溯

- 总方案（定稿设计稿，explorations 第 6 层，本 change 以其为准经用户确认）：`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.1 第一波第 3 项 + §7.1（Agent 循环升级：工具面 / 取消与流式 / 上下文快照 / 证据包与 `AgentReply` 结构化引用）、§7.2（Pending Suggestion 事务）、§5.1.2（左右边栏与 Agent 窗口精简）、§5.3（`SourceRef`）、§9-6（Agent 兼容 spike）、§8.3（验收标准）。
- 用户消息（2026-12-18）：「下一张 change：agent-citations-suggestions（总方案 §8.1 第一波第 3 项）…」+ 交接文档 `handoff-biaoyue-agent-citations.md`。
- 规格票：GitHub issue [#2855](https://github.com/jianxi-dev/clairis/issues/2855)（需求定义面与对账锚点）。
- 输入对账：#2855 的 `## 输入对账` 评论（14 条，逐条有处置；用户 2026-12-18 确认「全按默认」）。
- 前序 change（均已归档，main `13d3a5f9`）：
  - `viewer-document-foundations`（2026-12-17）：`document_service.rs` 临时 `DocumentHandle` 只读边界；`SourceRef` 契约；`user-state/` / `index/` / `user/sources.json` 分层与清数据作用域；左右栏图标（`panelLeft` / `panelRight`）与 `⌘\` / `⌘⇧A` shell；Office 类型可见。
  - `format-fidelity-a`（2026-12-18）：DOCX `docx-preview` + Rust 结构 `blockKey` 锚点 + citation spike 通过（14/14）；XLSX 模型扩展 + 虚拟网格；DRAWIO 官方 viewer 沙箱 + 多页。
  - `rail-hover-overlay`（2026-12-18）：左侧栏隐藏态悬停浮层与拖线收起。
- 基线：worktree `/Users/mason/ToHighs/clairis-format-viewer`，分支 `feat/rail-hover-overlay-archive`，`HEAD = origin/main = 13d3a5f9`。

## 空白显式化

- **无遗留 `open-question`**：14 条对账条目全部给出 ★ 默认并获用户「全按默认」确认；无处置列为「待确认 / 需你裁决」。
- **已裁定的默认口径**（详见 #2855 对账表）：
  - 变更不拆（单 change）；§9-6 spike 作先行票，用本机已配置 OpenAI 实测（不可用则如实记阻塞 + 离线解析回归）。
  - 引用校验：非法引用剥离 + warning（不失败重试）；无引用结论仅 warning；`toolCalls` 项 `{name, argsSummary, durationMs, resultBytes, truncated?}`。
  - 工具治理：单工具超时 15s（不中止整轮）；结果 8KB/次、40KB/轮顺序累计截断 + 结构化标识；并发上限 = 1（顺序）；仅阶段+工具调用进度事件。
  - 快照：发送瞬间冻结、固定发起 `panelId+tabId`、取 `Tab.documentHandle`；证据包字段类型 + `ev-<n>` + `unitKind` 闭集 + `score` 0..1 + `gaps: string[]`；证据卡 `user-state/evidence/<evidenceId>.json`。
  - 当前文档问答：docx/xlsx/drawio + markdown；工具名按 §7.1 四名（合计 11 个）；结构读走句柄 id 注册表。
  - Pending Suggestion：`user-state/suggestions/<turnId>.json`；anchor `{kind:"range", from, to, headingPath, beforeHash}`；多 hunk 独立接受/拒绝；审计 `audit.jsonl`；建议卡不走 `aiConfirmDensity` 静默档。
  - 右侧 Agent 边栏：`user-state/sessions/<sessionId>.json` 持久化；会话列表在右栏顶部；chips 实装当前文档/选区/附加浏览器页签；右栏为全局列；Esc 顺序含快捷键总览（现状最先）→ 确认卡 → `⌘K` 浮层 → 右侧栏收起 → 全屏 → 沉浸；`global-agent-sidebar` / `toggle-agent-sidebar` 默认键位改名。
- **不阻断的空白**（实现前补齐、不阻塞拆票）：
  - 右侧 Agent 边栏默认宽度 / 拖拽范围需先补 `docs/design/system/spec.md` 布局条款（候选 360px / 280–560）；实现前补条款，不写裸数值到票面。
  - `unitKind` 闭集与 `anchor` 字段精确命名在 design.md / spec delta 中定稿；`text` 截断与 UTF-8 边界规则实现时按 8KB 字节上限执行。
  - 旧对话/快照/撤销态当前仅内存态（`useAiEntry` 无持久化）：迁移意指把内存态搬入会话对象并首次落盘；不存在历史磁盘数据。
  - §9-6 仅能覆盖本机已配置 OpenAI 一家（跨 provider 遵循率需用户另给 key）；spike 票据实写明覆盖范围。

## 一手证据

现状核对（本 worktree `feat/rail-hover-overlay-archive` = main `13d3a5f9` 实测）：

- **Agent 循环**：`src-tauri/src/ai_agent.rs:12` `MAX_TURNS = 8`、`:13` `MAX_REPEATED_TOOL_ERRORS = 3`、`:232` `tool_schemas()`（7 工具）、`:688` `dispatch_tool`、`:882` `AgentReply { text, turns, tool_calls }`、`:894` `run_loop_with_limit`（顺序 `for call in &response.tool_calls`；无 turnId / 取消 / 超时 / 裁剪 / 进度）。`src-tauri/src/commands/ai_agent_cmd.rs:35` `run_agent_turn` 只接 `messages`。`openspec/specs/ai-agent/spec.md:6` AI-1 写死七工具与 8 轮。
- **文档服务**：`src-tauri/src/document_service.rs:27` `DocumentHandle`、`:74` `SourceRef`、`:336` `document_open_handle`、`:344` `document_read_handle`（仅文本）。结构读命令 `src-tauri/src/docx_viewer.rs:496` `read_docx_structure_document`、`src-tauri/src/xlsx_viewer.rs:1054` `read_xlsx_model`、`src-tauri/src/drawio_viewer.rs:690` `read_drawio_pages` 均收 `path: String`（`lib.rs:703-710` 注册）。用户状态目录：`src-tauri/src/config.rs:553` `USER_STATE_DIR = "user-state"`、`:563` `user_state_dir`。
- **DOCX 锚点**：`src-tauri/src/docx_viewer.rs:386` `DocxStructureUnit`、`:447` `compose_block_key`；`src/lib/docxRender.ts:176` 打 `data-biaoyue-anchor`；spike 结论 `e2e/fixtures/viewers/sample-fidelity.docx.spike-notes.md`（14/14，三类形态）。
- **前端 AI**：`src/hooks/useAiEntry.ts:30` `AiForm = "bubble" | "docked"`、`:122-124` `form/bubbleOpen/bubbleRect`、`:292` 默认 `form: "bubble"`、`:534` `toggleForm`；`src/components/ai/AiBubble.tsx:108` `data-ai-bubble`；`src/components/ai/AiDockedPane.tsx:10` `data-ai-docked`；`src/components/StatusBar.tsx:440` `data-ai-entry` 星芒；`src/App.tsx:40` 挂 `AiBubble`、`:1660` `<AiBubble />`、`:1237-1257` `dismiss-layer` Esc 顺序（shortcutsOpen → pendingConfirm → docked/bubble → hardcore → fullscreen → readingMode）；`src/components/Content/PaneTreeView.tsx:58/273` `AiDockedPane`、`:337-365` `PaneToggleRight`（点击 `toggleForm`）；`src/stores/index.ts:92` `AI_PANE_ID = "ai"`、`:1937` `dockAiPane`、`:1965` `undockAiPane`。
- **快捷键数据面**：`src-tauri/src/resources/keybindings.default.json:74-84`（`id: "global-ai-bubble"`、`command: "toggle-ai-form"`、label 已是「切换右侧 Agent 边栏」）；`src-tauri/src/resources/commands.default.json:335` `toggle-ai-form`；`src/lib/shortcuts.ts:125-127`；`src/lib/keybindings/appDispatch.ts:28`；`src-tauri/src/surfaces.rs:231` keybindings 面登记、`:1232` `validate_keybinding_item`、`:659` `validate_icon_item`。
- **Tab/Editor 路由**：`src/types/index.ts:268` `Tab`（`:295` `documentHandle?: DocumentHandle`）、`:307` `DocumentHandle`、`:321` `SourceRef`；`src/stores/index.ts:958` 打开文件时写 `documentHandle`；`src/editors/editorRef.ts:48` `getEditorView(panelId)`、`:53` `getActiveEditorView`、`:69` `getPanelEditorView`（含回退 active view 分支）。
- **规格现状**：`openspec/specs/navigation/spec.md:374`「AI 两形态」（状态栏星芒唯一入口 / 小窗 285×260 / 停靠 leaf / `⌘⇧A` AI 小窗）；`:500` 快捷键家族；`:818`「左右栏切换图标」（已写右侧 Agent 边栏 + `⌘⇧A`）；`openspec/specs/ai-entry/spec.md` AE-1..AE-5；`docs/design/approved/layout-portal/spec.md:183/235`（旧 AI 两形态 / `⌘⇧A` AI 小窗）。
- **运行环境**：`~/Library/Application Support/dev.biaoyue.app/user/settings.json` 配置 `openaiEndpoint=https://api.openai.com`、`openaiModel=gpt-4o-mini`；keychain 存在 `biaoyue/openai` 条目（未读取密钥内容）。`e2e/ai-forms.spec.ts`、`acceptance-walkthrough.spec.ts`、`pane-toggles.spec.ts` 依赖 `[data-ai-bubble]` / `[data-ai-docked]` / `[data-ai-entry]`。

## 冲突显式

1. **`navigation` 两条 requirement 互相矛盾**：「AI 两形态」（状态栏星芒唯一入口 + 小窗 + 停靠 leaf + `⌘⇧A` 切 AI 小窗）与 foundations 落地的「左右栏切换图标」（窗格最右 `panelRight` 图标切「右侧 Agent 边栏」、`⌘⇧A`）。裁决：本 change 以 §5.1.2 为准 MODIFIED「AI 两形态」为右侧 Agent 边栏会话模型，移除星芒/小窗/停靠 leaf；`docs/design/approved/layout-portal/spec.md` §9.1/§11 勘误登记（旧两形态被取代）。
2. **`ai-agent` AI-1 写死「七个工具」**：本 change 新增 `doc_outline` / `doc_read_units` / `suggestion_create` / `suggestion_list`（合计 11 个）；MODIFIED AI-1 同步工具集与 `tool_schemas()` 相关单测（既有单测名 `tool_schemas_cover_six_tools` 是陈旧命名，随改）。
3. **存储路径命名**：计划文 `state/suggestions/<turnId>.json` vs 已落地 `user-state/`（`USER_STATE_DIR`）；`state/state.json` 是派生状态。裁决：统一用 `user-state/suggestions/`、`user-state/evidence/`、`user-state/sessions/`，绝不进 `index.sqlite`，并在 spec delta 中写明。
4. **`aiConfirmDensity`（AE-4）与 Pending Suggestion**：前者对配置写有 `session-silent` / `never` 静默档；文档改动必须显式接受。裁决：建议卡不收 `aiConfirmDensity` 管辖——文档改动一律显式接受/拒绝；AE-4 仍只用于配置写。
5. **Esc 顺序现状与 §5.1.2**：现状 `App.tsx` `dismiss-layer` 无 `⌘K` 浮层/右侧栏项且 `CommandOverlay` 用 capture 先吞 Esc；裁决按「快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸」合流，`CommandOverlay` 的 capture 路径同步。
6. **`workspace_search` 超范围**：当前文档问答不依赖正式 source/索引；`workspace_search` / `table_query` 不启用。证据包只来自当前文档结构读取（`DocumentHandle`）。
7. **路径参数禁令 vs 既有结构读命令**：`read_docx_structure_document` / `read_xlsx_model` / `read_drawio_pages` 收 `path: String`；裁决不向模型暴露这些 path 参数，新增句柄路由结构读取（经 `document_service` 注册表解析 canonical path）。
8. **右栏宽度 token 缺口**：`docs/design/system/spec.md` 无右侧栏宽度条款；裁决实现 UI 前先补 design-system 布局条款，票面视觉锚点引用条款号，不写裸像素值。
9. **旧形态 e2e 依赖**：`e2e/ai-forms.spec.ts`、`acceptance-walkthrough.spec.ts`、`pane-toggles.spec.ts` 现有 `[data-ai-bubble]` / `[data-ai-docked]` / `[data-ai-entry]` 断言需随移除迁移为新会话模型用例（不删除覆盖，只迁移断言）。

## 验收锚点

见 `openspec/changes/agent-citations-suggestions/anchors.md`（`A-<n>.<m>`，`exact` / `state-machine`；无原型 `baseline/`，本 change 不建 perceptual 锚点）。来源为本输入包 `file:line`、`#2855` 对账表 #1–#14、总方案 §7.1 / §7.2 / §5.1.2 / §8.3、现行规格与一手观察。锚点门与一致性制品在 G0 阶段二 / G0-POST 由 `./scripts/cw-conformance.sh generate|lock|verify` 机检。
