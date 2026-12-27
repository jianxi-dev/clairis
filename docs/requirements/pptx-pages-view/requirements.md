# requirements.md — pptx-pages-view

> 需求定义面见 spec issue [#3302](https://github.com/jianxi-dev/clairis/issues/3302)（`## 输入对账（5 行）` 已确认：全按默认；#2 为幻灯片浏览视图（选择 PPT 页，不是对象列表，用户补充 WPS 里叫「幻灯片浏览」并附截图）；#4 复制选中 PPT 页里的全部内容（2026-12-27 用户确认））。基线 `origin/main` `58d51437`。

## What（做什么）

对 PPTX 查看器做一批阅读体验增强（5 条用户反馈，spec issue #3302 输入对账 5 行已确认）：

1. **页面宽度自适应**：现 PPTX 查看器受 `.viewer-scope` 1200px 居中列宽上限约束（drawio 已全幅豁免，pptx 未豁免），窗格变窄时不能自动缩放。SHALL 仅 pptx 作用域去掉 1200px 居中上限（对齐 drawio 全幅先例），以 960px 为 100% 基准显示宽；窗格可用宽 <960px 时自动等比缩到可用宽（无横向滚动），≥960px 保持 960px 居中；既有 ⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合缩放与 0.5–3 zoom、会话级 zoom 记忆全部保留（100% 基准由列宽改为 960px）；不改 `1.8605cqw` 字号比例，不改其他 viewer / Markdown 列宽。
2. **幻灯片浏览视图（页网格）**：现 PPTX 查看器只有左侧缩略图栏（单选）+ 正文竖向页流，无 WPS 式「幻灯片浏览」页网格。SHALL 在工具条新增「幻灯片浏览」开关，进入后主区域显示页网格（每项为 `SlideCanvas` 缩略图 + 上方页码；解析到 `p14:sectionLst` 分区则按分区标题分组，无分区 / 解析失败平铺）；单击单选、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选；选中页以 `--app-accent` 边框线标示；双击页回到阅读视图并定位该页。选择的是 PPT 页，不是对象列表。
3. **缩略图多选**：现左侧缩略图栏仅单选（点击即切页）。SHALL 让缩略图栏支持同款多选（单击单选并切页；Ctrl/⌘ 跳选、Shift 连选、空白拖拽圈选），与幻灯片浏览共享选中集；Ctrl/Shift 只改选中集不切页不滚动；选中项以边框线标示；当前页既有 `is-active` 标记保留可叠加。
4. **复制选中页全部内容**：现 PPTX 查看器无整页复制能力。SHALL 在选中页后（⌘C/Ctrl+C 或工具条「复制」按钮）把所选页全部可读内容（标题 / 正文 / 形状文本 / 表格单元格 / 图表标题与分类系列 / SmartArt 节点文本）按页内顺序、多页按页序（多页加「第 N 页」分隔）写入系统剪贴板；未选中时不劫持原生复制；空文本不写剪贴板并给出可读提示；文件字节不变。
5. **发送到 AI 窗口（后续，本期不做）**：用户明确「后续考虑」，本期暂缓；仅预留选中模型 / 文本序列化扩展点（复用 #4 的整页文本抽取纯函数），不实现发送链路。

## Why（为什么）

用户 2026-12-27 提出 PPT 新增需求（原文）：

> 「PPT新增需求：1. 将页面宽度的限制去除，如draw.io，PPT默认宽度960px,窗格宽度缩小时自动缩放；2. 增加任务窗口视图，如WPS任务窗格效果，可以单选，圈选、按ctrl跳选，shift连选，选中的效果可以用边框线显示。在缩略图里也可以进行多选，在任务窗格或在缩略图中选择后可以复制，后续考虑可以将其发送到AI窗口中。」

用户补充澄清：

- #2 在 WPS 里叫「幻灯片浏览」（不是任务窗格），选择的是 PPT 页（不是对象列表），并附 WPS 幻灯片浏览截图（对话附件）。
- #4 复制的是选中 PPT 页里的全部内容。
- #5 发送到 AI 窗口「后续考虑」，本期暂缓。

现状缺口：pptx 未像 drawio 那样豁免 `.viewer-scope` 1200px 居中上限（`viewers.css:1544` 只豁免 drawio）；无幻灯片浏览页网格；缩略图栏单选；无整页复制；AI 窗口上下文 chip 不含 pptx 选区（`openspec/specs/ai-entry/spec.md:63`）。

## Scope（范围）

- **前端**：`src/components/Content/PptxViewer.tsx`（幻灯片浏览视图开关 / 页网格 / 选中模型 / 复制按钮与快捷键 / 双击返回）、`src/styles/viewers.css`（pptx 全幅豁免、960px 基准、页网格与选中边框线样式）、`src/lib/pptxPageText.ts`（新增纯函数：`slidePageText` / `selectionPageText`）；既有 `ViewerZoom` / `useViewerZoom` 不改语义。
- **Rust**：`src-tauri/src/pptx_viewer.rs`（新增只读分区解析命令 `read_pptx_sections`）、`src-tauri/src/lib.rs`（注册命令）、`src-tauri/permissions/app-commands.toml`（权限登记）；必要时拆辅助纯函数 + Rust 单测。
- **设计系统**：`docs/design/system/decisions.md` 末尾追加 2 行台账（append-only）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync；本 change delta 为 ADDED 3 条 requirement）。
- **测试**：e2e（`e2e/tauri/pptx-pages-view.spec.ts` 或既有 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts`）+ vitest（`pptxPageText` 纯函数）+ Rust 单测（分区解析有分区 / 无分区 / 损坏降级）。
- **不做**：发送到 AI 窗口（后续）；改 Markdown 列宽；改其他 viewer；改 pptx 只读 / 零执行边界；新增可配置字段 / 配置文件。

## Non-goals（不做什么）

- 不实现「发送到 AI 窗口」链路（用户明确后续考虑，仅预留扩展点）。
- 不改 Markdown 编辑器 / 其他查看器（drawio / excalidraw / docx / xlsx 等）的列宽与缩放行为。
- 不改 PPTX 只读 / 零执行 / 受控节点边界（`openspec/specs/reading/spec.md:1218-1310` 既有要求保持）。
- 不新增可配置字段 / 配置文件 / 主题 token（无数据面路径改动）。
- 不做对象级（形状）多选 / 复制（用户明确 #2 选择的是 PPT 页）。
- 不做编辑 / 回写 PPTX 文件（复制只读，文件字节不变）。

## 一手证据（来源可追溯）

| 证据 | 位置 / 内容 |
| --- | --- |
| 列宽上限 | `src/styles/viewers.css:24-42` `.viewer-scope { max-width: var(--type-measure-wide); margin-inline: auto; ... }`（1200px） |
| drawio 全幅先例 | `src/styles/viewers.css:1544` `.viewer-scope.drawio-readonly { max-width: none; margin-inline: 0; }`（pptx 未豁免） |
| 幻灯片内宽 | `src/styles/viewers.css:729-736` `.pptx-slides-inner { width: 100%; ... transition: width 120ms ease; }`；`PptxViewer.tsx:3118-3120` inline `style={{ width: `${zoom * 100}%` }}` |
| 字号比例 | `src/styles/viewers.css:807` `font-size: 1.8605cqw`（≈16px@860px）on `.pptx-slide-canvas, .pptx-thumb-slide` |
| 缩放 | `PptxViewer.tsx:2931` `<ViewerZoomBar>`（useViewerZoom: 0.5–3，⌘+/⌘-/⌘0，Ctrl+wheel，pinch，per-session memory） |
| 缩略图栏 | `PptxViewer.tsx:3075-3092` 单选 `<button onClick={() => goToSlide(i)}>` + `.is-active` |
| 页流 | `PptxViewer.tsx:3110+` `.pptx-slides` 竖向列表；`data-pptx-shape-id`（如 `:954`） |
| 当前页选中态 | `viewers.css:762-765` `.pptx-slide-active .pptx-slide-canvas { box-shadow: var(--viewer-selected-shadow); }`；`viewers.css:1856` `.pptx-thumbnail.is-active` accent 边 |
| 形状 / 页模型 | `PptxShape.kind`（shape/image/table/line/chart/diagram/ole）、`shapeId`、`paragraphs`、`table`、`chart`、`diagram`、`ole`（无 `name`）；`PptxSlide`（`title`、`blocks`、`width`、`height`、`background`、`backgroundFill`、`backgroundImage`、`shapes`、`animations`、`diagnostics`，camelCase） |
| Rust 解析 | `src-tauri/src/pptx_viewer.rs` `parse_slide_order`（~1144，按 `ppt/presentation.xml` `p:sldIdLst` + rels 排序；无 `p14:sectionLst`）；`read_pptx_document`（~1628）注册于 `src-tauri/src/lib.rs:767` 与 `src-tauri/permissions/app-commands.toml:157` |
| 剪贴板先例 | `navigator.clipboard.writeText`（编辑器工具条）；图片剪贴板见 `VideoPlayer.tsx`；无 PPT 复制 |
| AI 窗口 | 右侧 Agent 边栏；`openspec/specs/ai-entry/spec.md:63` 上下文 chip 仅 当前文档 / 选区(CM6) / 附加浏览器页签 / 数据源；无 pptx 选区上下文 |
| 既有规格 | `openspec/specs/reading/spec.md:1218-1310` pptx 只读 / 零执行 / 受控节点 / 只读视图；`:1803+` pptx 演示；无查看器宽度 / 幻灯片浏览 / 多选 / 复制要求 |
| 用户截图 | 2026-12-27 对话附件（WPS 幻灯片浏览视图）：分区标题（「1.信创背景及发展」「2.致远互联信创历程」「3.致远互联信创支撑能力」）+ 6 列页网格 + 每页上方页码 + 多选页橙色边框；右侧为 WPS 任务窗格（属性 / 动画 / 切换 / 美化 / 素材 / 备份 / 主题 / 批注 / 设置）。未存仓库，仅作对话附件描述 |
| 用户原话 | 2026-12-27 需求原文（见 Why）；澄清：#2 幻灯片浏览 / 选 PPT 页；#4 复制整页内容；#5 后续 |
| 基线 | `origin/main` `58d51437` |

## 冲突与空白（显式化）

- **现有 `.viewer-scope` 1200px vs drawio 全幅**：drawio 已有 `.viewer-scope.drawio-readonly` 全幅先例，pptx 未豁免；本 change 仅对 pptx 作用域豁免，不动 drawio / 其他 viewer。
- **既有缩放 100% = 列宽 vs 新 100% = 960px**：现 `.pptx-slides-inner` 宽 = `zoom * 100%`（100% 即父列宽）；改为 100% = 960px 基准后，zoom 语义的基准值变化（0.5–3 区间与 ⌘0 复位目标随之改为 960px），但交互（⌘+/⌘-/⌘0 / 滚轮 / 捏合 / 会话记忆）不变。
- **`1.8605cqw` 字号比例基准**：现按画布宽（cqw）推算字号（≈16px@860px）；960px 基准下沿用同一比例（约 16px@860px 的等价关系保持），不改字号公式。
- **选中集 vs 当前页（activeIndex）**：现只有 `activeIndex`（当前页）与缩略图 `.is-active`；新增 `selected`（Set<number>）+ `anchor`（Shift 锚点）与 `activeIndex` 并存；当前页既有选中视觉保留可叠加，选中集为独立维度。
- **设计台账缺口**：`docs/design/system/decisions.md` 无 pptx 页面基准宽 / 幻灯片浏览选中态条目；本 change 末尾追加 2 行（append-only）。
- **分区解析可选降级**：`p14:sectionLst` 不存在 / 损坏 / 缺字段时返回空数组，页网格平铺，不影响打开；不阻断。
- **AI 窗口不在本期范围**：仅预留 `pptxPageText` 纯函数复用，不做发送链路。
- **空文本不写剪贴板**：所选页无可复制文本时不写剪贴板并提示，避免静默覆盖用户剪贴板。
- **WKWebView 剪贴板权限 / 拖拽圈选手感 / 滚动与缩放**：headless 不完全复现，需真机确认（见 design.md 风险与真机）。
