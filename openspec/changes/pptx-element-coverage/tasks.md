# 任务 — pptx-element-coverage

> 1 任务 = 1 票；本 change 由用户直接请求（本地流程，无 GitHub 票）。
> 验收锚点：`openspec/changes/pptx-element-coverage/anchors.md`（R-1..R-4）。
> 依赖：任务 1（P0 诊断 + 台账）与任务 2（P1 几何）可并行；任务 3（P2 图表 / SmartArt / OLE）依赖任务 1 的诊断分型（复用 kind / tag / 去重）；任务 4（键盘翻页）独立，可在任意序位。
> 无数据面（见 design.md `## 数据面`）：仅本地上下文快捷键，不注册进 keybindings 数据面。

## 1. P0 诊断分型 + 样本台账

**数据面**: 无

- [x] 1.1 后端 `PptxDiagnostic` 内联 `shapeName` / `tag`，kind 限定稳定 token 集（chart / smartart / ole / table / alternate-content / unknown-element / unsupported-geometry / unsupported-effect / media / missing-media / xml-error / slide-missing），`(kind, shapeId, shapeName, tag, detail)` 去重；未知 token 归 `unknown-element`
- [x] 1.2 前端诊断列表显示「页码 · 形状名 · 原始标记 · 说明」，点击定位到页与形状；占位卡显示形状名与标记
- [x] 1.3 `scripts/pptx-sample-ledger.py`（标准库、只读、聚合、无文件名）落档；`sample-ledger.md` 由其实扫生成（60 份 / 59 可读 / 1 条目超限 / 69 令牌 / custGeom 39 / AlternateContent 30 / oleObj 5 / table 33 / diagram 9 / chart 2 / ole 5）
- [x] 1.4 AC：真实样本台账数字与脚本输出一致；诊断列表字段与定位有单测与 e2e

## 2. P1 高频预设几何 SVG 覆盖

**数据面**: 无

- [x] 2.1 后端 `include_str!` + `OnceLock` 集合消费 `src/lib/pptxPresetGeometries.json`（小写、大小写不敏感），集合外记 `unsupported-geometry`（`tag = a:prstGeom`，`detail` 含原始令牌）
- [x] 2.2 前端 `pptxGeom.ts` 接线 `ShapeNode`：命中 `presetGeometrySvgPath` 渲染 SVG path（归一化坐标），未命中回退 rect；`a:custGeom` 优先 custom path 不变
- [x] 2.3 AC：台账前 40 高频令牌（rect / roundRect / ellipse / straightConnector1 / line / bentConnector3 / chevron / triangle / snip2DiagRect / flowChart* / callout / brace / arc 等）全部走 SVG；69/69 命中 148 列表，无未覆盖令牌

## 3. P2 图表 / SmartArt / OLE 基础解析与 OLE 外部打开

**数据面**: 无

- [x] 3.1 前端 `kind === "chart"` 分支：读 `shape.chart`（kind / title / categories / series / stacked / barDir）渲染 bar / line / pie；不支持族落占位 + `chart` 诊断（后端已返回 Err 转诊断）
- [x] 3.2 前端 `kind === "diagram"` 分支：渲染 `shape.diagram.nodes` 结构化文本；空节点记 `smartart` 诊断
- [x] 3.3 OLE：`resolve_pptx_embedding` 注册进 `lib.rs` + `permissions/app-commands.toml`；前端卡片调 `resolve_pptx_embedding` + `open_file_external` 外部打开；缺嵌入 / 提取失败显示原因；零执行边界（应用内不加载对象）
- [x] 3.4 AC：合成夹具覆盖 bar / line / pie + 3D 变体与不支持族；SmartArt 文本；OLE 提取成功 / 缺失两态；3D / WordArt 仍占位

## 4. 非演示模式快捷键翻页

**数据面**: 无

- [x] 4.1 `PptxViewer` 主体加 window keydown（仅非演示态）：ArrowRight / PageDown 下一页，ArrowLeft / PageUp 上一页，Home / End 第一页 / 最后一页；两端夹紧不循环
- [x] 4.2 忽略条件：焦点在 input / textarea / `[contenteditable]` / CM6，或 Ctrl / Meta / Alt 按下，或当前活动页签非本 pptx；命中则不翻页、不 `preventDefault`
- [x] 4.3 演示覆盖层监听与循环语义不变；两条监听按「仅非演示态 / 仅演示态」互斥
- [x] 4.4 AC：单测覆盖翻页 / 夹紧 / 全部忽略条件；e2e 真实键位驱动；真机 `npm run tauri dev` 手点确认（标注「需真机确认」）

## 验证记录

- Rust 单测：`cargo test --manifest-path src-tauri/Cargo.toml` 59 passed。
- 前端单测：`npx vitest run src/__tests__/components/PptxViewer.test.tsx src/__tests__/lib/pptxGeom.test.ts` 53 passed。
- 静态检查：`npx tsc --noEmit`、`npx eslint src/` 均通过。
- 定向 e2e：`e2e/tauri` 相关用例 2/2 通过。
- 全量 `e2e/tauri` 文件中另有 4 例失败，与本 change 无关：基线提交 `2b6e17f5` 上同样失败（pre-existing baseline failures）。
- 说明：因存在上述 pre-existing 基线失败，未宣称 `bash scripts/verify.sh` 全绿。
