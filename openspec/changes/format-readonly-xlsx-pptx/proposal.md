## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」与 §4 优先级 6–8 裁定：格式只读按成本升序落地，**docx（优先级 6）已交付并归档**，本 change 交付**第二档 xlsx / pptx（优先级 7）**。裁定同时明确实现路线——**Rust 做扩展名 / magic 检测 + 受限解包 + 资源配额，专用 viewer 解成受控文档节点，不进 CM6；不拿 Markdown 当通用中间表示**。§3 另裁定「PPT 拆成两个需求」：打开 `.pptx`（只读，优先级 7，用户诉求本体）≠ Markdown 演示（优先级 9，独立立项）；故本 change 只做 `.pptx` 只读，不做演示模式。

现状标月能**导出** `.docx`（`export` 域 EX-5），但**不能打开** `.xlsx` / `.pptx`：`DOC_EXTENSIONS` / `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs`）都不含二者，打开对话框选不中、拖入被 C-2「全部校验通过才打开」整体拒绝；`FileKind`（`src/types/index.ts`）与 `detectFileKind`（`src/stores/index.ts`）也无对应分支。用户拿到一份 Excel 表格或 PPT 讲义，标月给不了「能看」这个最基础的能力。

本 change 交付优先级 7：**只读打开 `.xlsx` 与 `.pptx`**——检测 → 受限解包 → 解析为受控节点（xlsx 表格 / pptx 幻灯片）→ 专用只读 viewer 渲染。**不编辑、不存回**；用户诉求本体是「能看」。

## What Changes

- **检测（Rust）**：按扩展名 + magic 识别 xlsx / pptx。两者都是 ZIP 容器，但内部结构不同——xlsx 含 `xl/workbook.xml`，pptx 含 `ppt/presentation.xml`，据此区分（扩展名命中但 magic / 结构不符 → 可读错误，不崩、不静默当文本读）。
- **受限解包 + 资源配额**：复用优先级 6 docx 只读模式（`src-tauri/src/docx_viewer.rs`）的路径安全（拒绝对路径 / `..` / symlink）与配额常量（`MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES`），只按名读取所需条目；超限整体失败 + 聚合告警，不产生部分结果。
- **受控节点（不转 Markdown、不进 CM6）**：
  - xlsx → 受控表格节点（sheet 名 + 行 / 单元格格值，取自 `xl/workbook.xml` + `xl/worksheets/*` + `xl/sharedStrings.xml`）。
  - pptx → 受控幻灯片节点（每页的文本块 / 标题 / 图片占位最小集，取自 `ppt/presentation.xml` + `ppt/slides/*` + 必要关系）。
  - 前端新增只读 view 模式（`FileKind` 增加 `xlsx` / `pptx`，`PreviewView` 增加对应只读分支）。
- **零执行**：不运行宏 / 外链 / 脚本；不解析为可执行内容，只取文本与结构。
- **打开入口 + 错误处理**：`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` / `detectFileKind` / 文件类型图标与类型色登记 xlsx / pptx；打开失败给可读错误态。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：新增「xlsx 只读查看」requirement 与「pptx 只读查看」requirement——检测（扩展名 + magic + 结构）、受限解包与资源配额、受控节点解析（xlsx 表格 / pptx 幻灯片）、只读 viewer 渲染、零执行、打开入口与错误处理；明确不做编辑 / 保存、公式计算引擎、复杂图表 / 动画精确还原。

## Impact

- 规格：`openspec/specs/reading/spec.md`（新增 xlsx / pptx 只读查看 requirement：检测 / 受限解包配额 / 受控节点解析 / 只读渲染 / 零执行 / 错误处理）。
- 代码：`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` 登记 xlsx / pptx、打开走解析而非 `read_to_string`）、新增 `src-tauri/src/xlsx_viewer.rs` 与 `src-tauri/src/pptx_viewer.rs`（检测 + 受限解包 + 解析为受控节点，复用 `docx_viewer.rs` 模式）、`src-tauri/src/lib.rs`（命令注册）、`src/types/index.ts` 与 `src/stores/index.ts`（`FileKind` 增 `xlsx` / `pptx`、`detectFileKind`、`isMediaKind` 口径）、`src/components/Content/PreviewView.tsx`（xlsx / pptx 只读分支）、`src/lib/fileType.ts`（类型色 / 图标）、`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json`（xlsx / pptx 图标概念）。
- 数据面：触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内），按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（不改 manifest / 配置字段 / 既有包行为）；无数据库迁移。用户可见改动：打开对话框可选中 `.xlsx` / `.pptx`；拖入可打开为只读视图；打开失败出现可读错误态。
- 明确不做：编辑 / 保存 xlsx / pptx、公式计算引擎、复杂图表 / 动画精确还原、宏与脚本（零执行铁律）、Markdown 演示模式（优先级 9 另立）。
