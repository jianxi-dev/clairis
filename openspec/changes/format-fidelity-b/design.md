# design — format-fidelity-b

spec issue: #2976（[链接](https://github.com/jianxi-dev/clairis/issues/2976)；`## 输入对账（17 条）` 待用户确认）。输入：定稿方案 §3 / §8.2 / §8.3 / §9-2、§9-8 / §16.2–16.5（`docs/design/explorations/format-viewers-and-document-agent-strategy.md`，最终 v7）；`docs/requirements/format-fidelity-b/{requirements,input-package}.md`（一手 `file:line` 证据）。

## Context / 现状

第一波与第二波前序 change 已归档，PPTX / EXCALIDRAW 只有 #2921 的结构化内联渲染，缺纯数据 RenderTree、支持矩阵与显式占位。一手证据（基线 `origin/main` `f72c3dc5`）：

- **PPTX 解析静默丢未知节点**：`src-tauri/src/pptx_render.rs:1727` `walk_sp_tree` 对 `graphicFrame` 只调 `parse_table_node`（`:1751-1755`），其他未知节点 `_ => {}` 静默跳过；`solid_or_gradient_color`（`:482`）对 `gradFill` 只取首色；`parse_shadow`（`:1079`）支持外 / 内阴影，无 glow / reflection / pattern。
- **PPTX 标题占位误判**：`src-tauri/src/pptx_viewer.rs:800` `parse_slide` 按元素本地名匹配 `title` / `ctrTitle`（`:820` / `:856`），而 OOXML 标题来自 `<p:ph type="title"/>`（属性）而非 `p:title` 元素；`:927-928` 以 `blocks.first()` 兜底使现有测试（`:1321`）误通过。
- **PPTX 输出模型缺诊断与形状 id**：`pptx_viewer.rs:395` `PptxSlide` 只有 `title / blocks / width / height / background / background_image / shapes`，无 diagnostics；`:572` `PptxShape` 无 `shapeId` / `name`；`:650` `PptxParseWarning` 仅内部 `warnings`，`:944-950` 只写 `tracing::warn!`（未下发前端）。
- **PPTX 前端内联布局、无 RenderTree / autofit / 占位**：`src/components/Content/PptxViewer.tsx:147` `PptxSlide` 接口只含 `shapes` 等；`:181` `geomClipPath` 只支持少数预设几何；`:214-236` 在组件内做 `ptToCqw` / `emuToCqw` / `estimateTextEmu`；`:469` `TableShape` / `:578` `ShapeNode` 直接渲染；全文无支持矩阵 / 占位卡 / 诊断 UI，无 `normAutofit`。
- **EXCALIDRAW 自研 SVG 缺口**：`src-tauri/src/excalidraw_viewer.rs:44` `RawKind` 仅 rectangle / ellipse / diamond / text / arrow / line / freedraw（无 image）；`:267-335` `parse_excalidraw_scene` 不检查 `isDeleted`、不处理 `files`；`:301` 解析 `angle` 但前端未用。`src/components/Content/ExcalidrawViewer.tsx:214-295` `ElementNode` 对 arrow / line / freedraw 统一输出 polyline，无虚线 / 箭头标记 / 旋转；无占位 / 告警 UI。
- **依赖现状**：`package.json` 无 `@excalidraw/excalidraw`；`docs/delivery/format-viewers-dependency-audit.md` 无该依赖审计行。
- **SourceRef 契约已就绪**：`src-tauri/src/document_service.rs:46` `SourceLocator` 已含 `sheet / range / heading_path / slide / shape_id / unit_id`；`:76` `SourceRef` 含 `source_id / doc_key / kind / title / locator / quote / revision / captured_at`。两 viewer 当前返回值未含锚点 / diagnostics。

## 决策

### D1 PPTX 纯数据 RenderTree 层（TS 纯函数）

新建 `src/lib/pptxRenderTree.ts`：输入既有 `PptxSlide` EMU 模型 → 归一化渲染树（节点几何 / 样式 / 文本行 / autofit）。纯函数、不依赖 canvas，vitest 单测覆盖几何 / 文本 / autofit / 标题 / 锚点；前端只做样式映射。**不重写 Rust 解析器**（避免破坏 #2921 与并行修复）。备选「Rust 侧产 px RenderTree」暂缓（会与并行 `viewer-feedback-1221` 争 `pptx_render.rs`，且前端仍需文本布局）。

### D2 标题占位修复（`p:ph type="title"` / `ctrTitle`）

识别 OOXML `<p:ph type="title"/>` / `<p:ph type="ctrTitle"/>`（**属性**）为标题形状，保留首块兜底；**不**把 `p:title` XML 元素误当标题。修复后真实幻灯片（正文段落排在标题形状前）不再错取标题。

### D3 支持矩阵 + 显式占位 / 诊断

`PptxSlide` 增 diagnostics（如 `{kind, shapeId?, detail}`）；未知 / 不支持元素（chart / SmartArt / OLE / 3D / WordArt / 未知预设几何 / glow / reflection / pattern / 缺失媒体）原位渲染**可见占位卡 + 聚合诊断**，不静默丢失、不降级纯文本；不安全（宏 / 路径穿越 / 超限）**fail-closed** 整体失败 + 聚合告警。

