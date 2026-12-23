## MODIFIED Requirements

### Requirement: 索引同步与提取

同步 SHALL 扫描 active source roots，跳过 hidden / heavy 目录与 excludeGlobs，SHALL NOT 允许 symlink 逃逸；变更检测 SHALL 按 `(realpath, mtime, size)`，变更时计算 sha256 revision；跳过 / 错误 SHALL 记录 `unsupported` / `too_large` / `corrupt` / `unreadable`。提取 SHALL 覆盖文本类（md/markdown/txt/code）全文、HTML/HTM（含 `.html.bak` / `.htm.bak`，规范解析）、DOCX 结构单元、XLSX 有界模型（继承 §16.2 界约束与取消语义）、DRAWIO 页、PPTX 页、Excalidraw 文本元素、XMIND 标题树、PDF 页文本、MDPKG 入口与包内受支持文档、ZIP 内全部受支持内部文档（含嵌套 ZIP 递归）、图片 OCR（见『图片 OCR 提取』）；不支持格式 SHALL 记为 failed / skipped。文本单文件读上限 SHALL 为 2 MiB。目录变更 SHALL debounce 合批。系统 SHALL 提供 `index_status(sourceId?)`（含状态、计数、lastSyncedAt、≤20 条错误摘要）与 `index_rebuild(sourceId?)` / `index_rescan(sourceId?)`。

#### Scenario: 变更检测与 revision

- **WHEN** 某源文件 mtime 与 size 不变
- **THEN** 同步 SHALL跳过内容重算；mtime 或 size 变化 SHALL 重算 sha256 revision

#### Scenario: 跳过原因可见

- **WHEN** 源内含不支持或超大文件
- **THEN** `index_status` 的失败计数与错误摘要 SHALL 含对应原因

#### Scenario: 文本读取上限

- **WHEN** 单个文本文件 > 2 MiB
- **THEN** 系统 SHALL 按上限读取或记 `too_large`，SHALL NOT 整读入内存

#### Scenario: HTML 规范解析

- **WHEN** 源内含 `.html` / `.htm` 文件
- **THEN** 提取 SHALL 按规范解析移除 `script` / `style` / `noscript` / `template` / `head` 后取正文，SHALL 正确解码 HTML 实体并在块级元素间保留换行

#### Scenario: `.html.bak` 识别

- **WHEN** 源内含 `.html.bak` / `.htm.bak` 文件
- **THEN** 系统 SHALL 将其识别为 HTML 并提取正文，SHALL NOT 记为不支持格式

#### Scenario: PPTX 与 Excalidraw 提取

- **WHEN** 源内含 `.pptx` 或 `.excalidraw` 文件
- **THEN** 提取 SHALL 覆盖 PPTX 每页标题与文本块、Excalidraw 文本元素；无文本元素的 Excalidraw SHALL 产出空提取且不报错；损坏文件 SHALL 记 `corrupt`

#### Scenario: XMIND 提取

- **WHEN** 源内含 `.xmind` 文件
- **THEN** 提取 SHALL 复用 xmind 解析取每个 sheet 的标题树并前序展开为文本，每个 sheet 一个 unit（anchor `sheet:<i>`）；空树 SHALL 产出空提取且不报错；损坏或旧版 `content.xml` SHALL 记 `corrupt`

#### Scenario: PDF 提取与有界

- **WHEN** 源内含 `.pdf` 文件
- **THEN** 提取 SHALL 按页提取文本层；文件 > 64 MiB SHALL 记 `too_large`；损坏或加密 SHALL 记 `corrupt`，SHALL NOT 使索引 worker 崩溃

#### Scenario: MDPKG 穿透提取

- **WHEN** 源内含 `.mdpkg`（ZIP + `manifest.json`）
- **THEN** 系统 SHALL 校验 `format=mdpkg` 与 `spec_version` 1.x，入口（默认 `document.md`）优先并穿透提取包内全部受支持文档（含 docx / pdf 等资源）；缺 manifest / format 或 spec_version 不符 / 入口缺失 SHALL 记 `corrupt`

#### Scenario: ZIP 穿透提取

- **WHEN** 源内含 `.zip` 且包内有一个或多个受支持内部文档
- **THEN** 系统 SHALL 遍历全部条目、按内层文件名判定类型，提取任何受支持内部文档（md/text/code/html/htm/.html.bak/.htm.bak/docx/xlsx/pptx/drawio/excalidraw/xmind/pdf/mdpkg），每个内部文档的 unit `anchor` 与 `heading_path` SHALL 为包内路径；嵌套 ZIP SHALL 递归穿透至深度上限

#### Scenario: ZIP 无受支持内容与结果语义

- **WHEN** `.zip` 内无任何受支持内部文档
- **THEN** 系统 SHALL 记为 `unsupported` 并按扩展名聚合跳过
- **WHEN** 受支持内部文档全部提取失败
- **THEN** 系统 SHALL 记 `corrupt`
- **WHEN** 部分内部文档提取失败
- **THEN** 系统 SHALL 返回成功部分，失败条目跳过

#### Scenario: ZIP 穿透有界

- **WHEN** ZIP 条目数 / 单条目解压 / 解压总量 / 嵌套递归深度超出上限
- **THEN** 系统 SHALL 记 `too_large` 或按设计跳过超限部分，SHALL NOT 整包解入内存

#### Scenario: 图片 OCR 提取

- **WHEN** 源内含 `.png` / `.jpg` / `.jpeg` / `.webp` / `.bmp` / `.tif` / `.tiff` / `.heic` / `.heif` / `.gif` 图片
- **THEN** 系统 SHALL 经 OCR 提取文字作为单个文本单元与单个文本块入库（`kind` 为 `image`），`workspace_search` SHALL 可命中图片中的文字；无文字或 OCR 无结果 SHALL 产出空提取且不报错；`.svg` SHALL NOT 走位图 OCR

#### Scenario: 图片 OCR 平台引擎

- **WHEN** 平台为 macOS
- **THEN** 系统 SHALL 用系统 Vision（`VNRecognizeTextRequest`，accurate，`zh-Hans` + `en-US`，语言纠正开启）离线识别
- **WHEN** 平台为 Linux 且系统装有 `tesseract`
- **THEN** 系统 SHALL 调 `tesseract` CLI，语言按 `--list-langs` 含 `chi_sim` 选 `chi_sim+eng`、否则 `eng`
- **WHEN** 平台非 macOS 且无可用 `tesseract`
- **THEN** 系统 SHALL 记为 `unsupported`（跳过，不计失败）

#### Scenario: 图片 OCR 边界与失败语义

- **WHEN** 单张图片 > 20 MiB
- **THEN** 系统 SHALL 记 `too_large`，SHALL NOT 喂给 OCR 引擎
- **WHEN** 图片损坏或 OCR 引擎失败
- **THEN** 系统 SHALL 记 `corrupt`，SHALL NOT 使索引 worker 崩溃
- **WHEN** Linux `tesseract` 超时或非零退出
- **THEN** 系统 SHALL 记 `corrupt`

#### Scenario: 媒体不提取

- **WHEN** 源内含 video / audio 文件
- **THEN** 系统 SHALL NOT 提取其文本（无 ASR；图片 SHALL 经 OCR 提取文字，见『图片 OCR 提取』）
