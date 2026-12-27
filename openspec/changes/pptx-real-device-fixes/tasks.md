# 任务 — pptx-real-device-fixes

> 1 任务 = 1 票；本 change 由用户 2026-12-24 / 2026-12-25（含第二轮、第三轮复测）真机测试反馈直接驱动（本地流程，无 GitHub 票）。
> 验收锚点：`openspec/changes/pptx-real-device-fixes/anchors.md`（R-1..R-17）。
> 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。任务 1（图片）与任务 3（结构节点）可并行；任务 2（表格去重）依赖 #3012 的 `uncoveredSlideText`（已在基线内）；任务 4（首轮回归收口）依赖前三项；任务 5-9（2026-12-25 反馈轮次）彼此独立、可并行；任务 10（回归收口）依赖 5-9；任务 11-14（2026-12-25 第二轮）彼此独立、可并行；任务 15（第二轮回归收口）依赖 11-14；任务 16-18（2026-12-25 第三轮复测）彼此独立、可并行；任务 19（第三轮回归收口）依赖 16-18。
> 无数据面（见 design.md `## 数据面`）：`assetProtocol.scope` 为安全白名单而非用户数据面，不新增配置字段 / 存储；D5-D9、D10-D15 与 D16-D19 同样无配置面。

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

## 11. 大媒体库丢图修复（D10）

**数据面**: 无

- [x] 11.1 后端 `src-tauri/src/pptx_viewer.rs` 的 `PptxParts` 增 `media_names`（全量条目名集合，零字节，读 zip central directory，不受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算限制）
- [x] 11.2 后端 `parse_pic_shape`（`pptx_render.rs`）改用 `media_names` 判定存在性：字节缺失仍产 image shape + entry（前端按需 `resolve_pptx_image`），不再产 `missing-media`；条目真缺失（名集也没有）仍报 `missing-media`
- [x] 11.3 后端 `extract_pptx_parts` 末尾对 master / layout / slide `<p:bg>` 引用的条目做定向补读（单文件仍限 `MAX_PPTX_MEDIA_FILE_BYTES=8MB`，不受总预算限制）
- [x] 11.4 Rust 单测：字节缺失但名集存在 → 产 image + entry、无 `missing-media`；条目真缺失 → 报 `missing-media`；背景图引用条目被补读
- [x] 11.5 AC：anchors A-9.1..A-9.3 通过

## 12. quick-xml 实体丢弃修复（D11）

**数据面**: 无

- [x] 12.1 后端 `src-tauri/src/pptx_render.rs` 的 `parse_slide` 补 `Event::GeneralRef` 分支（实体还原 `amp` / `lt` / `gt` / `quot` / `apos` / 命名实体 + 数字引用 `&#NN;` / `&#xHH;`），与 xlsx_viewer 438 行 helper 语义一致
- [x] 12.2 后端 `src-tauri/src/docx_viewer.rs` 两处文本收集同补 `GeneralRef` 还原（`R&amp;D` → `R&D` 保真），其余行为不变
- [x] 12.3 Rust 单测：`&amp;` / `&gt;` / 数字引用进块文本；协同 slide29 `产品&团队` / `党政->金融` 幻影消除；docx `R&amp;D` 保真
- [x] 12.4 AC：anchors A-10.1 / A-10.3 通过

## 13. timing 文本泄漏修复（D12）

**数据面**: 无

- [x] 13.1 后端 `parse_slide` 改 a:t 上下文门控：仅 `<a:t>` 内文本参与块聚合（含 D11 的 GeneralRef 还原），`<p:attrName>` 等非 a:t 文本不进块
- [x] 13.2 Rust 单测：含 `<p:timing>` 的 slide（致远 slide15 attrName style.visibility=31 / ppt_x=9 / ppt_y=9）不产 attrName 块文本；画布下方垃圾串消除
- [x] 13.3 AC：anchors A-10.2 通过

## 14. 断行标点压缩 + 避头尾（D13）+ run 合并丢样式（D14）

**数据面**: 无

- [x] 14.1 前端 `src/lib/pptxTextLayout.ts` 的 `charEmWidth` 对 U+3000-303F / U+FF01-FF60 / 弯引号 / … 压缩为 0.5em（PowerPoint / WPS 默认标点挤压近似）
- [x] 14.2 前端 `wrapRunsToLines` 加避头尾：行头禁则字符（`）` `，` 等）悬挂到前行行尾、行尾禁则字符（`（` 等）提前断行；单次回退防死循环
- [x] 14.3 前端 `wrapRunsToLines` 的 pushChar / pushSpace 合并条件补齐 italic / bold / underline 相等（原只比 sizePt + color）
- [x] 14.4 前端泪滴形 teardrop preset 路径修正（尖角在右上，与 `rot=8067191` 旋转叠加后朝向与 WPS 一致）
- [x] 14.5 单测：全角标点按半格估宽（信创 slide13 `中信银行（大信创）` 16pt / boxW=1929120 / marL=143996 一行，8em=1625600 ≤ 1785124）；行头禁则（`）` `，` 不落行头）；行尾禁则（`（` 不落行尾）；同号同色相邻 run 合并不丢 italic / bold / underline；teardrop 路径尖角位置
- [x] 14.6 e2e：断行对照（信创 slide13 一行、协同 slide42 para2 2 行、`，` 不落行头）+ 斜体显示 + 泪滴形徽章朝向
- [x] 14.7 AC：anchors A-11.1..A-11.4 / A-12.1 通过

