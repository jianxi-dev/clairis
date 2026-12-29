# Why

viewer-stream-open（进行中，#3086）已实现 Rust XML 切片 + docx-preview 逐片渲染。真机实测（隔离 HOME，WKWebView，33MB docx / 45.7MB XML / 101 片）暴露了验收锚点 A-1.2/A-1.3/A-1.4 与 A-2.1 的架构互斥：

| 锚点 | 目标 | 实测 |
|---|---|---|
| A-1.2 | 完整内容 ≤8s | 43–68s（视口驱动）；3MB 片 + 后台全量挂载实验仍 33.4s |
| A-1.3 | 全程无 >1s 长任务 | tick-gap 3–5 次 >1s（max 6.9s）；WKWebView 无 `longtask` PO |
| A-1.4 | 内存峰值 ≤512MB | 总 RSS 1.44–1.79GB（196k 节点 × ~8KB/节点） |
| A-2.1 | 滚动到底 DOM >15 万 | 通过，但正是内存超标的根因 |

根因分析：WebKit 上 docx-preview 构建 DOM 的吞吐约 1.2–1.4MB XML/s，8s 需 ~6MB/s（差 4–5×）；196k DOM 节点 × ~8KB/节点 = 1.5–1.8GB，不可压到 512MB。已证伪：图片解码（去 img src 仍 1.65GB）、CSS containment（content-visibility 仍 1.88GB）、outline debounce（tick-gap 更差 max 11.3s）、3MB 大片（33.4s 且 tick-gap 更差）。

**唯一可行方案**：视口虚拟化——只挂载当前视口 ± 缓冲片的 DOM，远片卸载并用已测高度占位，滚动到附近时重挂。这将 A-2.1 从「全量 DOM 挂载」改写为「全内容可寻址、滚动到哪儿内容 ≤2s 出现」，同时把常驻 DOM 窗口限制在 ±1 片（约 3 片 / 6k 节点 / 50–90MB 内容开销），内存降到 250–450MB，单片 mount 0.2–0.4s < 1s 不触发长任务。

用户已确认接受虚拟化方向（2026-12-29）。

# What Changes

- **视口虚拟化（P1）**：`DocxViewer` 从「全量常驻挂载」改为「窗口虚拟化」——只保留当前视口 ± 1 片的真实 DOM；远片卸载并替换为已测高度占位 `<div class="docx-slice-placeholder">`；滚动到占位附近时目标片插队重挂；原 A-2.1 中的「DOM >15 万节点」改为「滚动到任意位置内容 ≤2s 出现」。
- **跨片编号连续（D3 候选 b）**：虚拟化卸载打破 #3089 的 `:root` counter + DOM 顺序不变量——改为 Rust 在 manifest 中预计算每片各编号 counter 的起始 offset，前端直接写 `counter-reset` 到该片容器，不再依赖前序片 DOM 存在。
- **大纲增量更新**：大纲不再每片全量扫描 DOM，改为按结构层 units 增量维护（已挂载片的标题才进大纲，卸载片标题保留），消除 #3371 的 outline debounce 全量扫描开销。
- **验收锚点修订**：A-1.2 完整挂载 ≤8s 改为「任意滚动位置内容 ≤2s 出现」；A-1.3 测量仪器从 `PerformanceObserver('longtask')` 改为 tick-gap（只统计 visible + focused）；A-1.4 保持 ≤512MB 不变；A-2.1 从「DOM >15 万」改为「内容完整可寻址」。

# Capabilities

## Modified Capabilities

- `reading`：MODIFIED A-21（超大文档流式秒开 → 超大文档视口虚拟化：首帧全保真 ≤1.5s、任意位置 ≤2s 可见、无 >1s 长任务、内存 ≤512MB）。

# Impact

- 后端：`src-tauri/src/docx_viewer.rs`（manifest 增加 counter offset 字段）。
- 前端：`src/components/Content/DocxViewer.tsx`（虚拟化窗口管理、占位高度、卸载/重挂、大纲增量）、`src/lib/docxRender.ts`（counter offset 应用）。
- 测试：`src/__tests__/docxStream.test.tsx`（虚拟化行为）、`e2e/tauri/docx-stream-slice.spec.ts`（A-2.1 口径改写）、`e2e/tauri/docx-cross-slice-numbering.spec.ts`（counter offset 验证）。
- 不影响：docx 非虚拟化的常规文件路径（≤10MB 仍走现有管线）；docx-preview 安全模型；其他格式。

---

*发现于 viewer-stream-open 2.2 真机验证（#3091）与 #3368/#3369/#3370/#3371；Oracle 架构评审 2026-12-29。*