支持矩阵（L2 子集）：

| 支持 | 占位 / 诊断 |
|---|---|
| `sldSz`（含 16:9）、`spTree`、`xfrm`、theme / clrMap、layout / master 占位继承 | chart / SmartArt / OLE / 3D / WordArt |
| rect / roundRect / ellipse / line / connectors | glow / reflection / pattern |
| 文本段落 / run / align / indent / tabs / bullets / spacing / 垂直锚 / wrap / CJK 断行 / 二分 autofit | 未知预设几何 |
| solid + 2 段线性渐变填充、描边、基础阴影 | 不支持媒体 / 缺失媒体 |
| `ppt/media` 本地嵌入图片（8MB / 32MB 配额） | 动画（由并行 `viewer-feedback-1221` 承接，本 change 占位注明，不重复实现） |
| 基础表格（含 span / 边框 / 填充 / 表头样式）、标题占位 | |

### D4 基础渐变 / 效果 + 文本排版 / autofit

实现 2 段线性渐变（`gradFill` 现状只取首色），既有阴影保留；glow / reflection / pattern 走诊断占位。`normAutofit` fontScale / lnSpcReduction 二分收缩（确定性、可单测）；CJK 断行 + 垂直对齐 + 段落 / 行距。WKWebView 字体度量差异**需真机确认**，e2e 只作防退化守卫。

### D5 EXCALIDRAW 官方导出 spike 决策门

任务 1.1 独立 spike 评估 `@excalidraw/excalidraw` `exportToSvg`：动态导入、本地字体、过滤 `isDeleted`、传入 `files`、pan / zoom / fit；依赖审计（license / 版本 / sha256 / 运行时资源 + NOTICE / 字体 / Unicode / 商标）；42 元素对照；WKWebView 包体 / 首开。**达标 → 采用官方导出**；**不达标 → 回退增强自研 SVG**（旋转 / 透明度 / 虚线 / 箭头 / 容器文本 / 图片）+ 显式支持矩阵。两路径都保留只读 / 零执行边界。

**spike 结论（2026-12-21）**：回退增强自研 SVG，不采纳官方导出。`@excalidraw/excalidraw` 0.18.1 命中审计判定门第 4 条 runtime resources——`dist/prod/chunk-K2UTITRG.js` 定义 `ASSETS_FALLBACK_URL = https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/`，字体加载默认走该远程 CDN；包体 `dist.unpackedSize 46,802,783` 字节 + 31 直接依赖 / 302 lockfile 条目 + 234 个 woff2 字体 13,107,068 字节（Xiaolai 12 MB）；实测 vite 构建产物 7,761,290 字节原始 / 2,572,234 字节 gzip。license（MIT）/ version（0.18.1 latest）/ sha256（复算一致）三门通过，唯一阻塞项为 runtime resources。报告：`.artifacts/format-fidelity-b/1.1-excal-spike-report.md`；审计行：`docs/delivery/format-viewers-dependency-audit.md` §2.6；42 元素对照：`.artifacts/format-fidelity-b/1.1-42-compare.md`。回退需补：旋转 / 虚线 / 箭头头尾 / 填充纹理 / fontFamily / files 图片 / frame / isDeleted 过滤 / pressures 变宽（透明度与容器文本自研已支持）。

### D6 EXCALIDRAW 支持矩阵 + 占位（两路径通用）

删除标记（`isDeleted`）过滤；`files` 图片支持或显式占位；未知元素可见诊断、不静默跳过；无远程请求 / 脚本执行。官方路径与自研回退路径都按此矩阵渲染，占位卡 + 聚合告警。

### D7 SourceRef 锚点

PPTX 形状 `shapeId` 取自 `p:cNvPr/@id` + 1 起 `slide` 序号；EXCALIDRAW 输出元素 id / kind；对齐 `SourceRef.locator`（`document_service.rs:46` 已有 `slide` / `shape_id` / `unit_id`）。`docKey` / `sourceId` / `revision` 绑定由调用方句柄 / 数据源层负责；**不向 Agent 暴露路径参数，不新增 / 改动 Agent 工具**。

### D8 夹具 + 真实样本验证

合成 `sample-fidelity.pptx`（16:9，80+ 形状可选，覆盖形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位 / 不支持项占位样例）落 `e2e/fixtures/viewers/`；本机 `~/Downloads` 真实业务 PPTX 只读抽检 ≥10 份（不入库），缺口记 `.artifacts/`；**有缺口不宣称 L2**。

### D9 安全 / 依赖审计

既有只读 / 零执行 / zip 配额 / 宏拒绝 / 远程资源阻断保持；若引入 `@excalidraw/excalidraw`，先过审计四栏（license / 版本 / sha256 / 运行时资源 + NOTICE / 字体 / Unicode / 商标），**不复制** GenOffice / `ee/` / GPL 链接 / Node-only 依赖。

### D10 并行 `viewer-feedback-1221` 避让

