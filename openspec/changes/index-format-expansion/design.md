# design — index-format-expansion

> 输入：spec issue #3133（1.1 提取扩展，含用户追加的 ZIP/MDPKG 穿透口径）+ 父 change #3132（含 `## 输入对账` 8 条，用户 2026-12-22 确认全按默认）；现行 `openspec/specs/document-service/spec.md`「索引同步与提取」。基线 main `0d086bcb`（worktree `ife-1-1`）。

## Context

- 现状：`index/extract.rs` 的 `ExtractKind` 只有 `Markdown / Docx / Xlsx / Drawio`；HTML/HTM 混入 `Markdown` 分支，靠 `commands::recent::strip_html_tags` 正则去标签（注释 / `<template>` / 属性含 `>` 会失真，无块级结构）；`.html.bak` 因 `Path::extension()` 只返回 `.bak` 而落 `None`。
- `scan::kind_of` 只映射 4 类；`search::kind_of_path` 已含 pdf/excalidraw/pptx/html/xmind，但无 mdpkg/zip，且无复合后缀。
- 依赖树：`Cargo.lock` 已有 `dom_query 0.27.0` + `html5ever 0.38.0`（tauri-utils / wry 传递依赖），提为直接依赖不引入新版本；`zip 2.6.1`、`serde_json`、`tempfile 3` 已直接依赖。镜像（tuna sparse）可达 `pdf-extract 0.12.1`（纯 Rust，deps：adobe-cmap-parser / cff-parser / lopdf 0.42 / encoding_rs / euclid / log / ttf-parser 等）。
- mdpkg 格式（vendor `src/lib/mdpkg/vendor/mdpkg-web.js`）：ZIP + `manifest.json`，schema v1.0 必填 `format:"mdpkg"` / `spec_version:"1.0"`（pattern `^1\.\d+$`）/ `resources[]`；可选 `entrypoint`（默认 `document.md`）/ `encoding:"utf-8"` / `extensions` / `extensions_required`；入口 Markdown，包内可含其他 `.md` 被 `<<< path.md` include（`INCLUDE_RE`，目标须 .md 且在包内；depth 32 / maxBytes 10MB / maxCount 1000）。真实样例 `.artifacts/52/exported.mdpkg`（manifest.json + document.md）。
- 既有有界口径：`MAX_TEXT_BYTES = 2 MiB`、`MAX_UNITS_PER_DOC = 4096`、`MAX_CHUNKS_PER_DOC = 8192`；错误分类 `Unsupported / TooLarge / Corrupt / Unreadable`；unsupported 是「跳过」不是失败（#3030，不计 failed、不触发 partial_failed，只进 `unsupported_by_ext` 聚合）。

## Goals / Non-Goals

**Goals**

- 索引提取覆盖本仓可打开的全部文本类类型：文本/Markdown/DOCX/XLSX/DRAWIO（既有）+ HTML/HTM/`.html.bak`/`.htm.bak` + PPTX + Excalidraw + XMIND + PDF + MDPKG（穿透）+ ZIP（穿透）。
- ZIP 穿透：遍历全部条目、按内层文件名用同一套 `detect_kind` 判定、任何受支持内部文档都提取（含嵌套 zip 递归），不再要求 md 主格式。
- MDPKG 穿透：入口 md 优先 + 提取包内全部受支持文档（docx/pdf 等资源也提取）。
- HTML 走规范解析（方案 B），块级结构与实体解码正确。
- 全部新格式有界（大小 / 条目数 / 解压总量 / 递归深度），损坏 / 加密分类正确。
- `scan::kind_of` / `search::kind_of_path` 与新 `ExtractKind` 对齐；既有测试夹具按新语义更新。

**Non-Goals**

- `.doc`（旧版 OLE 二进制 Word）/ `.sfp` 仍不支持。
- **媒体（image/video/audio）不提取**：可打开但无文本；无 OCR/ASR。图片 OCR 另立 change image-ocr-index #3134。
- 不改前端 UI（`FileTypeKind` 已含 html/pdf/excalidraw/pptx/xmind/docx/xlsx/drawio；mdpkg/zip 按 text 图标兜底）。
- 不改索引 schema / 分词 / 搜索排序；不实现 PDF OCR / PPTX 图片内容；不展开 mdpkg `<<<` include（直接覆盖包内全部受支持文档）。

## Decisions

### D1 HTML 用 dom_query 规范解析（方案 B）+ 复合后缀

- `detect_kind` 先按**文件名小写整体**判 `.html.bak` / `.htm.bak` → `Html`；再按 `extension()` 判 `html|htm` → `Html`。
- `extract_html`：`read_text_capped`（2 MiB 上限不变）→ `dom_query::Document::from(raw)` → `doc.select("script, style, noscript, template, head").remove()` → `doc.formatted_text()`。
- 选 dom_query 而非自写 `html5ever TokenSink`：依赖树已有、API 一层薄封装（select + formatted_text），块级换行由库保证；`strip_html_tags` 的注释 / 模板 / 属性边界失真不再出现。
- 产出形态与 `extract_text` 同形（单 text unit + 单 chunk），空文档产出空 `Extracted`。
- 替代方案：继续 `strip_html_tags`——被否，用户明确「按B」，且既有实现边界失真。

