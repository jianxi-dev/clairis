# 任务 — format-readonly-xlsx-pptx

> 1 任务 = 1 票；票标题前缀 `[change=format-readonly-xlsx-pptx/任务号]`。
> 4 个顶层任务对应优先级 7 的四块：xlsx 检测 + 受限解包 + 受控表格节点 / xlsx 只读 viewer / pptx 检测 + 受限解包 + 受控幻灯片节点 / pptx 只读 viewer + 打开入口 + e2e。
> 触及文件类型图标 / 类型色，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. xlsx 检测 + 受限解包 + 受控表格节点
- [x] 1 xlsx 检测 + 受限解包 + 受控表格节点

  - 1.1 xlsx 检测 + 受限解包：新增 `src-tauri/src/xlsx_viewer.rs`，实现 `detect_xlsx(path)`——扩展名 `.xlsx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` / `PK\x05\x06`）+ 含 `xl/workbook.xml` 条目，三条件全中才判 xlsx；复用 `docx_viewer.rs` 的 `is_safe_entry_name` 路径安全与 `MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES` 三条配额，只按名读取 `xl/workbook.xml` / `xl/_rels/workbook.xml.rels` / `xl/sharedStrings.xml` / `xl/worksheets/sheetN.xml`。
  - 模块：`src-tauri/src/xlsx_viewer.rs`
  - AC：打开一个改名成 `.xlsx` 的 `.zip`（不含 `xl/workbook.xml`）时，打开页面出现可读错误「不是有效的 Excel 表格」，不出现正文；打开一个正常 `.xlsx` 时检测通过；含 `..` 穿越 / 绝对路径 / symlink 条目或超三条配额任一上限的 xlsx 被整体拒绝并聚合告警，不产生半开页签。
  - **数据面**: 校验

  - 1.2 受控表格节点解析：`xlsx_viewer.rs` 实现 `parse_workbook`，把 `xl/workbook.xml` + `sharedStrings.xml` + `worksheets/sheetN.xml` 解析为受控节点（`workbook`（sheet 列表）/ `sheet`（`name` + `rows`）/ `row`（`cells`）/ `cell`（格值 + 类型标记））；共享字符串按索引解析，`t="s"` 查表、`t="inlineStr"` 取内联、数值取原文本；不转 Markdown、不进 CM6；公式单元格只呈现缓存值 / 原式文本，不重算。
  - 模块：`src-tauri/src/xlsx_viewer.rs`
  - AC：打开一个含多 sheet / 共享字符串 / 数值 / 内联字符串单元格的 `.xlsx`，解析产物为受控表格节点（sheet 名 + 行 / 单元格格值），节点不含任意 XML 透传；未知元素被跳过且不吞文本；公式单元格不重算。
  - **数据面**: 校验

  - 1.3 零执行边界：解析只读 XML 文本，不加载 `xl/media/*` 为可执行内容、不解析为 HTML / 不注入 DOM、不发起网络请求；含宏（`.xlsm` 或 `vbaProject.bin`）的文档被拒绝或忽略宏部分并聚合告警。
  - 模块：`src-tauri/src/xlsx_viewer.rs`
  - AC：打开一个含宏的 xlsx 时，宏部分不被执行且出现聚合告警；打开一个含外链图片引用的 xlsx 时，不发起网络请求；解析产物不含脚本 / 可执行内容。
  - **数据面**: 校验

## 2. xlsx 只读 viewer
- [x] 2 xlsx 只读 viewer

  - 2.1 只读 view 模式接线：`src/types/index.ts` 的 `FileKind` 增加 `xlsx`；`src/stores/index.ts` 的 `detectFileKind` 按扩展名归类 xlsx，`isMediaKind` 口径把 xlsx 视为只读预览类（禁止切编辑 / 源码、禁止保存 / 自动保存回写）；`src/components/Content/PreviewView.tsx` 增加 xlsx 只读分支；`src-tauri/src/lib.rs` 注册 `read_xlsx_document` 命令。
  - 模块：`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/PreviewView.tsx`、`src-tauri/src/lib.rs`
  - AC：打开一个 `.xlsx` 后页面出现只读表格视图（sheet 名 + 行 / 单元格格值可见），页签不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView。
  - **数据面**: 消费

  - 2.2 xlsx 图标与类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记 xlsx；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增 xlsx 图标概念（DS-6 两源逐键一致）。
  - 模块：`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.xlsx` 后页签显示 xlsx 图标与类型色；`src/ui/icons.ts` 与 `icons.default.json` 的 xlsx 概念键逐键一致（对账测试通过）；既有文件类型色值不变。
  - **数据面**: 消费

