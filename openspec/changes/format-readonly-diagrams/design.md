# 设计 — format-readonly-diagrams

> 归属：优先级 8（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」（44 行）/ §4 优先级 6–8（59 行）。
> 复用前置：优先级 6 `format-readonly-docx`、优先级 7 `format-readonly-xlsx-pptx` 已交付的只读模式——`src-tauri/src/docx_viewer.rs` 的 detect（扩展名 + magic + 结构）/ `is_safe_entry_name` 路径安全 / `has_zip_magic` / 三条 `MAX_ZIP_*` 配额 / 受控节点 / `read_*_document` 命令 / 只读 view 接线。本 change 把同一纪律延伸到 xmind / excalidraw / drawio，并按成本升序落地。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 检测 = 扩展名 + magic / 内容（Rust）**：三格式容器不同，SHALL 分别判定——
  - **xmind**：扩展名 `.xmind`（大小写不敏感）**且** ZIP magic `PK\x03\x04`（或 `PK\x05\x06`）**且** 含 `content.json` 或 `content.xml` 条目，三条件全中才判 xmind。扩展名命中但 magic / 结构不符 SHALL 给可读错误（「不是有效的 XMind 思维导图」），SHALL NOT 静默当文本读、SHALL NOT 崩溃。扩展名与 magic 冲突时以 magic 为准（防改名伪装）。
  - **excalidraw**：扩展名 `.excalidraw`（大小写不敏感）**且** 内容为 JSON（含 `type: "excalidraw"` 与 `elements` 数组）。扩展名命中但内容不符 SHALL 给可读错误（「不是有效的 Excalidraw 画布」）。
  - **drawio**：扩展名 `.drawio`（大小写不敏感）**且** 内容为 XML（含 `<mxGraphModel>` 或 `<mxfile>` 根）。扩展名命中但内容不符 SHALL 给可读错误（「不是有效的 Draw.io 图」）。
  - 检测在 Rust 侧完成（`open_file` / `open_file_direct` 分流，不进前端猜）。非目标文件 SHALL NOT 走三格式解析路径。
  - 三格式互不命中：含 `content.json` 但扩展名为 `.excalidraw` → 拒为「不是有效的 Excalidraw 画布」。

- **D2 受限解包 + 资源配额（复用 docx / xlsx / pptx 只读模式）**：
  - **xmind**：SHALL 复用 `docx_viewer.rs` 的路径安全（`is_safe_entry_name`：拒绝对径 / `..` / symlink）与三条配额（`MAX_ZIP_ENTRIES=2000` / `MAX_ZIP_FILE_BYTES=16MB` / `MAX_ZIP_TOTAL_BYTES=64MB`）。**只按名读取** `content.json` 或 `content.xml`（优先 `content.json`，缺省回退 `content.xml`），不解压整包到磁盘。超限 / 非法路径 / symlink 条目 SHALL 整体失败 + 聚合告警，SHALL NOT 产生部分结果或半开页签。
  - **excalidraw / drawio**：非 ZIP，SHALL 直接读文本，受**单文件大小上限**约束（沿用 `SOURCE_READ_ONLY_LIMIT`（2MB）同量级或显式常量 `MAX_DIAGRAM_TEXT_BYTES`），超限整体失败 + 聚合告警。零执行：只读文本，不执行其中任何指令。
  - 不整包常驻内存：xmind 逐条目读取；excalidraw / drawio 单次读取受大小上限约束。

- **D3 受控节点（不转 Markdown、不进 CM6）**：
  - **xmind → 受控大纲节点**：`sheet`（`title` + `rootTopic`）→ `topic`（`title` + `children`（子主题数组，递归））。取自 `content.json`（`sheets[].rootTopic`）或 `content.xml`（`<sheet><topic><title>...`）。**不做**备注 / 超链接 / 图标 / 优先级等富文本，只取标题层级与子主题树。
  - **excalidraw → 受控静态场景节点**：`scene`（`elements`）→ `element`（`type`（`rectangle` / `ellipse` / `text` / `arrow` / `line` / `freedraw`）+ `x` / `y` / `width` / `height` + `text`（文本元素）+ `points`（arrow / line / freedraw）+ 描边 / 填充色最小集）。**不做**交互式画布、不做复杂自定义形状 / 字体精确还原，只静态渲染最小集。
  - **drawio → 受控图节点**：`diagram`（`cells`）→ `cell`（`type`（`shape` / `edge` / `text`）+ `value`（文本）+ `style`（解析为形状 / 颜色最小集）+ `geometry`（`x` / `y` / `width` / `height`）+ `source` / `target`（连线））。取自 `<mxGraphModel><root><mxCell/></root></mxGraphModel>`。**不做**交互式编辑、不做复杂样式精确还原。
  - **不拿 Markdown 当通用中间表示**：产物是各自专属节点结构，直接渲染为只读视图；SHALL NOT 经 Markdown 转换（避免双向有损与语义漂移）。
  - **不进 CM6**：三格式页签为只读 view 模式，SHALL NOT 挂载 EditorView、SHALL NOT 进入编辑 / 源码模式。
  - 解析器对未知元素 SHALL 跳过（不报错、不吞文本）。

