# requirements.md — pptx-element-coverage

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。四要素映射，供 OpenSpec proposal 输入；对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §3 PPTX L2 子集与 §8.4 可选高保真包，并承接 `docs/requirements/format-fidelity-b/requirements.md` 的「明确不做：图表 / SmartArt / OLE / 3D / 艺术字数据解析」在本 change 的**有限回补**（仅基础子集，非完整解析）。

## What（做什么）

1. **P0 诊断分型 + 真实样本台账**：把 PPTX 渲染级诊断从「聚合占位」升级为**可定位分型**——`PptxDiagnostic` 增加可选 `shapeName` / `tag`，细化 kind（chart / smartart / ole / alternate-content / unknown-element / unsupported-geometry / unsupported-effect / media / missing-media / xml-error / slide-missing），去重；UI 列表显示「页码 / 形状名 / 原始 XML 标记」并可定位到页与形状。同步产出真实样本台账（`sample-ledger.md` + `scripts/pptx-sample-ledger.py`），以本机 60 份真实 pptx 的实测数据支撑 P1 覆盖决策。
2. **P1 高频预设几何 SVG 覆盖**：后端与前端共用单一受支持预设列表（`src/lib/pptxPresetGeometries.json`，148 令牌；后端 `include_str!` + `OnceLock` 集合，前端 `pptxGeom.ts`），命中即渲染 SVG path（归一化坐标，调用方按 viewBox 缩放）；未命中仍回退 rect 并记 `unsupported-geometry` 诊断。台账实测 69 种真实令牌全部被 148 令牌列表覆盖，本项把「列表里有」变成「渲染真的走 SVG path」。
3. **P2 图表 / SmartArt / OLE 基础解析 + OLE 外部打开**：图表从真实嵌套 OOXML 缓存（`c:cat/c:val` → `c:strRef/c:numRef` → `c:strCache/c:numCache`）解析类别与值，富文本标题走 `c:title/c:tx/c:rich/a:p/a:r/a:t`，支持 bar / line / pie 子集（含 3D 变体），不支持的图表族记诊断占位；SmartArt 提取 `dgm:pt` / `dgm:t` 结构化文本（不做布局几何）；OLE 提取 `ppt/embeddings/...` 元数据，经新命令 `resolve_pptx_embedding` + 既有 `open_file_external` 用系统默认应用打开（**零执行边界**：应用内从不执行嵌入对象）。3D / WordArt 仍为占位。
4. **非演示模式键盘翻页**：非演示（普通阅读）模式下，窗口级 keydown 支持 ArrowRight / PageDown 下一页，ArrowLeft / PageUp 上一页，Home / End 第一页 / 最后一页；两端**夹紧不循环**。焦点在 input / textarea / contenteditable / CM6，或按下修饰键（Ctrl / Meta / Alt），或非当前活动 pptx 页签时**忽略**。演示覆盖层行为不变（仍循环）。

## Why（为什么）

用户要求把 PPTX 查看器从「能打开」推进到「元素可诊断、高频几何真渲染、常见图表可读」，并给出真实样本证据：本机 60 份 pptx 中 59 份可读，出现 69 种 prstGeom 令牌（含 triangle / hexagon / parallelogram / flowChart* / arc / callout / round2SameRect / snip1Rect / halfFrame / braces / curved arrows 等），而早前审计（37 份口径）已指出 27/37 含「未知预设几何令牌」——根因是**渲染层没有共用支持列表、未命中即静默回退 rect**，且诊断不带形状名与原始标记，用户无法判断缺什么。图表 / SmartArt / OLE 目前只有占位卡，没有数据；OLE 更无法查看内容。同时非演示模式缺少键盘翻页，逐页阅读只能靠滚动或进演示。

策略 §3 把 PPTX 定为 L2 子集（图表 / SmartArt / 动画 / 音视频 / 复杂 3D / 艺术字用占位卡 + 诊断），§8.4 把 LibreOffice / Poppler 高保真包列为**可选扩展包，另立 change / ADR**。本 change 在 L2 子集内做**基础解析**，不越界到高保真包。

## Scope（范围）

