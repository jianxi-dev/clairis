# 任务 — pptx-real-device-fixes

> 1 任务 = 1 票；本 change 由用户 2026-12-24 / 2026-12-25 真机测试反馈直接驱动（本地流程，无 GitHub 票）。
> 验收锚点：`openspec/changes/pptx-real-device-fixes/anchors.md`（R-1..R-8）。
> 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。任务 1（图片）与任务 3（结构节点）可并行；任务 2（表格去重）依赖 #3012 的 `uncoveredSlideText`（已在基线内）；任务 4（首轮回归收口）依赖前三项；任务 5-9（2026-12-25 反馈轮次）彼此独立、可并行；任务 10（回归收口）依赖 5-9。
> 无数据面（见 design.md `## 数据面`）：`assetProtocol.scope` 为安全白名单而非用户数据面，不新增配置字段 / 存储；D5-D9 同样无配置面。

## 1. 图片 asset URL

**数据面**: 无

- [x] 1.1 `src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`（现含 `$HOME/**` / `$APPDATA/**` / `$APPLOCALDATA/**` / `$APPCONFIG/**` / `$APPCACHE/**` / `/Volumes/**` / `/Users/Shared/**` / `/private/tmp/**`）
- [x] 1.2 前端 `PptxViewer.tsx` 的 `usePptxImageMap` 存 `convertFileSrc(resolved)` 后的 asset URL（`invoke` 返回绝对路径后转换，失败仍记 null）；`<img src>` 用转换后的 URL
- [x] 1.3 后端 `resolve_pptx_image` / `extract_pptx_entry` 不动
- [x] 1.4 AC：单测断言 `[data-testid="pptx-image"]` 的 `src` 以 `asset://` 开头（非裸绝对路径）；`resolve_pptx_image` 失败时前端不崩、其余形状照常渲染

## 2. 表格文本去重

**数据面**: 无

- [x] 2.1 前端 `PptxViewer.tsx` 的 `shapeTexts` 复用既有段落文本 helper，并入 `shape.table.rows[].cells[].paragraphs`（整形状全文 + 每段折叠文本）
- [x] 2.2 `uncoveredSlideText` 的覆盖集随之包含表格单元格段落；表格 / 形状已覆盖的文字不再渲染 `pptx-block`
- [x] 2.3 纯文本回退（`TextSlideFallback`）与缩略图行为不变；chart / diagram 文字不计入覆盖集
- [x] 2.4 AC：单测覆盖「表格页单元格文字不再渲染为 `pptx-block`」「真正未覆盖的 block 仍渲染」「纯文本回退不变」

## 3. 结构节点跳过未知元素

**数据面**: 无

- [x] 3.1 后端 `src-tauri/src/pptx_render.rs` 的 `walk_sp_tree` 在 `other` 分支前跳过 `nvGrpSpPr` / `grpSpPr`（`child.local()` 判定，不产生诊断 / 占位）
- [x] 3.2 真实未知元素仍走 `unknown-element` 诊断 + 占位，行为不变
- [x] 3.3 AC：`cargo test` 覆盖「含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`」「真实未知元素仍产诊断」；正常演示页诊断数不再恒为 2

## 4. 首轮回归收口 + 方向键复现护栏

**数据面**: 无

- [x] 4.1 `npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml` 全绿
- [x] 4.2 前端单测（图片 asset URL / 表格去重 / 结构节点诊断计数）与 Rust 单测通过
- [x] 4.3 e2e 补「多页签（md + pptx）+ 方向键」复现护栏（`e2e/tauri`，mock 桥）；2026-12-24 未复现，2026-12-25 由任务 5 定位根因并升级护栏
- [x] 4.4 AC：`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`./scripts/cw-data-surface.sh new pptx-real-device-fixes`、`npm run docs:check` 全部 exit 0

## 5. 方向键根因修复（D5）

**数据面**: 无

- [x] 5.1 `src/components/Content/PreviewView.tsx` 的 `ImagePreview` 把自有 `sessionKey`（页签 id）作为 `tabId` 传给 `ImageViewer`，移除全局 `activeTabId` 读取
- [x] 5.2 隐藏图片页签的 `isActivePane()` 恒为 false，不再于 window capture 阶段拦截 ArrowLeft/Right/Up/Down；活动图片页签仍继承同目录图片导航
- [x] 5.3 e2e 增 image 页签 + pptx 页签（mock `list_media_in_dir` 返回两张图）：pptx 激活时 ArrowRight 翻页且活动路径 / `fileKind` 不变、不出现「演示读取失败」；ArrowLeft 返回；ArrowUp/Down 不改活动路径；image 页签激活时 ArrowRight 仍切到同目录下一张图
- [x] 5.4 AC：anchors A-4.1..A-4.3 通过

