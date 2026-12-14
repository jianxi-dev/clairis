# 任务 — format-readonly-diagrams

> 1 任务 = 1 票；票标题前缀 `[change=format-readonly-diagrams/任务号]`。
> 5 个顶层任务按成本升序（交接 §3：XMind 大纲 < Excalidraw 静态渲染 < Draw.io）：xmind 检测 + 受限解包 + 受控大纲节点 / xmind 只读 viewer / excalidraw 检测 + 解析 + 静态渲染 / drawio 检测 + 解析 + 渲染 / 打开入口路由三格式 + 错误 + e2e。
> 触及文件类型图标 / 类型色，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. xmind 检测 + 受限解包 + 受控大纲节点
- [ ] 1 xmind 检测 + 受限解包 + 受控大纲节点

  - 1.1 xmind 检测 + 受限解包：新增 `src-tauri/src/xmind_viewer.rs`，实现 `detect_xmind(path)`——扩展名 `.xmind`（大小写不敏感）+ ZIP magic（`PK\x03\x04` / `PK\x05\x06`）+ 含 `content.json` 或 `content.xml` 条目，三条件全中才判 xmind；复用 `docx_viewer.rs` 的 `is_safe_entry_name` 路径安全与 `MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES` 三条配额，只按名读取 `content.json`（缺省回退 `content.xml`）。
  - 模块：`src-tauri/src/xmind_viewer.rs`
  - AC：打开一个改名成 `.xmind` 的 `.zip`（不含 `content.json` / `content.xml`）时，打开页面出现可读错误「不是有效的 XMind 思维导图」，不出现正文；打开一个正常 `.xmind` 时检测通过；含 `..` 穿越 / 绝对路径 / symlink 条目或超三条配额任一上限的 xmind 被整体拒绝并聚合告警，不产生半开页签。
  - **数据面**: 校验

  - 1.2 受控大纲节点解析：`xmind_viewer.rs` 实现 `parse_xmind_outline`，把 `content.json`（`sheets[].rootTopic`）或 `content.xml`（`<sheet><topic><title>...`）解析为受控节点（`sheet`（`title` + `rootTopic`）/ `topic`（`title` + `children`（子主题数组，递归）））；不转 Markdown、不进 CM6；只取标题层级与子主题树，不取备注 / 超链接 / 图标 / 优先级。
  - 模块：`src-tauri/src/xmind_viewer.rs`
  - AC：打开一个含多 sheet / 多层子主题的 `.xmind`，解析产物为受控大纲节点（sheet 标题 + topic 树），节点不含任意 JSON / XML 透传；未知元素被跳过且不吞文本；备注 / 超链接 / 图标不进入节点。
  - **数据面**: 校验

  - 1.3 零执行边界：解析只读 JSON / XML 文本，不加载包内图片 / 附件为可执行内容、不解析为 HTML / 不注入 DOM、不发起网络请求；含脚本 / 外链的元素被忽略并聚合告警。
  - 模块：`src-tauri/src/xmind_viewer.rs`
  - AC：打开一个含外链图片引用的 xmind 时，不发起网络请求；解析产物不含脚本 / 可执行内容；含脚本 / 外链的元素被忽略并出现聚合告警。
  - **数据面**: 校验

## 2. xmind 只读 viewer
- [ ] 2 xmind 只读 viewer

  - 2.1 只读 view 模式接线：`src/types/index.ts` 的 `FileKind` 增加 `xmind`；`src/stores/index.ts` 的 `detectFileKind` 按扩展名归类 xmind，`isReadonlyPreviewKind` 口径把 xmind 视为只读预览类（禁止切编辑 / 源码、禁止保存 / 自动保存回写）；`src/components/Content/ContentArea.tsx` 增加 xmind 只读分支；新增 `src/components/Content/XmindViewer.tsx` 渲染受控大纲节点为只读大纲 / 树视图；`src-tauri/src/lib.rs` 注册 `read_xmind_document` 命令。
  - 模块：`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/ContentArea.tsx`、`src/components/Content/XmindViewer.tsx`、`src-tauri/src/lib.rs`
  - AC：打开一个 `.xmind` 后页面出现只读大纲视图（sheet 标题 + topic 层级可见），页签不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView。
  - **数据面**: 消费

  - 2.2 xmind 图标与类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记 xmind；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增 xmind 图标概念（DS-6 两源逐键一致）。
  - 模块：`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.xmind` 后页签显示 xmind 图标与类型色；`src/ui/icons.ts` 与 `icons.default.json` 的 xmind 概念键逐键一致（对账测试通过）；既有文件类型色值不变。
  - **数据面**: 消费

