## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」与 §4 优先级 6–8 裁定：格式只读按成本升序落地，**docx 是第一档**（优先级 6）。裁定同时明确实现路线——**Rust 做扩展名 / magic 检测 + 受限解包 + 资源配额，专用 viewer 解成受控文档节点，不进 CM6；不拿 Markdown 当通用中间表示**。

现状标月能**导出** `.docx`（`export` 域 EX-5，`src/lib/export/docx.ts`），但**不能打开** `.docx`：`DOC_EXTENSIONS` / `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs:27-46`）都不含 `docx`，打开对话框选不中、拖入被 C-2「全部校验通过才打开」整体拒绝；`FileKind`（`src/types/index.ts:6`）与 `detectFileKind`（`src/stores/index.ts:262`）也无 docx 分支。用户拿到一份 Word 文档，标月给不了「能看」这个最基础的能力。

本 change 交付优先级 6：**只读打开 `.docx`**——检测 → 受限解包 → 解析 `word/document.xml` 为受控文档节点 → 专用只读 viewer 渲染。**不编辑、不存回 docx**；用户诉求本体是「能看」。

## What Changes

- **检测（Rust）**：按扩展名 + magic 识别 docx（ZIP 容器，含 `word/document.xml`）。扩展名命中但 magic / 结构不符 → 可读错误，不崩、不静默当文本读。
- **受限解包 + 资源配额**：复用 `extract_zip`（`src-tauri/src/extension_packages.rs:1685`）的路径安全（拒绝对路径 / `..` / symlink）与配额常量（`MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES`），只读 `word/document.xml` 及必要的最小关系 / 样式集；超限整体失败 + 聚合告警，不产生部分结果。
- **受控文档节点**：解析 `word/document.xml` 为受控节点集（段落 / 标题 / 文本 run / 表格 / 列表的最小集合），**不转 Markdown、不进 CM6**；前端新增只读 view 模式（`FileKind` 增加 `docx`，`PreviewView` 增加 docx 只读分支）。
- **零执行**：不运行 docx 内任何脚本 / 宏 / 外链资源；不解析为可执行内容，只取文本与结构。
- **打开入口 + 错误处理**：`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` / `detectFileKind` / 文件类型图标与类型色登记 docx；打开失败给可读错误态。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：新增「docx 只读查看」requirement——检测（扩展名 + magic）、受限解包与资源配额、`word/document.xml` → 受控文档节点、只读 viewer 渲染、零执行、打开入口与错误处理；明确不做编辑 / 保存 docx、复杂排版（浮动图 / 艺术字精确还原）、宏。

## Impact

- 规格：`openspec/specs/reading/spec.md`（新增 docx 只读查看 requirement：检测 / 受限解包配额 / 受控节点解析 / 只读渲染 / 零执行 / 错误处理）。
- 代码：`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` 登记 docx、docx 打开走解析而非 `read_to_string`）、新增 `src-tauri/src/docx_reader.rs`（检测 + 受限解包 + `word/document.xml` 解析为受控节点）、`src-tauri/src/lib.rs`（命令注册）、`src/types/index.ts` 与 `src/stores/index.ts`（`FileKind` 增 `docx`、`detectFileKind`、`isMediaKind` 口径）、`src/components/Content/PreviewView.tsx`（docx 只读分支）、`src/lib/fileType.ts`（类型色 / 图标）、`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json`（docx 图标概念）。
- 数据面：触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内），按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（不改 manifest / 配置字段 / 既有包行为）；无数据库迁移。用户可见改动：打开对话框可选中 `.docx`；拖入 `.docx` 可打开为只读视图；打开失败出现可读错误态。
- 明确不做：编辑 / 保存 docx、复杂排版（浮动图 / 艺术字精确还原）、宏、脚本与外链资源（零执行铁律）。
