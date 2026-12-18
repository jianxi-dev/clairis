# editor-feedback-1218 — 编辑器反馈 2026-12-18（10 条）

spec issue: #2827

## Why

2026-12-18 用户编辑器测试反馈 10 条（batch 对账见 spec issue `## 输入对账`，全按默认处置）：页签「刷新」对 MD 文件空转且名称不符直觉；滚动出界露出黑色底；空行「+」新增菜单随鼠标落点抖动；转换手柄垂直对齐口径不一（标题顶部对齐、高亮/标注/表格垂直居中）且任务/视频/引用三类块型图标映射错位；嵌套高亮/标注块无手柄（暂缓挂靠 container-wysiwyg-editing）；任务列表 Tab 缩进量级与 CSS 失配、光标落点异常、行首退格语义错误、编辑/预览解析不一致、预览嵌套任务多出列表符号；下划线「恢复默认」对带 style 的标签失效；格式刷外溢连刷致系统卡死（P0）；撤销误弹文字工具条。

## What Changes

- **页签重新加载**：菜单项「刷新」改名「重新加载」；修两层空转根因（脏页签直接 return 不动作、内容未变不推 contentRevision 编辑器不重灌）；脏页签弹确认后以磁盘为准重灌。
- **滚动黑区**：预览滚动容器与浏览器页签补 `overscroll-behavior`，html/body 铺主题底色兜底；WKWebView rubber-band 需真机确认。
- **新增手柄菜单锚定**：空行「+」菜单从指针坐标改为手柄元素矩形锚定（贴右缘向右、纵向随手柄），hover 与按压两条路径统一。
- **转换手柄顶部对齐**：WIDGET_SELECTOR 块（高亮/标注/表格/引用）从垂直居中统一为与块顶部对齐，与标题/段落/列表行盒口径一致；图片/视频手柄保持 E-17 锚点不动。
- **转换手柄图标**：修 block-model 块型判定三处漏判（任务判为 list、视频未识别为媒体块、引用未识别），映射表本身不改。
- **任务列表编辑态**：Tab 缩进量级与 CSS 每级 1.5em 对齐；光标落在 checkbox 之后正文处；行首退格先退层再合并。
- **任务编辑/预览一致**：统一深度真相源（树深度 vs 行启发 vs marked 缩进解析）；预览嵌套任务前不出现多余列表符号。
- **下划线恢复默认**：restore 分支剥离带 style 属性的下划线标签，修 diff 区间错位与折叠选区兜底。
- **格式刷状态机**（P0 卡死）：段落夹取 + 重入守卫 + 下划线应用从整篇重写收敛为选区邻域；「下滑图标变红」随票真机复现排查。
- **撤销静默**：工具条显示分支加 undo/redo 事务守卫（floating + horizontal 两套）。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：修订 E-17 块手柄垂直对齐（统一顶部）与空行「+」菜单锚定口径；新增格式刷行为契约（段落夹取、重入守卫、粘滞终止）；新增任务列表缩进/光标/退层契约；新增任务列表编辑态与预览态解析一致；新增下划线恢复默认契约；新增撤销不弹选区工具条。
- `navigation`：修订页签右键菜单「刷新」项（改名「重新加载」+ MD 重灌语义 + 脏页签确认）。
- `browser-tab`：新增滚动出界底色兜底条款。

## Impact

- 前端：`src/components/TabBar.tsx`、`src/stores/index.ts`、`src/components/Content/ContentArea.tsx`、`src/components/Content/BrowserView.tsx`、`src/editors/orchestration/block-handle.ts`、`src/editors/block-model.ts`、`src/editors/orchestration/floating-toolbar.ts`、`src/editors/orchestration/horizontal-toolbar.ts`、`src/editors/orchestration/capsule-toolbar.ts`、`src/editors/smart-input.ts`、`src/editors/list-number.ts`、`src/editors/decorations/list.ts`、`src/editors/orchestration/toolbar-shared.ts`。
- 数据面：`src-tauri/src/resources/menus.default.json`（页签菜单项 label 改名，唯一真实数据面；floating-toolbar/block-handle 的改动为行为修复非可配置面，对应票写 `**数据面**: 无`）。
- 测试：`src/__tests__/**`、`e2e/**`；中汽文档（桌面）作 #6/#7/#8 回归样本。
- 不改动 `openspec/specs/` 主规格（只写本 change delta）；无新外部依赖；无数据库迁移。