## 3. excalidraw 检测 + 解析 + 静态渲染
- [ ] 3 excalidraw 检测 + 解析 + 静态渲染

  - 3.1 excalidraw 检测 + 读文本：新增 `src-tauri/src/excalidraw_viewer.rs`，实现 `detect_excalidraw(path)`——扩展名 `.excalidraw`（大小写不敏感）+ 内容为 JSON（含 `type: "excalidraw"` 与 `elements` 数组）；直接读文本，受单文件大小上限（`MAX_DIAGRAM_TEXT_BYTES`）约束，超限整体失败 + 聚合告警。
  - 模块：`src-tauri/src/excalidraw_viewer.rs`
  - AC：打开一个改名成 `.excalidraw` 的 `.json`（不含 `type: "excalidraw"` / `elements`）时，打开页面出现可读错误「不是有效的 Excalidraw 画布」，不出现正文；打开一个正常 `.excalidraw` 时检测通过；超过单文件大小上限的被整体拒绝并聚合告警，不产生半开页签。
  - **数据面**: 校验

  - 3.2 受控静态场景节点解析：`excalidraw_viewer.rs` 实现 `parse_excalidraw_scene`，把 `.excalidraw` JSON scene 解析为受控节点（`scene`（`elements`）/ `element`（`type`（`rectangle` / `ellipse` / `text` / `arrow` / `line` / `freedraw`）+ `x` / `y` / `width` / `height` + `text` + `points` + 描边 / 填充色最小集））；不转 Markdown、不进 CM6；未知元素类型被跳过并聚合告警。
  - 模块：`src-tauri/src/excalidraw_viewer.rs`
  - AC：打开一个含 rectangle / ellipse / text / arrow / line / freedraw 元素的 `.excalidraw`，解析产物为受控静态场景节点（元素类型 + 位置 / 尺寸 / 文本），节点不含任意 JSON 透传；未知元素类型被跳过且不吞文本。
  - **数据面**: 校验

  - 3.3 excalidraw 只读 viewer + 零执行：新增 `src/components/Content/ExcalidrawViewer.tsx` 把受控场景节点静态渲染为只读 SVG / 画布（只读，不交互编辑）；`src/types/index.ts` 的 `FileKind` 增加 `excalidraw`，`src/stores/index.ts` 的 `detectFileKind` 归类 + `isReadonlyPreviewKind` 口径纳入；`src/components/Content/ContentArea.tsx` 增加 excalidraw 只读分支；`src-tauri/src/lib.rs` 注册 `read_excalidraw_document` 命令；`src/lib/fileType.ts` / `src/ui/icons.ts` / `src-tauri/src/resources/icons.default.json` 登记 excalidraw 图标与类型色（DS-6 两源逐键一致）；解析只读 JSON 文本，不执行其中指令、不解析为 HTML / 不注入 DOM、不发起网络请求。
  - 模块：`src-tauri/src/excalidraw_viewer.rs`、`src/components/Content/ExcalidrawViewer.tsx`、`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/ContentArea.tsx`、`src-tauri/src/lib.rs`、`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.excalidraw` 后页面出现静态只读渲染（矩形 / 椭圆 / 文本 / 箭头 / 线 / 自由画笔可见，不交互编辑），页签显示 excalidraw 图标与类型色、不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView；解析产物不含脚本 / 可执行内容；`src/ui/icons.ts` 与 `icons.default.json` 的 excalidraw 概念键逐键一致。
  - **数据面**: 消费