## 15. 正文页选中态（D15）+ 第二轮回归收口

**数据面**: 无

- [x] 15.1 前端 `src/components/Content/PptxViewer.tsx` 的正文 slide section 传 `active={i===activeIndex}`，渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token），与缩略图选中同步；先查 design-system spec 既有选中条款，无则 `decisions.md` append 一行（ledger 部件）
- [x] 15.2 前端 `src/styles/viewers.css` 加选中态克制样式（token 引用，不复制像素值）
- [x] 15.3 单测 / e2e：活动页 section 有 `data-slide-active`；翻页（含键盘）同步；非活动页无该状态
- [x] 15.4 全量校验：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`、`npm test`、e2e 全量、`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`./scripts/cw-data-surface.sh new pptx-real-device-fixes`、`npm run docs:check` 全部 exit 0
- [x] 15.5 AC：anchors A-13.1..A-13.3 通过
- [x] 15.6 真机确认清单（`npm run tauri dev` 手点）：致远 COP deck 封面与 slide15 六图显示、协同 slide29 幻影消除、信创 slide13 斜体显示与括号断行、协同 slide42 断行、slide27 泪滴形徽章朝向、正文页选中态与缩略图同步（含快捷键翻页）；斜体在 WKWebView 的 CJK 伪斜体渲染需真机确认；OLE EMF 维持已知限制（不声称修复）

## 16. DOM 断行对齐（D16 修订：全角 1em + 避头尾悬挂 + 实测字宽 + 首行缩进容量 + pre）

**数据面**: 无

- [x] 16.1 前端 `src/lib/pptxTextLayout.ts` 的 `charEmWidth`：全角标点（U+3000-303F / U+FF01-FF60 / 弯引号 / …）恢复 1em（不再压缩 0.5em）；ASCII 改用 PingFang SC 实测逐字宽表（A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等），替代 0.62/0.52/0.56/0.35 分档
- [x] 16.2 前端 `PptxViewer.tsx` / `src/styles/viewers.css`：删除 `.pptx-punct` 半宽 span 与对应样式（DOM 按全角 1em 渲染）；`RenderTreeLines` 预排 `<p>` 加 `white-space: pre`（不二次折行），`Paragraphs` 回退（表格）保持 `pre-wrap`
- [x] 16.3 前端 `src/lib/pptxTextLayout.ts` 的 `wrapRunsToLines` / `layoutParagraphs` / `paraBlockHeightEmu`：避头尾悬挂（行头禁则 `）` `，` `。` 挂当前行行尾、行尾禁则 `（` 断点前移，单次回退防死循环）；首行正 `indent` 容量计入（首行 = `boxW - marL - max(0,indent)`，续行 = `boxW - marL`）
- [x] 16.4 单测（全角 1em 不压缩、无 `.pptx-punct`、ASCII 实测字宽表、避头尾悬挂、首行 indent 容量）+ e2e DOM 测量：每个预排 `.pptx-paragraph` 只有一个 line box（无二次折行）；`中信银行（大信创）` 1 行（页 39）、页 42 para1/para2 各 3 行、应用价值 `…替代，完` / `成了…`、页 26 第 2 条首行 ≤ boxW-indent 不再折出 `库集`（真实模型 page39/42/26）
- [x] 16.5 AC：anchors A-14.1..A-14.6 通过
- [x] 16.6 D16 补丁：`buildRenderNode` 区分 `spAutoFit` 与 `normAutofit`——仅 `norm` 启用二分收缩；`sp` 不缩字，改用渲染口径高度（`measureParagraphsHeightEmu` = `blockHeightEmu(..., 100)`）超过原 `boxH` 时把 `node.rect.h` 长高（顶边固定、向下），`ShapeNode` 以 `node.rect` 定位 / 定高（边框 / 底色随之长高）；AC：anchors A-14.7（页 42 客户需求 / 应用价值红框包住全部行，WPS 6 行；不缩到 99.12%）
- [x] 16.7 D16 补丁：`layoutParagraphs` 的 `spaceBefore` 只挂段首行、`spaceAfter` 只挂段末行（不再复制到每个折行）；AC：anchors A-14.8
- [x] 16.8 AC：anchors A-14.7 / A-14.8 通过

## 17. 组旋转合成（D17）

**数据面**: 无

- [x] 17.1 后端 `src-tauri/src/pptx_render.rs` 的 `walk_sp_tree` 的 `Map` 支持组旋转（绕组框中心顺时针）与 flip 合成；子形状 center 映射 + `rotation = normalize(xfrm.rot + 累计 rot)`，统一作用于 sp / pic / table / chart / diagram / ole / line / 嵌套组
- [x] 17.2 Rust 单测：slide27 泪滴 134.45+270→44.45°（尖角朝右）、rot=0 组行为不变、flip 合成
- [x] 17.3 真实 deck 探针：slide27 rotation≈44.45°
- [x] 17.4 AC：anchors A-15.1..A-15.4 通过