`viewer-feedback-1221` 拥有动画（#2945）、加载态（#2947）、Excalidraw 缩放；两 change 同触 `PptxViewer.tsx` / `pptx_render.rs` / `pptx_viewer.rs` / `ExcalidrawViewer.tsx`。G1 开工前做 overlap 预检，按文件 / 函数避让，不重复实现动画 / 加载态 / 缩放。

### D11 视觉锚点 / 台账

可见票使用 `ledger:pptx 支持矩阵占位` / `ledger:excalidraw 只读画布` / `ledger:excalidraw 支持矩阵占位`；已在本 change 的 G0 规划制品中追加 `docs/design/system/decisions.md` 两行台账（append-only）：`pptx 支持矩阵占位` 与 `excalidraw 支持矩阵占位`（来源 format-fidelity-b / #2976）。

### D12 验证

单测覆盖纯函数（RenderTree / 文本 / autofit / 标题 / 锚点）；e2e 走既有 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts` / `format-readonly-diagrams.spec.ts`；每个 ui 票 ≥4 态状态覆盖；真机确认清单。**QG-6 集成 checkpoint**：本 change 11 票（≥6），在 ≤4 票合并后与 5.1 完成时各跑一次集成 checkpoint。

## 数据面

本 change 不触及数据面路径清单内文件、不新增持久化字段、不改外观 / 入口类配置面（viewer 渲染逻辑与样式实现，不新增能力启停项）。`./scripts/cw-data-surface.sh new format-fidelity-b`（G0 阶段二）机检原始输出：

```
SKIP 数据面（未命中信号）: format-fidelity-b
```

故无六栏表；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## 风险与权衡

| 风险 | 处置 |
|---|---|
| `@excalidraw/excalidraw` 包体 / 字体在 WKWebView 不可接受 | 1.1 spike 决策门；不达标回退增强自研 SVG + 支持矩阵 |
| WKWebView 字体度量 / CJK 断行差异 | e2e 只作防退化守卫，交付说明标「需真机确认」 |
| 与 `viewer-feedback-1221` 同文件冲突 | G1 overlap 预检；动画 / 加载态 / 缩放归并行 change |
| 真实业务 PPTX 缺口导致 L2 不达标 | 只读抽检 ≥10 份并记录缺口；有缺口不宣称 L2，扩子集或显式占位 |
| RenderTree 层与 Rust 解析器双份布局漂移 | RenderTree 只做归一化 / 文本布局；几何真值仍在 Rust 模型，单测锁定 |
| 引入新依赖的许可 / 包体风险 | 先过审计四栏（含 NOTICE / 字体 / Unicode / 商标）；不复制 GenOffice / `ee/` / GPL |

## 明确不做

- 编辑 / 回写 Office / PDF / 图表；交互式画布编辑；完整 Office 复刻 / L5；精确页码 / 像素级一致。
- 图表 / SmartArt / OLE / 复杂 3D / 艺术字数据解析（仅占位 + 诊断）；音视频解析增强（沿用既有打开视频页签路径）。
- 动画由并行 `viewer-feedback-1221` 承接，本 change 不重复实现。
- 引入 Univer / Node-only `xlsx-gateway` / `pptx-engine` / Electron / Chromium；复制 GenOffice 源码 / `ee/` / GPL 链接；LibreOffice / Poppler 高保真包另立 change / ADR。
- 向量 / 混合检索 / 数据源管理 / 索引（已归档 `data-sources-local-index`）；浏览器 Agent 6a / 6b；`plugin-invocation`。
- 只输出锚点契约，不新增或改动 Agent 工具参数；不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 验证策略

- **单测（vitest，纯函数）**：`buildPptxRenderTree` 几何 / 样式 / 文本行、`normAutofit` 二分收缩、标题占位识别、SourceRef 锚点合成；无 canvas 依赖。
- **e2e（Playwright）**：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts`（PPTX 打开 → 渲染 → 损坏 → 不可保存；标题占位 / 支持矩阵占位 / 渐变 / 锚点）、`e2e/tauri/format-readonly-diagrams.spec.ts`（EXCALIDRAW 42 元素对照 / 占位 / 零远程请求）；断言计算样式 / 几何 / 文本，元素存在型断言数 = 0（QG-4）。
- **状态覆盖**：每个 ui 票 ≥4 态 manifest（打开 / 切换 / 损坏 / 空态或关闭无残留）。
- **真机确认**：`npm run tauri dev` 手点关键路径；WKWebView 字体度量 / CJK 断行 / 官方导出包体首开；e2e 标「需真机确认」。
- **机检**：`./scripts/cw-data-surface.sh new format-fidelity-b`（SKIP）；`./scripts/cw-conformance.sh generate|lock|verify format-fidelity-b`；`openspec validate format-fidelity-b --strict`。

## 开放问题

- EXCALIDRAW 官方导出 spike 决策门结果（1.1 产出；不阻断规划）。
- 真实业务样本不入库（本机只读抽检，缺口记 `.artifacts/`）。
- 动画归属并行 `viewer-feedback-1221`（本 change 只占位注明，合并后移除占位项）。
