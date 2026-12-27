# design — pptx-pages-view

spec issue: [#3302](https://github.com/jianxi-dev/clairis/issues/3302)（`## 输入对账（5 行）` 已确认：全按默认；#2 为幻灯片浏览视图（选择 PPT 页，不是对象列表，用户补充 WPS 里叫「幻灯片浏览」并附截图）；#4 复制选中 PPT 页里的全部内容，2026-12-27 用户确认）。基线 `origin/main` `58d51437`。

## Context

用户 2026-12-27 提出 PPT 新增需求，现状缺口：

- **页面宽度**：`src/styles/viewers.css:24-42` `.viewer-scope { max-width: var(--type-measure-wide); margin-inline: auto; ... }`（1200px）约束所有 viewer；`viewers.css:1544` `.viewer-scope.drawio-readonly { max-width: none; margin-inline: 0; }` 只豁免 drawio，pptx 未豁免。`.pptx-slides-inner`（`viewers.css:729-736`）宽 = `zoom * 100%`（`PptxViewer.tsx:3118-3120` inline），100% 即父列宽；`viewers.css:807` `font-size: 1.8605cqw` 按画布宽推算字号。
- **浏览视图**：现只有左侧缩略图栏（`PptxViewer.tsx:3075-3092` 单选 `<button onClick={() => goToSlide(i)}>` + `.is-active`）与正文竖向页流（`:3110+` `.pptx-slides`），无 WPS 式页网格；`activeIndex`（`:2498`）/ `goToSlide`（`:2591`）/ `selectSlide`（`:2604`）为既有页定位能力。
- **缩放**：`PptxViewer.tsx:2931` `<ViewerZoomBar>`（useViewerZoom: 0.5–3，⌘+/⌘-/⌘0，Ctrl+wheel，pinch，per-session memory）。
- **选中态**：`viewers.css:762-765` `.pptx-slide-active .pptx-slide-canvas { box-shadow: var(--viewer-selected-shadow); }`；`viewers.css:1856` `.pptx-thumbnail.is-active` accent 边。
- **数据模型**：`PptxShape.kind`（shape/image/table/line/chart/diagram/ole）、`shapeId`、`paragraphs`、`table`、`chart`、`diagram`、`ole`（无 `name`）；`PptxSlide`（`title`、`blocks`、`width`、`height`、`background`、`backgroundFill`、`backgroundImage`、`shapes`、`animations`、`diagnostics`，camelCase）。
- **Rust**：`pptx_viewer.rs` `parse_slide_order`（~1144）按 `ppt/presentation.xml` `p:sldIdLst` + rels 排序，无 `p14:sectionLst` 解析；`read_pptx_document`（~1628）注册于 `lib.rs:767` 与 `permissions/app-commands.toml:157`。
- **剪贴板**：`navigator.clipboard.writeText`（编辑器工具条）/ 图片剪贴板（`VideoPlayer.tsx`）先例；无 PPT 复制。
- **AI 窗口**：右侧 Agent 边栏；`openspec/specs/ai-entry/spec.md:63` 上下文 chip 仅 当前文档 / 选区(CM6) / 附加浏览器页签 / 数据源；无 pptx 选区上下文。
- **既有规格**：`openspec/specs/reading/spec.md:1218-1310` pptx 只读 / 零执行 / 受控节点 / 只读视图；`:1803+` pptx 演示；无查看器宽度 / 幻灯片浏览 / 多选 / 复制要求。

## Goals / Non-Goals

**Goals**

- pptx 作用域去 1200px 居中列宽上限（对齐 drawio 全幅），960px 为 100% 基准，窗格 <960 自动等比缩到可用宽（无横向滚动），≥960 保持 960 居中；既有缩放全部保留。
- 工具条「幻灯片浏览」开关切出页网格（页码 + 缩略图 + 分区标题分组）；单击 / Ctrl/⌘ / Shift / 拖拽圈选多选；选中页 `--app-accent` 边框线；双击页回阅读视图定位。
- 缩略图栏同款多选，与幻灯片浏览共享选中集；Ctrl/Shift 不切页不滚动。
- 选中页后 ⌘C / 复制按钮把所选页全部可读文本按页序写入系统剪贴板；未选中不劫持；空文本提示不写剪贴板；文件字节不变。

**Non-Goals**

- 不实现「发送到 AI 窗口」链路（后续考虑，仅预留扩展点）。
- 不改 Markdown / 其他 viewer（drawio / excalidraw / docx / xlsx 等）列宽与缩放。
- 不改 PPTX 只读 / 零执行 / 受控节点边界。
- 不新增可配置字段 / 配置文件 / 主题 token。
- 不做对象级（形状）多选 / 复制；不做 PPTX 编辑 / 回写。

## 决策

### D1 页面宽度自适应

**根因**：`.viewer-scope`（`viewers.css:24-42`）给所有 viewer 加 1200px 居中列宽上限，pptx 未像 drawio（`viewers.css:1544`）那样豁免；`.pptx-slides-inner` 宽 = `zoom * 100%`（100% 即父列宽），窗格变窄时画布不会自动缩到可用宽。

**决策**：仅 pptx 作用域 `.viewer-scope.pptx-readonly { max-width: none; margin-inline: 0; }`（对齐 drawio 全幅先例）；`.pptx-slides-inner` 宽 = `calc(min(960px, 100%) * zoom)` 且 `margin-inline: auto`：100% 基准 960px；窗格 <960 时 100% 自动缩到窗格可用宽（无横向滚动）；≥960 保持 960 居中；zoom>1 可超过窗格并产生滚动。保留 `1.8605cqw` 字号比例、0.5–3 zoom、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合、会话级 zoom 记忆；不改其他 viewer / Markdown 列宽。

**替代方案**：全局去 `.viewer-scope` 上限（否决——影响 Markdown / 其他 viewer 列宽，超出本 change 范围）；固定 960px 不缩放（否决——窗格 <960 会产生横向滚动，违背「自动缩放」）。

**约束**：只改 pptx 作用域；不改只读 / 零执行边界；`1.8605cqw` 字号比例保持。

### D2 幻灯片浏览视图

**根因**：现无页网格视图，只有缩略图栏（单选）与正文竖向页流；用户要 WPS 式「幻灯片浏览」（选择 PPT 页）。

**决策**：工具条新增「幻灯片浏览」开关（`data-testid="pptx-sorter-toggle"`，aria-pressed）；进入后主区域显示页网格（每项 `SlideCanvas thumbnail` + 上方页码；隐藏左侧缩略图栏避免重复）；有分区按分区标题分组（见 D3），无分区 / 解析失败平铺；双击页回到阅读视图并定位该页（`pendingScrollRef` / `goToSlide`）；切换视图保留选中集，退出清除页网格 DOM（无残留）。

**替代方案**：复用左侧缩略图栏放大（否决——无法呈现 WPS 式页网格与分区标题，且与正文阅读视图冲突）；新增独立页签（否决——超出「工具条开关切换主区域」需求）。

**约束**：只读；选中集跨视图共享（D4）；退出无 DOM 残留。

### D3 分区解析

**根因**：`pptx_viewer.rs` 只解析 `ppt/presentation.xml` 的 `p:sldIdLst` 页序，无 `p14:sectionLst` 分区信息；WPS 幻灯片浏览按分区标题分组。

**决策**：Rust 新增只读 Tauri 命令 `read_pptx_sections(path) -> Vec<PptxSection>`（字段 `name`、`slideIndices` camelCase，0-based 页序号），解析 `ppt/presentation.xml` 中 `p:extLst` → `p14:sectionLst` 的 `p14:section@name` 与其 `p14:sldId@id`（经 presentation `p:sldIdLst/p:sldId@id` 映射到 slide 顺序索引）；无分区 / 损坏 / 缺字段返回空数组，不影响打开；注册 `lib.rs` + `permissions/app-commands.toml`；零网络、零执行；拆辅助纯函数 + Rust 单测（有分区 / 无分区 / 损坏降级）。

**替代方案**：前端解析 pptx zip（否决——违反零执行 / 受控节点边界，且重复 Rust 已有解析能力）；不分组（否决——与 WPS 截图分区标题不符）。

**约束**：只读命令；零网络 / 零执行；serde camelCase 与前端一致；解析失败降级为空数组。

### D4 选中模型

**根因**：现只有 `activeIndex`（当前页）与缩略图 `.is-active`，无多选维度；缩略图点击即切页，无法跳选 / 连选 / 圈选。

**决策**：`selected`（Set<number> 页序号）+ `anchor`（Shift 锚点）+ 既有 `activeIndex`（当前页）。无修饰键单击 = 单选 `{i}` 并设当前页（缩略图栏同时 `goToSlide(i)` 滚动，页网格不滚动阅读列表）；Ctrl/⌘ = 切换项、不切页不滚动；Shift = 从 anchor（空则 activeIndex）到 i 的区间连选、不切页不滚动；空白拖拽矩形 = 选中与矩形相交的页（无修饰键替换选中集，Ctrl/⌘ 追加）；选中页用 `outline: 2px solid var(--app-accent)`（`outline-offset: 2px`，不改变布局）；当前页既有样式（`.pptx-thumbnail.is-active` / `.pptx-slide-active` 光晕）保留可叠加；选中集在幻灯片浏览与缩略图栏共享；进入 / 退出幻灯片浏览或切页签时不清空选中集（页签卸载清空）。

**替代方案**：复用 `activeIndex` 单值（否决——无法多选）；每次选择都切页（否决——用户明确 Ctrl/Shift 不切页）。

**约束**：选中集与当前页解耦；不改变布局（用 outline 而非 border）；跨视图 / 跨页签生命周期明确。

### D5 复制页内容

**根因**：现无 PPT 整页复制能力；`PptxSlide` 已含标题 / 正文块 / 形状 / 表格 / 图表 / SmartArt 数据，但无统一文本序列化。

**决策**：新增纯函数模块 `src/lib/pptxPageText.ts`，导出 `slidePageText(slide)` 与 `selectionPageText(slides, indices)`。每页文本抽取顺序：页标题 / 正文块（沿用与 `uncoveredSlideText` 相同的未覆盖去重口径，避免与形状文本重复）→ 形状段落 runs 文本 → 表格单元格段落文本 → 图表标题 + 分类 + 系列名（+ 值可选）→ SmartArt 节点文本；按 `\n` 连接、过滤空文本。多页：每页前加 `第 N 页` 行（N 为 1-based），页间空行；单页不写页头。`PptxViewer.tsx`：工具条「复制」按钮 `data-testid="pptx-copy-selected"`（`selected.size >= 1` 时启用；选中计数可显示 `已选 N 页`），点击或 ⌘C/Ctrl+C 复制（仅当 `selected.size >= 1` 且 `window.getSelection()?.toString()` 为空时拦截；输入态 / 内容可编辑元素不拦截）；写入 `navigator.clipboard.writeText(text)`；无文本 → 不写剪贴板 → `mediaNotice`（`role="alert"`）提示「所选页没有可复制的文本」；成功后可短暂显示「已复制 N 页」（1.5s 复位）；只读不改原文件；预留发送 AI 窗口（后续）复用同一纯函数。

**替代方案**：复制 DOM 文本（否决——含页码 / 装饰，且顺序不可控）；劫持原生复制不区分选区（否决——会覆盖用户在形状内的正常复制）。

**约束**：只读；未选中不劫持 ⌘C；空文本不写剪贴板；文件字节不变；纯函数可单测。

## 数据面

本 change 触及「菜单 / 开关 / 快捷键关键词」等触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 / D2 / D4 / D5（design-system:§7.1；ledger:pptx 页面基准宽与全幅 / pptx 幻灯片浏览与多选选中态） | 工具条开关 / 页网格 / 选中边框线 / 复制按钮 | 沿用既有工具条与缩放机制，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件；选中集为组件内存态 |
| 校验 | 分区解析降级（D3）/ 复制文本非空（D5） | `p14:sectionLst` 缺失返回空数组 / 空文本不写剪贴板 | 只校验降级与空值，不落配置 |
| 桥接 | 只读 Tauri 命令 `read_pptx_sections`（D3）/ `navigator.clipboard.writeText`（D5） | 新增只读命令 + 既有剪贴板 API | 分区命令只读解析，零网络零执行；剪贴板走系统 API，不落配置 |
| 消费 | 视图层页网格 / 选中态 / 复制按钮（D2 / D4 / D5） | 现有 `SlideCanvas` / `useViewerZoom` / 工具条 | 只消费现有组件与 API，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（1200px 列宽 / 单选缩略图 / 无复制），不破坏既有配置 |

## 视觉与设计系统

- `docs/design/system/decisions.md` 末尾追加 2 行台账（append-only，5-cell 风格）：
  - `pptx 页面基准宽与全幅（pptx-pages-view）`：仅 pptx 作用域去 `.viewer-scope` 1200px 居中上限全幅（对齐 drawio）；幻灯片 100% 基准显示宽 **960px**（高按页比例，16:9 即 960×540）；窗格 <960 等比缩到可用宽（无横向滚动），≥960 保持 960px 居中；缩放 100% = 960px；继承 `1.8605cqw` 字号比例；来源 pptx-pages-view / #3302。
  - `pptx 幻灯片浏览与多选选中态（pptx-pages-view）`：幻灯片浏览页网格（`SlideCanvas` 缩略图 + 上方页码；有 `p14:sectionLst` 时按分区标题分组）；每页项圆角 `--radius-6`、网格间距 `--space-16`、页码 `--fs-12` / `--app-text-2`；多选选中页以边框线 `outline: 2px solid var(--app-accent)`（offset 2px）标示，缩略图栏同款；当前页既有 `--viewer-selected-shadow` / `is-active` 标记保留可叠加；来源 pptx-pages-view / #3302。
- 票面视觉锚点：1.1 / 1.2 / 1.3 用 `ledger:pptx 页面基准宽与全幅` 或 `ledger:pptx 幻灯片浏览与多选选中态`；1.4 / 2.1 用 `design-system:§7.1 控件密度`。

## 验收锚点

R-1..R-5 全表见 `openspec/changes/pptx-pages-view/anchors.md`：

- R-1 页面宽度自适应：A-1.1 宽窗格全幅 + 960px 基准；A-1.2 窄窗格自动缩 + 缩放保留。
- R-2 幻灯片浏览视图与多选：A-2.1 页网格与分区；A-2.2 多选四态与选中边框；A-2.3 双击页回到阅读视图定位。
- R-3 缩略图多选：A-3.1 缩略图多选与共享选中集。
- R-4 复制选中页全部内容：A-4.1 复制选中页全部内容；A-4.2 未选不劫持与无文本提示。
- R-5 汇验与真机清单：A-5.1 全量汇验与真机清单。

## 风险与真机

- **WKWebView 剪贴板权限**：`navigator.clipboard.writeText` 在 WKWebView 可能受权限 / 用户手势约束，headless 不复现；需真机确认。
- **拖拽圈选手感**：空白拖拽矩形圈选的阈值 / 滚动冲突在 headless 不完全复现；e2e 只作防退化守卫，真机确认。
- **滚动与缩放**：页网格滚动、960px 基准缩放、zoom>1 超窗格滚动在 WKWebView 的锚定 / 光标揭示差异需真机确认。
- **e2e 定位**：e2e 只作防退化守卫，不作为真机验收证据；交付说明须写明「需真机确认」。
- **数据面**：无新增可配置字段 / 配置文件，`cw-data-surface.sh new` 期望 SKIP 或六栏说明（见上）。
- **分区解析失败降级**：`p14:sectionLst` 缺失 / 损坏返回空数组，页网格平铺，不阻断打开。
- **真机清单**：`.artifacts/pptx-pages-view/real-device-checklist.md` 含「需真机确认」项（见 tasks 2.1）。
