# 需求输入包 — pptx-pages-view

## 来源可追溯

- **规格票**：GitHub issue [#3302](https://github.com/jianxi-dev/clairis/issues/3302)（`[spec][change=pptx-pages-view]`，open，label `ready-for-agent`）；`## 输入对账（5 行）` 评论已确认（2026-12-27），确认行原文：
  > 确认：全按默认；#2 为幻灯片浏览视图（选择 PPT 页，不是对象列表，用户补充 WPS 里叫「幻灯片浏览」并附截图）；#4 复制选中 PPT 页里的全部内容（2026-12-27 用户确认）。
- **用户原始消息（2026-12-27）**：
  > PPT新增需求：1. 将页面宽度的限制去除，如draw.io，PPT默认宽度960px,窗格宽度缩小时自动缩放；2. 增加任务窗口视图，如WPS任务窗格效果，可以单选，圈选、按ctrl跳选，shift连选，选中的效果可以用边框线显示。在缩略图里也可以进行多选，在任务窗格或在缩略图中选择后可以复制，后续考虑可以将其发送到AI窗口中。
- **澄清（2026-12-27）**：#2 在 WPS 里叫「幻灯片浏览」（不是任务窗格），选择的是 PPT 页（不是对象列表）；#4 复制的是选中 PPT 页里的全部内容；#5 发送到 AI 窗口「后续考虑」，本期暂缓。
- **用户截图（2026-12-27 对话附件，未存仓库）**：WPS 幻灯片浏览视图 —— 分区标题（「1.信创背景及发展」「2.致远互联信创历程」「3.致远互联信创支撑能力」）+ 6 列页网格 + 每页上方页码 + 多选页橙色边框；右侧为 WPS 任务窗格（属性 / 动画 / 切换 / 美化 / 素材 / 备份 / 主题 / 批注 / 设置）。
- **基线**：`origin/main` `58d51437`。

## 输入对账（5 行，已确认）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | PPTX 查看器·页面宽度与缩放 | 「将页面宽度的限制去除，如draw.io，PPT默认宽度960px,窗格宽度缩小时自动缩放」 | 去 1200px 居中列宽上限（同 drawio 全幅）；以 960px 为 100% 基准；窗格 <960 自动等比缩到适配、≥960 保持 960 居中；既有缩放保留 | ★ 960px=100% 基准；去 1200px 居中列宽上限（同 drawio 全幅）；窗格 <960 自动等比缩到适配、≥960 保持 960 居中；既有 ⌘+/⌘-/⌘0/Ctrl+滚轮/捏合缩放保留（100% 基准改 960px）；显示宽 = min(960px, 可用宽) × zoom；不改 1.8605cqw 字号比例 | 现 `.viewer-scope` 1200px 上限 pptx 未豁免；现 100%=列宽，改后 100%=960px | 做票 |
| 2 | PPTX 查看器·幻灯片浏览视图（页网格） | 「增加任务窗口视图，如WPS任务窗格效果，可以单选，圈选、按ctrl跳选，shift连选，选中的效果可以用边框线显示」 | 工具条开关切出页网格（缩略图 + 页码；有分区按分区标题分组，无分区平铺）；单击单选、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选；选中页用 `--app-accent` 边框线；双击页回阅读视图定位该页 | ★ 选择的是 PPT 页（不是对象列表）；页网格（缩略图+页码；解析 `p14:sectionLst` 得分区则按分区标题分组，无分区平铺）；工具条开关切换主区域（进入时隐藏左侧缩略图栏）；单击单选、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选；选中页用 `--app-accent` 边框线；双击页回阅读视图定位该页 | 用户先说「任务窗口视图」，澄清为 WPS「幻灯片浏览」（选 PPT 页）；现无页网格 | 做票 |
| 3 | PPTX 查看器·缩略图多选 | 「在缩略图里也可以进行多选」 | 缩略图栏同款多选（单击单选并切页；Ctrl/⌘、Shift、拖拽圈选），与幻灯片浏览共享选中集；Ctrl/Shift 只改选中集不切页不滚动；选中项边框线；当前页既有 is-active 标记保留可叠加 | ★ 缩略图栏同款多选（单击单选并切页；Ctrl/⌘、Shift、拖拽圈选），与幻灯片浏览共享选中集；Ctrl/Shift 只改选中集不切页不滚动；选中项边框线；当前页既有 is-active 标记保留可叠加 | 现缩略图栏仅单选（点击即切页） | 做票 |
| 4 | PPTX 查看器·复制选中页全部内容 | 「在任务窗格或在缩略图中选择后可以复制」 | 选中页后 ⌘C/Ctrl+C 或工具条「复制」按钮把所选页全部可读内容（标题/正文/形状文本/表格单元格/图表标题与分类系列/SmartArt 节点文本）按页内顺序、多页按页序（多页加「第 N 页」分隔）写入系统剪贴板；未选中时不劫持原生复制；空文本不写剪贴板 + 可读提示；文件字节不变 | ★ 选中页后 ⌘C/Ctrl+C 或工具条「复制」按钮把所选页全部可读内容按页内顺序、多页按页序（多页加「第 N 页」分隔）写入系统剪贴板；未选中时不劫持原生复制；空文本不写剪贴板 + 可读提示；文件字节不变 | 用户澄清复制的是「选中 PPT 页里的全部内容」（不是对象）；现无 PPT 复制能力 | 做票 |
| 5 | PPT 查看器·发送到 AI 窗口（后续） | 「后续考虑可以将其发送到AI窗口中」 | 暂缓（用户明确「后续考虑」，本期不做，仅预留选中模型/文本序列化扩展点） | ★ 暂缓（用户明确「后续考虑」，本期不做，仅预留扩展点） | 现 AI 窗口上下文 chip 不含 pptx 选区 | 暂缓（用户明确「后续考虑」，本期不做，仅预留扩展点） |

## 一手证据

- **代码观察（file:line）**：
  - `src/styles/viewers.css:24-42` `.viewer-scope { max-width: var(--type-measure-wide); margin-inline: auto; ... }`（1200px）；`viewers.css:1544` `.viewer-scope.drawio-readonly { max-width: none; margin-inline: 0; }`（drawio 全幅先例，pptx 未豁免）。
  - `src/styles/viewers.css:729-736` `.pptx-slides-inner { width: 100%; ... transition: width 120ms ease; }`；`PptxViewer.tsx:3118-3120` inline `style={{ width: `${zoom * 100}%` }}`。
  - `src/styles/viewers.css:807` `font-size: 1.8605cqw`（≈16px@860px）on `.pptx-slide-canvas, .pptx-thumb-slide`。
  - `PptxViewer.tsx:2498` `activeIndex`；`:2591` `goToSlide`；`:2604` `selectSlide`；`:2931` `<ViewerZoomBar>`（useViewerZoom: 0.5–3，⌘+/⌘-/⌘0，Ctrl+wheel，pinch，per-session memory）；`:3075-3092` 缩略图栏（单选 `<button onClick={() => goToSlide(i)}>`，`.is-active`）；`:3110+` `.pptx-slides` 竖向列表；`data-pptx-shape-id`（如 `:954`）。
  - `viewers.css:762-765` `.pptx-slide-active .pptx-slide-canvas { box-shadow: var(--viewer-selected-shadow); }`；`viewers.css:1856` `.pptx-thumbnail.is-active` accent 边。
  - `PptxShape`：`kind`（shape/image/table/line/chart/diagram/ole）、`shapeId`、`paragraphs`、`table`、`chart`、`diagram`、`ole`（无 `name`）；`PptxSlide`：`title`、`blocks`、`width`、`height`、`background`、`backgroundFill`、`backgroundImage`、`shapes`、`animations`、`diagnostics`（camelCase）。
  - `src-tauri/src/pptx_viewer.rs`：`parse_slide_order`（~1144，按 `ppt/presentation.xml` `p:sldIdLst` + rels 排序；无 `p14:sectionLst` 解析）；`read_pptx_document`（~1628）注册于 `src-tauri/src/lib.rs:767` 与 `src-tauri/permissions/app-commands.toml:157`。
  - 剪贴板先例：`navigator.clipboard.writeText`（编辑器工具条）；图片剪贴板见 `VideoPlayer.tsx`；无 PPT 复制。
  - AI 窗口：右侧 Agent 边栏；`openspec/specs/ai-entry/spec.md:63` 上下文 chip 仅 当前文档 / 选区(CM6) / 附加浏览器页签 / 数据源；无 pptx 选区上下文。
  - 既有规格：`openspec/specs/reading/spec.md:1218-1310` pptx 只读 / 零执行 / 受控节点 / 只读视图；`:1803+` pptx 演示；无查看器宽度 / 幻灯片浏览 / 多选 / 复制要求。
- **用户截图（2026-12-27 对话附件）**：WPS 幻灯片浏览视图（分区标题 + 6 列页网格 + 每页上方页码 + 多选页橙色边框；右侧 WPS 任务窗格）。未存仓库，仅作对话附件描述。
- **用户原话**：2026-12-27 需求原文（见上）；澄清 #2 / #4 / #5。

## 空白显式化

- **无阻断性未确认项**：5 行对账已全部确认（2026-12-27），无 `待确认` / `需裁决` 项。
- **不阻断的空白**：
  - WKWebView 剪贴板权限 / 拖拽圈选手感 / 滚动与缩放行为需真机确认（headless 不完全复现）。
  - 页网格列数为响应式（依可用宽与 960px 基准自适应），不固定 6 列。
  - 分区列表 `p14:sectionLst` 缺失 / 损坏 / 缺字段时页网格平铺（返回空数组），不阻断打开。
  - 复制文本抽取口径（页标题 / 正文块去重 / 形状 / 表格 / 图表 / SmartArt）以纯函数单测锁定。

## 冲突显式

- **`.viewer-scope` 1200px vs drawio 全幅**：drawio 已豁免，pptx 未豁免 → 本 change 仅 pptx 作用域豁免。
- **既有 100%=列宽 vs 新 100%=960px**：基准值变化，交互（⌘0 / 滚轮 / 捏合 / 会话记忆）不变。
- **`1.8605cqw` 字号比例**：960px 基准下沿用，不改公式。
- **选中集 vs activeIndex**：新增 `selected` / `anchor` 与既有 `activeIndex` 并存，当前页视觉保留可叠加。
- **设计台账缺口**：`decisions.md` 无对应条目 → 末尾追加 2 行（append-only）。
- **AI 窗口**：不在本期范围，仅预留扩展点。
- **空文本**：不写剪贴板 + 可读提示，避免静默覆盖。

## 验收锚点 overview

锚点全表见 `openspec/changes/pptx-pages-view/anchors.md`（R-1..R-5）。要点：

- R-1 页面宽度自适应（A-1.1 宽窗格全幅 + 960px 基准 / A-1.2 窄窗格自动缩 + 缩放保留）。
- R-2 幻灯片浏览视图与多选（A-2.1 页网格与分区 / A-2.2 多选四态与选中边框 / A-2.3 双击页回到阅读视图定位）。
- R-3 缩略图多选（A-3.1 缩略图多选与共享选中集）。
- R-4 复制选中页全部内容（A-4.1 复制选中页全部内容 / A-4.2 未选不劫持与无文本提示）。
- R-5 汇验与真机清单（A-5.1 全量汇验与真机清单）。