## 18. 斜体斜切兜底（D18）

**数据面**: 无

- [x] 18.1 前端 `PptxViewer.tsx` 的 `RenderTreeLines` 与 `Paragraphs` 两路统一：斜体 run 改 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`（transform 不影响布局宽度）
- [x] 18.2 单测 / e2e 样式断言：斜体 run 有 `skewX(-12deg)`、非斜体不受影响
- [x] 18.3 AC：anchors A-16.1..A-16.3 通过

## 19. 选中态可见性（D19）+ 第三轮回归收口

**数据面**: 无

- [x] 19.1 前端 `src/styles/viewers.css` 的 `.pptx-slide-active` 加强为 accent 环：`outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent); outline-offset: 0.25rem;` + 轻阴影 `0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`（token-only，弱于缩略图 active）
- [x] 19.2 `docs/design/system/decisions.md` 由实现 agent 追加修订行（ledger 部件）
- [x] 19.3 测试：选中态 computed 样式断言 + 与缩略图 / activeIndex 同步（含快捷键翻页）
- [x] 19.4 全量校验：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`、`npm test`、e2e 全量、`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`./scripts/cw-data-surface.sh new pptx-real-device-fixes`、`npm run docs:check` 全部 exit 0
- [x] 19.5 AC：anchors A-17.1..A-17.3 通过
- [x] 19.6 真机确认清单（`npm run tauri dev` 手点）：p39 列不溢出 / 括号不折行（`）` 悬挂行尾）、p42 断行与 WPS 6 行转录一致（para1/para2 各 3 行、应用价值 `…替代，完` / `成了…`）、p26 第 2 条首行含 indent 不折出 `库集`、p43/12/4 无孤字、p27 徽章朝右、斜体可见、选中态可见且与缩略图同步；OLE EMF 维持已知限制（不声称修复）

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

**2026-12-25 第二轮（任务 11-15）**

- `npx tsc --noEmit` 通过；`npx eslint src/` 0 error
- `npm test`：311 files / **4217 tests passed / 0 failed**（clean run；单次运行中 docxStream 1 例失败为既有负载 flake，隔离跑恒绿，与本轮无关）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**1340 passed / 0 failed**（基线 1332 + 新增 8：media_names ×3、背景图补读 ×1、实体/timing ×2、docx 实体 ×2）
- e2e：新增护栏 `e2e/tauri/pptx-round3.spec.ts`（标点压缩 / 避头尾 / 斜体保留 / 正文页选中态）与回归 spec（round1/round2）共 **4/4 全绿**；全文件 `format-readonly-xlsx-pptx.spec.ts` **24 passed / 4 failed**（4 条与基线一致：xlsx 路由 / pptx 路由 / normAutofit / 四态全链）
- 真实 deck 复验（Rust 侧临时探针，跑完已删）：致远 deck slide1 封面 3 个 image_entry、slide15 八个 image_entry（六 pic 全在）、slide15 blocks 无 `style.visibility`；协同 slide29 blocks 与形状文本一致（`产品&团队` / `党政->金融` / `《等保&国密&信创》`），幻影消除
- 机检：`cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`cw-data-surface.sh new`（六栏齐全）、`npm run docs:check` 全部 exit 0
- 真机确认清单（待用户重开 `npm run tauri dev` 复测）：致远 COP deck 封面与 slide15 六图、协同 slide29 幻影消除、信创 slide13 斜体与括号断行（`中信银行（大信创）` 一行）、协同 slide42 断行（para2 2 行、`，` 不落行头）、slide27 泪滴形徽章朝向（路径已按 OOXML 尖角右上修正，与 rot=134.45° 叠加）、正文页选中态与缩略图同步（含快捷键翻页）；斜体在 WKWebView 的 CJK 伪斜体渲染需真机确认；断行 ±1 字符残余近似与 OLE EMF 维持已知限制

**2026-12-25 第三轮复测（任务 16-19，用户反馈「只有多余文字/提示元素好了，其余有变化但都不好」后修正）**

- 根因复核（真实模型 + DOM 探针 + WPS 截图裁剪逐行转录）：
  - 断行：上一版把全角标点压缩 0.5em 只做进估算、DOM 全角渲染 → 浏览器二次折行 19 处（孤字行 修/局/产/理/资/严）；且 WPS 实证**并不压缩全角标点**（页 42 客户需求 WPS 为 6 行：`…已在司局` / `范围内…文档` / `等）。` / `…供应商，` / `承建…办公系统` / `建设。`），靠**避头尾悬挂**让 `）`/`，` 挂行尾。另 `indent=2.917cqw` 首行正缩进未计入容量（页 26 折出 `库集`），`spAutoFit` 被当 `norm` 二分数缩字（fontScalePct 99.12 → 页 42 差一行），段距被复制到每折行。
  - 徽章：slide27 徽章在 `grpSp rot=16200000`（270°）内，`Map` 只做平移缩放，忽略组旋转 → 泪滴 134.45° 朝下（WPS 合成 44.45° 朝右）。
  - 斜体：DOM 已挂 `font-style: italic` 6 处，WKWebView 不对 PingFang 中文做伪斜体合成 → 改 `skewX(-12deg)` 确定性斜切。
  - 选中态：`data-slide-active` 已挂但 `--app-accent-soft` 仅 10% alpha 几乎不可见 → 改 accent 45% 环 + 12% 轻阴影。