## 3. pptx 检测 + 受限解包 + 受控幻灯片节点
- [x] 3 pptx 检测 + 受限解包 + 受控幻灯片节点

  - 3.1 pptx 检测 + 受限解包：新增 `src-tauri/src/pptx_viewer.rs`，实现 `detect_pptx(path)`——扩展名 `.pptx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` / `PK\x05\x06`）+ 含 `ppt/presentation.xml` 条目，三条件全中才判 pptx；复用 `docx_viewer.rs` 的路径安全与三条配额，只按名读取 `ppt/presentation.xml` / `ppt/_rels/presentation.xml.rels` / `ppt/slides/slideN.xml`。
  - 模块：`src-tauri/src/pptx_viewer.rs`
  - AC：打开一个改名成 `.pptx` 的 `.zip`（不含 `ppt/presentation.xml`）时，打开页面出现可读错误「不是有效的 PPT 演示」，不出现正文；打开一个正常 `.pptx` 时检测通过；含 `..` 穿越 / 绝对路径 / symlink 条目或超三条配额任一上限的 pptx 被整体拒绝并聚合告警，不产生半开页签。
  - **数据面**: 校验

  - 3.2 受控幻灯片节点解析：`pptx_viewer.rs` 实现 `parse_presentation`，把 `ppt/presentation.xml` + `ppt/slides/slideN.xml` 解析为受控节点（`presentation`（slide 列表）/ `slide`（`index` + `title` + `blocks`）/ `block`（文本段落 / 图片占位最小集））；不转 Markdown、不进 CM6；图片占位只记录「此处有图」与关系 id，不渲染包内图片为可执行内容。
  - 模块：`src-tauri/src/pptx_viewer.rs`
  - AC：打开一个含多页 / 标题 / 正文文本 / 图片占位的 `.pptx`，解析产物为受控幻灯片节点（每页文本块 / 标题 / 图片占位），节点不含任意 XML 透传；未知元素被跳过且不吞文本；不渲染包内图片为可执行内容。
  - **数据面**: 校验

  - 3.3 零执行边界：解析只读 XML 文本，不加载 `ppt/media/*` 为可执行内容、不解析为 HTML / 不注入 DOM、不发起网络请求；含宏（`.pptm` 或 `vbaProject.bin`）的文档被拒绝或忽略宏部分并聚合告警。
  - 模块：`src-tauri/src/pptx_viewer.rs`
  - AC：打开一个含宏的 pptx 时，宏部分不被执行且出现聚合告警；打开一个含外链图片引用的 pptx 时，不发起网络请求；解析产物不含脚本 / 可执行内容。
  - **数据面**: 校验

## 4. pptx 只读 viewer + 打开入口 + e2e
- [x] 4 pptx 只读 viewer + 打开入口 + e2e

  - 4.1 只读 view 模式接线：`src/types/index.ts` 的 `FileKind` 增加 `pptx`；`src/stores/index.ts` 的 `detectFileKind` 按扩展名归类 pptx，`isMediaKind` 口径把 pptx 视为只读预览类（禁止切编辑 / 源码、禁止保存 / 自动保存回写）；`src/components/Content/PreviewView.tsx` 增加 pptx 只读分支；`src-tauri/src/lib.rs` 注册 `read_pptx_document` 命令；`src/lib/fileType.ts` / `src/ui/icons.ts` / `src-tauri/src/resources/icons.default.json` 登记 pptx 图标与类型色（DS-6 两源逐键一致）。
  - 模块：`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/PreviewView.tsx`、`src-tauri/src/lib.rs`、`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.pptx` 后页面出现只读幻灯片视图（每页文本块 / 标题 / 图片占位可见），页签显示 pptx 图标与类型色、不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView；`src/ui/icons.ts` 与 `icons.default.json` 的 pptx 概念键逐键一致。
  - **数据面**: 消费

  - 4.2 打开入口登记 + 错误处理 + e2e：`src-tauri/src/commands/file.rs` 的 `DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS` 登记 `xlsx` / `pptx`；打开对话框「文档」filter 可选中；拖入按 C-2 校验可打开；打开命令对 xlsx / pptx 走解析路径而非 `read_to_string`；打开失败（损坏 / 非目标 / 超限 / 缺结构条目）显示可读错误态；新增 e2e 覆盖「打开 xlsx / pptx → 只读视图可见」「损坏 xlsx / pptx → 错误态」「xlsx / pptx 页签不可编辑 / 不可保存」。
  - 模块：`src-tauri/src/commands/file.rs`、`src/components/Content/PreviewView.tsx`、`e2e/tauri/format-readonly-xlsx-pptx.spec.ts`
  - AC：打开页面通过 ⌘O 选中文档 filter 中的 `.xlsx` / `.pptx` 后页面出现只读视图；拖入一个 `.xlsx` / `.pptx` 页面出现只读视图；打开一个损坏 `.xlsx` / `.pptx` 出现可读错误态、不崩溃；e2e 覆盖打开正常 xlsx / pptx 只读视图可见、损坏错误态、页签无编辑 / 保存入口且文件字节不变。
  - **数据面**: 桥接
