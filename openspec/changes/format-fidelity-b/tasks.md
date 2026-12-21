# 任务 — format-fidelity-b

> 1 任务 = 1 票；票标题前缀 `[change=format-fidelity-b/<任务号>]`。
> 视觉锚点：`ledger:pptx 支持矩阵占位`（2.x / 5.1）/ `ledger:excalidraw 只读画布`（3.x / 5.1）；no-ui-impact 票视觉锚点为 `—`。
> 对账映射：R-1→1.1/1.2，R-2→1.3/2.1，R-3→2.2，R-4→2.3/2.4，R-5→1.1/3.1，R-6→3.2，R-7→4.1，R-8→5.1（spec issue #2976；`## 输入对账（17 条）` 待用户确认）。
> 依赖：1.1 / 1.2 / 1.3 / 2.1 / 4.1 无阻塞可并行；2.2 / 2.3 / 2.4 依赖 1.3；3.1 依赖 1.1；3.2 依赖 3.1；5.1 依赖 2.1 / 2.2 / 2.3 / 2.4 / 3.2 / 4.1。与并行 `viewer-feedback-1221` 同触 `PptxViewer.tsx` / `pptx_render.rs` / `pptx_viewer.rs` / `ExcalidrawViewer.tsx`，G1 开工前做 overlap 预检避让（动画 / 加载态 / 缩放归并行 change）。
> **QG-6 集成 checkpoint**：共 11 票（≥6），在 ≤4 票合并后与 5.1 完成时各执行一次集成 checkpoint（合并到集成分支 → 构建 → 浏览器打开一次验证已交付项），详见 5.1 票面。

## 1. 前置（spike / 夹具 / 基建）

- [ ] 1.1 `[change=format-fidelity-b/1.1]` EXCALIDRAW 官方导出 spike + 依赖审计
  - 用户可见结果：产出 `@excalidraw/excalidraw` `exportToSvg` 可用性结论（采用官方或回退自研增强）与依赖审计行，供 3.1 直接消费
  - 实现 `@excalidraw/excalidraw` `exportToSvg` spike：动态导入、本地字体、过滤 `isDeleted`、传入 `files`、外层 pan / zoom / fit；42 元素对照；WKWebView 包体 / 首开评估；依赖审计四栏（license / 版本 / sha256 / 运行时资源 + NOTICE / 字体 / Unicode / 商标）；原始输出落 `.artifacts/format-fidelity-b/`
  - 验证：spike 结论 + 审计行落档；`@excalidraw/excalidraw` 未过审计前不进 `package.json`
  - ｜数据面: 无｜粒度: 用户可见交付物（验证）｜视觉锚点: —｜接线归属: 无新增导出｜标签: ready-for-agent, no-ui-impact｜Blocked by: None — can start immediately

- [ ] 1.2 `[change=format-fidelity-b/1.2]` PPTX 合成夹具与真实业务样本抽检
  - 用户可见结果：产出 `sample-fidelity.pptx` 合成夹具与 ≥10 份真实业务 PPTX 只读抽检缺口记录，供 2.x / 5.1 复用
  - 实现：`e2e/fixtures/viewers/sample-fidelity.pptx`（16:9，形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位 / 不支持项占位样例）；本机 `~/Downloads` 真实业务 PPTX 只读抽检 ≥10 份（不入库），缺口记 `.artifacts/format-fidelity-b/`
  - 验证：夹具可被 e2e 打开；抽检缺口记录落档；有缺口不宣称 L2
  - ｜数据面: 无｜粒度: 用户可见交付物（测试资产）｜视觉锚点: —｜接线归属: 无新增导出｜标签: ready-for-agent, no-ui-impact｜Blocked by: None — can start immediately

