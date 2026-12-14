# 设计 — format-readonly-docx

> 归属：优先级 6（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan-handover.md` §3「格式查看实现」（44 行）/ §4 优先级 6–8（59 行）、`docs/design/plugin-management-and-migration-plan.md` §11.2 同裁定（172 行）。
> 复用前置：优先级 2 迁移批 M2 的 `extract_zip` 零执行 / 路径安全 / 配额纪律（`src-tauri/src/extension_packages.rs:1685`，常量 35-39 行）。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 检测 = 扩展名 + magic（Rust）**：docx SHALL 按「扩展名 `.docx`（大小写不敏感）**且** ZIP magic `PK\x03\x04`（或 `PK\x05\x06` 空档）**且** 含 `word/document.xml` 条目」三条件判定。扩展名命中但 magic / 结构不符 SHALL 给可读错误（「不是有效的 Word 文档」），SHALL NOT 静默当文本读、SHALL NOT 崩溃。扩展名与 magic 冲突时以 magic 为准（防改名伪装）。
  - 检测在 Rust 侧完成（`open_file` / `open_file_direct` 分流，不进前端猜）。
  - 非 docx 的 ZIP（如 `.zip` / `.mdpkg`）SHALL NOT 走 docx 解析路径。

- **D2 受限解包 + 资源配额（复用 `extract_zip`）**：docx 解包 SHALL 复用 `extract_zip`（`src-tauri/src/extension_packages.rs:1685`）的 `safe_join` 路径安全与三条配额（`MAX_ZIP_ENTRIES=2000` / `MAX_ZIP_FILE_BYTES=16MB` / `MAX_ZIP_TOTAL_BYTES=64MB`）。解包到临时目录，读完即删。
  - **只读最小集**：只消费 `word/document.xml`；关系 / 样式（`word/_rels/document.xml.rels`、`word/styles.xml`）仅在解析需要时按条目读取，不整包常驻。
  - 超限 / 非法路径 / symlink 条目 SHALL 整体失败 + 聚合告警，SHALL NOT 产生部分结果或半开页签。
  - 临时目录 SHALL 用 `tempfile::tempdir()`（沿用既有纪律），失败路径不残留。

- **D3 受控文档节点（不转 Markdown、不进 CM6）**：`word/document.xml` SHALL 解析为**受控节点集**（宿主定义的封闭结构，非任意 XML、非 Markdown）：
  - 节点类型闭集：`paragraph`（含标题级别 / 列表项标记）/ `run`（文本 + 粗体 / 斜体 / 下划线 / 删除线 / 行内代码标记）/ `table`（行 × 单元格，单元格内为段落序列）/ `heading`（由段落样式推导级别）/ `list`（由编号属性推导层级）。
  - **不拿 Markdown 当通用中间表示**：产物是 docx 专属节点结构，直接渲染为只读视图；SHALL NOT 经 Markdown 转换（避免双向有损与语义漂移）。
  - **不进 CM6**：docx 页签为只读 view 模式，SHALL NOT 挂载 EditorView、SHALL NOT 进入编辑 / 源码模式。
  - 解析器对未知元素 SHALL 跳过（不报错、不吞文本），对文本 run 取 `w:t` 文本（含 `xml:space="preserve"` 语义）。

- **D4 零执行（铁律）**：docx 查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源。解析只读 XML 文本；不加载 `word/media/*` 为可执行内容；不解析为 HTML / 不注入 DOM；不发起网络请求。宏文档（`.docm` 或含 `vbaProject.bin`）SHALL 拒绝或忽略宏部分并告警，SHALL NOT 执行。

- **D5 只读 view 模式（前端）**：`FileKind` 增加 `docx`；`detectFileKind` 按扩展名归类；`isMediaKind` 口径把 docx 视为「只读预览类」（禁止切编辑 / 源码、禁止保存 / 自动保存回写，与既有媒体类同构）。`PreviewView` 增加 docx 只读分支，渲染受控节点为只读文档视图。
  - 页签图标 / 类型色：`src/lib/fileType.ts` 的 `FileTypeKind` / `TYPE_COLORS` / `EXT` 登记 docx；`src/ui/icons.ts` 与 `src-tauri/src/resources/icons.default.json` 同步新增 docx 图标概念（DS-6 图标面纪律：两源逐键一致，有对账测试）。
  - 只读视图 SHALL NOT 出现编辑 / 保存入口；`Cmd+S` / 自动保存路径对 docx 页签不写回。

- **D6 打开入口 + 错误处理**：`DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS`（`src-tauri/src/commands/file.rs:27-46`）登记 `docx`；打开对话框「文档」filter 可选中；拖入按 C-2 校验可打开。打开失败（损坏 / 非 docx / 超限 / 缺 `word/document.xml`）SHALL 显示可读错误态，SHALL NOT 产生空白页签或崩溃。

- **D7 明确不做**：编辑 / 保存 docx（含「另存为 docx」反向导出，已有 EX-5 导出能力不重复）；复杂排版（浮动图 / 艺术字 / 文本框精确还原）；宏与 VBA；脚本与外链资源；把 docx 转 Markdown 编辑再回写。本 change 只保证「能看」：段落 / 标题 / 文本 run / 表格 / 列表的最小忠实呈现。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D4 | — | 检测 / 受限解包配额 / 受控节点 / 零执行写入 `openspec/specs/reading/spec.md`；只读 view 语义引 `docs/design/system/spec.md` §2.3（文件类型图标） |
| 存储 | 无（只读，不落盘） | `tempfile::tempdir()` | docx 查看不写用户数据；临时解包目录用 `tempfile::tempdir()`，读后即删，失败无残留 |
| 校验 | `src-tauri/src/docx_reader.rs` | `detect_docx` / `parse_document_xml` | 扩展名 + magic + `word/document.xml` 三条件；非法 / 损坏 / 超限整体拒绝并聚合告警 |
| 桥接 | `src-tauri/src/commands/file.rs` | `open_file` / `open_file_direct` | docx 走解析路径而非 `read_to_string`；失败返回可读错误，不产生半开页签 |
| 消费 | `src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` | `FileTypeKind` / `TYPE_COLORS` / `EXT` / docx 图标概念 | 类型色与图标两源逐键一致（DS-6 对账测试）；docx 页签显示对应图标与色 |
| 回滚 | 无（只读） | `tempfile::tempdir()` 缺省即「不打开」 | 只读查看不改文件、不改配置；不存在需要回滚的写入，缺省即「不打开」 |

> 六栏说明：本 change 触及文件类型图标 / 类型色（`src/lib/fileType.ts`、`src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 在 `DATA_SURFACE_PATHS` 内；「图标」关键词命中）。存储与回滚为「无（只读）」——docx 查看不写用户数据、不改配置，故无存储落点与回滚需求；校验 / 桥接 / 消费三行承载真实改动。

## 非目标

- 编辑 / 保存 docx——不做（只读）。
- 复杂排版（浮动图 / 艺术字 / 文本框精确还原）——不做。
- 宏 / VBA / 脚本——不做（零执行铁律）。
- 外链资源加载——不做。
- docx → Markdown → 编辑 → 回写——不做（不拿 Markdown 当中间表示）。
- xlsx / pptx / xmind / excalidraw / drawio——不做（优先级 7–8，另立 change）。

## 风险与回退

- **D1 伪装文件** → magic 为准，扩展名命中但 magic 不符即拒，给可读错误。
- **D2 zip bomb / 非法路径 / symlink** → 复用 `extract_zip` 整体拒绝 + 聚合告警，不产生部分结果。
- **D2 缺 `word/document.xml`** → 拒为「不是有效的 Word 文档」，不静默当文本。
- **D3 未知元素 / 病态 XML** → 跳过未知元素、保留可读文本；解析失败给可读错误态，不崩溃。
- **D4 宏文档** → 拒绝或忽略宏部分并告警，不执行。
- **D5 docx 页签误写** → `isMediaKind` 口径禁止保存 / 自动保存回写，与既有媒体类同构。
- **只读无回滚** → 无写入即无需回滚；「不打开」即缺省。