## 4. drawio 检测 + 解析 + 渲染
- [ ] 4 drawio 检测 + 解析 + 渲染

  - 4.1 drawio 检测 + 读文本：新增 `src-tauri/src/drawio_viewer.rs`，实现 `detect_drawio(path)`——扩展名 `.drawio`（大小写不敏感）+ 内容为 XML（含 `<mxGraphModel>` 或 `<mxfile>` 根）；直接读文本，受单文件大小上限（`MAX_DIAGRAM_TEXT_BYTES`）约束，超限整体失败 + 聚合告警。
  - 模块：`src-tauri/src/drawio_viewer.rs`
  - AC：打开一个改名成 `.drawio` 的 `.xml`（不含 `<mxGraphModel>` / `<mxfile>`）时，打开页面出现可读错误「不是有效的 Draw.io 图」，不出现正文；打开一个正常 `.drawio` 时检测通过；超过单文件大小上限的被整体拒绝并聚合告警，不产生半开页签。
  - **数据面**: 校验

  - 4.2 受控图节点解析：`drawio_viewer.rs` 实现 `parse_drawio_diagram`，把 drawio XML（`<mxGraphModel><root><mxCell/></root></mxGraphModel>`）解析为受控节点（`diagram`（`cells`）/ `cell`（`type`（`shape` / `edge` / `text`）+ `value`（文本）+ `style`（形状 / 颜色最小集）+ `geometry`（`x` / `y` / `width` / `height`）+ `source` / `target`（连线）））；不转 Markdown、不进 CM6；未知单元格被跳过并聚合告警。
  - 模块：`src-tauri/src/drawio_viewer.rs`
  - AC：打开一个含基本形状 / 连线 / 文本的 `.drawio`，解析产物为受控图节点（单元格类型 + 文本 + 几何 + 连线端点），节点不含任意 XML 透传；未知单元格被跳过且不吞文本。
  - **数据面**: 校验

  - 4.3 drawio 只读 viewer + 零执行：新增 `src/components/Content/DrawioViewer.tsx` 把受控图节点静态渲染为只读 SVG / 画布（基本形状 / 连线 / 文本，不交互编辑）；`src/types/index.ts` 的 `FileKind` 增加 `drawio`，`src/stores/index.ts` 的 `detectFileKind` 归类 + `isReadonlyPreviewKind` 口径纳入；`src/components/Content/ContentArea.tsx` 增加 drawio 只读分支；`src-tauri/src/lib.rs` 注册 `read_drawio_document` 命令；`src/lib/fileType.ts` / `src/ui/icons.ts` / `src-tauri/src/resources/icons.default.json` 登记 drawio 图标与类型色（DS-6 两源逐键一致）；解析只读 XML 文本，不执行其中指令、不解析为 HTML / 不注入 DOM、不发起网络请求。
  - 模块：`src-tauri/src/drawio_viewer.rs`、`src/components/Content/DrawioViewer.tsx`、`src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/ContentArea.tsx`、`src-tauri/src/lib.rs`、`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json`
  - AC：打开一个 `.drawio` 后页面出现静态只读渲染（基本形状 / 连线 / 文本可见，不交互编辑），页签显示 drawio 图标与类型色、不出现编辑 / 源码切换与保存入口；触发 `Cmd+S` 或自动保存路径时文件字节不变；不挂载 EditorView；解析产物不含脚本 / 可执行内容；`src/ui/icons.ts` 与 `icons.default.json` 的 drawio 概念键逐键一致。
  - **数据面**: 消费

## 5. 打开入口路由三格式 + 错误 + e2e
- [ ] 5 打开入口路由三格式 + 错误 + e2e

  - 5.1 打开入口登记 + 错误处理 + e2e：`src-tauri/src/commands/file.rs` 的 `DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS` 登记 `xmind` / `excalidraw` / `drawio`；打开对话框「文档」filter 可选中；拖入按 C-2 校验可打开；打开命令对三格式走解析路径而非 `read_to_string`；打开失败（损坏 / 非目标 / 超限 / 缺结构）显示可读错误态；新增 e2e 覆盖「打开三格式 → 只读视图可见」「损坏三格式 → 错误态」「三格式页签不可编辑 / 不可保存」。
  - 模块：`src-tauri/src/commands/file.rs`、`src/components/Content/ContentArea.tsx`、`e2e/tauri/format-readonly-diagrams.spec.ts`
  - AC：打开页面通过 ⌘O 选中文档 filter 中的 `.xmind` / `.excalidraw` / `.drawio` 后页面出现只读视图；拖入一个三格式文件页面出现只读视图；打开一个损坏三格式文件出现可读错误态、不崩溃；e2e 覆盖打开正常三格式只读视图可见、损坏错误态、页签无编辑 / 保存入口且文件字节不变。
  - **数据面**: 桥接
