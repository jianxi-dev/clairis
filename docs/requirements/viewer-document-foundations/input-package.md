# 需求输入包 — viewer-document-foundations

## 来源可追溯

- 定稿设计文档：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`（状态：最终方案 v3，Codex 三轮终审通过，**可进入 OpenSpec 拆票**；含 v4/v5/v6 三轮用户反馈修订）。本 change 对应其 §8.1 第一波第 1 项；依据 §一（结论 1/3/4/9/10）、§三（五格式方案表）、§四（`DocumentService`/存储分层）、§5.1.1（左栏升级）、§5.1.2（左右栏开关与 Agent 入口精简）。
- 规格票：GitHub issue #2760（`[spec][change=viewer-document-foundations]`，需求定义面与对账锚点）。
- 输入对账：#2760 的 `## 输入对账` 评论（七列表，覆盖文档全部用户反馈与新增需求，19 条，逐条有处置）。
- 基线：`fix/format-viewer-quality`（`9a07e7e1`）。
- 前序 change：`format-readonly-docx`／`format-readonly-xlsx-pptx`／`format-readonly-diagrams`（2026-12-14 已归档入 main）交付了六格式「只读打开」的最小子集；本 change 在其上补基座（权限边界/存储分层/外壳/契约/左栏两态/类型可见），不重做只读打开。

## 空白显式化

- 无遗留 `open-question`：左右栏命名（复用 `collapsed/pinned` vs 新名 `hidden/visible`）、默认宽度（240→280）、图标位置（红绿灯右侧 / 窗格最右）、Agent 入口精简的落点归属（shell 归本 change、会话模型归后续 change）均由对账表 #2–#5 给出处置。
- **明确不做（本 change）**：完整数据源管理（`sources.json`、source 命令族 `source_add/list/update/remove/archive`、解析链、scope chip）、SQLite 索引 worker 与 CJK FTS5、`workspace_search`/`table_query` 工具（归 `data-sources-local-index`）；格式保真升级（DOCX `docx-preview`、XLSX 样式矩阵、DRAWIO 官方 viewer、PPTX 子集、EXCALIDRAW 导出，归 `format-fidelity-a`/`format-fidelity-b`）；Agent 结构化引用 / 取消 / 建议事务 / 右侧栏会话模型（归 `agent-citations-suggestions`）；浏览器 Agent（归 `browser-agent-*`）；插件调用入口（归 `plugin-invocation`）；任何 Office/PDF/图表的写路径。
- **不阻断的空白**：`index.sqlite` 的最终 schema（第二波定稿，本 change 只落「派生索引 vs 用户状态」分层与清数据作用域边界，不落索引实现）；第三方新依赖（docx-preview 等）的 sha256 具体值（引入时随保真 change 落审计账，本 change 先审计**现有**依赖并立规）。

## 一手证据

现状缺口（均在本 worktree `9a07e7e1` 实测）：

