# 需求输入包 — format-fidelity-b

## 来源可追溯

- 定稿设计文档：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`（最终方案 v3 + v7 GenOffice 修订 §16）。本 change 对应 §8.2 第二波第 2 项；依据 §3（五格式方案表 PPTX / EXCALIDRAW 行与验收）、§8.2、§8.3（验收示例）、§9（风险 spike 2 / 8）、§16.2（PPTX RenderTree / 文本排版 / 标题占位）、§16.3（依赖与许可审计）、§16.4（明确不照搬）、§16.5（format-fidelity-b 关系）。
- 规格票：GitHub issue [#2976](https://github.com/jianxi-dev/clairis/issues/2976)（需求定义面与对账锚点；`## 输入对账（17 条）` 评论已发，待用户确认后固化）。
- 前序 change：`viewer-document-foundations`（2026-12-17 归档，只读基座 / 样式隔离 / 依赖审计规）、`format-fidelity-a`（2026-12-18 归档，DOCX / XLSX / DRAWIO 保真；明确把 PPTX / EXCALIDRAW 归 `format-fidelity-b`）、`agent-citations-suggestions`（2026-12-19 归档，SourceRef / Agent 工具面）、`data-sources-local-index`（2026-12-21 归档）。`#2921`（7d481d73）已落结构化 PPTX 形状 / 表格 / 图片解析与渲染。
- 基线：`origin/main` `f72c3dc5`。

## 空白显式化

- 无阻断性 `open-question`：EXCALIDRAW 官方导出 vs 自研增强以 spike 决策门处理（§9-8 / §16.2 已定判据）；真实业务样本不入库，以本机可读样本只读抽检并记录；动画归并行 `viewer-feedback-1221`，不重复实现；SourceRef 只落锚点契约，不接 Agent 工具。
- **明确不做**：编辑 / 回写；交互式画布编辑；完整 Office 复刻 / L5；图表 / SmartArt / OLE / 3D / 艺术字数据解析（占位 + 诊断）；Univer / Node-only `xlsx-gateway` / `pptx-engine` / Electron / Chromium；GenOffice `ee/` / GPL 链接 / 源码复制；LibreOffice / Poppler 打包；浏览器 Agent 6a / 6b；`plugin-invocation`。
- **不阻断的空白**：真实业务 PPTX 样本不在仓库（本机 `~/Downloads` 可读 20+ 份，仅作只读抽检，不入库）；EXCALIDRAW 官方包体 / 字体在 WKWebView 的实测结果由 1.1 spike 产出，未过则回退自研增强。

## 一手证据（基线 `origin/main` `f72c3dc5` 实测）

