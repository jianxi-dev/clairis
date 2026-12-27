# 设计 — pptx-element-coverage

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。输入对账见 `docs/requirements/pptx-element-coverage/requirements.md` 的「需求输入包（五要点）」。真实样本证据见 `sample-ledger.md`（2026-12-23 实扫 `~/Downloads`，60 份 / 59 可读 / 69 种 prstGeom 令牌全命中 148 令牌共享列表）。

## Context（现状与实测）

PPTX 查看器已能打开真实样本，但元素层有三处缺口：

1. **诊断不可定位**：改前 `PptxDiagnostic` 只有 `kind` / `shape_id` / `detail` 字段（`pptx_viewer.rs`），既无形状名也无原始 XML 标记；本 change 补 `shapeName` / `tag` 并按 `(kind, shapeId, shapeName, tag, detail)` 去重。但前端诊断列表只显示 `kind` 文案与聚合占位卡，用户看不到「哪一页、哪个形状、原始 XML 标记是什么」，也无法定位。
2. **几何静默回退**：后端 `pptx_render.rs` 对 `a:prstGeom` 只处理 rect / roundRect / ellipse 等少数分支，集合外记 `unsupported-geometry`；前端 `PptxViewer.tsx` 的 `geomClipPath` 只覆盖 8 种（diamond / arrows / chevron / pentagon / hexagon / triangle），其余走 `border-radius` 或透明裁剪失败。共享契约 `src/lib/pptxPresetGeometries.json`（148 令牌）与 `src/lib/pptxGeom.ts`（`SUPPORTED_PRESETS` / `isSupportedPresetGeometry` / `presetGeometrySvgPath`）**已存在但未接线**。
3. **图表 / SmartArt / OLE 只有占位**：改前后端只解析 table / shape / image / line；图表 / SmartArt / OLE 均落占位，无数据渲染分支。本 change 实现：后端从真实嵌套 OOXML 缓存解析 bar / line / pie（含 3D）图表（`c:cat/c:val` → `c:strRef/c:numRef` → `c:strCache/c:numCache`，富文本标题 `c:title/c:tx/c:rich/a:p/a:r/a:t`），不支持族给诊断；SmartArt 提取 `dgm:pt/dgm:t` 文本；OLE 提取 `ppt/embeddings/...` 元数据；`resolve_pptx_embedding` 注册进 `lib.rs` 与 `permissions/app-commands.toml`（零执行边界）。

实测（`sample-ledger.md`）：60 份样本、59 可读、1 份 zip 条目 >2000 被拒；69 种 prstGeom 令牌（rect 17465 次 / roundRect 4769 / ellipse 1531 / straightConnector1 1404 / line 1314 / bentConnector3 437 / chevron 237 / triangle 230 / snip2DiagRect 189 / flowChart* / callout / brace / arc 等）**全部被 148 令牌列表覆盖**；含 `a:custGeom` 39 份、`mc:AlternateContent` 30 份（均在 `p:spTree` 内）、`p:oleObj` 5 份；graphicData：table 33 份 / diagram 9 份 / chart 2 份 / ole 5 份；图表族仅 bar 1 / pie 1（样本太少，须合成夹具补足）。

## Goals / Non-Goals

**Goals**

- P0：诊断可定位分型——`shapeName` / `tag` 内联，kind 细化，去重；UI 列表显示页 / 形状 / 原始标记，点击定位到页与形状。
- P0：真实样本台账落档（`sample-ledger.md` + 可复现脚本），以实测数据支撑 P1 覆盖决策。
- P1：共享 148 令牌列表接线——命中即渲染 SVG path（归一化坐标），未命中回退 rect + `unsupported-geometry` 诊断；台账 69/69 命中。
- P2：图表 bar / line / pie（含 3D 变体）从 `c:cache` 渲染值与类别；不支持族占位 + 诊断。SmartArt 渲染 `dgm:pt` 结构化文本（无布局几何）。OLE 卡片经 `resolve_pptx_embedding` + `open_file_external` 外部打开，缺嵌入给出原因。
- 非演示模式键盘翻页：ArrowRight / PageDown / ArrowLeft / PageUp / Home / End，两端夹紧不循环，输入态 / 修饰键 / 非活动页签忽略；演示覆盖层仍循环。