### D2 PPTX / Excalidraw / XMIND 复用既有 viewer

- PPTX：`pptx_viewer::parse_pptx_document(&Path) -> Vec<PptxSlide>`；每页 unit（`kind:"slide"`，`anchor: slide:<index>`，`heading_path: 幻灯片 N · title` 或 `幻灯片 N`），`text = title + blocks 换行拼接`，空页跳过；受 `MAX_UNITS_PER_DOC` / `MAX_CHUNKS_PER_DOC` 约束。
- Excalidraw：`excalidraw_viewer::parse_excalidraw_document(&Path) -> ExcalidrawScene`；按 `elements` 顺序取 `kind=="text"` 且 `text` 非空者，每元素 unit（`anchor` = 元素 id，`heading_path:"画板"`）；无文本元素 → 空 `Extracted` 不报错。
- XMIND：`xmind_viewer::parse_xmind_document(&Path) -> Vec<OutlineTopic>`（复用其受限解包 + content.json 解析，含条目数 / 大小有界与路径安全）；每个 sheet 前序展开标题树为文本，一个 sheet 一个 unit（`anchor: sheet:<i>`，`heading_path:"思维导图"`）；空树 → 空 `Extracted` 不报错；损坏 / 旧版 content.xml → `Corrupt`（经 `From<AppError>`）。
- 三者错误经 `impl From<AppError> for ExtractError` 映射（含「超过上限」→ `TooLarge`，其余 → `Corrupt`）。
- 替代方案：新写解析器——被否，viewer 已受控、有界、有测试。

### D3 PDF 用 pdf-extract + catch_unwind + 大小上限

- `pdf_extract::extract_text_by_pages(path)` 按页返回 `Vec<String>`；每页 unit（`anchor: page:<n>`，`heading_path: 第 N 页`）。
- `std::panic::catch_unwind` 包住调用：lopdf 对畸形流 / 递归对象可能 panic，兜住转 `Corrupt`，绝不让索引 worker 线程崩。
- 文件大小 > 64 MiB（`MAX_PDF_BYTES`）→ `TooLarge`；单页文本 > 2 MiB → `TooLarge`；解析错误 → `Corrupt`。
- 替代方案：系统 `pdftotext`——被否，不可移植、依赖外部二进制。

### D4 ZIP / MDPKG 穿透（有界 + tempfile + 递归）

- **ZIP 穿透**：`extract_zip` 打开 zip（条目数 > 2000 → `TooLarge`），遍历全部条目：
  - 条目名安全校验（拒绝绝对路径 / `..` 穿越 / 反斜杠），不安全条目跳过；目录 / 加密条目跳过。
  - 按内层文件名用 `detect_kind`（包内路径版）判定；不支持（图片 / 视频 / 音频 / 无扩展名等）跳过。
  - 受支持条目：先按声明 `size()` 与累计总量拒绝（单条目 ≤ 20 MiB、总量 ≤ 50 MiB），再 `Read::take` 实际读取（防声明小实际大的 zip bomb）。
  - **路径型解析器**（docx/xlsx/pptx/pdf/drawio/excalidraw/xmind/mdpkg/嵌套 zip）只接受 `&Path`，故把内层条目写入临时文件（`tempfile`，按内层扩展名命名）再调用既有解析器，临时目录随 `TempDir` drop 清理；文本型（md/text/code/html）同样落盘后走 `extract_text` / `extract_html`，口径与单文件一致。
  - **嵌套 zip**：递归穿透，深度上限 `MAX_ZIP_DEPTH = 3`；到顶不再进入内层，按「无内容」跳过该条目（不报错）。
  - **结果语义**：零受支持条目 → `Unsupported`（#3030 聚合跳过，自然进 `.zip` 聚合行）；受支持条目全失败 → `Corrupt`；部分成功 → 返回成功部分（失败条目跳过）。
  - **产出**：每个内部文档的 unit/chunk 合并进同一 `Extracted`；unit `anchor` 与 `heading_path` 前缀包内路径（如 `inner/docs/a.docx`），顺序按 zip 条目序（稳定可复现）；文本与 chunk 原文保留，仅重写锚点与字符区间。
