## ADDED Requirements

### Requirement: pptx 不支持元素分型诊断与基础元素覆盖

PPTX 查看器 SHALL 把渲染级不支持项输出为**可定位分型诊断**，并覆盖高频预设几何与图表 / SmartArt / OLE 基础子集。

诊断 `PptxDiagnostic` SHALL 内联关联形状名（`shapeName`，来自 `p:cNvPr/@name`）与触发诊断的原始 XML 标记（`tag`，如 `a:prstGeom` / `c:chart` / `p:oleObj` / `mc:AlternateContent`），`kind` SHALL 限定为稳定 token 集（`chart` / `smartart` / `ole` / `table` / `alternate-content` / `unknown-element` / `unsupported-geometry` / `unsupported-effect` / `media` / `missing-media` / `xml-error` / `slide-missing`），同一 `(kind, shapeId, shapeName, tag, detail)` SHALL 去重；前端诊断列表 SHALL 显示页码、形状名与原始标记，并 SHALL 支持点击定位到对应页与形状。

预设几何 SHALL 由后端与前端共用的单一受支持列表（`src/lib/pptxPresetGeometries.json`，148 令牌）判定，大小写不敏感；命中令牌 SHALL 渲染为 SVG path（归一化坐标），未命中令牌 SHALL 回退矩形渲染并产出 `unsupported-geometry` 诊断（`tag = a:prstGeom`）。真实样本台账（`sample-ledger.md`，2026-12-23 实扫 60 份）观察到 69 种 prstGeom 令牌 SHALL 全部被该列表覆盖。

图表 SHALL 从 `c:cache` 解析类别与值，支持 bar / line / pie（含 3D 变体）；不支持的图表族 SHALL 产出 `chart` 诊断并原位占位。SmartArt SHALL 提取 `dgm:pt` / `dgm:t` 结构化文本渲染（不做布局几何）。OLE SHALL 经 `resolve_pptx_embedding` 提取 `ppt/embeddings/...` 并调 `open_file_external` 交系统默认应用打开（应用内零执行）；缺失嵌入 SHALL 显示原因。`mc:AlternateContent` SHALL 解析 Fallback 分支并产出 `alternate-content` 诊断。3D 与 WordArt SHALL 保持占位。

#### Scenario: 诊断携带原始标记与形状名并可定位

- **WHEN** 打开一份含未支持图表族与未命中预设几何的 pptx
- **THEN** 诊断列表每条显示「页码 · 形状名 · 原始 XML 标记 · 说明」，点击后跳到该页并定位到该形状

#### Scenario: 命中预设几何渲染 SVG path

- **WHEN** 形状 `a:prstGeom/@prst` 为共享列表内令牌（如 `roundRect` / `snip2DiagRect` / `flowChartDocument`）
- **THEN** 该形状以 SVG path 渲染（非回退矩形），大小写不敏感匹配

#### Scenario: 未命中预设几何回退并诊断

- **WHEN** 形状 `a:prstGeom/@prst` 不在共享列表内
- **THEN** 回退矩形渲染，并产出 `unsupported-geometry` 诊断（`tag = a:prstGeom`，`detail` 含原始令牌）

#### Scenario: 图表 bar / line / pie 渲染

- **WHEN** 图形框 `a:graphicData/@uri` 为 chart 且图表族为 bar / line / pie（含 3D 变体）
- **THEN** 从 `c:cache` 读取类别与各系列值渲染，系列色沿用 `c:ser/c:spPr` 或主题色

#### Scenario: 不支持图表族占位与诊断

- **WHEN** 图表族为 area / scatter / radar / bubble / stock / surface / ofPie 等未支持族
- **THEN** 原位占位卡并产出 `chart` 诊断（`tag = c:chart`，`detail` 含族名）

#### Scenario: SmartArt 结构化文本渲染

- **WHEN** 图形框为 diagram（`dgm:relIds` → `ppt/diagrams/*.xml`）
- **THEN** 按 `dgm:pt` 顺序渲染 `dgm:t` 文本列表；节点为空时产出 `smartart` 诊断

#### Scenario: OLE 外部打开

- **WHEN** 点击 `p:oleObj` 卡片且 `embedEntry` 指向存在的 `ppt/embeddings/...`
- **THEN** 调 `resolve_pptx_embedding` 提取后经 `open_file_external` 交系统默认应用打开；应用内不加载 / 执行对象

#### Scenario: OLE 缺嵌入显示原因

- **WHEN** `p:oleObj` 无 `embedEntry` 或提取失败
- **THEN** 卡片显示缺失 / 失败原因（不静默、不白屏）

#### Scenario: AlternateContent 回退解析

- **WHEN** `p:spTree` 内含 `mc:AlternateContent`
- **THEN** 解析 Fallback（缺失时 Choice）分支的形状并产出 `alternate-content` 诊断（`tag = mc:AlternateContent`）

#### Scenario: 3D 与 WordArt 保持占位

- **WHEN** 形状含 3D 挤出 / 斜面 / 光照或 WordArt 艺术字效果
- **THEN** 保持原位占位，不解析其数据

### Requirement: pptx 非演示模式键盘翻页

PPTX 非演示（普通阅读）模式 SHALL 支持键盘翻页：ArrowRight / PageDown 下一页，ArrowLeft / PageUp 上一页，Home / End 第一页 / 最后一页；在首页 / 末页 SHALL 夹紧（不循环）。焦点在 `input` / `textarea` / `[contenteditable]` / CM6 编辑区，或按下 Ctrl / Meta / Alt 修饰键，或当前活动页签不是本 pptx 时，SHALL 忽略按键（不翻页、不阻止默认行为）。演示覆盖层翻页行为 SHALL 保持不变（仍循环）。

#### Scenario: 非演示态下一页 / 上一页

- **WHEN** 非演示态按下 ArrowRight 或 PageDown
- **THEN** 跳到下一页；按下 ArrowLeft 或 PageUp 跳到上一页

#### Scenario: Home / End 跳首尾

- **WHEN** 非演示态按下 Home
- **THEN** 跳到第一页；按下 End 跳到最后一页

#### Scenario: 两端夹紧不循环

- **WHEN** 已在第一页按下 ArrowLeft / PageUp，或已在最后一页按下 ArrowRight / PageDown
- **THEN** 停在该页（不回到另一端）

#### Scenario: 输入态 / 修饰键 / 非活动页签忽略

- **WHEN** 焦点在 input / textarea / `[contenteditable]` / CM6，或 Ctrl / Meta / Alt 按下，或当前活动页签不是本 pptx
- **THEN** 不翻页、不 `preventDefault`（保留输入与全局快捷键行为）

#### Scenario: 演示覆盖层行为不变

- **WHEN** 进入演示覆盖层后按 ArrowRight / PageDown / ArrowLeft / PageUp
- **THEN** 保持既有循环翻页语义（末页前进回第一页、首页后退到末页）