- **D4 零执行（铁律）**：三格式查看 SHALL NOT 执行任何脚本 / 宏 / 外链资源。xmind 不加载包内图片 / 附件为可执行内容；excalidraw / drawio 不解析为 HTML / 不注入 DOM / 不发起网络请求。含脚本 / 外链的元素 SHALL 忽略并聚合告警，SHALL NOT 执行。

- **D5 只读 view 模式（前端）**：`FileKind` 增加 `xmind` / `excalidraw` / `drawio`；`detectFileKind` 按扩展名归类；`isReadonlyPreviewKind` 口径把三者视为「只读预览类」（禁止切编辑 / 源码、禁止保存 / 自动保存回写，与既有媒体类及 docx / xlsx / pptx 同构）。`ContentArea` 增加三格式只读分支，渲染受控节点为只读视图（xmind 大纲 / excalidraw 静态场景 / drawio 图）。
  - 页签图标 / 类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记三格式；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增三格式图标概念（DS-6 图标面纪律：两源逐键一致，有对账测试）。
  - 只读视图 SHALL NOT 出现编辑 / 保存入口；`Cmd+S` / 自动保存路径对三格式页签不写回。

- **D6 打开入口 + 错误处理**：`DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs`）登记 `xmind` / `excalidraw` / `drawio`；打开对话框「文档」filter 可选中；拖入按 C-2 校验可打开。打开失败（损坏 / 非目标 / 超限 / 缺结构）SHALL 显示可读错误态，SHALL NOT 产生空白页签或崩溃。

- **D7 明确不做**：编辑 / 保存三格式（含反向导出）；交互式画布编辑；复杂自定义形状 / 字体精确还原；脚本 / 外链资源执行；xmind 备注 / 超链接 / 图标 / 优先级等富文本；excalidraw 完整元素类型（只最小集）；drawio 复杂样式 / 模板精确还原。本 change 只保证「能看」：xmind 的大纲层级、excalidraw 的静态场景最小集、drawio 的基本形状 / 连线 / 文本。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D4 | — | 检测 / 受限解包配额 / 受控节点 / 零执行写入 `openspec/specs/reading/spec.md`；只读 view 语义引 `docs/design/system/spec.md` §2.3（文件类型图标） |
| 存储 | 无（只读，不落盘） | 无（xmind zip 内按名读取；excalidraw / drawio 只读文本） | 三格式查看不写用户数据、不解包落盘；无临时目录残留 |
| 校验 | `src-tauri/src/xmind_viewer.rs`、`src-tauri/src/excalidraw_viewer.rs`、`src-tauri/src/drawio_viewer.rs` | `detect_xmind` / `detect_excalidraw` / `detect_drawio` / `parse_xmind_outline` / `parse_excalidraw_scene` / `parse_drawio_diagram` | 扩展名 + magic / 内容识别；非法 / 损坏 / 超限整体拒绝并聚合告警 |
| 桥接 | `src-tauri/src/commands/file.rs` | `open_file` / `open_file_direct` | 三格式走解析路径而非 `read_to_string`；失败返回可读错误，不产生半开页签 |
| 消费 | `src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` | `FileTypeKind` / `TYPE_COLORS` / `EXT` / 三格式图标概念 | 类型色与图标两源逐键一致（DS-6 对账测试）；三格式页签显示对应图标与色 |
| 回滚 | 无（只读） | 缺省即「不打开」 | 只读查看不改文件、不改配置；不存在需要回滚的写入，缺省即「不打开」 |

> 六栏说明：本 change 触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内；「图标」关键词命中）。存储与回滚为「无（只读）」——三格式查看不写用户数据、不改配置、不解包落盘，故无存储落点与回滚需求；校验 / 桥接 / 消费三行承载真实改动。

## 非目标

- 编辑 / 保存 xmind / excalidraw / drawio——不做（只读）。
- 交互式画布编辑——不做。
- 复杂自定义形状 / 字体精确还原——不做。
- 脚本 / 外链资源执行——不做（零执行铁律）。
- xmind 备注 / 超链接 / 图标 / 优先级等富文本——不做（只取标题层级与子主题树）。
- excalidraw 完整元素类型——不做（只最小集：rectangle / ellipse / text / arrow / line / freedraw）。
- drawio 复杂样式 / 模板精确还原——不做。
- 三格式 → Markdown → 编辑 → 回写——不做（不拿 Markdown 当中间表示）。

## 风险与回退

- **D1 伪装文件 / 结构错配** → magic 与内容为准，扩展名命中但结构不符即拒，给可读错误。
- **D2 zip bomb / 非法路径 / symlink（xmind）** → 复用只读模式整体拒绝 + 聚合告警，不产生部分结果。
- **D2 超大文本（excalidraw / drawio）** → 单文件大小上限整体拒绝 + 聚合告警。
- **D2 缺结构条目（xmind）** → 拒为「不是有效的 XMind 思维导图」，不静默当文本。
- **D3 未知元素 / 病态 JSON / XML** → 跳过未知元素、保留可读文本；解析失败给可读错误态，不崩溃。
- **D3 复杂形状 / 自定义元素** → 只渲染最小集，其余跳过并聚合告警（明确非目标）。
- **D4 脚本 / 外链元素** → 忽略并聚合告警，不执行。
- **D5 三格式页签误写** → `isReadonlyPreviewKind` 口径禁止保存 / 自动保存回写，与既有媒体类及 docx / xlsx / pptx 同构。
- **只读无回滚** → 无写入即无需回滚；「不打开」即缺省。