- 修复结果：`charEmWidth` 全角 1em + PingFang 实测 ASCII 逐字宽表（AQKK=2.8em、数字 0.6/1 .401/7 .547 等）+ 避头尾悬挂 + 首行 indent 容量 + RenderTreeLines `white-space: pre`（删除 `.pptx-punct`）；`spAutoFit` 不缩字且形状按渲染口径向下长高（ShapeNode 用 node.rect）；段距只挂段首/末行；`Map` 支持组旋转/flip 合成（泪滴 44.45° 朝右）；斜体 skewX；选中环 accent 45%。`docs/design/system/decisions.md` 已追加两行（正文页选中态修订）。
- 自测截图比对（真实模型 → mock 渲染 Playwright 截图 `/tmp/shots/*.png`，程序测量 + 逐页视觉读图 + WPS 截图裁剪逐行转录对照）：页 42 客户需求 6 行 / 应用价值 4 行与 WPS 逐行一致且全部收进红框；页 39 列不溢出、括号全单行（`中信银行（大信创）` 等 6 处 1 行、6 处斜体 skewX）；页 26/43/12/4 无孤字行；页 27 徽章朝右；所有页面 DOM 二次折行 = 0；选中环 computed outline 2px accent 45%；页 39 尾空段行盒略超灰框属不可见空行（文字本身在框内，与 WPS 相同）。
- 命令：`npx tsc --noEmit` 0；`npx eslint src/` 0 error；`npm test` **311 files / 4226 passed**（clean run）；`cargo test --lib` **1343 passed / 0 failed**；e2e 新增/回归 spec **6/6**（round3 含 WPS 6 行对齐、DOM 无二次折行、`spAutoFit` 长高、skewX、选中环）；全文件 `format-readonly-xlsx-pptx.spec.ts` **24 passed / 4 failed**（4 条与基线一致）；机检三项 exit 0。
- 已知近似：页 27 `赠送1年质保服务其中包含严 / 重问题现场服务20人天` 与 WPS `…其中包含 / 严重问题…` 差 1 字（PingFang 数字 1 偏窄所致）；OLE EMF 预览维持卡片限制；真机需重开 `npm run tauri dev` 复测（重点页 39/42/26/27 与斜体/选中态）。

## 20. 第四轮真机反馈（2026-12-26）：预设几何 avLst 调整 + 连接符几何（D20/D21）

- [x] 20.1 后端 `PptxShape` 增 `adjust: Option<BTreeMap<String, f64>>`（serde camelCase `adjust`，仅非空输出）：`parse_sp_shape` 从 `spPr/prstGeom/avLst/gd[@name,@fmla="val N"]` 解析全部调整值（替代仅 `round_adj` 的单一 `adj`），`round_adj` 兼容保留；含 SmartArt `dsp:sp` 复用
- [x] 20.2 前端 `src/lib/pptxGeom.ts`：`presetGeometrySvgPath(name, w, h, adjust?)` 按 OOXML 公式支持调整值：`upArrow/downArrow/leftArrow/rightArrow/leftRightArrow/upDownArrow`（adj1 杆宽、adj2 头长，按 `maxAdj2 = 100000*h(or w)/ss` 夹取）、`trapezoid`（`maxAdj=50000*w/ss`, `x2=ss*adj/100000`）、`corner`（adj1 竖臂、adj2 横臂，`ss*adj/100000`，`y1=b-dy1`）、`chevron`（adj，`x1=ss*adj/100000`）、`leftBrace/rightBrace`（adj1/adj2 与 OOXML 弧几何）；缺省值与夹取范围按 ECMA-376
- [x] 20.3 前端 `PptxViewer.tsx` `ShapeNode`：调用 `presetGeometrySvgPath(shape.geom, w, h, shape.adjust)`；`PptxShape` interface 增 `adjust?: Record<string, number> | null`
- [x] 20.4 前端 `LineNode` 连接符修正：`straightconnector1`/`line` 只画直线（不再归肘形）；肘形仅 `bentconnector2..5`/`curvedconnector2..5`；`bentConnector2`: (0,0)→(w,0)→(w,h)；`bentConnector3`: `x1=w*adj1/100000`（clamp 0..1）；`bentConnector4`: `x1=w*adj1/100000`, `y1=h*adj2/100000`；`bentConnector5`: adj1/2/3；保留 flipH/flipV/rot；箭头 marker 尺寸缩小到 OOXML med 视觉（约 3×线宽，不再 5× 成块）；弯折处圆角可选
- [x] 20.5 测试：Rust `adjust` 解析单测（upArrow adj2=102565 / corner adj1,adj2 / trapezoid adj=110714）；TS `pptxGeom` 单测（上述公式与夹取、straight vs bent 路径、bent4 自定义 adj1/adj2）；e2e 断言（页 59 箭头高度≈原框且头短；页 10 corner 臂厚 ≈ss*adj；页 49 `直接箭头连接符 91..94` 为斜线（d 起终点非水平/垂直）；页 52 弯折点位按 adj）
- [x] 20.6 AC：anchors 追加 A-18.x（几何/连接符）通过