- **类型可见性**：`src/lib/fileType.ts:10-21`（`FileTypeKind` 11 种，无 docx/xlsx/pptx）、`:38-80`（`EXT` 映射缺 office）、`:87`（未知扩展名回落 `"text"`）；`src/lib/railView.ts:84-96`（`RAIL_KIND_ORDER` 同 11 项）、`:98-110`（`RAIL_KIND_LABELS`）；`src-tauri/src/commands/file.rs:27-59`（`DOC_EXTENSIONS` 含 docx，**不含 xlsx/pptx**）、`:69-73`（`BINARY_EXTENSIONS` 含三者）、`:90-95`（`is_supported_document` 只查 `DOC_EXTENSIONS` → xlsx/pptx 被排除在最近扫描/搜索）。
- **viewer 外壳/样式**：`src/styles/reader.css:1041-1048`（`.preview-content table { width: 100% }` 撑满 → xlsx 竖排）；`src/components/Content/{Docx,Xlsx,Pptx,Drawio,Excalidraw,Xmind}Viewer.tsx` 全部 `className="preview-content *-readonly"`（如 `DocxViewer.tsx:197`、`XlsxViewer.tsx:144`），而 `*-readonly` 类在 `src/styles/` 内 **0 定义**（无隔离）。
- **路由**：`src/components/Content/ContentArea.tsx:1473-1492`（`fileKind` 六分支 + `PreviewView` 兜底）；`src/stores/index.ts:299-309`（`isReadonlyPreviewKind`）。
- **DOCX 宏检测缺口**：`src-tauri/src/docx_viewer.rs:81`（`detect_docx` 仅查 ZIP magic + `word/document.xml`，**无** `vbaProject.bin` 检测）；对照 `src-tauri/src/xlsx_viewer.rs:31`（`VBA_PROJECT_ENTRY = "xl/vbaProject.bin"`）、`src-tauri/src/pptx_viewer.rs:32`（`ppt/vbaProject.bin`）均有检测。
- **左栏三态**：`src/lib/railView.ts:13`（`RAIL_EDGE_PX = 12`）、`:15`（`RAIL_WIDTH_PX = 240`）、`:26`（`RailState = "collapsed" | "hover" | "pinned"`）、`:37-50`（`nextRailState`）；`src/stores/index.ts:618`（`railState: "collapsed"`）、`:619`（`railPinned: false`）、`:625`（`railSection: "recent"`）；`src/components/Rail/ReadingRail.tsx:1736-1748`（折叠态 `rail-edge` 按钮）、`:1096-1123`（hover 唤出/收回）。
- **标题栏/红绿灯**：`src-tauri/tauri.conf.json:23-24`（`titleBarStyle: Overlay`、`hiddenTitle: true`）；`src/components/Content/PaneTreeView.tsx:58`（`WINDOW_CONTROLS_RESERVE_PX = 78`）、`:549-555`（`window-controls-reserve` 仅留白，**无**面板切换图标）。
- **快捷键**：`src/lib/shortcuts.ts:90-98`（`global-reading-rail = ⌘\`）、`:99-105`（`global-rail-pin = ⌘⌥\`）、`:106-113`（`global-rail-pin-hidden = ⌘⇧X`）、`:131-138`（`global-ai-bubble = ⌘⇧A`）；`src/lib/keybindings/appDispatch.ts:22-29`。
- **AI 入口**：`src/components/ai/AiBubble.tsx:12-14`（`AI_BUBBLE_W/H/GAP` = 285/260/16）；`src/components/ai/AiDockedPane.tsx`；`src/components/StatusBar.tsx:437-453`（`data-testid="ai-entry"` 星芒常驻入口）；`src/hooks/useAiEntry.ts:30`（`AiForm = "bubble" | "docked"`）。
- **安全底座**：`src-tauri/src/commands/file.rs`（`open_file_direct:374`、`save_file:414`、`read_file_base64:767` 均接受任意绝对路径）；`src-tauri/src/commands/search.rs:260`（`search_documents` 扫 `dirs::home_dir()`）。
- **测试现状**：六 viewer 有 Rust 内联单测（`docx_viewer.rs:674-1028` 等）与前端组件测试（`src/__tests__/components/*Viewer.test.tsx`），但 `e2e/` **无任何 viewer `.spec.ts`**，`e2e/fixtures/` **无** Office/图表样本；mock 桥 `e2e/mocks/tauri-mock.js:1107-1308` 已提供六命令 mock。

## 冲突显式

1. **左栏三态 vs 两态（需求演进，非笔误）**：策略文档 §十四（v5）要求左栏收敛为「显示/隐藏」两态、取消 hover 唤出；而现行 `openspec/specs/navigation/spec.md:294`（阅读空间竖排栏三态：折叠 12px / 悬停浮层 240px / 钉住 240px）与 `docs/design/approved/layout-portal/spec.md` §4（三态）**相反**。裁决：以用户 v5 反馈为准，在本 change 内完成规格修订（改 `navigation` §294 与 `layout-portal` §4），不静默挑一支。旧快捷键 `⌘⇧X`（固定隐藏）/`⌘⌥\`（固定/悬停）语义随之废弃并在规格写明迁移。
2. **Agent 入口精简跨两个 change**：策略文档 §5.1.2 的「移除 285×260 小窗、移除分栏 AI leaf、状态栏星芒由右栏图标替代、右侧 Agent 边栏会话模型」中，**会话模型**归 `agent-citations-suggestions`；本 change 只落**左右栏图标与左栏两态**这一 shell 部分。二者共享同一 shell 底座，避免在两个 change 重复造。
3. **`DOC_EXTENSIONS` 语义**：现 `docx` 同时在 `DOC_EXTENSIONS`（进最近扫描）与 `BINARY_EXTENSIONS`（不 read_to_string）；`xlsx/pptx` 仅后者。裁决：把 `xlsx/pptx` 补进 `DOC_EXTENSIONS`，与 docx 口径一致；须同步既有测试 `file.rs` 中 `doc_extensions_are_not_binary` / 文档断言。
4. **`ai-agent` 规格陈旧**：`openspec/specs/ai-agent/spec.md:8`（AI-1）写「五个工具」，实现为 7（`src-tauri/src/ai_agent.rs:232-348`）。裁决：本 change 触及 Agent 语境时顺带修正计数，不改工具集。
5. **`SourceRef` 落点**：策略文档 §5.3 给 `SourceRef` JSON；本 change 只落**结构契约**（类型定义 + 序列化形状），不落索引/存储（第二波）。裁决：契约在前端与 Rust 各定义一次并保持一致字段名，避免后续两套漂移。

## 验收锚点

见 `openspec/changes/viewer-document-foundations/anchors.md`：`A-1.x`…`A-n.x`（`exact` / `state-machine`；无 `perceptual` 除非本 change 建 `baseline/`）。来源为本输入包的 `file:line`、`#2760` 的规格条目、设计文档条款与本次实测。锚点门与一致性制品（`conformance.json` + `baseline/*.png` + 哈希锁）在 G0 阶段二 / G0-POST 由 `./scripts/cw-conformance.sh generate|lock|verify` 机检。
