# 设计 — docx-viewport-virtualization

## Context

viewer-stream-open 真机实测发现 A-1.2/A-1.3/A-1.4 与 A-2.1 架构互斥（详见 proposal）。核心矛盾：docx-preview 在 WKWebView 构建 DOM 吞吐 ~1.2–1.4MB XML/s，196k 节点 × ~8KB/节点 = 1.5–1.8GB，无法同时满足 ≤8s / ≤512MB / 全量 DOM。

## 决策

### D1 视口虚拟化窗口

**现状**：101 片全部挂载后常驻 DOM（196,128 节点 / 总 RSS 1.44–1.79GB）。

**方案**：`DocxViewer` 维护一个虚拟化窗口 `[windowStart, windowEnd]`，窗口内片保留真实 DOM，窗口外的片卸载（`host.replaceChildren()` 释放 DOM）并替换为已测高度占位。

- 窗口大小：`±1 片`（共 3 片，约 6k 节点，内容内存 ~50–90MB）。512KB 片 ≈ 1,942 节点 ≈ 8 屏内容，3 片窗口 = 24 屏，足够 UX。
- 占位高度：片首次挂载时记录 `host.getBoundingClientRect().height`，卸载后写入占位 `div.style.height`。未挂载过的片用 `估算高度 = 块数 × 平均块高`（从已挂载片的实测值回归）。
- 卸载时机：`IntersectionObserver` 检测片容器与视口的交集；离开视口超过 1 片距离时卸载。
- 重挂时机：滚动到占位附近（0.6 屏高内）或大纲跳转时，目标片插入队列优先挂载（复用现有 `prioritySliceRef`）。
- 滚动条稳定性：首次挂载时记录实测高度 → 卸载后占位高度精确 → 重挂时高度不变 → 滚动条不跳。估算→实测的替换在首帧后异步完成，用户几乎不感知。

**内存预算**：3 片 × 1,942 节点 × ~8KB = ~47MB + app 340MB + WebKit 基线 120MB ≈ **507MB**，满足 ≤512MB。

### D2 跨片编号 counter offset

**现状（#3089）**：编号连续依赖 `inWrapper:false` + `:root` counter-reset + DOM 顺序不变——卸载远片后 DOM 链断裂，编号重启。

**方案（D3 候选 b）**：Rust 在 manifest 的每片增加 `counterOffsets: Record<string, number>` 字段（numId → level → 起始值）。前端挂载片 k 时，在片容器的 `<style>` 或 `style` 属性写 `counter-reset: num{numId}l{level} {offset}`，不再依赖前序片。

- Rust 扫描 `w:numPr` 生成 counter 序列，按片边界预计算 offset。
- 与 #3089 的 `:root` 不变量兼容：`counter-reset` 仍写全局级（`:root` 选择器或片容器根），但值为 manifest offset 而非自动累加。

### D3 大纲增量维护

**现状**：`scheduleOutlineRebuild` 每片挂载后全量扫描 196k 节点（`buildDocxOutline`），#3371 实验证明 debounce 更差（tick-gap max 11.3s）。

**方案**：大纲条目直接从 Rust 结构层 `units` 生成，不扫描 DOM。挂载片 k 时增量插入该片对应区间的标题；卸载片 k 时保留标题但标记「未挂载」（点击后跳转 → 触发重挂）。这样大纲始终完整，且无需全量 DOM 扫描。

### D4 测量仪器修订

**现状**：WKWebView 不支持 `PerformanceObserver('longtask')`（`supportedEntryTypes` 不含），A-1.3 原文在目标平台不可执行。

**方案**：A-1.3 测量仪器改为 50ms tick-gap（只统计 `document.visibilityState === 'visible' && document.hasFocus()` 时的间隔），阈值仍为无 >1s gap。A-1.4 测量仪器改为 `footprint`（macOS `phys_footprint`，比 `ps rss` 精确，无共享页重复计算），阈值保持 ≤512MB。

## 数据面

无。本 change 不触及配置字段/主题/图标/菜单/轮盘/开关。

## Risks / Trade-offs

- **滚动条跳幅**：估算→实测高度替换时可能跳 ~0.5 屏。缓解：首次挂载后立即记录实测高度并更新占位，减少估算期。
- **快速滚动空白**：滚到远端未挂载区时短暂空白（~300–700ms）。缓解：`prioritySliceRef` 插队 + `interactionPause` 不挡优先片。
- **编号正确性**：counter offset 从 Rust 下发，如 Rust 扫描与 docx-preview 实际渲染不一致（如 skip 条件不同），编号可能错。缓解：用 #3089 合成夹具验证。
- **A-2.1 口径改写**：e2e 测试需从「DOM >15 万」改为「滚动到底内容完整（最后一片挂载 + 缺片 0）」。

## 验证策略

- 单测：窗口管理（挂载/卸载/占位高度）、counter offset 正确性、大纲增量。
- e2e：滚动到底内容完整（不查 DOM 数量，查最后一片可见 + 缺片 0）、大纲跳转到远片 ≤2s、编号跨片连续、回退路径。
- 真机探针：首帧 ≤1.5s、任意位置 ≤2s、tick-gap 无 >1s（visible only）、footprint ≤512MB。
