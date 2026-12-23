## Why

数据源本地索引提取当前只覆盖 文本/Markdown/DOCX/XLSX/DRAWIO；HTML/HTM 走粗糙 `strip_html_tags`（注释 / 模板 / 属性含 `>` 等边界失真、无块级结构），`.html.bak` 不被识别，PPTX / Excalidraw / XMIND / PDF / MDPKG / ZIP 完全不支持。用户要求索引支持范围扩至本仓可打开的全部文本类类型：文本/Markdown/DOCX/XLSX/DRAWIO/PDF/PPTX/HTML/HTM/Excalidraw/XMIND/MDPKG/ZIP（父 change #3132，本票 #3133 为 1.1 提取扩展）。

用户随后追加两条口径修正：**ZIP 必须穿透**（遍历全部条目、按内层文件名判定、提取任何受支持内部文档，含嵌套 zip 递归，不再要求 md 主格式）；**MDPKG 同样穿透**（入口 md 优先 + 提取包内全部受支持文档，docx/pdf 等资源也提取）。

## What Changes

- **HTML/HTM 规范解析（方案 B）**：改用依赖树已有 `dom_query 0.27`（+ `html5ever 0.38`，tauri-utils/wry 传递依赖）构建 DOM，移除 `script/style/noscript/template/head` 后取 `formatted_text()`（块级换行、空白归一、实体解码）；新增 `ExtractKind::Html`（kind `html`）。
- **复合后缀识别**：`.html.bak` / `.htm.bak` 整体匹配为 HTML（`Path::extension` 只给 `.bak`，须按文件名后缀判定）。
- **PPTX**：复用 `pptx_viewer::parse_pptx_document`，每页一个 unit（anchor `slide:<index>`，heading_path `幻灯片 N · title`），title + blocks 进 chunks；`ExtractKind::Pptx`（kind `pptx`）。
- **Excalidraw**：复用 `excalidraw_viewer::parse_excalidraw_document`，按元素顺序取 `kind=="text"` 且文本非空者，每元素一个 unit（anchor = 元素 id，heading_path `画板`）；无文本元素 → 空提取不报错；`ExtractKind::Excalidraw`（kind `excalidraw`）。
- **XMIND**：复用 `xmind_viewer::parse_xmind_document` 取每个 sheet 的标题树，前序展开为文本；每个 sheet 一个 unit（anchor `sheet:<i>`，heading_path `思维导图`）；空树 → 空提取不报错；损坏 → `Corrupt`；`ExtractKind::Xmind`（kind `xmind`）。
- **PDF**：新增 `pdf-extract 0.12`（纯 Rust，镜像可达）按页提取文本；`catch_unwind` 兜住解析 panic；> 64 MiB 记 `too_large`，损坏 / 加密记 `corrupt`；`ExtractKind::Pdf`（kind `pdf`）。
- **MDPKG 穿透**：用既有 `zip` crate 读包（不落盘），校验 `manifest.json`（`format=mdpkg`、`spec_version` 1.x，缺 / 错 → `corrupt`）；入口（默认 `document.md`）优先 + **穿透提取包内全部受支持文档**（docx/pdf 等资源也提取）；条目数 / 单文件 / 总量三重有界；`ExtractKind::Mdpkg`（kind `mdpkg`）。
- **ZIP 穿透**：遍历全部条目，按内层文件名用同一套 `detect_kind` 判定，**任何受支持内部文档都提取**（md/text/code/html/htm/.html.bak/.htm.bak/docx/xlsx/pptx/drawio/excalidraw/xmind/pdf/mdpkg + 嵌套 zip 递归到深度上限）；路径型解析器把内层条目写入临时文件（按内层扩展名命名）再调用现有解析器，用完即删；有界：条目数 ≤ 2000 / 单条目 ≤ 20 MiB / 总量 ≤ 50 MiB / 递归深度 ≤ 3；零受支持条目 → `Unsupported`（继续进 `.zip` 聚合跳过）；受支持条目全失败 → `Corrupt`；部分成功 → 返回成功部分；`ExtractKind::Zip`（kind `zip`）。
- **媒体不提取**：image/video/audio 可打开但无文本，本 change 不提取（无 OCR/ASR；图片 OCR 另立 change image-ocr-index #3134）。
- **kind 对齐**：`scan::kind_of` 与 `search::kind_of_path` 补 html/pptx/excalidraw/xmind/pdf/mdpkg/zip；前端 `FileTypeKind` 已含 html/pdf/excalidraw/pptx/xmind/docx/xlsx/drawio（mdpkg/zip 按 text 兜底，不改 UI）。
- **既有夹具更新**：把 `.pdf` 当 unsupported 的测试夹具改为 `.doc` / 无受支持内容的 `.zip`，保持测试意图（extract / search / service / dataSources.test / e2e）。

## Capabilities

### New Capabilities
- 无

### Modified Capabilities
- `document-service`: MODIFIED「索引同步与提取」——扩展提取格式覆盖（HTML 规范解析、`.html.bak`、PPTX / Excalidraw / XMIND / PDF / MDPKG 穿透 / ZIP 穿透），并新增对应场景；既有场景（变更检测与 revision / 跳过原因可见 / 文本读取上限）原样保留。

## Impact

- 后端：`src-tauri/src/index/extract.rs`（新增 7 个 `ExtractKind` + 7 个提取函数 + ZIP/MDPKG 穿透 + 有界 helper + 单测）、`src-tauri/src/index/scan.rs`（`kind_of` 映射）、`src-tauri/src/index/search.rs`（`kind_of_path` 映射 + 命中单测）、`src-tauri/src/index/service.rs`（夹具）。
- 依赖：`src-tauri/Cargo.toml` 加 `dom_query = "0.27"`（锁文件已有）、`pdf-extract = "0.12"`（新增，镜像可达）；`zip` / `serde_json` / `tempfile` 复用既有。
- 测试夹具：`src/__tests__/lib/dataSources.test.ts`、`e2e/data-sources-index-status.spec.ts`。
- 不影响：索引 schema / 分词 / 搜索排序；前端 UI；`.doc` / `.sfp` 仍不支持；不改 `search_documents` 旧命令。
- 数据面：无（不触及配置 / 主题 / 图标 / 菜单 / 轮盘 / 开关）。