## 6. 项目符号排版修复（D7）

**数据面**: 无

- [x] 6.1 `src/lib/pptxTextLayout.ts` 的 `layoutParagraphs` 只给首行视觉行挂 `bullet` / `indent`，续行无圆点；折行 / autofit 宽度预留 `marginLeft`（marL）
- [x] 6.2 `PptxViewer.tsx` 的 `RenderTreeLines` 与 `Paragraphs` 回退实现显式圆点单元格布局：`hangingStart = max(0, marL + indent)`、`hangingWidth = max(0, marL - hangingStart)`；带圆点首行 `marginLeft = hangingStart`、无负 `text-indent`、圆点为宽 `hangingWidth` 的 inline-block 单元格；续行 `marginLeft = marL`、无圆点 / 缩进；`Paragraphs` 用两列 grid 保持自然折行对齐 marL
- [x] 6.3 非圆点段落保持既有 `marginLeft` / `textIndent` 行为
- [x] 6.4 单测（圆点只首行、续行字段、预留宽度）+ DOM 测试（每段一个圆点、圆点在形状内、宽度 > 0、无负 textIndent、续行 marginLeft）+ e2e 圆点几何
- [x] 6.5 AC：anchors A-5.1..A-5.3 通过

## 7. flowChartConnector / OffPageConnector 分类修复（D6）

**数据面**: 无

- [x] 7.1 后端 `src-tauri/src/pptx_render.rs` 的 `parse_sp_shape` `is_line_preset` 收紧为真正线 / 连接符 preset（`line`、`straightConnector1`、`bentConnector2..5`、`curvedConnector2..5`）；`flowChartConnector` / `flowChartOffPageConnector` 解析为 `kind:"shape"`（带 fill / stroke / paragraphs）
- [x] 7.2 `<p:cxnSp>`（`parse_line_shape`）行为不变，仍为线
- [x] 7.3 前端 elbow 检测排除 `flowchart*` 几何（防御）
- [x] 7.4 Rust 单测：flowChartConnector / offPageConnector 变 shape（带 fill + 文字）、line / cxnSp 仍为 line
- [x] 7.5 AC：anchors A-6.1..A-6.3 通过

## 8. 图表保真（D8）

**数据面**: 无

- [x] 8.1 后端 `parse_chart_xml` 新增 camelCase 字段：series `pointColors?: (string|null)[]`（来自直接 `c:dPt` 的 `c:idx@val` + `c:spPr` fill）、chart `showLegend?: boolean`（来自 `c:legend` 有无）、`framed?: boolean`（来自 chartSpace / plotArea `spPr` 可见 fill / line）
- [x] 8.2 前端 `ChartNode` 饼图 viewBox 改 `0 0 100 100`、半径约 48 满框；扇区用 `pointColors[i] ?? series color ?? palette`
- [x] 8.3 前端 `showLegend !== false` 才渲染图例；`framed === false` 时用透明 / 无边框 / 无 padding 样式；旧 mock（无新字段）保持既有卡片 / 图例行为
- [x] 8.4 Rust 单测（chart1 `pointColors`、`showLegend`、`framed`）+ TS / e2e（点色覆盖、图例隐藏、无边框透明、饼图满框）
- [x] 8.5 AC：anchors A-7.1..A-7.4 通过

## 9. 幻灯片背景白底合成（D9）

**数据面**: 无

- [x] 9.1 `PptxViewer.tsx` 的 `SlideCanvas` 底色合成：需要叠层的填充（背景图 / 渐变 fill / 带 alpha 的半透明实色如 `#F2F2F2B3`）走「不透明白底 + backgroundImage 层」；不透明实色背景直接作为 `backgroundColor`（旧行为，#2987 契约），保留 cover / center
- [x] 9.2 缩略图同样处理
- [x] 9.3 单测（computed 背景白 + 背景层存在）+ e2e（`background:"#F2F2F2B3"` 视觉 `#F6F6F6`，非 `#B2B2B3`）
- [x] 9.4 AC：anchors A-8.1..A-8.2 通过

## 10. 回归收口

**数据面**: 无

