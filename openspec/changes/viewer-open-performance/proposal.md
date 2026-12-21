## Why

打开文件的性能是当前查看器最直接的痛点，用户明确要求「一定要保证加载速度很快」。实测（真实文件，Chromium + Rust release）：

- 33MB docx 被 Rust 16MB 上限直接拒绝；Chromium 实测可渲染但需 6.4s / 280MB / 19.3 万 DOM。
- 182KB xlsx 产生 11.7MB 模型 JSON（64 倍）；2.8MB pptx 产生 7MB JSON。
- 带 CDN 的 59KB HTML 首屏 6.2s，全部耗在外链（字体 2.0s、tailwind 2.1s、多个 woff2）。
- docx 前端 `parseDocxTableInfo` 重复解压解析 `document.xml`：1.7MB 144ms、33MB 2.2s。

## What Changes

- **传输层二进制化**：docx / pdf 改 asset URL + `fetch`（`ArrayBuffer`），消除 base64 4/3 膨胀与逐字节解码；xlsx / pptx 模型 JSON 瘦身（样式 ID 引用 + 字段裁剪）。
- **docx 大文件**：Rust 单文件上限 16MB → 64MB；首屏优先渲染（先渲染可视区 / 前 N 页，滚动到再渲染后续）；复用 Rust 结构层的表格信息，去掉前端 `parseDocxTableInfo` 二次解析。
- **HTML 外链降级**：外链 2s 未就绪时内容仍可读（srcdoc 先渲染），外链就绪后增强；不改变脚本执行 / 沙箱安全模型。
- **验收锚点**：每格式首屏可读时间上限（常规 ≤1.5s、超大 ≤3s）；主线程无 >1s 长任务；内存峰值 ≤512MB。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `reading`: 新增 A-20 二进制查看器首屏可读、A-21 超大文档首屏优先、A-22 HTML 预览外链降级（主规格 A-14..A-19 已占用，顺延编号）。

## Impact

- 前端：`src/components/Content/{DocxViewer,PptxViewer,XlsxViewer,PdfViewer,HtmlPreview}.tsx`、`src/lib/docxRender.ts`、`src/utils/pdfSource.ts`、`src/renderers*`。
- 后端：`src-tauri/src/{docx_viewer,pptx_viewer,xlsx_viewer}.rs`（体积上限、模型瘦身、表格信息输出）。
- 测试：`src/__tests__/**`、`e2e/**`、`.artifacts/perf-baseline/**`（基准脚本与前后对比）。
- 不影响：Markdown 编辑器、PDF 内部分页（embedpdf 已虚拟化）、HTML 沙箱安全模型。
