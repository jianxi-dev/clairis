# 设计 — format-readonly-xlsx-pptx

> 归属：优先级 7（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」（44 行）/ §4 优先级 6–8（59 行）。
> 复用前置：优先级 6 `format-readonly-docx` 已交付的只读模式——`src-tauri/src/docx_viewer.rs` 的 detect（扩展名 + magic + 结构三条件）/ 受限按名解包 / 三条配额 / 受控节点 / `read_*_document` 命令 / 只读 view 接线。本 change 把同一纪律延伸到 xlsx / pptx。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 检测 = 扩展名 + magic + 结构（Rust）**：xlsx / pptx 都是 ZIP 容器，SHALL 按「扩展名（大小写不敏感）**且** ZIP magic `PK\x03\x04`（或 `PK\x05\x06`）**且** 含各自结构条目」三条件判定——xlsx 含 `xl/workbook.xml`，pptx 含 `ppt/presentation.xml`，据此区分二者。扩展名命中但 magic / 结构不符 SHALL 给可读错误（「不是有效的 Excel 表格」/「不是有效的 PPT 演示」），SHALL NOT 静默当文本读、SHALL NOT 崩溃。扩展名与 magic 冲突时以 magic 为准（防改名伪装）。
  - 检测在 Rust 侧完成（`open_file` / `open_file_direct` 分流，不进前端猜）。
  - 非目标 ZIP（如 `.zip` / `.mdpkg` / `.docx`）SHALL NOT 走 xlsx / pptx 解析路径（docx 已另有路径）。
  - xlsx 与 pptx 结构互不命中：含 `xl/workbook.xml` 但扩展名为 `.pptx` → 拒为「不是有效的 PPT 演示」。

- **D2 受限解包 + 资源配额（复用 docx 只读模式）**：xlsx / pptx 解包 SHALL 复用 `docx_viewer.rs` 的路径安全（`is_safe_entry_name`：拒绝对路径 / `..` / symlink）与三条配额（`MAX_ZIP_ENTRIES=2000` / `MAX_ZIP_FILE_BYTES=16MB` / `MAX_ZIP_TOTAL_BYTES=64MB`）。**只按名读取所需条目**，不解压整包到磁盘（与 docx 同构：zip 内直接读条目，避免穿越 / 半写）。
  - **xlsx 只读最小集**：`xl/workbook.xml`（sheet 名与顺序）+ `xl/_rels/workbook.xml.rels`（sheet → worksheet 路径映射）+ `xl/sharedStrings.xml`（共享字符串表）+ `xl/worksheets/sheetN.xml`（行 / 单元格格值）。
  - **pptx 只读最小集**：`ppt/presentation.xml`（幻灯片顺序）+ `ppt/_rels/presentation.xml.rels`（slide 路径映射）+ `ppt/slides/slideN.xml`（文本块 / 标题 / 图片占位）。
  - 超限 / 非法路径 / symlink 条目 SHALL 整体失败 + 聚合告警，SHALL NOT 产生部分结果或半开页签。
  - 不整包常驻内存：逐条目读取，单条目与累计体积均受配额约束。

- **D3 受控节点（不转 Markdown、不进 CM6）**：
  - **xlsx → 受控表格节点**：`workbook`（sheet 列表）→ `sheet`（`name` + `rows`）→ `row`（`cells`）→ `cell`（格值字符串 + 类型标记 `text` / `number` / `empty`）。共享字符串 SHALL 从 `sharedStrings.xml` 解析为索引表；单元格 `t="s"` 按索引取值，`t="inlineStr"` 取内联文本，数值取原文本。**不做公式计算引擎**——公式单元格只呈现缓存值或原式文本，不重算。
  - **pptx → 受控幻灯片节点**：`presentation`（slide 列表）→ `slide`（`index` + `title` + `blocks`）→ `block`（`text` 段落 / `image` 占位最小集）。图片占位只记录「此处有图」与关系 id，**不渲染包内图片为可执行内容**（零执行，见 D4）。
  - **不拿 Markdown 当通用中间表示**：产物是各自专属节点结构，直接渲染为只读视图；SHALL NOT 经 Markdown 转换（避免双向有损与语义漂移）。
  - **不进 CM6**：xlsx / pptx 页签为只读 view 模式，SHALL NOT 挂载 EditorView、SHALL NOT 进入编辑 / 源码模式。
  - 解析器对未知元素 SHALL 跳过（不报错、不吞文本）。

- **D4 零执行（铁律）**：xlsx / pptx 查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源。解析只读 XML 文本；不加载 `xl/media/*` / `ppt/media/*` 为可执行内容；不解析为 HTML / 不注入 DOM；不发起网络请求。含宏文档（`.xlsm` / `.pptm` 或含 `vbaProject.bin`）SHALL 拒绝或忽略宏部分并告警，SHALL NOT 执行。

