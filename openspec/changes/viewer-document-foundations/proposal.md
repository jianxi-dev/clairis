## Why

标月定位是「本地个人文档工作台」，Office / 图表文档是高频本机资料。现状四处缺口（均在本 worktree `9a07e7e1` 实测）：① Office 文档在左侧阅读空间不可见——前端类型表与 Rust 文档扩展名清单缺 xlsx/pptx，Word/Excel/PPT 落入纯文本或被排除在最近/分类/搜索之外；② 六格式只读 view 共用 Markdown 排版、无样式隔离，Excel 的被 `table{width:100%}` 撑成竖排；③ 左栏仍是「鼠标滑入唤出 + 12px 边缘条」旧交互，标题栏没有左/右栏开关图标；④ 智能层底座不安全——文件命令接受任意绝对路径，可重建的派生索引与不可重建的用户状态未分层。

这一层是后续格式保真（DOCX/XLSX/DRAWIO/PPTX/EXCALIDRAW）与文档智能（引用/建议/数据源/浏览器 Agent）的地基；不先做实，缺陷会从底座长出来。本 change 对应 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.1 第一波第 1 项。

## What Changes

- **安全底座（新能力 `document-service`）**：新增受控「文档服务」通路——用户经界面打开任意文件时，宿主签发**临时 `DocumentHandle`**（canonical 路径 + 文件身份 + 内容 sha256 revision），只读、只对当前文档；新智能代码不再调用任意绝对路径命令（`open_file_direct` / `save_file` / `read_file_base64`），只接受内部句柄或 `source_id + docKey`。**本 change 只落临时句柄与只读边界，不落完整数据源管理**（归 `data-sources-local-index`）。
- **存储分层**：可重建的**派生索引**与不可重建的**用户状态**（建议 / 证据 / 数据源配置）分离；「清数据」入口区分作用域并在 UI 明示（清索引 ≠ 清用户状态）。
- **只读格式查看外壳（`reading`）**：各只读 view 独立样式作用域，不再共用 `.preview-content` 通用排版；修正表格被强制撑满导致的 Excel 竖排；docx 渲染关闭 altChunk/远程资源/脚本并做 DOM 净化；per-viewer CSP / 独立 sandbox（drawio/SVG），不靠全局收紧 CSP。补齐 docx `vbaProject.bin` 宏检测（对齐 xlsx/pptx）。
- **左栏两态 + 左右栏图标（`navigation` + `application-shell`）**：`railState` 由三态（折叠/悬停浮层/钉住）收敛为**显示/隐藏两态**；删 12px `rail-edge` 边缘条与 hover 唤出；保留钉住宽度拖拽记忆，默认宽度 240→280；标题栏红绿灯右侧加全局「左边栏」图标（点击/`⌘\`），窗格最右侧加全局唯一「右边栏」图标（点击/`⌘⇧A`）。旧快捷键 `⌘⇧X`/`⌘⌥\` 语义随 hover 取消一并废弃并在规格写明迁移。
- **Office 类型可见 + 文档扩展名（`file-management`）**：前端类型表（kind/ORDER/LABELS/图标/类型色）与 Rust `DOC_EXTENSIONS` 同时补齐 docx/xlsx/pptx，使 Office 文档进入最近/分类/搜索/打开框；两套图标表同步（避免入口漂移）。
- **`SourceRef` 结构契约**：落地统一 `SourceRef`（sourceId/docKey/kind/title/locator/quote/revision/capturedAt），`docKey` 为持久身份、`revision` 单独记录用于 stale 检测。本 change 只落契约（类型 + 序列化形状）。
- **规格陈旧修正（`ai-agent`）**：`ai-agent` AI-1「五个工具」与实现（7 个）不符，一并修正（不改工具集）。
- **测试基建**：新增六格式只读 view 的 e2e + 夹具样本 + 契约测试骨架（现状 e2e 为零）。
- **依赖审计**：审计现有第三方渲染依赖（license/版本/sha256/运行时资源），并为后续引入的 docx-preview / drawio viewer / Excalidraw 立同一审计规。

## Capabilities

### New Capabilities

- `document-service`: 受控文档读取通路——临时 `DocumentHandle` 的签发与只读约束、内部引用（句柄 / `source_id` + `docKey`）代替模型拼路径、`SourceRef` 统一结构契约、派生索引与用户状态的分层与清数据作用域。

### Modified Capabilities

- `reading`: 只读格式查看的外壳与样式隔离（独立作用域、修表格撑满、per-viewer CSP/sandbox）与 docx 宏检测补齐；扩展「零执行 / 打开入口 / 错误处理」口径覆盖外壳与宏。
- `navigation`: 阅读空间竖排栏由三态收敛为显示/隐藏两态（删 12px 边缘条与 hover 唤出、默认宽度 280）；新增左栏/右栏图标入口；快捷键家族迁移（废弃 `⌘⇧X`/`⌘⌥\`，`⌘\` 保持切换）。
- `application-shell`: 标题栏新增左栏/右栏面板切换图标的落位与可见性（红绿灯右侧 / 窗格最右），与红绿灯避让区共存。
- `file-management`: `DOC_EXTENSIONS` 登记 xlsx/pptx 并保持与 `BINARY_EXTENSIONS` 口径一致；Office 类型进入最近扫描 / 搜索 / 打开过滤。
- `ai-agent`: 修正 AI-1 工具计数与实现一致（5→7），不改工具集与循环语义。

## Impact

- 规格：`openspec/specs/{reading,navigation,application-shell,file-management,ai-agent}/spec.md`（delta）；新建 `openspec/specs/document-service/spec.md`。设计稿需同步 `docs/design/approved/layout-portal/spec.md` §4（阅读空间三态）与 §7（AI 双形态相关 shell）。
- 代码：`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` 加 xlsx/pptx、临时句柄签发 / 只读读取命令）；新增 `src-tauri/src/document_service.rs`（句柄 / canonical path / realpath / 只读约束 / `SourceRef`）；`src-tauri/src/docx_viewer.rs`（补 `vbaProject.bin` 检测）；`src/lib/fileType.ts` / `src/lib/railView.ts` / `src/ui/icons.ts` / `src-tauri/src/resources/icons.default.json`（Office 类型与图标）；`src/lib/railView.ts`（两态）/ `src/stores/index.ts`（railState）/ `src/components/Rail/ReadingRail.tsx`（删边缘条与 hover）/ `src/components/Content/PaneTreeView.tsx` + 标题栏（左右图标）；`src/lib/shortcuts.ts`（快捷键迁移）；六个只读 `*-Viewer.tsx`（样式隔离）/ `src/styles/reader.css`（修表格撑满）。
- 数据面：触及图标表 / 类型色 / 快捷键（`src/ui/icons.ts`、`src/editors/icons.ts`、`docs/design/system/spec.md` 类型色、`src/lib/shortcuts.ts`、`src/components/SettingsView.tsx` 在 `DATA_SURFACE_PATHS` 内或命中关键词信号），按 `docs/agents/data-surface.md` 在 design.md 写「## 数据面」六栏表。
- 无破坏性 schema 变更（不改 manifest / 配置字段）；无数据库迁移（索引未实现在本 change）。用户可见改动：Office 文档在阅读空间可见、格式查看有自己的阅读外观、左栏一按即显隐、标题栏左右图标可切换。
- **明确不做**：完整数据源管理与索引、格式保真升级、Agent 引用/建议/会话模型、浏览器 Agent、插件调用入口、任何 Office/PDF/图表写路径。
