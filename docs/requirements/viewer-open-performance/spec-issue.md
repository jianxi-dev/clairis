# spec issue #3035 正文副本

- 标题：`[change] 打开文件性能优化：传输层二进制化 + 大文档首屏优先 + HTML 外链降级`
- 链接：https://github.com/jianxi-dev/clairis/issues/3035
- 状态：open；作者：lqtdys；创建：2026-12-22
- 来源：聊天反馈（新需求/优化）；模块：viewer；优先级：P1

## Problem（问题）

用户反馈「打开文件的性能优化要再提升……一定要保证加载速度很快」。实测（真实文件，Chromium headless + Rust release）现状：

| 格式 | 文件 | 现状 | 主要耗时 |
|---|---|---|---|
| docx | 1.7MB / 45 页 | ~290ms | docx-preview 渲染 112ms、DOMPurify 23ms、**表格样式二次解析 144ms** |
| docx | 9.6MB | ~300ms | 渲染 166ms、sanitize 34ms |
| docx | 33MB / 45.7MB XML | **被 16MB 上限拒绝**；Chromium 实测可渲染但 **6.4s / 280MB / 19.3 万 DOM** | 渲染 2.7s、sanitize 0.6s、表格二次解析 2.2s |
| pptx | 2.8MB | Rust 解析 18ms；模型 JSON **7MB** | IPC + JSON 解析（未单独计时） |
| xlsx | 182KB | Rust 解析 16ms；模型 JSON **11.7MB（64 倍）** | IPC + JSON 解析（未单独计时） |
| html | 59KB | **6.2s** | 外链 CDN：Google Fonts 2.0s、tailwind 2.1s、多个 woff2 |
| pdf | — | 未测 | base64 传输 + atob 逐字节解码 |

共性根因：① 所有二进制格式走 base64/大 JSON 过 IPC（4/3 膨胀 + 逐字节解码 + 大 JSON 解析）；② docx 前端重复解压解析 `document.xml`；③ 大文档全量渲染；④ HTML 外链阻塞首屏。

## Solution（方案）

分四层，按收益/成本排序：

1. **传输层二进制化**：docx/pptx/xlsx/pdf 改用 asset URL + `fetch` 取 `ArrayBuffer`（或 Tauri 二进制命令），消除 base64 4/3 膨胀与逐字节解码；xlsx/pptx 模型 JSON 做字段裁剪与样式去重。
2. **docx 大文件**：提高体积上限；首屏优先渲染（先渲染可视区/前 N 页，滚动到再渲染后续）；复用 Rust 结构层的表格信息，去掉前端 `parseDocxTableInfo` 的二次解析。
3. **HTML 外链**：外链超时降级 + 内容先渲染（srcdoc 立即显示，外链就绪后增强），不改变「脚本允许」的既有安全模型。
4. **验收锚点**：每格式首屏可读时间上限（常规 ≤1.5s、超大 ≤3s）；主线程无 >1s 长任务；内存 ≤512MB。

## User Stories（用户故事）

- 作为用户，打开 1~10MB 的 Word/Excel/PPT/PDF，首屏 1.5 秒内可读。
- 作为用户，打开 30MB+ 的 Word，不再被拒绝或卡死，先看到内容再逐步加载完。
- 作为用户，打开带 CDN 的 HTML，不再等 6 秒空白。
- 作为用户，打开 182KB 的 Excel，不因 11.7MB 模型传输而卡顿。

## Out of Scope（不做）

- 不做 Markdown 编辑器的增量渲染（已有 A-8 大文件降级）。
- 不做 PDF 自研分页（embedpdf 已虚拟化）。
- 不改变 HTML 预览的脚本执行/沙箱安全模型。
- 不做云端/服务端渲染。

## Testing（验收方式）

- 每格式用真实文件做首屏可读时间基准（`.artifacts/perf-baseline/`），优化前后对比。
- 主线程长任务（>1s）监控：`PerformanceObserver('longtask')`。
- 内存峰值：`performance.memory` / `process.memoryUsage`。
- 回归：既有 e2e（docx/pptx/xlsx/pdf/html）全绿；大文件不再卡死。

---

*来源: 聊天反馈（新需求/优化）*
*模块: viewer*
*优先级: P1*

## 输入对账（issue 评论，确认：全按默认）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 打开性能（总） | 打开文件的性能优化要再提升……一定要保证加载速度很快 | 各格式首屏可读时间显著下降；大文件不卡死、不长时间空白 | ★常规文件 ≤1.5s、超大文件 ≤3s；另一解：只保证不卡死、不定量 | 「很快」无量化；不同格式差异大 | 做票（总目标 + 验收锚点） |
| 2 | 传输层 | （同上） | base64 / 大 JSON 过 IPC 改为二进制或紧凑模型 | ★asset URL + fetch（ArrayBuffer）；另一解：新增 Tauri 二进制命令 | 需改 Rust 命令与前端；影响所有二进制格式 | 做票 |
| 3 | docx 大文件 | 另开需求做流式/分页渲染 | 33MB 不再被 16MB 上限拒绝；打开先出首屏，其余按需渲染 | ★提高上限 + 首屏优先（先渲染前 N 页/可视区）；另一解：整篇流式（docx-preview 不支持，需自研分页） | 33MB 实测 Chromium 6.4s / 280MB；WKWebView 未测 | 做票 |
| 4 | docx 重复解析 | （测量发现） | 去掉前端 `parseDocxTableInfo` 的二次解压解析 | ★复用 Rust 结构层的表格信息；另一解：保留（1.7MB 仅 144ms） | 需扩展 Rust 结构输出（边框/宽度/布局） | 做票 |
| 5 | HTML 外链 | （测量发现） | HTML 预览 6.2s，全部耗在外链 CDN | ★外链超时降级 + 内容先渲染；另一解：默认拦截外链（会破坏依赖 CDN 的页面） | 外链不可控；拦截改变既有「脚本允许」行为 | 做票 |
| 6 | xlsx / pptx 模型 | （测量发现） | 182KB xlsx → 11.7MB 模型 JSON；2.8MB pptx → 7MB JSON | ★模型瘦身（样式去重 / 字段裁剪 / 批量传输）；另一解：保持现状 | 传输耗时未单独测量 | 做票 |
| 7 | PDF | （未测） | base64 + atob 逐字节解码 | ★并入 #2 传输层优化；不单独做分页 | 需补测 | 做票（并入 #2） |

确认：全按默认（2026-12-22）

### 测量补充（后台测量任务结束）

- 已产出：docx（1.7MB / 9.6MB / 33MB）、pptx（2.8MB / 1.1MB）、xlsx（182KB）、html（59KB）的实测数据与脚本，落 `.artifacts/perf-baseline/`。
- **PDF 未测出**：探针里 embedpdf 首屏 >30s 超时（`ready=-1ms firstPage>30s`，shadowNodes=0），属探针环境限制，需在应用内实测；对账表 #7 的「并入 #2 传输层」结论不变，但 PDF 的具体耗时待补。
- 33MB docx 在 Chromium 实测可渲染（6.4s / 280MB / 19.3 万 DOM），当前被 Rust 16MB 上限拒绝——这修正了此前「docx-preview 必然 OOM」的判断（Node+jsdom 才会 OOM，Chromium 不会）。