- **D5 只读 view 模式（前端）**：`FileKind` 增加 `xlsx` / `pptx`；`detectFileKind` 按扩展名归类；`isMediaKind` 口径把二者视为「只读预览类」（禁止切编辑 / 源码、禁止保存 / 自动保存回写，与既有媒体类及 docx 同构）。`PreviewView` 增加 xlsx / pptx 只读分支，渲染受控节点为只读视图（xlsx 表格 / pptx 幻灯片）。
  - 页签图标 / 类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记 xlsx / pptx；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增 xlsx / pptx 图标概念（DS-6 图标面纪律：两源逐键一致，有对账测试）。
  - 只读视图 SHALL NOT 出现编辑 / 保存入口；`Cmd+S` / 自动保存路径对 xlsx / pptx 页签不写回。

- **D6 打开入口 + 错误处理**：`DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs`）登记 `xlsx` / `pptx`；打开对话框「文档」filter 可选中；拖入按 C-2 校验可打开。打开失败（损坏 / 非目标 / 超限 / 缺结构条目）SHALL 显示可读错误态，SHALL NOT 产生空白页签或崩溃。

- **D7 明确不做**：编辑 / 保存 xlsx / pptx（含反向导出）；公式计算引擎（不重算公式）；复杂图表 / 动画 / 切换效果精确还原；宏与 VBA；脚本与外链资源；Markdown 演示模式（优先级 9 另立）；xmind / excalidraw / drawio（优先级 8，另立 change）。本 change 只保证「能看」：xlsx 的 sheet 名与行 / 单元格格值、pptx 的每页文本块 / 标题 / 图片占位。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D4 | — | 检测 / 受限解包配额 / 受控节点 / 零执行写入 `openspec/specs/reading/spec.md`；只读 view 语义引 `docs/design/system/spec.md` §2.3（文件类型图标） |
| 存储 | 无（只读，不落盘） | 无（zip 内按名读取，不解压到磁盘） | xlsx / pptx 查看不写用户数据、不解包落盘；无临时目录残留 |
| 校验 | `src-tauri/src/xlsx_viewer.rs`、`src-tauri/src/pptx_viewer.rs` | `detect_xlsx` / `detect_pptx` / `parse_workbook` / `parse_presentation` | 扩展名 + magic + 结构条目三条件；非法 / 损坏 / 超限整体拒绝并聚合告警 |
| 桥接 | `src-tauri/src/commands/file.rs` | `open_file` / `open_file_direct` | xlsx / pptx 走解析路径而非 `read_to_string`；失败返回可读错误，不产生半开页签 |
| 消费 | `src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` | `FileTypeKind` / `TYPE_COLORS` / `EXT` / xlsx / pptx 图标概念 | 类型色与图标两源逐键一致（DS-6 对账测试）；xlsx / pptx 页签显示对应图标与色 |
| 回滚 | 无（只读） | 缺省即「不打开」 | 只读查看不改文件、不改配置；不存在需要回滚的写入，缺省即「不打开」 |

> 六栏说明：本 change 触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内；「图标」关键词命中）。存储与回滚为「无（只读）」——xlsx / pptx 查看不写用户数据、不改配置、不解包落盘，故无存储落点与回滚需求；校验 / 桥接 / 消费三行承载真实改动。

## 非目标

- 编辑 / 保存 xlsx / pptx——不做（只读）。
- 公式计算引擎——不做（只呈现缓存值 / 原式文本，不重算）。
- 复杂图表 / 动画 / 切换效果精确还原——不做。
- 宏 / VBA / 脚本——不做（零执行铁律）。
- 外链资源加载——不做。
- xlsx / pptx → Markdown → 编辑 → 回写——不做（不拿 Markdown 当中间表示）。
- Markdown 演示模式——不做（优先级 9 独立立项）。
- xmind / excalidraw / drawio——不做（优先级 8，另立 change）。

## 风险与回退

- **D1 伪装文件 / 结构错配** → magic 与结构为准，扩展名命中但结构不符即拒，给可读错误。
- **D2 zip bomb / 非法路径 / symlink** → 复用 docx 只读模式整体拒绝 + 聚合告警，不产生部分结果。
- **D2 缺结构条目** → 拒为「不是有效的 Excel 表格 / PPT 演示」，不静默当文本。
- **D3 未知元素 / 病态 XML** → 跳过未知元素、保留可读文本；解析失败给可读错误态，不崩溃。
- **D3 公式 / 复杂图表** → 只呈现缓存值 / 原式文本，不重算；图表不精确还原（明确非目标）。
- **D4 宏文档** → 拒绝或忽略宏部分并告警，不执行。
- **D5 xlsx / pptx 页签误写** → `isMediaKind` 口径禁止保存 / 自动保存回写，与既有媒体类及 docx 同构。
- **只读无回滚** → 无写入即无需回滚；「不打开」即缺省。