**Non-Goals**

- P3 高保真包（LibreOffice / Poppler 可选转换包）——按策略 §8.4 另立 change / ADR，本 change 不做。
- 图表完整族（area / scatter / radar / bubble / stock / surface / ofPie 等）与图表布局 / 坐标轴 / 图例像素还原。
- SmartArt 布局几何（节点位置 / 连线 / 版式）。
- OLE 对象内容解析与应用内执行（只提取 + 外部打开，零执行边界）。
- 3D（`a:extrusion` / `bevel` / `lightRig`）与 WordArt 数据解析，仍占位。
- zip 条目 >2000 拒绝上限（独立限制问题）；`*#3012*` 结构化 pptx 标题 / 块问题。
- 动画 / 音视频增强；编辑 / 回写 pptx。

## 决策

### D1 诊断分型与可定位（P0）

现状：改前 `PptxDiagnostic` 只有 `kind` / `shape_id` / `detail`，无形状名与原始标记；本 change 补 `shapeName` / `tag` 字段，`PptxParseState::warn` 与 `ShapeContext::diagnose` 均按 `(kind, shapeId, shapeName, tag, detail)` 去重；但前端只渲染 `kind` 文案，`shapeName` / `tag` 未展示，也无「定位到页 / 形状」动作。

决策：

- **kind 稳定 token 集**：`chart` / `smartart` / `ole` / `table` / `alternate-content` / `unknown-element` / `unsupported-geometry` / `unsupported-effect` / `media` / `missing-media` / `xml-error` / `slide-missing`。后端只产出这些 token；未知 token 一律归 `unknown-element`。
- **去重口径**：同一 `(kind, shapeId, shapeName, tag, detail)` 只保留一条（后端 `PptxParseState::warn` 与 `ShapeContext::diagnose` 一致），避免同页多形状刷屏。
- **UI 列表**：诊断面板每条显示「页码 · 形状名（或形状 id）· 原始标记 · 说明」；点击定位——跳 to 该页（`goToSlide`）并高亮 / 滚动到该形状（按 `shapeId` 在 `slideRefs` 或形状节点上定位）。
- **占位卡**：仍按 `placeholderAnchors` 锚在形状左上角（夹紧在幻灯片内），未匹配的堆叠在左下角；卡面显示 `kind` 文案 + 形状名 + 标记，不再只写「暂不支持」。
- **原始标记**：`tag` 取触发诊断的原始 XML 标记（如 `a:prstGeom` / `c:chart` / `p:oleObj` / `mc:AlternateContent`），便于用户与外部工具对照。

### D2 共享预设几何契约（P1）

现状：`src/lib/pptxPresetGeometries.json`（148 令牌，小写唯一）与 `src/lib/pptxGeom.ts`（`SUPPORTED_PRESETS` / `isSupportedPresetGeometry` / `presetGeometrySvgPath`，归一化 0..1 坐标，≤2 位小数，无 NaN）已存在，但后端诊断与前端渲染都未消费它：后端集合外即 `unsupported-geometry`，前端只认 8 种 clip。

决策：

