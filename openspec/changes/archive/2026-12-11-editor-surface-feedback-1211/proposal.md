## Why

2026-12-11 一批 MD 文档批阅反馈共 32 条，经对账表逐条处置后，12 条落在编辑器界面上（spec issue #2442：https://github.com/jianxi-dev/clairis/issues/2442）。这 12 条跨 5 个面：页签信息窗对非 markdown 文档仍渲染字段行、横向滑入相邻页签时信息窗先消失再重现；文档属性字段名清除钮在框外且默认宽度不足、清空后缩窄，改类型菜单仍露「单选」，头部「+ 添加字段」与「更多」菜单重复，托管日期字号与「文档属性」标题不一致、C/M 角标不够小且未斜体，只有创建/修改日期的文档仍显示折叠标题行而非完全隐藏；标注 emoji 在预览态被按类型绘制的 Unicode 字形覆盖；下划线面板 8 线型未按 4+4 两排；嵌入视频控制条默认常显、旋转 180° 不适配、嵌入态仍显示全屏/满宽/左右箭头组，且两态都不能调整窗口大小。本 change 只承载这 12 条需求 / 优化；16 条缺陷行、3 条基线复验行、2 条 1209 复用行不在本 change 范围。

## What Changes

- **页签信息窗字段行过滤（#3）**：信息窗的「隐藏字段 / N 个字段 / ⌘⇧Y」行保留 P-11「仅活动页签」条件，叠加「仅 markdown 文档」AND 过滤；非 markdown 文档即使为活动页签也不渲染该行。
- **页签信息窗平滑切换（#4）**：指针从 A 页签横向滑入 B 页签时，信息窗保持单实例挂载，锚点随悬停页签平移、内容直接切换，不出现「先消失再重现」的空窗。
- **字段名清除钮与宽度（#9）**：清除钮移到录入框内右侧；录入框默认宽 10 个汉字；新增字段后清空内容，录入框宽度不缩窄。
- **两处隐藏单选（#10）**：修改字段类型菜单与新增字段选择区都隐藏「单选」；存量单选字段仍按原类型显示与编辑。
- **移除头部添加字段（#11）**：移除面板头部「+ 添加字段」按钮，添加入口只保留「更多」菜单项。
- **托管日期字号与角标（#13）**：footer 托管日期字号对齐「文档属性」标题；日期后 C/M 角标缩小一档并改斜体。
- **仅日期完全隐藏 + hover 显示（#14）**：只有创建 / 修改日期的文档，属性面板默认完全隐藏（不渲染折叠标题行），鼠标滑入才显示；本条取代 #2360 的折叠标题行口径。
- **下划线 4+4 两排（#20）**：线型面板第一排 4 个基础线型（实线 / 虚线 / 点线 / 波浪），第二排 4 个新增（空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔）。
- **嵌入视频控制条默认隐藏（#26）**：编辑态 / 预览态嵌入视频默认不显示控制条，指针移入视频区域才显示。
- **旋转 180° 适配（#27）**：旋转 0/90/180/270 都按容器适配，180° 不出现黑边错位。
- **嵌入态隐藏全屏 / 满宽 / 左右箭头组（#30 一半）**：MD 内嵌视频控制条隐藏全屏、满页面宽度与左右箭头（上一集 / 下一集）按钮；独立视频页签保留。
- **嵌入视频两态可调整窗口大小（#31）**：编辑态与预览态的嵌入视频都提供窗口大小调整（拖拽手柄），并复用现有 `{width=…}` 语法持久化到文档。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `doc-property-panel`：修订 P-3（改类型菜单隐藏单选，与新增区一致）；修订 P-10（移除头部「+ 添加字段」，添加入口只留「更多」菜单）；修订 P-11（字段显隐行改为「活动页签 ∧ markdown」双条件）；修订「托管日期样式（斜体 + C/M 下角标）」（字号对齐「文档属性」标题、角标缩小一档并斜体）；修订「字段名录入宽度与清除」（清除钮内嵌右侧、默认 10 汉字宽、清空不缩窄）；修订「文档属性默认折叠策略」（仅日期 / 无用户字段面板完全隐藏 + hover 显示，supersede #2360 折叠标题行口径）。
- `navigation`：修订「页签条与格头」之页签名信息窗字段显隐行（非 markdown 不渲染）；新增信息窗横向平滑切换（单实例挂载、锚点随悬停页签平移）。
- `editing`：修订 E-60（13 类标注预览态显示用户在编辑态所选 emoji，抑制按类型绘制的 Unicode 字形）；修订「下划线线型扩展与线条位置」（面板 4+4 两排）。
- `file-management`：修订 C-6（嵌入态控制条默认隐藏 + hover 显示；旋转 0/90/180/270 全适配；嵌入态隐藏全屏 / 满宽 / 左右箭头组；编辑态与预览态嵌入视频可调整窗口大小）。

## Impact

- 前端：`src/components/TabInfoPopover.tsx`、`src/components/TabBar.tsx`、`src/components/Content/DocPropertyBar.tsx`、`src/styles/doc-property.css`、`src/lib/propFieldTypes.ts`、`src/editors/orchestration/capsule-toolbar.ts`、`src/styles/editor.css`、`src/styles/reader.css`、`src/editors/callout-attrs.ts`、`src/editors/decorations/callout.ts`、`src/components/Content/VideoPlayer.tsx`、`src/styles/player.css`、`src/editors/decorations/image.ts`、`src/editors/decorations/fileEmbed.ts`、`src/renderers/markdown.ts`、`src/components/Content/mediaSlotHydrate.tsx`、`src/components/Content/previewMedia.tsx`。
- 数据面：本批命中信号为菜单项 / 图标 / 工具条按钮集 / 字段名与文档属性字段，但改动均落在组件内渲染与代码内常量（`PICKABLE_TYPES` / `UNDERLINE_STYLES` / 控制条 `controls` 数组），不改 `menus.default.json` / `icons.default.json` / `config.rs`；六栏表登记真实落点（见 design.md「数据面」）。
- 测试：`src/__tests__/**`、`e2e/**`（UI 票产出 `state-coverage.json`）。
- 无新外部依赖；无数据库迁移；不改动 `openspec/specs/` 主规格（只写本 change delta）。
- 范围外（不在本 change）：16 条缺陷行（#5/#6/#8/#15/#16/#17/#18/#21/#22/#23/#24/#25/#28/#29/#30a/#32，走缺陷线 DQ-1..DQ-5）、3 条基线复验行（#1/#2/#7，#2369/#2364/#2360 已合并 origin/main，本批以 origin/main 复验，仍缺才补码）、2 条 1209 复用行（#12 数字 123 图标、#19 时分滚轮循环空白，复用 `doc-property-feedback-1209` 3.2 / 2.2，本批只验收不重复建票）。
