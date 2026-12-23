# design — image-ocr-index

## Context

- **索引提取现状**：`extract.rs` `detect_kind` 覆盖 md/code/html/docx/xlsx/drawio/pptx/excalidraw/xmind/pdf/mdpkg/zip；图片扩展名返回 `None` → `scan::kind_of` → `"unsupported"` → `index_one` 直接跳过（不计失败）。`ExtractKind` 无 Image；`push_single_text_unit` 已提供「单 text unit + 单 chunk」通用通路。
- **索引管线现状**：`index_one` 取 `extract()` → 写 `documents`（kind = `extracted.kind.as_str()`）+ `units` + `chunks`/`chunks_fts`；`workspace_search` 走 FTS5（`cjk::normalize` 分词）。图片 OCR 文本作为普通 chunk 入同一管线，无需改 schema/分词/排序。
- **平台现状**：CI 为 macos-latest；用户真实数据源在 macOS；Omarchy（Linux）自带 tesseract（官方手册 Text Extraction：Super+Ctrl+PrtScr）。
- **依赖现状**：Cargo.lock 已含 objc2 0.6.4 / objc2-foundation 0.3.2 / block2 0.6.2（tauri 传递依赖），提为直接依赖不引入新版本；objc2-vision 0.3.2 与 objc2 0.6 配套（镜像可得）。
- **约束**：1 task = 1 ticket；数据面无新增；不改前端 UI；不做独立 OCR 缓存；不做视频/音频 ASR。

## Goals / Non-Goals

**Goals:**

- 图片（截图/扫描件）OCR 文本进入本地索引，`workspace_search` 可命中。
- macOS 用系统 Vision（离线、中文质量好）；Linux 用系统 tesseract；其它平台 Unsupported。
- 损坏/超大/无文字图片按既有语义记录，不拖垮源索引。

**Non-Goals:**

- 视频/音频 ASR；SVG 文本提取；Windows.Media.Ocr；OCR 独立缓存/增量；图片 OCR 开关。
- 改索引 schema / 分词 / 搜索排序；改前端 UI。

## Decisions

**D1 引擎与平台矩阵**（对账 #1/#6/#8）。macOS：系统 Vision `VNRecognizeTextRequest`，`recognitionLevel = .accurate`、`recognitionLanguages = ["zh-Hans","en-US"]`、`usesLanguageCorrection = true`，经 `objc2` + `objc2-foundation` + `objc2-vision` 直调；`VNImageRequestHandler` 用 `NSURL fileURLWithPath` 初始化（无需 CGImage）。选 Vision 而非 Tesseract：系统自带、离线、中文质量明显更优（实测 ~1s/图）。Linux：调系统 `tesseract` CLI。其它平台：`Unsupported`。Windows 若 PATH 有 tesseract 可后续复用 Linux 逻辑（本 change 不做）。

**D2 索引行为与缓存**（对账 #2/#5）。OCR 文本作为单 text unit + 单 chunk（复用 `push_single_text_unit(ExtractKind::Image, text)`），`kind` 为 `image`，走既有 `index_one` 管线；`workspace_search` 命中走既有 FTS。缓存：复用既有 unchanged 判定（mtime/size/status ready）——文件不变则跳过重算，重建时重做；v1 不做独立 OCR 缓存。

**D3 边界与失败语义**（对账 #4）。单图 > 20 MiB（`MAX_IMAGE_BYTES`）→ `TooLarge`；损坏图片 / Vision perform 错误 / tesseract 非零退出 / 超时 → `Corrupt`；无文字 / 空输出 → 空 `Extracted`（不报错）；tesseract 未安装（spawn ENOENT）→ `Unsupported`。macOS Vision 用 `std::panic::catch_unwind` 包裹（ImageIO 解码路径可能 panic），panic → `Corrupt`，绝不让索引 worker 线程崩掉。

**D4 测试夹具与平台门控**（对账 #7）。提交 `src-tauri/src/index/testdata/ocr_sample.png`（600x120 白底黑字「安全 隐患 HELLO」，Swift/AppKit 生成，清晰大字号）；macOS 单测断言 `extract` 文本含 `HELLO` 与「安全」；损坏 bytes → `Corrupt`；> 20 MiB → `TooLarge`；语言选择纯函数 `tesseract_langs` 全平台可单测；非 macOS 代码 `#[cfg(target_os = "linux")]` / `#[cfg(not(any(macos, linux)))]` 门控，macOS 编译通过；`workspace_search` 命中图片 OCR 文本。

**D5 数据面**：无。不新增配置字段/主题/图标/菜单/轮盘/开关；图片 OCR 默认启用，无用户可配置面。

## 数据面

无（不命中 `DATA_SURFACE_*` 信号）。