- **单一真相源**：`pptxPresetGeometries.json` 是唯一受支持列表。后端 `include_str!` + `OnceLock<HashSet<&'static str>>`（小写）用于诊断判定；前端 `pptxGeom.ts` 用于渲染。两处**都从同一 JSON 派生**，禁止任一侧硬编码第二份列表。
- **匹配大小写不敏感**：OOXML 原生令牌为驼峰（`roundRect` / `snip2DiagRect` / `flowChartDocument`），列表存小写；后端与前端统一 `to_ascii_lowercase` 后比对（`isSupportedPresetGeometry` 已如此）。
- **渲染**：命中 → `presetGeometrySvgPath(token, w, h)` 生成 `d`（内部把归一化 0..1 路径分数缩放到 w/h），形状以 SVG `<path>` 渲染，`<svg viewBox="0 0 w h">`（EMU 坐标系，`preserveAspectRatio="xMidYMid meet"`），填充 / 描边 / 阴影沿用既有 `fill` / `stroke` / `shadow`；未命中 → 回退 rect 渲染并记 `unsupported-geometry` 诊断（`tag = a:prstGeom`，`detail` 含原始令牌）。
- **高频覆盖**：台账前 40 令牌（rect / roundRect / ellipse / straightConnector1 / line / bentConnector3 / chevron / triangle / snip2DiagRect / flowChartDocument / flowChartProcess / parallelogram / rightArrow / bentConnector2 / downArrow / homePlate / flowChartTerminator / flowChartDecision / hexagon / snip1Rect / flowChartConnector / wedgeRectCallout / flowChartInputOutput / leftBrace / round2DiagRect / arc / can / horizontalScroll / halfFrame / rtTriangle / upArrow / notchedRightArrow / round2SameRect / flowChartMagneticDrum / diamond / bentConnector4 / flowChartAlternateProcess / leftRightArrow / trapezoid / teardrop）全部在 148 列表内，接线后即走 SVG。
- **custGeom 不变**：`a:custGeom` 仍走既有 `customPath` 渲染（本地 path 坐标系），不与 prstGeom 冲突；`a:custGeom` 存在时优先 custom path。

### D3 图表 / SmartArt / OLE 基础解析与 OLE 外部打开（P2）

改前现状：后端只解析 table / shape / image / line；图表 / SmartArt / OLE 均落占位，前端 `ShapeNode` 对 `kind === "chart" | "diagram" | "ole"` 无数据渲染分支。

本 change 实现：后端 `parse_chart_xml` 从真实嵌套 OOXML 缓存解析 `barChart` / `bar3DChart` / `lineChart` / `line3DChart` / `pieChart` / `pie3DChart` / `doughnutChart`——`c:ser/c:cat` 与 `c:ser/c:val` 经 `c:strRef/c:numRef` 取 `c:strCache/c:numCache`（`c:pt/c:v`）的类别与值，标题走富文本 `c:title/c:tx/c:rich/a:p/a:r/a:t`；不支持族返回 Err（渲染层转诊断）。`parse_diagram_xml` 提取 `dgm:pt` 下 `dgm:t` 文本为 `nodes`；`PptxOle` 登记 `name` / `progId` / `embedEntry`；`resolve_pptx_embedding`（`extract_pptx_entry` + `ppt/embeddings/` 前缀校验 + 128MB 上限 + 符号链接拒绝，零执行）注册进 `lib.rs` 的 `invoke_handler` 与 `permissions/app-commands.toml`。

决策：

- **图表**：前端 `ShapeNode` 增 `kind === "chart"` 分支，读 `shape.chart`（`kind` / `title` / `categories` / `series` / `stacked` / `barDir`）渲染轻量图形——bar（竖 / 横）/ line / pie 三类，坐标轴与图例从简（不做像素还原）；系列色用 `series.color`（缺失回退主题色）。后端不支持族（area / scatter / radar / bubble / stock / surface / ofPie）返回 Err → 渲染层记 `chart` 诊断（`tag = c:chart`，`detail` 含族名），前端落占位卡。
- **SmartArt**：前端增 `kind === "diagram"` 分支，把 `shape.diagram.nodes` 的 `text` 按顺序渲染为结构化文本列表（标题加粗可选，不做布局几何）；节点为空时记 `smartart` 诊断。
- **OLE 外部打开**：前端增 `kind === "ole"` 卡片，显示 `ole.name` / `ole.progId`；点击调 `resolve_pptx_embedding(path, embedEntry)` 取本地缓存路径，再调既有 `open_file_external(path)` 交系统默认应用打开。**零执行边界**：应用内从不加载 / 执行嵌入对象，只提取字节；`embedEntry` 缺失或提取失败时卡片显示原因（如「嵌入对象缺失」），不静默。
- **命令注册**：`resolve_pptx_embedding` 注册进 `lib.rs` 的 `invoke_handler`（与 `resolve_pptx_media` / `resolve_pptx_image` 并列）与 `permissions/app-commands.toml`。
- **3D / WordArt**：仍占位（`unsupported-effect` 或既有占位），不解析。

### D4 非演示模式键盘翻页