- **MDPKG 穿透**：`extract_mdpkg` 校验 `manifest.json`（缺 → `Corrupt`；`format == "mdpkg"` 且 `spec_version` 为 `1.<digits>`，否则 `Corrupt`）；入口默认 `document.md`，须存在（否则 `Corrupt`）；入口优先、其余按包内路径序；**穿透提取包内全部受支持文档**（docx/pdf 等资源也提取，同一套 tempfile + 有界）；不展开 `<<<` include——直接覆盖包内全部受支持文档已含被引用文件。
- 有界口径：条目数 ≤ 2000、单条目解压 ≤ 20 MiB、解压总量 ≤ 50 MiB、递归深度 ≤ 3；超限 → `TooLarge`。
- 替代方案：① 仅 md 主格式（第一版）——被否，用户明确「不要被 zip 壳挡住」；② 把整包解压到磁盘——被否，落盘体积不可控且污染临时目录；③ `resources` 的 size/sha256 强校验——本期不做（索引侧只校验 manifest 身份与入口存在，避免与 vendor 严格校验重复）。

### D5 kind 对齐

- `scan::kind_of`：`detect_kind` 全分支映射（html/pptx/excalidraw/xmind/pdf/mdpkg/zip）。
- `search::kind_of_path`：补 `mdpkg` / `zip`，并按文件名整体判 `.html.bak` / `.htm.bak` → `html`（复合后缀）；`xmind` 原已存在。
- 前端 `FileTypeKind` 不改（mdpkg/zip 无类型，按 text 兜底）。

### D6 既有测试夹具更新

- `extract.rs`：`detect_kind(a.pdf)` 断言改 `Some(Pdf)`；`unsupported_returns_error` 改用 `.doc`；`detect_kind` 测试补新类型 + `.html.bak` + `.doc/.sfp` None。
- `search.rs`：`fallback_respects_kind_and_time_filters` 的 `b.pdf` → `b.doc`（pdf 过滤用例改为「无 pdf 时空 + markdown 过滤命中」）；`indexed_kinds_and_limit_filters` 的 pdf 过滤改 pptx（无该类型 → 空）。
- `service.rs`：`unsupported_is_skipped_not_failed_and_large_is_failed` 与 `unsupported_doc_retried_but_keeps_source_ready` 的 `b.pdf` → `b.doc`；`only_unsupported_skips_is_ready_with_aggregate` 移除 `e.pptx`（损坏 pptx 现在真实失败，会破坏「仅 unsupported」前提），保留 `d.html.bak` 验证其现在可索引。
- `dataSources.test.ts`：`docs/a.pdf` 夹具 → `docs/a.doc`。
- `e2e/data-sources-index-status.spec.ts`：gamma 的 `unsupportedByExt` 改为 `.doc ×8` + `.sfp ×6`（`.pptx` / `.zip` / `.html.bak` 本次起不再是 unsupported 示例），断言同步。

### D7 新增测试

- `extract.rs`：zip 穿透（md + html + docx 同包 → 三者文本都进 chunks，anchor/heading_path 为包内路径）、嵌套 zip 穿透、零受支持条目 → `Unsupported`、全失败 → `Corrupt`、部分失败跳过、损坏 zip → `Corrupt`、单条目超限 → `TooLarge`；mdpkg 内含 docx 资源 → 提取；xmind 夹具（标题树文本进 chunks）、空树 → 空、损坏 → `Corrupt`。
- `search.rs`：`indexed_xmind_and_zip_bodies_are_searchable`（xmind 标题树 + zip 穿透正文可命中）。

## Risks / Trade-offs

- [pdf-extract 对新依赖的编译体积 / 镜像可达] → 已 `cargo fetch` 验证 0.12.1 可下载；纯 Rust 无系统依赖。
- [lopdf 对畸形 PDF panic] → `catch_unwind` 兜住转 `Corrupt`；单份损坏文件不影响 worker。
- [zip bomb] → 条目数 / 单文件 / 总量三重有界 + `take` 实际读取，超限即 `TooLarge`；嵌套递归有深度上限。
- [穿透落盘 tempfile] → 内层条目先读入内存（已有界）再落盘，临时目录随 `TempDir` drop 清理；不整包解压。
- [mdpkg manifest 强校验不足] → 本期只校验 `format` / `spec_version` / 入口存在；`resources` 的 size/sha256 完整性由前端 `openPackage` 负责，索引侧不重复。
- [部分失败静默跳过] → design 明确：部分成功返回成功部分，失败条目不计 failed（与 #3030 的 unsupported 聚合不同，此处不逐条记错，避免单文件多条目放大错误计数）；全失败才 `Corrupt`。
- [HTML `formatted_text` 块级双换行使 chunks 变长] → 单文档单 chunk，长度受 2 MiB 读取上限约束，可接受。

## Migration Plan

- 纯增量：新格式从「不支持 / 粗糙」变为「可索引」；既有 Markdown/DOCX/XLSX/DRAWIO 行为不变。
- 回滚：移除 `extract` 分发分支与 `detect_kind` 新分支即可；DB schema 无变更，无需迁移。

## Open Questions

- 无（用户已确认全按默认，并追加 ZIP/MDPKG 穿透口径）。

## 数据面

无。本 change 不触及配置字段 / 主题 / 图标 / 菜单 / 轮盘 / 开关（`docs/agents/data-surface.md` 六栏表不适用）。
