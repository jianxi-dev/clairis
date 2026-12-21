# requirements.md — format-fidelity-b

> 需求定义面见 spec issue [#2976](https://github.com/jianxi-dev/clairis/issues/2976)。四要素映射，供 OpenSpec proposal 输入；对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 2 项（§3 五格式方案 / §8.2 / §9-2、§9-8 / §16.2 / §16.3）。

## What（做什么）

1. **PPTX L2 子集保真**：在现有结构化 PPTX 解析（#2921）之上补纯数据 RenderTree 层（归一化坐标、文本排版与二分 autofit、支持矩阵/占位，几何可脱离 canvas 单测）；修复 `p:ph type="title"` / `ctrTitle` 标题占位识别；补基础线性渐变与文本排版；图表 / SmartArt / OLE / 复杂 3D / 艺术字 / 不支持效果在原位显示占位卡 + 聚合诊断，不静默丢失或降级成纯文本。
2. **PPTX 真实样本与夹具验证**：新增合成 `sample-fidelity.pptx` 夹具（16:9、形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位 / 不支持项占位样例）；对本机可读真实业务演示（≥10 份）做只读抽检并记录缺口，不虚报 L2。
3. **EXCALIDRAW 官方导出评估与渲染**：独立 spike 评估 `@excalidraw/excalidraw` `exportToSvg`（依赖审计 + 动态加载 + 本地字体 + 42 元素对照 + WKWebView 包体与首开）；达标采用官方导出（过滤 `isDeleted`、传入 `files`、外层 pan / zoom / fit），否则回退增强自研 SVG（旋转 / 透明度 / 线型 / 箭头 / 容器文本 / 图片）并给出显式支持矩阵与占位。
4. **SourceRef 锚点输出**：PPTX 形状输出稳定 `shapeId`（`p:cNvPr/@id`）+ 1 起 `slide` 序号；EXCALIDRAW 输出元素 id / kind；对齐既有 `SourceRef.locator` 契约；不向 Agent 暴露路径参数。
5. **夹具 / e2e / 真机确认与依赖审计**：两格式 e2e 四态 + 状态覆盖清单 + 真机 WKWebView 确认清单；若引入 `@excalidraw/excalidraw`，先按依赖审计四栏（license / 版本 / sha256 / 运行时资源 + NOTICE / 字体 / Unicode / 商标）过审。

## Why（为什么）

第一波 3 个 change 与第二波 `data-sources-local-index` 已交付并归档（`viewer-document-foundations`、`format-fidelity-a`、`agent-citations-suggestions`、`data-sources-local-index`）。PPTX 目前只有 #2921 落的结构化形状 / 表格 / 图片内联渲染，缺纯数据 RenderTree 分层、标题占位识别（`p:ph type="title"`）、支持矩阵与显式占位、autofit 与真实样本验证；EXCALIDRAW 仍是自研 SVG，未评估官方 `exportToSvg`，且缺 `isDeleted` 过滤、`files` 图片、旋转 / 虚线 / 箭头等。策略要求五格式都给「支持矩阵 + 显式占位 + 不交付错误排版半成品」，本 change 补齐 PPTX / EXCALIDRAW 的 L2 子集与降级显式化，并输出两格式 SourceRef 锚点。

## Scope（范围）

- PPTX：`src-tauri/src/pptx_render.rs`、`src-tauri/src/pptx_viewer.rs`、`src/components/Content/PptxViewer.tsx`、新增纯数据 RenderTree 模块（TS，`src/lib/`）、夹具与 e2e。
- EXCALIDRAW：`src-tauri/src/excalidraw_viewer.rs`、`src/components/Content/ExcalidrawViewer.tsx`（官方导出集成或自研增强模块）、夹具与 e2e。
- 设计系统：`docs/design/system/decisions.md` 追加支持矩阵 / 占位台账行（append-only）；`docs/delivery/format-viewers-dependency-audit.md` 增量审计。
- 规格：`reading` delta（PPTX L2 子集与支持矩阵 / EXCALIDRAW 导出渲染与支持矩阵 / 两格式 SourceRef 锚点）。
- 数据面：无（`cw-data-surface.sh new format-fidelity-b` 预期 SKIP；无新增配置字段 / 图标 / 菜单 / 主题）。

## Non-goals（明确不做）

- 编辑 / 回写 Office / PDF / 图表；交互式画布编辑；完整 Office 复刻；精确页码 / 像素级一致。
- 图表、SmartArt、OLE、复杂 3D / 艺术字、音视频解析增强（仅占位卡 + 诊断；音视频沿用既有打开视频页签路径）；动画由并行 `viewer-feedback-1221` 承接，本 change 不重复实现。
- 引入 Univer / Node-only `xlsx-gateway` / `pptx-engine` 或 Electron / Chromium；不复制 GenOffice 源码 / `ee/` / GPL 链接；LibreOffice / Poppler 高保真包另立 change / ADR。
- 向量 / 混合检索 / 数据源管理 / 索引（已归档 `data-sources-local-index`）；浏览器 Agent 6a / 6b；`plugin-invocation`；本 change 只输出锚点契约，不新增或改动 Agent 工具参数。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。