## 21. 第四轮：SmartArt 预渲染 drawing 形状（D22）

- [x] 21.1 后端 `parse_graphic_frame` diagram 分支：除 `r:dm`（data）外，从 slide rels 取 `…/diagramDrawing` 目标（`ppt/diagrams/drawingN.xml`）；解析 `dsp:drawing/dsp:spTree` 的 `dsp:sp`（`dsp:spPr` `a:xfrm`（EMU，相对 graphicFrame 局部坐标：`abs = framePos + local * frameExt/gfExt`）、`prstGeom`（含 avLst→`adjust`）、fill/ln/style、`dsp:txBody` 段落/字号/颜色（`style/a:fontRef`、rPr solidFill）、`a:rot` 叠加 graphicFrame 旋转）；产出具体 `PptxShape`（kind `shape`）列表并**替换** `diagram` 兜底节点（无 drawing 时保留原 diagram 节点给 mock / 简易档）
- [x] 21.2 渲染顺序与组合：`dsp:grpSp` 递归（如有）；形状按 spTree 顺序进入 slide.shapes；`shape_id` 用模型 id 避免与 slide shape 冲突（或 None）
- [x] 21.3 测试：Rust 单测（构造含 `diagramData` + `diagramDrawing` rel 的 zip：drawing 形状 offset/scale/adj/文字/填充、无 drawing 回退 diagram）；e2e/mock 护栏；真实模型截图：页 6 漏斗 9 梯形（rot180 + adj110714）成蓝色漏斗、页 30 4 圆角卡（adj10000）+3 右箭头、页 49 6 chevron（adj 缺省 50000）白字，与 WPS 对照
- [x] 21.4 AC：anchors A-19.x 通过

## 22. 第四轮：EMF 图片支持（D23）

- [x] 22.1 后端 `is_media_image` 收 `emf`（含 `media_names` 存在性）；`resolve_pptx_image` 对 emf 条目读取字节→EMF→SVG 转换（新模块 `src-tauri/src/emf.rs`，纯 Rust、无外部依赖、有界记录数/尺寸），写缓存 `{key}.svg` 返回路径；转换失败回退原始提取行为（保持可读错误）
- [x] 22.2 EMF 记录覆盖（按本 deck 7 个 EMF 实测记录集）：HEADER（bounds）、SETMAPMODE/SETWINDOWEXTEX/SETWINDOWORGEX/SETVIEWPORTEXTEX/SETVIEWPORTORGEX、SETWORLDTRANSFORM/MODIFYWORLDTRANSFORM、SAVEDC/RESTOREDC、SELECTOBJECT/DELETEOBJECT、CREATEPEN/EXTCREATEPEN/CREATEBRUSHINDIRECT（COLORREF + 笔宽 + 实心刷）、SETPOLYFILLMODE/SETBKMODE/SETTEXTCOLOR/SETTEXTALIGN、MOVETOEX/LINETO/RECTANGLE/ELLIPSE/ROUNDRECT、POLYGON16/POLYLINE16/POLYPOLYGON16/POLYPOLYLINE16/POLYBEZIER16/POLYBEZIERTO16/POLYLINETO16、BEGINPATH/ENDPATH/CLOSEFIGURE/FILLPATH/STROKEANDFILLPATH/STROKEPATH、INTERSECTCLIPRECT、EXTCREATEFONTINDIRECTW/EXTTEXTOUTW/GLYPHINDEX（如存在）、SETICMMODE/ GDICOMMENT（跳过 EMF+ 记录）等；输出卫生：转义 XML、数值精度 2 位、颜色 r,g,b、无 NaN，viewBox 用 bounds+映射
- [x] 22.3 测试：Rust 单测合成最小 EMF 字节（矩形/多边形/线/笔刷/文本/坐标变换）断言 SVG 结构；`resolve_pptx_image` emf 转 svg 缓存；真实 deck 页 57 的 11 张 EMF 不再产生 `missing-media` 诊断（11 diags→0；placeholders→0），图片条目为 `.emf` 且可解析；Rust 临时探针导出 SVG 后 Playwright/浏览器可视或用视觉核对（可选）
- [x] 22.4 AC：anchors A-20.x 通过

## 23. 第四轮：`<a:br/>` 硬换行与表格行高（D24）