- **PPTX 结构化解析已存在（#2921）**：`src-tauri/src/pptx_render.rs:1-8` 声明解析形状 / 文本 / 图片 / 表格 / 连线、主题色与占位符继承；`parse_slide_render` 在 `:2039`，`parse_slide_size` 在 `:2029`；`walk_sp_tree` 在 `:1727`，其中 `graphicFrame` 只调用 `parse_table_node`（`:1751-1755`），其他未知节点 `_ => {}` 静默跳过；`solid_or_gradient_color`（`:482`）对 `gradFill` 只取首色；`parse_shadow`（`:1079`）支持外 / 内阴影；无 glow / reflection / pattern 解析。
- **PPTX 输出模型缺诊断与形状 id**：`src-tauri/src/pptx_viewer.rs:395` `PptxSlide` 只有 `title / blocks / width / height / background / background_image / shapes`，无 diagnostics 字段；`:572` `PptxShape` 无 `shapeId` / `name`；`:650` `PptxParseWarning` 仅内部 `warnings` 且 `:944-950` 只写 `tracing::warn!`（未下发前端）。
- **PPTX 标题占位缺陷**：`src-tauri/src/pptx_viewer.rs:800` `parse_slide` 按元素本地名匹配 `title` / `ctrTitle`（`:820` / `:856`），而 OOXML 标题来自 `<p:ph type="title"/>`（属性）而非 `p:title` 元素；`:927-928` 以 `blocks.first()` 兜底使现有测试（`:1321`）误通过。真实幻灯片中若正文段落排在标题形状前会错取标题。
- **PPTX 前端内联布局、无 RenderTree / autofit / 占位**：`src/components/Content/PptxViewer.tsx:147` `PptxSlide` 接口只含 `shapes` 等；`:181` `geomClipPath` 只支持 diamond / arrow / chevron / pentagon / homeplate / hexagon / triangle 等少数预设几何；`:214-236` 在组件内做 `ptToCqw` / `emuToCqw` / `estimateTextEmu`；`:469` `TableShape`、`:578` `ShapeNode` 直接渲染；全文无支持矩阵 / 占位卡 / 诊断 UI，无 `normAutofit` 搜索命中。
- **PPTX 文本模型已有基础字段**：`PptxParagraph`（`pptx_viewer.rs:441` 起）已有 align / bullet / space_before / space_after / line_spacing / line_spacing_pt / margin_left / indent / tabs / end_size；`PptxShape` 已有 anchor / padding / no_wrap / vert / round_adj / custom_path / shadow / head_end / tail_end / flip_h / flip_v / media_entry / media_kind / href / link_action。
- **EXCALIDRAW 自研 SVG 与缺口**：`src-tauri/src/excalidraw_viewer.rs:44` `RawKind` 仅 rectangle / ellipse / diamond / text / arrow / line / freedraw（无 image）；`:267-335` `parse_excalidraw_scene` 不检查 `isDeleted`、不处理 `files`；`:301` 解析 `angle` 但前端未用。`src/components/Content/ExcalidrawViewer.tsx:214-295` `ElementNode` 对 arrow / line / freedraw 统一输出 polyline，无虚线 / 箭头标记 / 旋转；无占位 / 告警 UI。
- **依赖现状**：`package.json` 依赖列表无 `@excalidraw/excalidraw`；`docs/delivery/format-viewers-dependency-audit.md` 无该依赖审计行（仅有 react / react-dom / zip / quick-xml / serde / tauri 等基线，及 #2771 后增的 docx-preview / jszip / drawio viewer）。
- **已有测试与夹具**：`e2e/fixtures/viewers/sample.pptx` 仅 5 个条目、单页无 shapes；无 `sample-fidelity.pptx`；`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 10 个 `test(`（含 #2953/#2954/#2955 保真、#2943 工具条、#2944 循环翻页）；`e2e/tauri/format-readonly-diagrams.spec.ts` 6 个 `test(`；`src/__tests__/components/PptxViewer.test.tsx` 16 个 `it(`、`ExcalidrawViewer.test.tsx` 10 个 `it(`；Rust 单测位于 `pptx_viewer.rs:1145+`。
- **SourceRef 契约**：`src-tauri/src/document_service.rs:46` `SourceLocator` 已含 `sheet / range / heading_path / slide / shape_id / unit_id`；`:76` `SourceRef` 含 `source_id / doc_key / kind / title / locator / quote / revision / captured_at`。两 viewer 当前返回值未含锚点 / diagnostics。
- **主规格现状**：`openspec/specs/reading/spec.md:1218` `pptx 只读查看`、`:1268` `pptx 受控幻灯片节点`（仍写「文本段落 / 图片占位最小集」）、`:1397` `excalidraw 只读查看`、`:1445` `excalidraw 受控静态场景节点`（未含旋转 / 虚线 / 箭头 / files）。
- **设计系统**：`docs/design/system/spec.md` 类型色已有 docx / xlsx / pptx / excalidraw / drawio；`docs/design/system/decisions.md` 已有 `pptx 全屏演示` / `只读查看器加载态` / `excalidraw 只读画布` 台账行，无 pptx 支持矩阵占位行。
- **本机真实业务 PPTX 样本（只读，不入库）**：`~/Downloads` 可读多份 pptx（如 `致远 协同管理软件A6+A8+ V9.1 发布文档 应用篇.pptx`、`天津港益供热有限责任公司绩效督办项目_项目整体介绍.pptx`、`个人行动承诺_成为新自己-李彬pptx.pptx` 等，20+ 份）。

## 冲突显式

1. **动画归属冲突（策略 §3 把动画列为不支持占位 vs 并行 `viewer-feedback-1221/3.1` 正在做 `<p:timing>` 入场动画）**：裁决——动画由并行 change 承接，本 change 不重复实现；若并行 PR 未合入，本 change 占位矩阵注明「动画占位（由 viewer-feedback-1221 承接）」并在其合并后移除占位项；两 change 同文件（`PptxViewer.tsx` / `pptx_render.rs` / `pptx_viewer.rs`），G1 前需 overlap 预检避让。
2. **「图表数据」与「图表占位」张力（§16.2 列图表数据 RenderTree vs §3 L2 子集写图表用占位卡）**：裁决——按 §3 L2 子集优先：图表 / SmartArt / OLE 一律显式占位 + 诊断，不解析图表数据（若未来需要另立 change）。
3. **RenderTree 层位置（§16.2 只说在 Rust 解析器与前端渲染器之间）**：裁决——新建 TS 纯函数模块 `src/lib/pptxRenderTree.ts`（输入现有 `PptxSlide` EMU 模型 → 归一化渲染树 + 文本布局 / autofit；vitest 无 canvas 单测），前端仅做样式映射；不重写现有 Rust 解析器（避免破坏 #2921 与并行修复）。
4. **EXCALIDRAW 官方 `exportToSvg` 与 WKWebView 包体 / 字体风险（§3 首选官方 vs §9-8 实测门槛）**：裁决——先做独立 spike（1.1）产出依赖审计 + 包体 / 首开 / 字体评估 + 42 元素对照；达标采用官方路径，不达标回退增强自研 SVG + 支持矩阵；两条路径都保留只读 / 零执行边界。
5. **`SourceRef` 输出范围（§8.2 「同样输出 SourceRef」vs 当前 viewer 仅按路径返回结构）**：裁决——本 change 只输出稳定锚点结构（pptx `slide` + `shapeId`；excalidraw 元素 id/kind）并对齐 `SourceRef.locator`；`docKey` / `sourceId` / `revision` 由调用方句柄或数据源层绑定，不向 Agent 暴露路径参数；不新增 Agent 工具。
6. **主规格陈旧（`reading` 仍写 pptx 文本最小集 / 图片占位最小集，而 #2921 已渲染结构化形状、表格、图片）**：裁决——本 change delta MODIFIED `pptx 受控幻灯片节点` / `excalidraw 受控静态场景节点`，同步结构、支持矩阵、显式占位与锚点输出；归档时以 delta 同步主规格。

## 验收锚点

见 `openspec/changes/format-fidelity-b/anchors.md`（R-1…R-8；全部 `exact` / `state-machine`，无 `perceptual` 锚点、无原型基线）。来源为定稿方案条款、本输入包 `file:line` 一手观察与 design.md 决策；`cw-conformance.sh generate|lock|verify` 机检并锁定哈希。
