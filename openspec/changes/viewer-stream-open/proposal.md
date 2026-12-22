# Why

上一 change `viewer-open-performance`（已归档）把 33MB docx 的预览上限放开到 64MB，但**全量 `renderAsync` 管线没变**：`parseAsync` 对 45.7MB XML 单条解析 ≈3s，加上渲染 / 净化，首屏实测 6.4s（负载下 9.8s）——用户打开大 docx 要先面对 **3 秒白等**。用户明确要求「需要真正秒开」并裁决「**#1 首帧要全保真**」：首帧不是简化快照，而是真实样式 / 表格 / 图片 / 编号的第一屏。同时用户扩了范围：「不光是 docx 要秒开，其他文件也要秒开」。

一手实测现状（`.artifacts/perf-baseline/`，Chromium headless + 真实文件）：

| 格式 | 首帧现状 | 判定 |
|---|---|---|
| docx 常规（≤10MB） | 289–500ms | 已达标 |
| docx 33MB（XML 45.7MB） | parseAsync ≈3s + 渲染，首屏 6.4–9.8s / DOM 19.3 万 | **不达标（主线）** |
| pptx | 7–13ms（模型已瘦身） | 达标；大 pptx 未测过 |
| xlsx | 40–58ms（网格已虚拟化） | 达标；大 xlsx 未测过 |
| html | 4.1 已交付「正文先行层」，首帧即内容、外链 ≤2s 增强 | 已达标（A-22） |
| pdf | 探针 >30s 超时，**应用内从未实测** | **未知，最大缺口** |
| markdown / 图片 | A-8 大文件降级，首帧即时 | 已达标 |

# What Changes

- **docx 流式切片真流式（方案 B，主线）**：Rust 用 quick-xml 把 `word/document.xml` 按**顶层块**切成 N 片（≈3MB/片），**每片组装独立小 zip**（styles / numbering / settings / theme 全量 + 该片 rels 引用的媒体，媒体不重复打包）；前端首片 `renderAsync` 全保真渲染即首帧，后续片 idle 逐片挂载、滚动处优先补片；切片失败回退现行全量渲染路径。
- **编号跨片连续（实验票先行）**：跨片自动编号列表在每片独立渲染下会重启错号（docx-preview 按容器走 CSS counter）——先实验验证真实影响，再落地修复（候选：CSS counter 接续 / Rust 预计算编号 offset 下发）。
- **全格式秒开定标**：pdf 在应用内实测（探针环境限制不能再当借口）、大 pptx / 大 xlsx 合成实测，按「首帧全保真 ≤1.5s」口径出逐格式台账；有缺口即立修复票（小缺口并入本 change，大缺口另立 change）。
- **验收锚点修订**：A-21 的「首屏 ≤12s（parseAsync 硬底）」口径废止，改为「首帧全保真 ≤1.5s、完整 ≤8s、全程无 >1s 长任务」。

# Capabilities

## Modified Capabilities

- `reading`：MODIFIED A-21（超大文档首屏优先 → 超大文档流式秒开：首帧全保真 ≤1.5s、完整 ≤8s、切片失败回退、删除 parseAsync 硬底豁免）。

# Impact

- 后端：`src-tauri/src/docx_viewer.rs`（新增切片 manifest + 每片 zip 组装命令；复用既有 quick-xml 结构层）。
- 前端：`src/components/Content/DocxViewer.tsx`、`src/lib/docxRender.ts`（逐片渲染管线、idle 调度、滚动补片、回退路径）。
- 测量：`.artifacts/perf-baseline/`（新增流式前后对比 + pdf / 大 pptx / 大 xlsx 台账）。
- 测试：`src/__tests__/**`、`e2e/**`（分片渐现、滚动补片、编号连续、回退态守卫）。
- 不影响：pptx / xlsx / pdf / html / markdown 的渲染实现本体（1.4 定标票只测不改）；HTML 沙箱安全模型；Markdown 编辑器。