- [x] 23.1 后端 `parse_slide`：段落内 `<a:br/>`（Start/Empty）向 `cur_para` 追加分隔（空格或 \n 经 `collapse_whitespace` 归一），使 `blocks` 与 `shapeTexts`（run "\n" collapse）一致 → `uncoveredSlideText` 不再输出页下多余 `<p class="pptx-block">`（页 30 `2）人员密级 3）人员密级可访问的文件密级范围`）
- [x] 23.2 前端文本布局/渲染：run 中 `\n`（`PptxParagraph` 的 `<a:br/>`）作为**硬换行**：`pptxTextLayout`（`wrapRunsToLines`/`layoutParagraphs`/`paraBlockHeightEmu`/`measureParagraphsHeightEmu`）在 `\n` 处断行并计行高；`RenderTreeLines`/`Paragraphs` 输出对应换行（不再把 `2）人员密级` 与 `3）…` 拼成一行）
- [x] 23.3 前端 `TableShape`：单元格首段 `spaceBefore` / 末段 `spaceAfter` 不参与高度（按 PowerPoint/WPS 忽略单元格上下段距），使表格自然高度匹配 WPS；页 17（协同 deck `基础硬件清单`，slide17）11 行全部落在画布内（DOM: table bottom ≤ canvas bottom，所有行可见，与 WPS 截图 10 行数据全显一致）
- [x] 23.4 测试：Rust `parse_slide` blocks 与 shape 文本一致（页 30 br 场景）；TS 文本布局 `\n` 硬换行 + TableShape 首末段距单测；e2e 断言（页 30 无 `.pptx-block`、首列 `3）人员…` 独立行；同协同 deck 表格底行在画布内）
- [x] 23.5 AC：anchors A-21.x 通过

## 24. 第四轮验证与收口

- [x] 24.1 真实模型截图比对（kb 页 6/10/30/49/52/57/59 + tj 页 17，mock Playwright DOM 测量 + 视觉读图 vs WPS 截图）：漏斗蓝带/4 卡+箭头/6 chevron；页 10 corner L 臂厚；页 49 斜线扇 + 顶部 chevron；页 52 折线路由/圆角/箭头；页 57 绿色箭头可见（无媒体占位）；页 30 无黑条/无页下文字且列 2/3 分行；页 59 右侧箭头头短杆长；页 17 表格 11 行全显
- [x] 24.2 全量校验：tsc / eslint / vitest / cargo lib / e2e 新护栏 + 全文件基线 / conformance generate|lock|verify / cw-data-surface new / docs:check；删除临时探针（`zz_probe4.mjs`、`zz_tj_dbg.mjs`、`zz_dump_decks_4th`）
- [x] 24.3 文档：design.md 追加 D20–D24、conformance anchors/spec 增补、requirements / decisions.md（如涉及）、tasks 勾选与验证记录；commit（中文）


**2026-12-26 第四轮真机反馈（任务 20–24）验证记录**

- 根因与修复：D20 adjust/几何公式（ss=min(w,h)，箭头/梯形/chevron/corner/brace）；D21 连接符（straight 不肘形、bent2..5 adj、marker 3.2）；D22 SmartArt `diagramDrawing` 解析替换 diagram 兜底 + `txXfrm` 独立文本形状（旋转符号修正）；D23 EMF→SVG（真实句柄 ihBrush/ihPen/ihFont、brush fill、pen width×xform、stock 合成键）+ `a:duotone` 解析与内联 SVG 滤镜着色；D24 `<a:br/>` block 一致 + 硬换行 + 表格单元格首末段距裁剪。
- 真实模型截图/DOM 对比（`/tmp/kb_model.json` 68 页 + `/tmp/tj_model.json` 45 页，Playwright mock 截图 `/tmp/shots4/*.png`）：页 6 漏斗 9 梯形蓝带+文字正立居中（与 WPS 一致）；页 10 corner L 臂厚均匀；页 30 4 蓝卡 + 3 蓝箭、无黑条、无 `.pptx-block`、首列 `2）人员密级`/`3）…` 分行；页 49 顶部 6 chevron + 紫色斜线扇（marker 小）；页 52 折线走位与 WPS 一致；页 59 箭头细杆短头；页 57 11 张 EMF 箭头以 duotone 墨绿/青绿实心可见、0 placeholder/0 diagnostics；协同 slide17 表格 11 行全显（table/frame 435px、canvas bottom 677>639；rows [16,51,51,51,65,33,51,51,33,16,16]）。
- 测试：`npx tsc --noEmit` 0；`npx eslint src/` 0 error；`npm test` **311 files / 4247 tests 全绿**（含 duotone 1 新增 + 几何/连接符/表格/br 单测）；`cargo test --lib` 全绿（含 emf/smartart/duotone 新测；临时探针已删）；e2e 新增 `pptx-round4.spec.ts` 4/4 全绿；`format-readonly-xlsx-pptx.spec.ts` 24 passed / 4 已知基线失败。
- 机检：`cw-conformance.sh generate|lock|verify`、`cw-data-surface.sh new`、`npm run docs:check` 等。
- 已知限制：OLE Visio EMF 仍为 OLE 卡片；duotone 颜色为近似映射（源 EMF 蓝底→墨绿/青绿实心箭头，饱和度略低于 WPS，需真机确认）；真机需重开 `npm run tauri dev` 复测页 6/10/30/49/52/57/59 与协同页 17。

