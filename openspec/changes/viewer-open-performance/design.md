# 设计 — viewer-open-performance

spec issue: #3035（打开文件性能优化）；输入对账（七列，7 行）已固化在该 issue `## 输入对账` 段（确认：全按默认）。本 change 承载四层方案：传输层二进制化 + 模型瘦身、docx 大文件首屏优先、HTML 外链降级、验收锚点。实测脚本与原始数据落 `.artifacts/perf-baseline/`。

> 需求编号说明：spec delta 的新条款原记作 A-14 / A-15 / A-16，但主规格 `openspec/specs/reading/spec.md` 的 A-14（HTML 摘要文本化）/ A-15（阅读空间宽度可调）/ A-16（正文行宽连续可调）/ A-17 / A-18 / A-19 均已占用。为不产生重复条目编号，本 change 顺延为 **A-20 / A-21 / A-22**（条款名不变）。proposal.md 若仍写 A-14..A-16，以本 change 为准。

## Context（现状与实测）

用户反馈「打开文件的性能优化要再提升……一定要保证加载速度很快」。真实文件实测（Chromium headless + Rust release）：

| 格式 | 文件（字节） | 现状 | 主要耗时 / 根因 |
|---|---|---|---|
| docx | 1.7MB（1 714 360） | ~290ms；DOM 5 457；峰值堆 31MB | docx-preview 渲染 112ms、DOMPurify 23ms、**表格样式二次解析 144ms** |
| docx | 9.6MB（9 652 618） | ~300ms；DOM 1 647；峰值堆 97MB | 渲染 166ms、sanitize 34ms、表格二次解析 96ms |
| docx | 33MB（33 357 663） | **被 Rust 16MB 上限拒绝**；Chromium 实测可渲染但 **6.2–6.8s / 280MB / 19.3 万 DOM** | 渲染 2.7–3.4s、sanitize 0.6s、表格二次解析 2.2–2.6s |
| xlsx | 182KB（182 231） | Rust 解析 16ms；**模型 JSON 11.7MB（64 倍）** | IPC + JSON 解析（未单独计时）；前端 parse 26–38ms |
| pptx | 2.8MB（2 798 174） | Rust 解析 18ms；**模型 JSON 7MB** | IPC + JSON 解析（前端渲染仅 3–9ms） |
| html | 59KB（59 364） | **6.2s** | 外链 CDN：Google Fonts 2.0s、tailwind 2.1s、mermaid 3.8s、多个 woff2 0.5–1.1s |
| pdf | 208KB（207 971） | 探针超时（embedpdf 首屏 >30s，属探针环境限制，需应用内实测） | base64 传输 + atob 逐字节解码 |

共性根因：① 二进制格式走 base64 / 大 JSON 过 IPC（base64 4/3 膨胀 + 逐字节解码 + 大 JSON 解析）；② docx 前端 `parseDocxTableInfo` 重复解压解析 `document.xml`（1.7MB 144ms / 33MB 2.2s）；③ 大文档全量渲染（33MB → 19.3 万 DOM）；④ HTML 外链阻塞首屏。

Rust 侧直接证据：33MB docx 报 `条目 word/document.xml 声明大小 45 733 978 超过单文件上限 16 777 216`（`.artifacts/perf-baseline/rust-results.json`）。

## Goals / Non-Goals

**Goals**

- 常规二进制文件（≤10MB）首屏 ≤1.5s，无 >1s 主线程长任务，内存峰值 ≤512MB。
- `document.xml` ≤64MB 的 docx 不再被拒绝；33MB docx 首屏 ≤3s、内存 ≤512MB。
- 任一二进制文件不再走 base64 逐字节解码；xlsx / pptx 模型 JSON ≤ 文件字节 8 倍。
- 含外链 CDN 的 HTML 首屏不被外链阻塞（>2s 仍正文可读）。

**Non-Goals**

- Markdown 编辑器增量渲染（已有 A-8 大文件降级）。
- PDF 自研分页（embedpdf 已虚拟化）。
- HTML 沙箱 / 脚本执行安全模型（保持现状）。
- 云端 / 服务端渲染。

## 决策

### D1 传输层二进制化 + 模型瘦身

现状：docx / pdf 走 `read_file_base64` → 前端 atob 逐字节解码（base64 4/3 膨胀：1.7MB → 2.29MB、33MB → 44.5MB）；xlsx / pptx 走 `read_*_document` 一次返回大 JSON（182KB → 11.7MB、2.8MB → 7MB）。