现状：`PresentationOverlay` 已有窗口级 keydown（capture）：ArrowRight / PageDown / Space / Enter 前进，ArrowLeft / PageUp 后退，Home / End 跳首尾，Escape 关闭；前进 / 后退用 `% total` **循环**。非演示模式（普通阅读）没有任何键盘翻页。

决策：

- **本地上下文键**：在 `PptxViewer` 主体（非 `PresentationOverlay`）加一个 window keydown 监听，**仅非演示态**生效；键位 ArrowRight / PageDown 下一页，ArrowLeft / PageUp 上一页，Home / End 第一页 / 最后一页。**不加 Space / Enter**（避免与页面其他交互冲突，且非演示态焦点常在文档区）。
- **夹紧不循环**：`next = clamp(safeIndex + 1, 0, total - 1)`，`prev = clamp(safeIndex - 1, 0, total - 1)`；两端停住，不回到另一端（与演示覆盖层的循环语义明确区分）。
- **忽略条件**（命中任一即不处理、不 `preventDefault`）：焦点在 `input` / `textarea` / `[contenteditable]` / `.cm-content`（CM6）；`e.ctrlKey || e.metaKey || e.altKey` 为真；当前活动页签不是本 pptx（`useStore` 的 `activeTabId` 对应 `tab.path !== filePath`）。
- **不改数据面**：键位为本地上下文常量，**不注册进 keybindings 数据面**，不新增配置项（见 `## 数据面`）。
- **演示覆盖层不变**：`PresentationOverlay` 的 capture 监听与循环语义保持原样；两条监听通过「仅非演示态」与「仅演示态」互斥，不叠加。

### D5 P3 高保真包排除与无关问题

- **P3 排除**：LibreOffice / Poppler 可选高保真转换包按策略 §8.4 另立 change / ADR（用户显式安装、sha256 校验、按需下载，不随基线分发），本 change 不做；本 change 的图表 / SmartArt / OLE 基础解析不依赖任何外部程序。
- **zip 条目 >2000**：`MAX_ZIP_ENTRIES` 上限是独立限制问题（台账里 1 份样本被拒），不在本 change；本 change 不改动该常量。
- **`*#3012*`**：结构化 pptx 标题 / 块问题仍开，不在本 change。

## 数据面

> 本 change **不引入新的可配置面**：键盘翻页为本地上下文键（仅非演示态、仅当前活动 pptx 页签生效），不注册进全局 `keybindings` 数据面；不新增配置字段、不新增数据面文件、不改主题 / 图标 / 菜单 / 轮盘。脚本 `cw-data-surface.sh new` 因 design / proposal / tasks 正文出现「快捷键」等关键词而命中信号，故按契约补六栏表；表中「存储 / 回滚」为「无写入」，真实改动落在规格 / 校验 / 桥接 / 消费四行。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D4,D5 | — | 诊断分型 / 共享几何列表 / 图表子集 / OLE 外部打开 / 非演示翻页写入 `openspec/specs/reading/spec.md`；零执行边界引 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §3 PPTX 行 |
| 存储 | 无（只读，不落盘） | 无（不写用户数据、不改配置） | 不新增配置字段、不新增数据面文件；键盘键位为本地常量，不落盘 |
| 校验 | `src-tauri/src/pptx_viewer.rs` | `PptxDiagnostic` | kind 限定稳定 token 集；`(kind, shapeId, shapeName, tag, detail)` 去重；`shapeName` / `tag` 内联；未知 token 归 `unknown-element` |
| 桥接 | `src/components/Content/PptxViewer.tsx` | `PptxViewer` | 非演示态本地 keydown 仅在本 pptx 活动页签生效；输入态 / 修饰键忽略；两端夹紧不循环 |
| 消费 | `src/lib/pptxGeom.ts`、`src/components/Content/PptxViewer.tsx` | `presetGeometrySvgPath` / `ShapeNode` | 命中 148 令牌渲染 SVG path；未命中回退 rect + `unsupported-geometry`；图表 / SmartArt / OLE 分支读后端字段 |
| 回滚 | 无（只读） | 缺省即「无此功能」 | 不写文件、不写配置；不存在需要回滚的写入，移除接线即缺省 |

> 若实现中确需把键位做成用户可配置（当前设计明确不做），则按 `docs/agents/data-surface.md` 补真实落点并跑 `cw-data-surface.sh new|tickets|diff`；届时本节结论作废。