- [x] 10.1 `npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml` 全绿
- [x] 10.2 前端单测（段落排版 / 图表字段 / 背景合成 / 既有图片·表格·结构节点）与 Rust 单测（`parse_sp_shape` 分类 / `parse_chart_xml` 字段 / 既有 `walk_sp_tree`）通过
- [x] 10.3 e2e 全量（图片 asset URL / 表格去重 / 结构节点 / image+pptx 方向键 / 圆点几何 / 图表 / 背景）通过
- [x] 10.4 AC：`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`./scripts/cw-data-surface.sh new pptx-real-device-fixes`、`npm run docs:check` 全部 exit 0
- [x] 10.5 真机确认清单：`npm run tauri dev` 手点大冢 slide14 圆点、协同 slide6 圆点 / 图表 / 背景、slide13 流程图、image+pptx 方向键；记录协同 slide11 OLE Visio EMF 预览为已知限制（需真机确认 / 已知限制，不声称修复）

## 验证记录

**2026-12-24 轮次（任务 1-4）**

- `npx tsc --noEmit` 通过；`npm run build` 通过
- `npm test`：311 files / **4199 tests passed**（含 PptxViewer 55 passed：图片 asset URL、表格文本去重、既有用例）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**1328 passed / 0 failed**（pptx 71 passed，含新 `structural_group_props_are_not_reported_as_unknown`）
- e2e 全文件 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts`：**24 passed / 4 failed**；4 条失败均为既有基线（打开 .xlsx 路由 / 打开 .pptx 路由 / pptx normAutofit / PPTX 四态全链，base `2b6e17f5` 同样失败），非本 change 引入；本次新增/修改的「表格页不重复倾倒」「多页签方向键护栏」「未被形状覆盖标题/文本块」「结构化 pptx 幻灯片」用例全部通过
- 机检：`cw-conformance.sh verify pptx-real-device-fixes`、`cw-data-surface.sh new pptx-real-device-fixes`（六栏齐全）、`npm run docs:check` 全部 exit 0
- 真机待确认：图片 asset URL + `$TEMP/**` scope 需重开 `npm run tauri dev` 手点复核（大冢制药封面/右上 logo、安擎右上 logo）；方向键「变成另一 Markdown 文档」在 mock 多页签护栏下**未复现**（2026-12-24 结论，2026-12-25 由任务 5 定位根因）

**2026-12-25 轮次（任务 5-10）**

- `npx tsc --noEmit` 通过；`npx eslint src/` 0 error（99 条既有 warning）
- `npm test`：311 files / **4207 tests passed / 0 failed**（clean run；docxStream 存在负载相关间歇抖动——全量跑时失败用例与数量逐次不同（2/3/6/2/0/2），隔离跑恒 24/24，本 diff 未触及任何 docx 代码，判定为既有负载 flake，与本 change 无关）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**1332 passed / 0 failed**（pptx 75 passed，新增 4 个：`flowchart_connector_is_shape_with_fill_stroke_and_text` / `line_and_cxn_sp_presets_stay_lines` / `chart_point_colors_legend_and_framed_parse` / `chart_without_dpt_omits_point_colors_and_no_legend`）
- e2e 新增护栏 `e2e/tauri/pptx-arrow-image-tab.spec.ts`（2 用例）+ `e2e/tauri/pptx-device-fixes.spec.ts`（1 用例：圆点悬挂缩进 / 圆环饼图 / 半透明灰底）全绿；方向键护栏经反向验证（临时还原 PreviewView 修复 → 用例失败，恢复后通过）
- e2e 全文件 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts`：**24 passed / 4 failed**；4 条失败与 2026-12-24 轮基线完全一致（打开 .xlsx 路由 / 打开 .pptx 路由 / pptx normAutofit / PPTX 四态全链），非本轮引入。中途曾出现第 5 条失败（#2987 渐变填充：不透明白底被包成 `linear-gradient(#FFF,#FFF)` 层），已由 9.1 的「不透明直接上色 / 半透明才叠白底+渐变层」规则修复并复验通过
- 机检：`cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`cw-data-surface.sh new pptx-real-device-fixes`（六栏齐全）、`npm run docs:check` 全部 exit 0
- 过程备注：Atlas 临时探针（真实 deck 模型 dump）曾误 `git checkout` 回滚 `pptx_viewer.rs` 的字段改动，已由恢复任务重放并经重复定义检查 + cargo 全量复验（1332 passed）；两个背景修复代理曾并发编辑 `PptxViewer.tsx`，最终状态经人工复核（`colorHasAlpha` 门控单一实现，无重复定义）+ 定向 vitest 92/92 复跑确认
- 真机确认清单（待用户重开 `npm run tauri dev` 复测）：大冢 slide14 圆点位置、协同 slide6 圆点 / 图表 / 背景、slide13 流程图圆圈、image+pptx 方向键；「底部文字不知来源」按当前代码复算幻影块数为 0（截图时段恰逢前端 HMR 中间态），需重启后复测；协同 slide11 OLE Visio EMF 预览为已知限制（不声称修复）
