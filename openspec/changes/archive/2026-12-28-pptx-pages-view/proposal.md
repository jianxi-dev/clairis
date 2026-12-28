## Why

用户 2026-12-27 提出 PPT 新增需求（spec issue [#3302](https://github.com/jianxi-dev/clairis/issues/3302) 输入对账 5 行已确认：全按默认；#2 为幻灯片浏览视图（选择 PPT 页，不是对象列表，用户补充 WPS 里叫「幻灯片浏览」并附截图）；#4 复制选中 PPT 页里的全部内容）：

- PPTX 查看器受 `.viewer-scope` 1200px 居中列宽上限约束（drawio 已全幅豁免，pptx 未豁免），窗格变窄时不能自动缩放，与 drawio 体验不一致；
- 无 WPS 式「幻灯片浏览」页网格，无法在页级别单选 / 圈选 / Ctrl 跳选 / Shift 连选，选中效果无边框线；
- 左侧缩略图栏仅单选（点击即切页），不能多选；
- 无整页复制能力，选中内容后无法复制所选页全部内容；
- 发送到 AI 窗口用户明确「后续考虑」，本期暂缓。

## What Changes

- **页面宽度自适应**：仅 pptx 作用域 `.viewer-scope.pptx-readonly { max-width: none; margin-inline: 0; }`（对齐 drawio 全幅先例）；`.pptx-slides-inner` 宽 = `calc(min(960px, 100%) * zoom)` 且 `margin-inline: auto`（100% 基准 960px；窗格 <960 时 100% 自动缩到窗格可用宽；≥960 保持 960 居中；zoom>1 可超过窗格并产生滚动）；保留 `1.8605cqw` 字号比例、0.5–3 zoom、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合、会话级 zoom 记忆；不改其他 viewer / Markdown 列宽。
- **幻灯片浏览视图**：工具条新增「幻灯片浏览」开关（`data-testid="pptx-sorter-toggle"`，aria-pressed）；进入后主区域显示页网格（每项 `SlideCanvas thumbnail` + 上方页码；隐藏左侧缩略图栏避免重复）；有分区按分区标题分组（见下），无分区 / 解析失败平铺；双击页回到阅读视图并定位该页；切换视图保留选中集，退出清除页网格 DOM（无残留）。
- **分区解析（Rust）**：新增只读 Tauri 命令 `read_pptx_sections(path) -> Vec<PptxSection>`（字段 `name`、`slideIndices` camelCase，0-based 页序号），解析 `ppt/presentation.xml` 中 `p:extLst` → `p14:sectionLst` 的 `p14:section@name` 与其 `p14:sldId@id`（经 presentation `p:sldIdLst/p:sldId@id` 映射到 slide 顺序索引）；无分区 / 损坏 / 缺字段返回空数组，不影响打开；注册 `lib.rs` + `permissions/app-commands.toml`；零网络、零执行；拆辅助纯函数 + Rust 单测。
- **选中模型**：`selected`（Set<number> 页序号）+ `anchor`（Shift 锚点）+ 既有 `activeIndex`（当前页）。无修饰键单击 = 单选 `{i}` 并设当前页（缩略图栏同时 `goToSlide(i)` 滚动，页网格不滚动阅读列表）；Ctrl/⌘ = 切换项、不切页不滚动；Shift = 从 anchor（空则 activeIndex）到 i 的区间连选、不切页不滚动；空白拖拽矩形 = 选中与矩形相交的页（无修饰键替换选中集，Ctrl/⌘ 追加）；选中页用 `outline: 2px solid var(--app-accent)`（`outline-offset: 2px`，不改变布局）；当前页既有样式保留可叠加；选中集在幻灯片浏览与缩略图栏共享；进入 / 退出幻灯片浏览或切页签时不清空选中集（页签卸载清空）。
- **复制页内容**：新增纯函数模块 `src/lib/pptxPageText.ts`，导出 `slidePageText(slide)` 与 `selectionPageText(slides, indices)`；每页文本抽取顺序：页标题 / 正文块（沿用与 `uncoveredSlideText` 相同的未覆盖去重口径）→ 形状段落 runs 文本 → 表格单元格段落文本 → 图表标题 + 分类 + 系列名（+ 值可选）→ SmartArt 节点文本；按 `\n` 连接、过滤空文本；多页每页前加 `第 N 页` 行（N 为 1-based），页间空行，单页不写页头。`PptxViewer.tsx` 工具条「复制」按钮 `data-testid="pptx-copy-selected"`（`selected.size >= 1` 时启用，可显示 `已选 N 页`），点击或 ⌘C/Ctrl+C 复制（仅当 `selected.size >= 1` 且 `window.getSelection()?.toString()` 为空时拦截；输入态 / 内容可编辑元素不拦截）；写入 `navigator.clipboard.writeText(text)`；无文本 → 不写剪贴板 → `mediaNotice`（`role="alert"`）提示「所选页没有可复制的文本」；成功后短暂显示「已复制 N 页」（1.5s 复位）；只读不改原文件；预留发送 AI 窗口（后续）复用同一纯函数。
- **规格修订**：`reading` spec 新增 3 条 requirement（pptx 查看器页面宽度自适应 / pptx 幻灯片浏览视图与多选 / pptx 多选复制页内容），均为 ADDED。

## Capabilities

### Modified Capabilities

- `reading`：新增 3 条 requirement（pptx 查看器页面宽度自适应；pptx 幻灯片浏览视图与多选；pptx 多选复制页内容），经 `## ADDED Requirements` 并入 `reading` capability。

### New Capabilities

- 无（不新增独立 capability；3 条 requirement 全部并入既有 `reading`）。

## Impact

- **前端**：`src/components/Content/PptxViewer.tsx`（幻灯片浏览开关 / 页网格 / 选中模型 / 复制按钮与快捷键 / 双击返回）、`src/styles/viewers.css`（pptx 全幅豁免、960px 基准、页网格与选中边框线样式）、`src/lib/pptxPageText.ts`（新增纯函数）；既有 `ViewerZoom` / `useViewerZoom` 不改语义。
- **Rust**：`src-tauri/src/pptx_viewer.rs`（新增只读分区解析命令 `read_pptx_sections` + 辅助纯函数）、`src-tauri/src/lib.rs`（注册命令）、`src-tauri/permissions/app-commands.toml`（权限登记）。
- **设计系统**：`docs/design/system/decisions.md` 末尾追加 2 行台账（append-only）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无新增可配置字段 / 配置文件（见 design.md `## 数据面`；`cw-data-surface.sh new` 期望 SKIP 或六栏说明）。
- **兼容性**：PPTX 只读 / 零执行 / 受控节点边界不变；不改 Markdown / 其他 viewer 列宽与缩放；复制只读，文件字节不变；发送到 AI 窗口不在本期范围。
- **基线**：`origin/main` `58d51437`。
- **相关文档**：需求定义 `docs/requirements/pptx-pages-view/requirements.md`；输入包 `docs/requirements/pptx-pages-view/input-package.md`；设计 `openspec/changes/pptx-pages-view/design.md`；任务 `openspec/changes/pptx-pages-view/tasks.md`；验收锚点 `openspec/changes/pptx-pages-view/anchors.md`。
