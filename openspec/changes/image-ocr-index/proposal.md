# 图片 OCR 纳入本地索引（macOS Vision + Linux tesseract）

## Why

图片（截图/扫描件）当前在本地索引中不提取任何文本：`detect_kind` 对 png/jpg 等返回 `None` → 记 `unsupported` 跳过，`workspace_search` 搜不到图片里的文字。用户要求图片也支持解析（「image 有办法解析吗」→ 同意方案；「omarchy是linux,是自带了ocr,查看也支持一下」）。规格票 [#3134](https://github.com/jianxi-dev/clairis/issues/3134)（输入对账 8 行已确认）。

## What Changes

- **新增 `ExtractKind::Image`**：`detect_kind` 将 png/jpg/jpeg/webp/bmp/tif/tiff/heic/heif/gif 判为 `Image`；`scan::kind_of` → `"image"`；`search::kind_of_path` 补 `tif|tiff`。SVG 不走位图 OCR（矢量文本，另议）。
- **macOS 引擎 = 系统 Vision**：`VNRecognizeTextRequest`（`recognitionLevel = .accurate`、`recognitionLanguages = ["zh-Hans","en-US"]`、`usesLanguageCorrection = true`）经 `objc2` / `objc2-foundation` / `objc2-vision` 直调；`VNImageRequestHandler` 用 URL 初始化。离线、系统自带，中文质量优于 Tesseract。
- **Linux 引擎 = 系统 tesseract CLI**：`tesseract <path> stdout -l <langs>`；`tesseract --list-langs` 含 `chi_sim` → `chi_sim+eng`，否则 `eng`；未安装（spawn ENOENT）→ `Unsupported`；非零退出 / 超时（30s，`try_wait` 轮询 + kill）→ `Corrupt`；空输出 → 空提取不报错。
- **其它平台（Windows 等）**：`Unsupported`（PATH 有 tesseract 时后续可复用 Linux 逻辑）。
- **索引行为**：OCR 文本作为单 text unit + 单 chunk 入库（`kind` 仍 `image`），走既有 `push_single_text_unit` 与索引管线；`workspace_search` 可命中。复用既有 unchanged 判定（mtime/size/status ready）避免重复 OCR；v1 不做独立 OCR 缓存。
- **边界**：单图 > 20 MiB → `TooLarge`；损坏图片 → `Corrupt`；无文字 → 空提取不报错；图片 OCR 失败不阻塞其他格式。
- **规格更新**：`document-service`「索引同步与提取」补图片 OCR 与平台说明；「媒体不提取」改为「图片经 OCR、视频/音频不提取」。

## Capabilities

### New Capabilities

（无——归入既有 `document-service` 索引提取能力。）

### Modified Capabilities

- `document-service`：「索引同步与提取」MODIFIED（提取覆盖图片 OCR；平台引擎矩阵；边界语义）；「媒体不提取」MODIFIED（图片 SHALL 经 OCR，视频/音频 SHALL NOT 提取）。

## Impact

- **Rust**：`src-tauri/src/index/extract.rs`（`ExtractKind::Image`、`detect_kind`、`extract_image`、`ocr_image`、`tesseract_langs`、`MAX_IMAGE_BYTES`、`TESSERACT_TIMEOUT_SECS`）、`src-tauri/src/index/scan.rs`（`kind_of`）、`src-tauri/src/index/search.rs`（`kind_of_path`）、`src-tauri/Cargo.toml`（macOS `objc2` / `objc2-foundation` / `objc2-vision`）。
- **测试夹具**：`src-tauri/src/index/testdata/ocr_sample.png`（600x120 白底黑字「安全 隐患 HELLO」）。
- **规格**：`openspec/specs/document-service` delta（归档时 sync）。
- **数据面**：无（不新增配置字段/主题/图标/菜单/开关）。
- **兼容性**：既有格式提取不变；损坏/超大图片按既有 `corrupt` / `too_large` 语义记录；非 macOS 且无 tesseract 的环境图片记 `unsupported`（跳过，不失败）。