## Risks / Trade-offs

- **SVG path 视觉偏差**：148 令牌中部分（curved arrows / braces / callout 变体）的路径为近似，与 PowerPoint 原生渲染可能有差；接受「L2 子集不承诺像素级一致」，但**必须与共享列表一致**（未命中不得静默回退）。
- **图表子集样本不足**：真实样本仅 bar 1 / pie 1，无 line / 3D 变体；须以合成夹具（含 3D 变体与不支持族）补足单测与 e2e，不能只凭真实样本验收。
- **OLE 打开的平台差异**：`open_file_external` 在 macOS 走 `open`、Windows `explorer`、Linux `xdg-open`；系统默认应用行为不在本仓控制内，验收只保证「提取成功 + 调起外部应用 + 失败给原因」。
- **键盘冲突**：非演示态 window keydown 若不加忽略条件，会与 CM6 / 输入框 / 全局快捷键打架；忽略条件须单测覆盖（input / textarea / contenteditable / CM6 / 修饰键 / 非活动页签）。
- **诊断刷屏**：同页多形状同一 kind 去重后仍可能条数多；列表需可折叠 / 分页，避免长文档诊断淹没界面。
- **WKWebView 未测**：键位与 SVG 渲染在 Chromium headless 验证，WKWebView 行为需 `npm run tauri dev` 真机确认；e2e 仅防退化守卫，不作为真机验收证据。

## 验证策略

- **单测（TS）**：`pptxGeom.test.ts` 扩展（命中 / 未命中 / 大小写 / 无 NaN）；`PptxViewer.test.tsx` 增诊断列表字段、图表 / SmartArt / OLE 渲染、非演示键位（含忽略条件与夹紧）。
- **单测（Rust）**：`pptx_viewer.rs` / `pptx_render.rs` 增诊断 kind 与去重、图表 bar / line / pie（含 3D 与不支持族）、SmartArt 文本、OLE `embedEntry` 与 `resolve_pptx_embedding` 提取 / 拒绝路径。
- **静态检查**：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- **e2e**：`e2e/tauri` 增非演示翻页（键位 + 夹紧 + 输入态忽略）与诊断定位用例；真实样本抽检走 `npm run tauri dev`。
- **台账**：`sample-ledger.md` 由 `scripts/pptx-sample-ledger.py` 生成，复现命令写入文件头。
- **机检**：`./scripts/cw-conformance.sh generate|lock|verify pptx-element-coverage`；`./scripts/cw-data-surface.sh new pptx-element-coverage`；`npm run docs:check`。
- **真机**：`npm run tauri dev` 手点关键路径（诊断定位 / 图表 / OLE 外部打开 / 非演示翻页），标注「需真机确认」。

## 决策台账（append-only）

| 日期 | 决策 | 依据 |
|---|---|---|
| 2026-12-23 | D2 单一真相源：148 令牌 JSON 前后端共用，禁止第二份硬编码列表 | 用户要求「从真实样本出发」；台账 69/69 命中，列表已足够 |
| 2026-12-23 | D3 OLE 只提取 + 外部打开，应用内零执行 | 策略 §4 零执行铁律；`resolve_pptx_embedding` 已实现零执行提取 |
| 2026-12-23 | D4 非演示翻页两端夹紧、演示覆盖层保持循环 | 用户明确要求「非演示夹紧」；演示语义不变避免回归 |
| 2026-12-23 | D5 P3 高保真包排除 | 策略 §8.4：另立 change / ADR |
| 2026-12-24 | D3 图表改用真实嵌套缓存（`c:cat/c:val` → `c:strRef/c:numRef` → `c:strCache/c:numCache`）与富文本标题 `c:title/c:tx/c:rich/a:p/a:r/a:t` | 实测：真实样本 chart XML 值在嵌套 cache，旧 `c:ser/c:cat` 直取取不到 |
| 2026-12-24 | D4 非演示 keydown 忽略条件细化为非演示态 contenteditable（避免裁剪态点击拦截） | 实测：`[contenteditable='true']` 曾致裁剪态点击拦截至死（见 `docs/agents/incident-crop-jump-1678.md`） |