- [ ] 1.3 `[change=format-fidelity-b/1.3]` PPTX 纯数据 RenderTree 层（TS 纯函数 + 无 canvas 单测）
  - 用户可见结果：产出 `src/lib/pptxRenderTree.ts` 纯函数层（几何 / 样式 / 文本行 / autofit），供 2.2–2.4 消费
  - 实现：新建 `src/lib/pptxRenderTree.ts`，输入既有 `PptxSlide` EMU 模型 → 归一化渲染树（节点几何 / 样式 / 文本行 / autofit）；`normAutofit` fontScale / lnSpcReduction 二分收缩；不重写 Rust 解析器；vitest 无 canvas 单测
  - 验证：vitest 覆盖几何 / 文本 / autofit / 标题 / 锚点纯函数
  - ｜数据面: 无｜粒度: 用户可见交付物（预重构）｜视觉锚点: —｜接线归属: 2.2–2.4（`PptxViewer.tsx` 消费 `buildPptxRenderTree`）｜标签: ready-for-agent, no-ui-impact｜Blocked by: None — can start immediately

## 2. PPTX 保真

- [ ] 2.1 `[change=format-fidelity-b/2.1]` PPTX 标题占位 `p:ph type="title"` 解析修复
  - 用户可见结果：打开真实 PPT 时标题取自标题占位形状，不再错取首个正文段落
  - 实现：`pptx_viewer.rs` `parse_slide` 识别 `<p:ph type="title">` / `<p:ph type="ctrTitle">`（属性）为标题，保留首块兜底；不把 `p:title` XML 元素误当标题；e2e 断言标题文本严格等于标题占位内容
  - e2e：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 断言标题严格等于标题占位文本；打开含正文段落在标题形状前的样本不串标题；损坏样本打开后错误态无残留
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:pptx 支持矩阵占位`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: None — can start immediately

- [ ] 2.2 `[change=format-fidelity-b/2.2]` PPTX 支持矩阵 + 不支持项显式占位 / 诊断
  - 用户可见结果：打开含图表 / SmartArt / OLE / 3D / 艺术字等不支持对象的 PPT 时，原位出现占位卡 + 聚合诊断，不再静默丢失
  - 实现：`PptxSlide` 增 diagnostics（`{kind, shapeId?, detail}`）；`walk_sp_tree` 未知节点产出占位节点 + 诊断；`PptxViewer.tsx` 渲染占位卡 + 聚合诊断 UI；不安全（宏 / 路径穿越 / 超限）fail-closed；支持矩阵见 design D3
  - e2e：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 断言不支持项占位卡可见、诊断文本不含「未支持」以外的静默丢弃；打开含不支持项的样本后切换页签无残留；超限样本打开整体失败空态
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:pptx 支持矩阵占位`｜接线归属: 无新增导出（改 `pptx_viewer.rs` / `PptxViewer.tsx`）｜标签: ready-for-agent, ui-surface｜Blocked by: 1.3

- [ ] 2.3 `[change=format-fidelity-b/2.3]` PPTX 基础渐变与效果诊断
  - 用户可见结果：打开含 2 段线性渐变的 PPT 时渐变按两色呈现；glow / reflection / pattern 显示占位 + 诊断
  - 实现：`solid_or_gradient_color`（`:482`）支持 2 段线性渐变（现状只取首色）；既有阴影保留；glow / reflection / pattern 走诊断占位；RenderTree 消费渐变样式
  - e2e：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 断言渐变计算样式严格等于两色线性渐变；含 glow 的样本占位卡可见；切换页签后无残留
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:pptx 支持矩阵占位`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: 1.3

- [ ] 2.4 `[change=format-fidelity-b/2.4]` PPTX 文本排版与二分 autofit
  - 用户可见结果：打开含 CJK 正文 / 垂直对齐 / 段距 / 行距的 PPT 时文本按排版呈现，autofit 文本二分收缩不溢出
  - 实现：RenderTree `normAutofit` fontScale / lnSpcReduction 二分收缩；CJK 断行 + 垂直对齐 + 段落 / 行距；`PptxViewer.tsx` 消费文本行布局；WKWebView 字体度量需真机确认
  - e2e：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 断言 CJK 文本严格等于原文、行数不含溢出；autofit 形状文本收缩后不超出形状边界；切换页签后无残留
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:pptx 支持矩阵占位`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: 1.3

## 3. EXCALIDRAW 保真