决策：docx / pdf 改 **asset URL + `fetch`（`ArrayBuffer`）**，消除 base64 膨胀与逐字节解码；xlsx / pptx 模型 JSON 做**样式 ID 引用 + 字段裁剪**（重复样式对象去重为 ID 表、无用字段不下发），目标 JSON ≤ 文件字节 8 倍。理由：base64 4/3 膨胀 + 逐字节解码 + 大 JSON 解析是三格式共性瓶颈。模型字段名与序列化（camelCase）保持 serde 兼容。

### D2 docx 大文件上限与首屏优先

现状：Rust 单文件上限 16MB（`16 777 216`），33MB docx 的 `document.xml`（45.7MB）被直接拒绝；Chromium 侧全量渲染 33MB 需 6.4s / 280MB / 19.3 万 DOM；前端 `parseDocxTableInfo` 二次解压解析 `document.xml`（1.7MB 144ms、33MB 2.2s）。

决策：Rust 单文件上限 **16MB → 64MB**（`67 108 864`）；**首屏优先**——先渲染可视区 / 前 N 页，滚动到再渲染后续；**复用 Rust 结构层的表格信息**（边框 / 宽度 / 布局），去掉前端 `parseDocxTableInfo` 二次解析。理由：拒绝超大文件不可接受；全量渲染是 33MB 卡死与内存峰的根因；二次解析是纯冗余。

### D3 HTML 外链降级

现状：59KB HTML 首屏 6.2s，全部耗在外链（Google Fonts 2.0s、tailwind 2.1s、mermaid 3.8s、多个 woff2）。

决策：外链 **2s 未就绪时降级**——srcdoc / 正文先渲染（不阻塞在空白 / 骨架），外链就绪后增强（样式 / 字体生效，不闪烁、不重排到不可读）；**不改变脚本执行与沙箱安全模型**（沿用 A-3 / A-17 的 asset 直载与跨源隔离）。理由：外链不可控，拦截会破坏依赖 CDN 的页面。

### D4 验收锚点与探针

决策：每格式用**真实文件基准**（`.artifacts/perf-baseline/`）做优化前后对比；主线程长任务用 `PerformanceObserver('longtask')`（断言无 >1s）；内存用 `performance.memory`（Chromium）/ `process.memoryUsage`（Rust 侧）。理由：性能验收必须可复现、可回归，不能用「感觉快了」。

## 数据面

无。本 change 不触及数据面路径清单内文件、不新增持久化字段、不改配置项 / 主题 / 图标 / 菜单 / 轮盘 / 开关；16MB → 64MB 单文件上限与 2s 外链超时是**常量**，不是配置项。`./scripts/cw-data-surface.sh new viewer-open-performance`（G0 阶段二）应输出 SKIP（未命中信号）；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## Risks / Trade-offs

- **WKWebView 未测**：实测均在 Chromium headless；WKWebView 的滚动锚定 / 字体度量 / 内存行为可能不同，首屏与内存指标需 `npm run tauri dev` 真机确认，e2e 仅作防退化守卫。
- **64MB 上限仍可能 OOM**：放宽到 64MB 后超大 docx 全量渲染仍可能吃满内存；**首屏优先渲染是兜底**，必须与上限放宽同批落地，否则只是把「拒绝」换成「卡死」。
- **模型瘦身需保持 serde 兼容**：xlsx / pptx 字段裁剪与样式 ID 引用会改 Rust struct ↔ TS interface；字段名 / 序列化格式必须对齐，旧模型 / 旧缓存需可回退。
- **首屏优先的渲染边界**：可视区 / 前 N 页的 N 需实测标定；过早渲染后续页会退回全量，过晚则滚动时卡顿。
- **HTML 降级时机**：2s 超时后外链到达需增强且不闪烁 / 不重排到不可读；超时值过小会误伤慢网正常页。

## 验证策略

- 基准：`.artifacts/perf-baseline/` 真实文件脚本（docx / xlsx / pptx / html / pdf），优化前后对比首屏可读时间、DOM 节点、峰值堆。
- 主线程长任务：`PerformanceObserver('longtask')`，断言无 >1s 记录。
- 内存：`performance.memory`（Chromium）/ `process.memoryUsage`（Rust 侧）。
- e2e：既有 docx / pptx / xlsx / pdf / html 用例全绿；补「大文件不拒绝」「外链 >2s 正文可读」守卫。
- 真机：`npm run tauri dev` 手点各格式关键路径；WKWebView 指标标注「需真机确认」。
- 机检：`./scripts/cw-data-surface.sh new viewer-open-performance`；锚点 `./scripts/cw-conformance.sh generate/lock/verify viewer-open-performance`；拆票 `./scripts/cw-tickets-check.sh --change viewer-open-performance`。
