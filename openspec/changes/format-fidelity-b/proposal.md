# proposal — format-fidelity-b

> 需求定义面：spec issue #2976（[链接](https://github.com/jianxi-dev/clairis/issues/2976)）。四要素：`docs/requirements/format-fidelity-b/requirements.md`；输入包（一手证据）：`docs/requirements/format-fidelity-b/input-package.md`。对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 2 项（§3 五格式方案 / §8.2 / §9-2、§9-8 / §16.2 / §16.3）。

## Why

第一波 3 个 change 与第二波 `data-sources-local-index` 已交付并归档（`viewer-document-foundations`、`format-fidelity-a`、`agent-citations-suggestions`、`data-sources-local-index`）。PPTX 目前只有 #2921 落的结构化形状 / 表格 / 图片内联渲染，缺纯数据 RenderTree 分层、标题占位识别（`p:ph type="title"`）、支持矩阵与显式占位、autofit 与真实样本验证；EXCALIDRAW 仍是自研 SVG，未评估官方 `exportToSvg`，且缺 `isDeleted` 过滤、`files` 图片、旋转 / 虚线 / 箭头等。策略要求五格式都给「支持矩阵 + 显式占位 + 不交付错误排版半成品」，本 change 补齐 PPTX / EXCALIDRAW 的 L2 子集与降级显式化，并输出两格式 SourceRef 锚点。

## What Changes

- **PPTX L2 子集与 RenderTree**：在现有结构化解析（#2921）之上新增 TS 纯数据 RenderTree 层（`src/lib/pptxRenderTree.ts`，输入既有 `PptxSlide` EMU 模型 → 归一化渲染树：节点几何 / 样式 / 文本行 / autofit；vitest 无 canvas 单测）；不重写 Rust 解析器。
- **PPTX 标题占位修复**：识别 OOXML `<p:ph type="title">` / `<p:ph type="ctrTitle">`（属性）为标题，保留首块兜底；不把 `p:title` XML 元素误当标题。
- **PPTX 支持矩阵 / 诊断 / 占位**：`PptxSlide` 增 diagnostics；未知 / 不支持元素（chart / SmartArt / OLE / 3D / WordArt / 未知预设几何 / glow / reflection / pattern / 缺失媒体）原位显示占位卡 + 聚合诊断，不静默丢失、不降级纯文本；不安全（宏 / 路径穿越 / 超限）fail-closed。
- **PPTX 渐变 / 文本排版 / autofit**：2 段线性渐变（现状 `solid_or_gradient_color` 只取首色）、既有阴影保留；`normAutofit` fontScale / lnSpcReduction 二分收缩；CJK 断行 + 垂直对齐 + 段落 / 行距。
- **PPTX 夹具与真实样本**：合成 `sample-fidelity.pptx`（16:9，形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位 / 不支持项占位样例）；本机 `~/Downloads` 真实业务 PPTX 只读抽检 ≥10 份并记录缺口（不入库），不虚报 L2。
- **EXCALIDRAW 官方导出 spike / 渲染 / 支持矩阵**：独立 spike 评估 `@excalidraw/excalidraw` `exportToSvg`（动态导入、本地字体、过滤 `isDeleted`、传入 `files`、pan / zoom / fit）+ 依赖审计（license / 版本 / sha256 / 运行时资源 + NOTICE / 字体 / Unicode / 商标）+ 42 元素对照 + WKWebView 包体 / 首开；达标用官方，否则回退增强自研 SVG（旋转 / 透明度 / 虚线 / 箭头 / 容器文本 / 图片）+ 显式支持矩阵。
- **SourceRef 锚点**：PPTX 输出稳定 `shapeId`（`p:cNvPr/@id`）+ 1 起 `slide`；EXCALIDRAW 输出元素 id / kind；对齐既有 `SourceRef.locator` 契约（`document_service.rs:46`）；`docKey` / `sourceId` / `revision` 由调用方句柄 / 数据源层绑定；不向 Agent 暴露路径参数，不新增 Agent 工具。
- **依赖审计 / e2e / 真机**：若引入 `@excalidraw/excalidraw` 先过审计四栏；两格式 e2e 四态 + 状态覆盖 + 真机 WKWebView 确认清单。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `reading`: PPTX / EXCALIDRAW 只读查看从「受控节点最小渲染」升级为「L2 子集保真 + 支持矩阵 + 显式占位 / 诊断」；两格式输出 SourceRef 锚点（`slide` + `shapeId` / 元素 id + kind）；`pptx 受控幻灯片节点` / `excalidraw 受控静态场景节点` 同步结构化节点、诊断与锚点契约。

## Impact

- 规格：`openspec/specs/reading/spec.md`（delta：ADDED pptx L2 子集与支持矩阵 / excalidraw 导出渲染与支持矩阵 / 只读查看器锚点输出；MODIFIED `pptx 受控幻灯片节点` / `excalidraw 受控静态场景节点`）。
- 代码（前端）：`src/components/Content/PptxViewer.tsx`（消费 RenderTree、支持矩阵占位 / 诊断 UI、渐变 / 文本排版 / autofit）、`src/components/Content/ExcalidrawViewer.tsx`（官方导出集成或增强自研 SVG、支持矩阵占位）、新增 `src/lib/pptxRenderTree.ts`（纯函数层）、`src/styles/viewers.css`（占位卡 / 诊断样式）。
- 代码（Rust）：`src-tauri/src/pptx_render.rs`（标题占位识别、渐变、诊断、shapeId）、`src-tauri/src/pptx_viewer.rs`（`PptxSlide` / `PptxShape` 增 diagnostics / shapeId）、`src-tauri/src/excalidraw_viewer.rs`（`isDeleted` 过滤、`files`、旋转 / 虚线 / 箭头元素模型）；新增 Tauri 命令须 `npm run acl:fix` 登记 `app-commands.toml`。
- 依赖：`package.json` 可能新增 `@excalidraw/excalidraw`（先过审计四栏再引入）。
- 设计系统：`docs/design/system/decisions.md` 追加 `pptx 支持矩阵占位` 台账行（append-only，由 G0/pre-G1 落，不在本规划任务内）。
- 数据面：无（`./scripts/cw-data-surface.sh new format-fidelity-b` 机检 SKIP，原始输出录于 design.md）。
- e2e：沿用 `e2e/fixtures/viewers/` 夹具目录与 `e2e/tauri/` mock 桥；`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` / `format-readonly-diagrams.spec.ts` 扩展两格式四态与保真断言。
- **明确不做**：编辑 / 回写 Office / PDF / 图表；交互式画布编辑；完整 Office 复刻 / L5；图表 / SmartArt / OLE / 复杂 3D / 艺术字数据解析（仅占位 + 诊断）；动画（由并行 `viewer-feedback-1221` 承接，本 change 不重复实现）；Univer / Node-only `xlsx-gateway` / `pptx-engine` / Electron / Chromium；复制 GenOffice 源码 / `ee/` / GPL 链接；LibreOffice / Poppler 高保真包；向量 / 混合检索 / 数据源管理 / 索引；浏览器 Agent 6a / 6b；`plugin-invocation`；不改 `openspec/specs/` 主规格（只写本 change delta，归档时 sync）。