- [ ] 3.1 `[change=format-fidelity-b/3.1]` EXCALIDRAW 选定路径渲染（官方 exportToSvg 或按 1.1 决策回退增强自研 SVG）
  - 用户可见结果：打开含旋转 / 透明度 / 虚线 / 箭头 / 容器文本 / 图片的 excalidraw 时按选定路径呈现，删除标记被过滤
  - 实现：按 1.1 结论集成 `@excalidraw/excalidraw` `exportToSvg`（动态导入、本地字体、过滤 `isDeleted`、传入 `files`、pan / zoom / fit）或增强自研 SVG（旋转 / 透明度 / 线型 / 箭头 / 容器文本 / 图片）；`excalidraw_viewer.rs` 过滤 `isDeleted`、处理 `files`
  - e2e：`e2e/tauri/format-readonly-diagrams.spec.ts` 断言 42 元素对照（颜色 / 居中 / 箭头 / 虚线 / 绑定）严格等于选定路径基线；`isDeleted` 元素数为 0；打开后切换页签无残留
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:excalidraw 只读画布`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: 1.1

- [ ] 3.2 `[change=format-fidelity-b/3.2]` EXCALIDRAW 支持矩阵 + 不支持元素显式占位 / 告警
  - 用户可见结果：打开含未知元素 / 不支持媒体的 excalidraw 时原位出现占位卡 + 聚合告警，不静默跳过
  - 实现：`excalidraw_viewer.rs` 未知元素类型产出诊断；`files` 图片支持或显式占位；`ExcalidrawViewer.tsx` 渲染占位卡 + 聚合告警；无远程请求 / 脚本执行；支持矩阵见 design D6
  - e2e：`e2e/tauri/format-readonly-diagrams.spec.ts` 断言未知元素占位卡可见、告警文本不含静默跳过；断网打开渲染正常（远程请求数为 0）；切换页签后无残留
  - ｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: `ledger:excalidraw 支持矩阵占位`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: 3.1

## 4. 锚点

- [ ] 4.1 `[change=format-fidelity-b/4.1]` PPTX / EXCALIDRAW SourceRef 锚点输出
  - 用户可见结果：产出稳定锚点结构（pptx `slide` + `shapeId`；excalidraw 元素 id + kind），供调用方消费
  - 实现：PPTX 形状 `shapeId` 取自 `p:cNvPr/@id` + 1 起 `slide`；EXCALIDRAW 输出元素 id / kind；对齐 `SourceRef.locator`（`document_service.rs:46`）；`docKey` / `sourceId` / `revision` 由调用方绑定；不向 Agent 暴露路径参数，不新增 Agent 工具
  - 验证：vitest 断言锚点稳定（同文档两次解析逐字段一致）且输出结构不含路径参数
  - ｜数据面: 无｜粒度: 用户可见交付物（契约）｜视觉锚点: —｜接线归属: 无新增 Agent 工具（锚点由 `PptxViewer` / `ExcalidrawViewer` 调用方消费）｜标签: ready-for-agent, no-ui-impact｜Blocked by: None — can start immediately

## 5. 汇验

- [ ] 5.1 `[change=format-fidelity-b/5.1]` 两格式 e2e 四态汇验 + 状态覆盖 + 真机确认清单
  - 用户可见结果：PPTX / EXCALIDRAW 各覆盖「打开 → 渲染 → 损坏 → 不可保存」四态，交付说明含真机确认清单
  - 实现：扩展 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts` / `format-readonly-diagrams.spec.ts`；断言计算样式 / 几何 / 文本，元素存在型断言数 = 0（QG-4）；每个 ui 票 ≥4 态状态覆盖；`npm run tauri dev` 手点关键路径；**QG-6 集成 checkpoint**：≤4 票合并后与本票完成时各跑一次（合并到集成分支 → 构建 → 浏览器打开一次验证已交付项）
  - e2e：两格式四态通过；远程请求数为 0；损坏样本错误态可读且无残留；真机确认清单落 `.artifacts/format-fidelity-b/`
  - ｜数据面: 无｜粒度: 用户可见交付物（测试）｜视觉锚点: `ledger:pptx 支持矩阵占位; ledger:excalidraw 只读画布`｜接线归属: 无新增导出｜标签: ready-for-agent, ui-surface｜Blocked by: 2.1, 2.2, 2.3, 2.4, 3.2, 4.1
