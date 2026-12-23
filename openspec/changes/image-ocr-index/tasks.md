# tasks — image-ocr-index

> Parent = spec issue [#3134](https://github.com/jianxi-dev/clairis/issues/3134)；输入对账 8 行已确认。数据面：无。

## 1. 图片 OCR 提取

- [x] 1.1 `[change=image-ocr-index/1.1]` 图片 OCR 纳入索引（macOS Vision + Linux tesseract）
  - 用户可见结果：含中文截图/扫描件的目录加为数据源后，`workspace_search` 可搜到图片中的文字（如「安全」「HELLO」命中某张截图）；损坏图片记 `corrupt`、> 20 MiB 记 `too_large`、无文字不报错；视频/音频仍不提取
  - 实现：`extract.rs` 加 `ExtractKind::Image` + `detect_kind` 图片扩展名 + `extract_image`（macOS Vision accurate/zh-Hans+en/catch_unwind；Linux tesseract 语言自动 + 30s 超时 kill；其它平台 Unsupported）+ `MAX_IMAGE_BYTES`/`TESSERACT_TIMEOUT_SECS`；`scan::kind_of` → `"image"`；`search::kind_of_path` 补 `tif|tiff`；`Cargo.toml` 加 macOS `objc2`/`objc2-foundation`/`objc2-vision`
  - 测试：`extract` 夹具 OCR 文本含关键词；损坏 → Corrupt；> 20 MiB → TooLarge；`tesseract_langs` 纯函数全平台单测；`workspace_search` 命中图片 OCR 文本；既有测试全绿
  - 视觉锚点：—（no-ui-impact）
  - 数据面：无
