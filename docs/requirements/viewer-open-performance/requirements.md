# viewer-open-performance 需求四要素

- spec issue: #3035（https://github.com/jianxi-dev/clairis/issues/3035）；正文与 `## 输入对账`（7 行，确认：全按默认）见 `spec-issue.md`。
- 输入源：用户 2026-12-22 反馈「打开文件的性能优化要再提升……一定要保证加载速度很快」（新需求/优化，模块 viewer，优先级 P1）。
- 实测基线：`.artifacts/perf-baseline/`（docx / rust / xlsx / pptx / html / pdf results，脚本与原始数据同目录）。
- 验收锚点：`openspec/changes/viewer-open-performance/anchors.md`（R-1..R-3，对应 spec delta A-20 / A-21 / A-22）。
- 对账确认：`确认：全按默认`（2026-12-22，已固化在 spec issue #3035 `## 输入对账` 段）。

## What（做什么）

1. **传输层二进制化**——docx / pdf 改 asset URL + `fetch`（`ArrayBuffer`），消除 base64 4/3 膨胀与逐字节解码；xlsx / pptx 模型 JSON 瘦身（样式 ID 引用 + 字段裁剪），JSON ≤ 文件字节 8 倍。
2. **docx 大文件首屏优先**——Rust 单文件上限 16MB → 64MB；先渲染可视区 / 前 N 页，滚动到再渲染后续；复用 Rust 结构层的表格信息，去掉前端 `parseDocxTableInfo` 二次解析。
3. **HTML 外链降级**——外链 2s 未就绪时正文仍可读（srcdoc / 正文先渲染），外链就绪后增强；不改变脚本执行 / 沙箱安全模型。
4. **验收锚点**——每格式首屏可读时间上限（常规 ≤1.5s、超大 ≤3s）；主线程无 >1s 长任务；内存峰值 ≤512MB。

## Why（为什么）

- 用户明确要求「加载速度很快」；实测显示打开文件存在多处数量级瓶颈，不是边际优化。
- 共性根因：二进制格式走 base64 / 大 JSON 过 IPC（膨胀 + 逐字节解码 + 大 JSON 解析）；docx 前端重复解压解析 `document.xml`；大文档全量渲染；HTML 外链阻塞首屏。
- 超大 docx 被 16MB 上限直接拒绝，用户完全打不开 30MB+ 的 Word。

## Scope（范围）

- 前端：`src/components/Content/{DocxViewer,PptxViewer,XlsxViewer,PdfViewer,HtmlPreview}.tsx`、`src/lib/docxRender.ts`、`src/utils/pdfSource.ts`、`src/renderers*`。
- 后端：`src-tauri/src/{docx_viewer,pptx_viewer,xlsx_viewer}.rs`（体积上限、模型瘦身、表格信息输出）。
- 测试：`src/__tests__/**`、`e2e/**`、`.artifacts/perf-baseline/**`（基准脚本与前后对比）。
- 制品：`openspec/changes/viewer-open-performance/**`、`docs/requirements/viewer-open-performance/**`。

## Non-goals（不做什么）

- 不做 Markdown 编辑器的增量渲染（已有 A-8 大文件降级）。
- 不做 PDF 自研分页（embedpdf 已虚拟化）。
- 不改变 HTML 预览的脚本执行 / 沙箱安全模型。
- 不做云端 / 服务端渲染。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 一手证据（来源可追溯）

| 证据 | 位置 | 观察 |
|---|---|---|
| docx 1.7MB 基线 | `.artifacts/perf-baseline/docx-results.json` | fileBytes 1 714 360、base64Len 2 285 817（4/3 膨胀）；渲染 112ms、sanitize 23ms、`parseTableInfo` 144ms；DOM 5 457；峰值堆 31MB；totalMs ~290ms |
| docx 9.6MB 基线 | `.artifacts/perf-baseline/docx-results.json` | fileBytes 9 652 618、base64Len 12 870 161；渲染 166ms、sanitize 34ms；DOM 1 647；峰值堆 97MB |
| docx 33MB 被拒 | `.artifacts/perf-baseline/rust-results.json` | `条目 word/document.xml 声明大小 45 733 978 超过单文件上限 16 777 216`（Rust 直接拒绝） |
| docx 33MB Chromium 可渲染 | `.artifacts/perf-baseline/docx-results.json` | fileBytes 33 357 663、base64Len 44 476 888；渲染 2.7–3.4s、sanitize 0.6s、`parseTableInfo` 2.2–2.6s；DOM 192 771（19.3 万）；峰值堆 280MB；totalMs 6.2–6.8s |
| xlsx 182KB 模型膨胀 | `.artifacts/perf-baseline/rust-results.json` / `xlsx-results.json` | fileBytes 182 231、`jsonBytes` 11 729 302（64 倍）；Rust parseMs 15.9；前端 parse 26–38ms、visibleDomNodes 1 681、峰值堆 50MB |
| pptx 2.8MB 模型膨胀 | `.artifacts/perf-baseline/rust-results.json` / `pptx-results.json` | fileBytes 2 798 174、`jsonBytes` 6 994 626；Rust parseMs 17.6；前端 treeMs 2–3.7ms、mainDomMs 2.7–9.4ms、峰值堆 13MB |
| HTML 外链阻塞 | `.artifacts/perf-baseline/html-results.json` | fileBytes 59 364、totalMs 6 176（6.2s）；Google Fonts css 2 042ms、tailwind 2 110ms、mermaid 3 770ms、多个 woff2 540–1 050ms；DOM 1 339 |
| PDF 传输路径 | `.artifacts/perf-baseline/pdf-results.json` | 探针超时（`ready=-1ms firstPage>30s`，shadowNodes=0，属探针环境限制）；现路径为 base64 + atob 逐字节解码 |
| 上限常量位置 | `src-tauri/src/docx_viewer.rs` | 单文件上限 16 777 216（16MB）待放宽至 67 108 864（64MB） |
| 前端二次解析 | `src/lib/docxRender.ts` | `parseDocxTableInfo` 重复解压解析 `document.xml`（1.7MB 144ms / 33MB 2.2s） |

## 冲突与空白（显式化）

- **需求编号**：spec delta 新条款原记作 A-14..A-16，主规格 A-14..A-19 已占用，顺延为 **A-20 / A-21 / A-22**（条款名不变）；proposal.md 若仍写 A-14..A-16，以本 change 为准。
- **PDF 未测出**：探针里 embedpdf 首屏 >30s 超时，属探针环境限制，需在应用内实测；对账表 #7「并入 #2 传输层」结论不变，PDF 具体耗时待补。
- **33MB 判断修正**：Chromium 实测可渲染（6.4s / 280MB / 19.3 万 DOM），此前「docx-preview 必然 OOM」判断只对 Node + jsdom 成立；WKWebView 未测。
- **数据面**：本 change 不触及数据面路径清单内文件与配置字段；`cw-data-surface.sh new` 应输出 SKIP（未命中信号），见 `openspec/changes/viewer-open-performance/design.md` `## 数据面`。