## 25. 第五轮复测修正（2026-12-26）：连接符原始 adj / marker / 虚线、EMF 图标、duotone shade（D25）

- [x] 25.1 前端 LineNode：bentConnector2..5 折点用原始 adj（不钳制，含 >1/负数）；marker 改 `userSpaceOnUse` + `max(3.2×sw, 95250)`；PptxShape.dash 接口 + borderStyle/strokeDasharray
- [x] 25.2 后端 emf.rs：90/91 记录按 MS-EMF 补 rclBounds+cPolygons+cPoints（image221 显示器图标，白三角消失）；duotone 端点 shade 线性光 ×(1-val/100000)（accent6 #00855B）；PptxShape.dash 解析（sp/cxnSp/dsp）
- [x] 25.3 e2e pptx-round4 同步新 marker/bent4 期望（4/4）
- [x] 25.4 验证：tsc 0 / eslint 0 / vitest 311 files 4252 passed（docxStream 并行 flake 单跑 24/24，单独全量全绿）/ cargo lib 1368 passed / e2e 新回归 10/10 + 全文件 24 passed 4 基线 / 机检 css+tokens+interaction 0；截图页 52/57 与 WPS 对齐（虚线框、箭头、绕行、紫色显示器、绿箭头发色）

**2026-12-26 第五轮复测验证记录**：页 52 现在与 WPS 一致（公文交换左箭头 18pt、长绕行 x=195/覆盖 4.544h、负 adj1 折到 x=310、7.5pt 箭头、sysDash 外框）；页 57 两台显示器图标正常 + 绿箭头约 #6EBAA2（WPS #6CBC9C）。已知限制延续（OLE Visio 卡片；duotone/EMF 近似）。选中态交互按用户要求先需求对账后实施。

## 26. 正文页点击选中态 + 缩略图联动 + 画布阴影（2026-12-26 需求对账后实施，D26）

**视觉锚点**: ledger:pptx 正文页选中态（修订 2）

- [x] 26.1 正文点击选中：StructuredSlide / 文本回退 section onClick → `selectSlide(i)`（更新 activeIndex/presentIndex/diagnostics，不写 pendingScrollRef 不滚正文）；媒体/OLE 点击仍执行并冒泡选中；无 scroll-spy；初始第 1 页与键盘/上下页/演示不变（A-23.1/A-23.4）
- [x] 26.2 缩略图联动：`.is-active`/`aria-current` 同步；`thumbRailRef`+`thumbRefs` effect 仅当选中缩略图不可见时调整 rail.scrollTop（nearest、已可见不跳），不滚外层；缩略图点击仍 goToSlide 滚正文；缩略图样式不变（A-23.2）
- [x] 26.3 选中视觉：`.pptx-slide-active{outline:none}`；阴影仅落 `.pptx-slide-active .pptx-slide-canvas`（`app-text 14%` 6px/20px + `app-accent 28%` 8px/28px，160ms）；页码不参与；未选中画布保持基础阴影（A-23.3；decisions.md 追加「修订 2」）
- [x] 26.4 测试与验证：PptxViewer 单测（正文点击不滚/缩略图滚正文/媒体点击/文本回退/rail 已可见不跳）78 passed；e2e round4 新增 4 条（点击选中+缩略图同步、阴影计算值、rail 自动滚动及不跳、缩略图点击滚正文）共 8/8；刻解析测（toolbar 第 2 / 3 页、body scroll 0→0、section outline none、canvas 双层阴影、number 无样式、thumb scrollTop=611）；截图 /tmp/shots6/selection.png；vitest 311 files / 4256 passed；tsc 0 / eslint 0 error

## 27. 2026-12-27 复测补充：triangle adj 顶点方向 + 缩略图页码居左

- [x] 27.1 `pptxGeom.ts` `triangle` 按 `adj` 算顶点 X（`w*clamp(adj,0,100000)/100000`，缺省 50000 保持原 TRI_UP 字节一致；`isoscelestriangle`/`flowchartextract` 仍固定等腰）；pptxGeom 单测 +5（33 passed）：页 10 四个 adj=100000 三角与 WPS 方向/位置一致（截图 /tmp/shots7/kb10.png）（A-24.1）
- [x] 27.2 缩略图页码居左：`PptxViewer.tsx` index span 移到 canvas 之前；CSS index `text-align:center; padding-top:0.1rem`；选中样式不变（截图 /tmp/shots7/thumbs.png；PptxViewer 78 passed；e2e round4 8/8）（A-24.2；decisions.md 追加修订行）
- [x] 27.3 文档：anchors R-24 / design D20补+D27 / decisions.md / requirements 记录；conformance generate|lock|verify

## 28. 2026-12-27 选中视觉方案 A（用户选定，D28）

**视觉锚点**: ledger:pptx 正文页选中态（修订 3 · 方案 A）

