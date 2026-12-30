---
title: Oracle 评审——#3374 docx 虚拟化内存归因与方向裁定（含 P0 实测）
type: research
source_of_truth: supporting
status: accepted
last_updated: 2026-12-30
---

# Oracle 评审：#3374 docx 虚拟化内存

> 本文归档 2026-12-30 针对 #3374（docx 视口虚拟化后总内存超 A-1.4 ≤512MB）的 P0 归因实测与 Oracle 架构评审。权威级别：research（支撑决策，非实现裁定）；后续裁定以 OpenSpec change 与 issue 为准。

## 1. 背景

- #3374：33MB docx（45.7MB XML / 101 片 / 9352 块 / 507 媒体）视口虚拟化后，`ps rss` 684–743MB，`footprint` 口径更高；A-1.4 要求全程峰值 ≤512MB。
- 虚拟化前已证伪：`content-visibility:auto`（1.88GB）、去 `img[src]`（1.65GB）、outline debounce 更差、3MB 片 + 后台全量挂载（33.4s / 1.93GB）。
- 用户提供了 WPS Office for Mac 的逆向分析（TypoLib 按页排版 / `TypoMemObj` 显式释放 / `DrawPageThread` 后台绘制 / 字形池），作为参考。
- 维护者澄清目标：**不是对齐竞品内存数字，只要求大文档能打开、能顺畅查看、不崩不白屏**。

## 2. P0 归因实测（main 324d87cf）

方法：每轮独立隔离 HOME + 独立 Vite 端口（dev build），`/usr/bin/footprint --noCategories -f bytes` 每 0.5s 采样 app 进程 + 3 个 WKWebView WebContent（主体 / overlay / history）；打开 33MB 样本，首帧后静置 8s 取基线；按固定节奏（每 batch 4 个 wheel 事件 -800px、间隔 1.0s，共 130 batches）渐进下滚到 `scrollPos≈169k`（滚动中 `contentHeight` 333k→427k，约全篇 40%）；滚完静置 30s。原始 CSV 见 issue 评论与 `.artifacts/3374/`（本地，不入库）。

| 轮次 | 变体 | 基线总 (MB) | 滚动采样峰值总 (MB) | 主体 WebContent 峰值 (MB) | 静置 30s 后总 (MB) |
|---|---|---:|---:|---:|---:|
| run1 | 基线 ±1 窗口 / 512KB 片 | 475.7 | **1071.0** | 894.2 | 767.2 |
| run2 | 无图片（507 媒体替换 1×1，XML/分片不变） | 481.9 | **1051.1** | 866.7 | 707.1 |
| run3 | `winonly`（窗口半径 0，仅当前片） | 453.3 | **987.5** | 805.5 | 725.5 |
| run4 | 非首片 256KB 切片 | 464.3 | **978.7** | 799.9 | 773.6 |

关键事实：

- 首帧静止不超标（453–482MB < 512MB）；问题出在**滚动逐片挂载**。
- 图片解码贡献 ≈2%（峰值）/ 7.8%（静置后）。
- 窗口半径 ±1→0 仅 -8% 峰值；切片 512→256KB 仅 -9% 峰值、静置后反升。
- 静置 30s 只回收约一半（主体 894→588 / 805→546），地板由未回收残余 + 分配器保留页 + 有界缓存构成。
- 估算累积率：**约 13–14MB/挂载**（主体净增 ~500–590MB / ~40 次挂载）。

## 3. Oracle 架构评审（全文整理）

### 3.1 底线

