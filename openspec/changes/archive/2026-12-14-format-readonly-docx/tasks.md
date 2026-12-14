# 任务 — format-readonly-docx

> 1 任务 = 1 票；票标题前缀 `[change=format-readonly-docx/任务号]`。
> 4 个顶层任务对应优先级 6 的四块：检测 + 受限解包 + 配额 / `word/document.xml` 解析为受控节点 / 只读 viewer 渲染 / 打开入口 + 错误处理 + e2e。
> 触及文件类型图标 / 类型色，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 检测 + 受限解包 + 资源配额
- [x] 1 检测 + 受限解包 + 资源配额

  - 1.1 docx 检测：新增 `src-tauri/src/docx_reader.rs`，实现 `detect_docx(path)`——扩展名 `.docx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` / `PK\x05\x06`）+ 含 `word/document.xml` 条目，三条件全中才判 docx；扩展名命中但 magic / 结构不符返回可读错误。
  - 模块：`src-tauri/src/docx_reader.rs`
  - AC：打开一个改名成 `.docx` 的 `.zip`（不含 `word/document.xml`）时，打开页面出现可读错误「不是有效的 Word 文档」，不出现正文；打开一个正常 `.docx` 时检测通过；非 docx 的 ZIP 不走 docx 解析路径。
  - **数据面**: 校验

  - 1.2 受限解包 + 配额：`docx_reader.rs` 复用 `extract_zip`（`src-tauri/src/extension_packages.rs:1685`）解包到 `tempfile::tempdir()`，只读 `word/document.xml` 及必要的最小关系 / 样式条目；沿用 `MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES` 三条配额；读后临时目录删除。
  - 模块：`src-tauri/src/docx_reader.rs`、`src-tauri/src/extension_packages.rs`
  - AC：含 `..` 穿越 / 绝对路径 / symlink 条目的 docx 被整体拒绝并聚合告警，打开页面出现可读错误、不出现半开页签；超过三条配额任一上限整体失败且不产生部分结果；正常 docx 解包后临时目录不残留。
  - **数据面**: 校验

## 2. `word/document.xml` 解析为受控文档节点
- [x] 2 `word/document.xml` 解析为受控文档节点

  - 2.1 受控节点集解析：`docx_reader.rs` 实现 `parse_document_xml`，把 `word/document.xml` 解析为受控节点闭集（`paragraph` / `heading` / `run`（文本 + 粗体 / 斜体 / 下划线 / 删除线 / 行内代码标记）/ `table`（行 × 单元格）/ `list`（编号层级））；不转 Markdown、不进 CM6。
  - 模块：`src-tauri/src/docx_reader.rs`
  - AC：打开一个含标题 / 段落 / 粗体 run / 表格 / 列表的 `.docx`，解析产物为受控节点（段落 / 标题 / run / 表格 / 列表），节点不含任意 XML 透传；未知元素被跳过且不吞文本；`w:t` 文本（含 `xml:space="preserve"`）保留。
  - **数据面**: 校验

  - 2.2 零执行边界：解析只读 XML 文本，不加载 `word/media/*` 为可执行内容、不解析为 HTML / 不注入 DOM、不发起网络请求；含 `vbaProject.bin` 的宏文档被拒绝或忽略宏部分并聚合告警。
  - 模块：`src-tauri/src/docx_reader.rs`
  - AC：打开一个含宏（`vbaProject.bin`）的 docx 时，宏部分不被执行且出现聚合告警；打开一个含外链图片引用的 docx 时，不发起网络请求；解析产物不含脚本 / 可执行内容。
  - **数据面**: 校验

## 3. 只读 viewer 渲染
- [x] 3 只读 viewer 渲染

  - 3.1 只读 view 模式接线：`src/types/index.ts` 的 `FileKind` 增加 `docx`；`src/stores/index.ts` 的 `detectFileKind` 按扩展名归类 docx，`isMediaKind` 口径把 docx 视为只读预览类（禁止切编辑 / 源码、禁止保存 / 自动保存回写）；`src/components/Content/PreviewView.tsx` 增加 docx 只读分支。
  - 模块：`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/PreviewView.tsx`
  - AC：打开一个 `.docx` 后页面出现只读文档视图（标题 / 段落 / 表格 / 列表可见），页签不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView。
  - **数据面**: 消费

  - 3.2 docx 图标与类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记 docx；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增 docx 图标概念（DS-6 两源逐键一致）。
  - 模块：`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.docx` 后页签显示 docx 图标与类型色；`src/ui/icons.ts` 与 `icons.default.json` 的 docx 概念键逐键一致（对账测试通过）；既有 8 类文件类型色值不变。
  - **数据面**: 消费

## 4. 打开入口 + 错误处理 + e2e
- [x] 4 打开入口 + 错误处理 + e2e

  - 4.1 打开入口登记：`src-tauri/src/commands/file.rs` 的 `DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS` 登记 `docx`；打开对话框「文档」filter 可选中 `.docx`；拖入按 C-2 校验可打开；打开命令对 docx 走解析路径而非 `read_to_string`。
  - 模块：`src-tauri/src/commands/file.rs`、`src-tauri/src/lib.rs`
  - AC：打开页面通过 ⌘O 选中文档 filter 中的 `.docx` 后页面出现只读文档视图；拖入一个 `.docx` 页面出现只读视图；拖入含一个损坏 `.docx` 的多文件 drop 时整体不打开、页面保持 drop 前状态、出现可读错误。
  - **数据面**: 桥接

  - 4.2 错误处理 + e2e：打开失败（损坏 / 非 docx / 超限 / 缺 `word/document.xml`）显示可读错误态；新增 e2e 覆盖「打开 docx → 只读视图可见」「损坏 docx → 错误态」「docx 页签不可编辑 / 不可保存」。
  - 模块：`src/components/Content/PreviewView.tsx`、`e2e/tauri/format-readonly-docx.spec.ts`
  - AC：打开页面一个损坏 `.docx` 出现可读错误态、不崩溃；e2e 覆盖打开正常 docx 只读视图可见、损坏 docx 错误态、docx 页签无编辑 / 保存入口且文件字节不变。
  - **数据面**: 桥接