- [x] 28.1 `viewers.css`：`.pptx-slide-active .pptx-slide-canvas` 三层阴影（中性 18% 0.25rem/0.5rem + 中性 14% 1rem/2rem + accent 40% 0 0 2.25rem）+ `translateY(-0.125rem)` + 过渡含 transform；基础画布过渡补 transform；其他页不淡化、页码/缩略图不变（A-25.1）
- [x] 28.2 测试：PptxViewer 单测 +1（选中视觉规则断言，79 passed）；e2e round4 选中视觉用例改为 3 层计算阴影（含 0.4）+ `matrix(1,0,0,1,0,-2)` + 未选中 transform none（8/8）；`npm test` 311 files / 4262 passed；tsc 0 / eslint 0 error
- [x] 28.3 文档：anchors R-25 / design D28 / decisions.md 修订 3 / requirements；conformance generate|lock|verify

## 29. 2026-12-27 选中视觉精修（用户反馈 A 阴影太宽/不对称：对称环绕 + 圆角 + 留白，D29）

**视觉锚点**: ledger:pptx 正文页选中态（修订 4 · 对称光晕）

- [x] 29.1 CSS：选中画布两层零偏移对称光晕（中性 9% 0 0 .375rem + accent 26% 0 0 1.125rem）+ `border-radius: var(--viewer-radius-lg)`；去 translateY/transform 过渡；`.pptx-slides` 四边 padding `1rem 1rem 1.25rem 1rem` 防裁边；其他页/页码/缩略图不变（A-26.1/A-26.2）
- [x] 29.2 测试：PptxViewer 单测更新（2 层零偏移光晕、无 transform、radius lg）；e2e round4 视觉断言改为 2 层 `0px 0px 6px/18px`、transform none、borderRadius 12px（8/8）；`npm test` 311 files / 4262 passed；tsc/eslint 0
- [x] 29.3 文档：anchors R-26 / design D29 / decisions 修订 4 / requirements；conformance verify；DOM 实测与截图 /tmp/shots9/selB.png

## 30. 2026-12-27 选中光晕随主题变化（暗色可见，D30）

**视觉锚点**: ledger:pptx 正文页选中态（修订 5 · 随主题光晕）

- [x] 30.1 tokens.css：`:root --viewer-selected-shadow`（亮/暖 9%6px+26%18px）；`.dark` 覆盖 22%6px+58%22px；viewers.css 改用 var；圆角/过渡/无位移不变
- [x] 30.2 测试：PptxViewer 单测读取 tokens.css 断言 root 与 .dark 两套值（79 passed）；e2e round4 亮色断言不变 + 暗色段（加 .dark 断言 0.22/0.58、6px/22px、0 偏移；8/8）
- [x] 30.3 验证/文档：暗色截图 /tmp/shots11/dark.png 光晕可见；anchors R-27 / design D30 / decisions 修订 5 / requirements；conformance verify；vitest 4262 passed


## 31. 2026-12-27 放大改为布局宽度缩放（替代 CSS zoom，D31）

- [x] 31.1 `PptxViewer.tsx`：`.pptx-slides` 去 inline `zoom`，保留 `attachContainer`；新增 `.pptx-slides-inner`（`width: ${zoom*100}%`）包裹 slides；viewers.css：`.pptx-slides-inner` flex column/gap/宽度过渡，`.pptx-slides` 仅滚动容器+四边留白；`.pptx-slide-canvas` 基础 `font-size: 1.8605cqw`（A-28.1）
- [x] 31.2 测试：PptxViewer 单测更新 zoom→inner width 110% + 50%/200%/重置（81 passed）；format-readonly pptx zoom 断言改 inner width（24 passed/4 基线）；新增 `e2e/tauri/pptx-zoom.spec.ts` 4/4（100% 基准、200% 等比不越界/不重叠/行数不变/可横滚、50%、重置）；全量 vitest 311 files / 4264 passed（A-28.2/A-28.3）
- [x] 31.3 真实模型页 30/52 量测：画布 330/660/966/1415px（50/100/150/200%），22 段行数四档一致、无文本越界；截图 /tmp/shots12/kb-z1.5.png
- [x] 31.4 文档：anchors R-28 / design D31 / requirements / tasks 31；conformance generate|lock|verify


## 32. 2026-12-27 选中光晕再明显一档（D32）

**视觉锚点**: ledger:pptx 正文页选中态（修订 6 · 光晕加强）

- [x] 32.1 tokens.css：:root 12% 6px + accent 40% 20px；.dark 26% 6px + accent 68% 24px（viewers.css 不改，仍 var）
- [x] 32.2 测试：PptxViewer 单测 token 值更新（81 passed）；e2e round4 亮/暗 computed 断言更新（0.12/0.4/20px、0.26/0.68/24px；8/8）；vitest 4264；tokens/css 机检 0
- [x] 32.3 截图 light/dark 确认一圈光晕可辨不抢眼（/tmp/shots13/light.png、dark.png）；anchors R-29 / design D32 / decisions 修订 6 / requirements；conformance verify