- P0 归因方向正确，但机制表述应更精确：真正主嫌是**每次分片挂载的瞬态分配在 JSC/WebCore 统一 GC 惰性下的高水位堆积**（约 13–14MB/挂载 × ~40 次挂载 ≈ +530MB）；idle 30s 只自然回收约一半，地板 = 保留页 + 残余缓存。
- 在当前栈（docx-preview 每片渲染于主 WKWebView）与当前口径（app+3 WebContent 采样峰值、dev build）下，**滚动峰值 ≤512MB 不可达**——即使滚动累积降为零，baseline 475MB 也只剩 37MB 余量；且 `docx-viewport-virtualization/design.md` D1 自带预算（47+340+120≈507MB）本就只有 5MB 余量：512 对「全程峰值」口径从一开始就没有架构空间。
- 特别提醒：winonly 静置后主体 WebContent 仍 ~546MB——即使把锚点改成「仅主进程」，滚动后 idle 也不达标。C 的措辞不能简单写成「idle ≤512」。

### 3.2 已证明 vs 未排除

**已证明（数据直接支持）**

- 挂载 DOM 不是驱动：winonly vs ±1 仅 -8%；卸载机制本身正常。
- 图片解码不是驱动：run2 仅 -2%；2.0GB 估算的 RGBA 解码并未跨片驻留。
- 静置 30s 回收约 50%（894→588 / 805→546）——「半数可自然回收 + 半数驻留」是最硬的数字。
- 切片大小亚线性（峰值 -9%、idle 反升），排除「按字节比例成本」主导，指向**每次渲染的固定成本分量**。在 docx-preview 0.4.1 源码确认：`renderAsync` 每片都重新 JSZip inflate + `DOMParser` 全量解析 styles/numbering/theme 并**重生成全部 CSS（~190KB）**（`renderStyles` 每次全量重跑，dist 2944/3994 行）；片 1+ 的样式产物写进 detached host，WebKit 从不解析，**纯垃圾**；`renderAsync` 每次清空两个容器（无样式泄漏）。
- host 在 `renderDocxSlice` 之前已 attach（`insertSliceHost` 在 await 之前），WebKit 在渲染中做增量样式/布局；`enhanceDocxLayout` 逐段 `getComputedStyle`、`markDocxThemeColors` 全量遍历 `*` 是每挂载固定成本。
- 代码级泄漏排查：`sliceStyleHostRef` 每次被清空（非泄漏）；observer/ref 随卸载清理；`docxCache×4`（含 9352 units）是常驻地板的可量化项（数 MB~数十 MB），非本 bug 主因。

**未排除（需实验切分）**

- churn/GC 惰性 vs 内容键控 WebKit 缓存：四轮均为唯一内容前进滚动，无法区分；需 same-slice 往返重挂实验一刀切开。
- dev build 放大：Vite dev 同时抬高 baseline 与每次渲染分配量，是所有架构结论的前置变量。

### 3.3 方案评估

| 方案 | 判定 | 关键理由 | 代价/风险 | Effort |
|---|---|---|---|---|
| A 原生/独立进程预分页（PDF/页图/PDFKit） | 现阶段否决 | macOS 无高保真 docx→PDF 公开路径（QuickLook 保真低、LibreOffice 巨型依赖、TextKit 保真差）；WPS 核心机制在 WKWebView 黑盒内不可移植 | 选区/复制/搜索/锚点/首帧全重做；保真回归直击产品 L2 价值 | Large |
| B 独立可回收 webview | 不降峰值，只提供重置 | 回收瞬间新旧双进程并存瞬时更高；Tauri 2 macOS child webview 可行性未验证；大纲/滚动/选区/剪贴板走 IPC | 同窗口 reload 在阅读中闪白，只适合关页签时机 | Medium |
| C 锚点重定 | 必要 | 「首帧/idle ≤512」中滚动后 idle 也超（707–773 total）；须整体重定，不可静默 | 需产品批准 | Short |
| D 补充选项 | 多项高性价比 | 见 3.4 | — | Quick–Medium |

### 3.4 D 项明细