- **后端**：`src-tauri/src/pptx_viewer.rs`（`PptxDiagnostic` 增 `shapeName` / `tag`、kind 细化与去重；图表 `c:cache` 解析；SmartArt `dgm:pt` 文本提取；OLE `ppt/embeddings` 元数据；新命令 `resolve_pptx_embedding`）、`src-tauri/src/pptx_render.rs`（几何 / 图表 / 图形框解析接线）、`src-tauri/src/lib.rs`（注册新命令）。
- **前端**：`src/components/Content/PptxViewer.tsx`（诊断列表显示页 / 形状 / 标记 + 定位；图表 / SmartArt / OLE 渲染；非演示键盘翻页）、`src/lib/pptxGeom.ts`（消费共享列表渲染 SVG path）、`src/lib/pptxRenderTree.ts`（如接线需要）。
- **共享契约**：`src/lib/pptxPresetGeometries.json`（148 令牌，已存在；本 change 接线消费，不新增令牌）。
- **制品**：`openspec/changes/pptx-element-coverage/**`、`docs/requirements/pptx-element-coverage/requirements.md`、`scripts/pptx-sample-ledger.py`。
- **规格**：`reading` delta（ADDED 两条 requirement）；合并后 sync 主规格。
- **数据面**：无（仅本地上下文快捷键，不注册进 keybindings 数据面；见 design `## 数据面`）。

## Non-goals（明确不做）

- **P3 高保真包不在范围内**：LibreOffice / Poppler 组合的可选高保真转换包按策略 §8.4 另立 change / ADR，本 change 不做。
- 不做图表完整族（area / scatter / radar / bubble / stock / surface / treemap / sunburst / histogram / boxWhisker / waterfall / funnel / map 等）；不做图表布局 / 坐标轴 / 图例像素还原。
- 不做 SmartArt 布局几何（节点位置 / 连线 / 版式），仅结构化文本。
- 不解析 OLE 对象内部数据，不应用内执行嵌入对象（只外部打开）；不解析 3D（`a:extrusion` / `bevel` / `lightRig` 等）与 WordArt（`a:effectLst` 艺术字效果）数据，仍为占位。
- 不做动画 / 音视频增强（沿用既有路径）；不做编辑 / 回写 pptx。
- 不改动 zip 条目数 >2000 的拒绝上限（独立限制问题，不在本 change）。
- 不处理 `*#3012*` 结构化 pptx 标题 / 块问题（仍开，不在本 change）。
- 不新增配置字段 / 图标 / 菜单 / 主题 / 轮盘；不改 `openspec/specs/` 主规格（只写本 change delta）。

## 需求输入包（五要点）

- **来源**：用户直接请求（本会话，2026-12-23）；策略 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §3 PPTX 行、§8.4；`docs/requirements/format-fidelity-b/requirements.md` Non-goals；真实样本实测 `openspec/changes/pptx-element-coverage/sample-ledger.md`（2026-12-23 扫描 `~/Downloads`）。
- **空白显式**：`open-question: 样本内图表极少（bar 1 / pie 1，无 line / 3D 变体）`——P2 图表子集须以合成夹具补足验证，不能只凭真实样本；`open-question: SmartArt 布局几何明确不做`——仅文本，布局差异不做承诺；`open-question: OLE 对象类型多样（xlsx / docx / 二进制）`——只保证「提取 + 外部打开 + 缺失给出原因」，不保证对象内容在应用内可读。
- **一手证据**：`scripts/pptx-sample-ledger.py` 实测输出（60 份 / 59 可读 / 1 条目超限 / 69 令牌全命中 148 列表 / custGeom 39 / AlternateContent 30 / oleObj 5 / table 33 / diagram 9 / chart 2 / ole 5）；既有代码契约 `src-tauri/src/pptx_viewer.rs` 的 `PptxDiagnostic`（改前只有 `kind` / `shape_id` / `detail`，本 change 补 `shapeName` / `tag`）、`src/lib/pptxGeom.ts` + `src/lib/pptxPresetGeometries.json`（148 令牌，已存在但渲染层未接线）。
- **冲突**：`format-fidelity-b` Non-goals 写「图表 / SmartArt / OLE 数据解析不做」，本 change 回补**基础子集**——以用户直接请求为准，但严格限定在「bar/line/pie + SmartArt 文本 + OLE 外部打开」，不越界到完整解析；`format-fidelity-b` 的「3D / 艺术字不做」维持不变。
- **验收锚点**：`openspec/changes/pptx-element-coverage/anchors.md`（R-1..R-4）；`conformance.json` / `conformance.lock` 由 `./scripts/cw-conformance.sh generate|lock|verify` 生成。
