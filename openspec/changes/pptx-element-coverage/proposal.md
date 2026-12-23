# Why

PPTX 查看器已能打开真实样本（本机 60 份 pptx，59 份可读），但元素层停在「能显示」：69 种真实预设几何令牌里，渲染层没有共用支持列表，未命中即**静默回退 rect**，诊断也不带形状名与原始 XML 标记——用户看不到「哪一页、哪个形状、缺什么」。图表 / SmartArt / OLE 只有占位卡，没有数据，OLE 更无法查看内容。非演示模式也没有键盘翻页，逐页阅读只能滚动或进演示。

真实样本台账（`sample-ledger.md`，2026-12-23 实扫 `~/Downloads`）：60 份样本、59 可读、1 份因 zip 条目 >2000 被拒；出现 69 种 `a:prstGeom/@prst` 令牌，**全部被共享列表 `src/lib/pptxPresetGeometries.json`（148 令牌）覆盖**；含 `a:custGeom` 39 份、`mc:AlternateContent` 30 份（均在 `p:spTree` 内）、`p:oleObj` 5 份；graphicData 中 table 33 份 / diagram 9 份 / chart 2 份 / ole 5 份。策略 §3 把 PPTX 定为 L2 子集，§8.4 把 LibreOffice / Poppler 高保真包列为可选扩展。

# What Changes

- **P0 诊断分型 + 样本台账**：`PptxDiagnostic` 增可选 `shapeName` / `tag`，细化 kind（chart / smartart / ole / alternate-content / unknown-element / unsupported-geometry / unsupported-effect / media / missing-media / xml-error / slide-missing），去重；前端诊断列表显示「页 / 形状 / 原始标记」并可定位到页与形状。新增 `scripts/pptx-sample-ledger.py`（标准库、只读、聚合）与 `sample-ledger.md`。
- **P1 高频预设几何 SVG 覆盖**：后端（`include_str!` + `OnceLock` 集合）与前端（`pptxGeom.ts`）共用 `pptxPresetGeometries.json`；命中令牌即渲染 SVG path（归一化坐标），未命中回退 rect + `unsupported-geometry` 诊断。高频令牌（rect / roundRect / ellipse / straightConnector1 / line / bentConnector3 / chevron / triangle / flowchart* / callout / brace / arc 等）全部走 SVG。
- **P2 图表 / SmartArt / OLE 基础解析 + OLE 外部打开**：图表从真实嵌套 OOXML 缓存（`c:cat/c:val` → `c:strRef/c:numRef` → `c:strCache/c:numCache`）取类别与值，富文本标题走 `c:title/c:tx/c:rich/a:p/a:r/a:t`，支持 bar / line / pie（含 3D 变体），不支持族记诊断占位；SmartArt 提取 `dgm:pt` / `dgm:t` 结构化文本（无布局几何）；OLE 取 `ppt/embeddings/...` 元数据，经新命令 `resolve_pptx_embedding` + 既有 `open_file_external` 用系统默认应用打开（零执行边界）。3D / WordArt 仍占位。
- **非演示模式键盘翻页**：ArrowRight / PageDown 下一页，ArrowLeft / PageUp 上一页，Home / End 第一页 / 最后一页；两端夹紧不循环。焦点在 input / textarea / contenteditable / CM6 或按修饰键时忽略；仅当前活动 pptx 页签生效；演示覆盖层仍循环不变。
- **P3 不做**：LibreOffice / Poppler 高保真转换包按策略 §8.4 另立 change / ADR，不在本 change。

# Capabilities

## Modified Capabilities

- `reading`：ADDED「pptx 不支持元素分型诊断与基础元素覆盖」「pptx 非演示模式键盘翻页」两条 requirement（见 `specs/reading/spec.md`）。

# Impact

- 后端：`src-tauri/src/pptx_viewer.rs`（诊断字段与 kind、图表 / SmartArt / OLE 解析、`resolve_pptx_embedding`）、`src-tauri/src/pptx_render.rs`（几何 / 图形框接线）、`src-tauri/src/lib.rs`（注册命令）。
- 前端：`src/components/Content/PptxViewer.tsx`（诊断列表与定位、图表 / SmartArt / OLE 渲染、非演示键盘翻页）、`src/lib/pptxGeom.ts`（SVG path 渲染）。
- 制品：`openspec/changes/pptx-element-coverage/**`、`docs/requirements/pptx-element-coverage/requirements.md`、`scripts/pptx-sample-ledger.py`。
- 测试：`src/__tests__/**`（诊断分型 / 图表 / SmartArt / OLE / 几何 / 键盘）、`cargo test`（后端解析）、`e2e/tauri`（真实 UI 翻页与诊断定位）。
- 不影响：pptx 之外的格式查看器；演示覆盖层翻页语义；zip 条目上限；`openspec/specs/` 主规格（只写 delta）。
- 数据面：无新增可配置面；键盘翻页为**本地上下文快捷键**，不注册进 keybindings 数据面（见 design `## 数据面`）。