- **D1 release build 重测**：可能整体下移 50–150MB，先于一切架构结论。
- **D2 purgeable 检验**：idle 高位时 `memory_pressure -l critical` 看缓存让出幅度；若地板大头是 purgeable，「546MB idle」的实际风险被高估。会实质改写锚点措辞。
- **D3 churn 削减组合**（fork/patch docx-preview，数据直接支持）：① 片 1+ 跳过 styles/numbering/theme 解析与 CSS 重生成；② Rust 直发解压后 XML+media 省 JSZip；③ 访问过片缓存净化后 HTML 字符串（回滚免重渲染）；④ 批处理/缓存 enhance 的逐段 `getComputedStyle` 与 theme 遍历。预期峰值 -20~40%（推算非承诺）——到不了 512，但让 C 的重定数字体面。
- **D5 辅助窗口懒创建**：overlay+history 常驻 ~92MB 与 docx 无关却计入验收口径；懒创建直接 -92MB baseline，或从 docx 锚点剔除。

### 3.5 推荐路线（评审原案）

1. release build 重跑同协议（强制第一步）。
2. same-slice 往返重挂 ×40（信息增益最大：增长同形 → churn/GC 确证；平坦 → 内容键控缓存）。
3. Web Inspector 手动 GC + 堆快照 + footprint 对比（三分「活引用泄漏 / 未回收垃圾 / 回收后保留页」）。
4. `memory_pressure -l critical` 量化 purgeable 份额。
5. 纯占位滚动封底（mountSlice 短路为只写占位）。
6. 锚点重定（C）携数据提给产品。
7. 若 2 确证 churn → 落地 D3-① + ③，以「MB/挂载」为验收（~13MB → 目标 <5MB）；关页签时 viewer 状态重置作 idle 地板兜底。

### 3.6 512MB 现实性直答

- 滚动峰值：当前栈不可达，差距 300–500MB；微调杠杆合计 <20%。
- 首帧稳态：可达（dev 475–485；release + 懒加载辅助窗口后预计 ~350–400）。
- 滚动后 idle：栈内不可达（地板 ~707 total / ~546 main）；D3 可能压向 ~600 但无把握。
- 最小诚实变更集 = release 测量入锚点 + C 重定 + 辅助窗口懒创建/剔除 + D3 churn 削减 + 关页签状态重置。

## 4. 目标修正与决策（2026-12-30 维护者裁定）

维护者澄清：A-1.4 的动机**不是对齐竞品，只是要求大文档能正常打开查看**。据此裁定：

1. **A（原生渲染管线）不做**；**B（子 webview 回收）暂不做**（除非真机出现 WebContent 崩溃/jetsam）。
2. **C 从「放宽数字」改为「改成真实目标」**：A-1.4 重写为「大文档可用性 + 内存安全护栏」——能打开（首帧稳态 ≤512MB）、能看完（全程滚动不白屏/不崩/无 >1s 长任务）、不无限涨（重复滚动/开合内存有界）、release 实测后定滚动峰值护栏数值。
3. 仍落地的小步优化（为可用性，不为 512）：D1 release 实测、D5 overlay/history 懒创建、D3-①（片 1+ 跳过样式重生成）+ ③（已访问片 HTML 缓存）、真机完整可用性验证（33MB 从头滚到 101 片 + 反复开合）。
4. D2（系统级 memory_pressure）因会影响用户在跑的其他应用，暂缓，待空闲窗口/征得同意后再测。

## 5. 数据与链接

- P0 四轮评论（含方法与原始输出）：`https://github.com/jianxi-dev/clairis/issues/3374#issuecomment-8193939903`
- P0 原始 CSV：本地 `.artifacts/3374/perf-3374-run{1..4}-timeline.csv`（`.gitignore` 排除，不入库）；发布到 issue 的为汇总表。
- 测量脚本与开关：临时实验开关（`VITE_PERF_MODE=winonly` / `BIAOYUE_DOCX_SLICE_BYTES`）已在测量后还原，未入库。
- 相关票：#3374（本票）、#3370（虚拟化前原始票）、#3368/#3369（时长/首帧）、#3091（viewer-stream-open 2.2）。
