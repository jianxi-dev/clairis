# 验收锚点 — drawio-sidebar-picker-fixes

> 无原型 change；来源为用户一手反馈（[Image 1] / [Image 2] / [Image 3]）与 design D1–D3。

## R-1 折叠/展开单状态切换（design D1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 单个上下三角切换图标 | 侧栏搜索右侧仅有 2 个操作按钮（切换 + 更多图形）；任意分类展开时切换按钮 title 为「折叠所有」且 SVG path `d` 为向上三角 `M8 4l5 8H3z`；点击后所有分类收起、title 变为「展开所有」、path 变为向下三角 `M8 12L3 4h10z`；再点击恢复展开并回到向上三角 | 决策:D1;一手观察:反馈#1 |

## R-2 右侧格式面板布局（design D2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 右侧格式面板不被左侧栏规则拉满高度 | 打开格式面板后 `.geFormatContainer .geFormatTitleContainer` 计算高度为 `34px`（非整屏）；`.geFormatTitle` 列宽与面板宽度紧凑且样式设置区在正常纵向位置；左侧栏滚动规则仅匹配 `.geSidebarContainer:not(.geFormatContainer, .mxWindowPane *) > div:first-child` | 决策:D2;一手观察:反馈#2 |

## R-3 形状选择浮层关闭与预览方向（design D3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 鼠标离开浮层立即关闭且无残留 | 显示 `.geShapePicker` 并悬停条目出现预览后，将鼠标移到浮层外：`.geShapePicker` 数量严格等于 0、预览 `.geSidebarTooltip` 不可见、`ui.shapePicker == null`；再次显示新浮层后页面浮层数量仍 = 1 | 决策:D3;一手观察:反馈#3 |
| A-3.2 | exact | 预览按展开方向显示在浮层外侧 | 浮层标记 `data-biaoyue-picker-dir="east"` 时预览 left ≥ 浮层 right + 4；标记 `west` 时预览 right ≤ 浮层 left - 4；`north`/`south`/空时预览位于左右不重叠一侧且 left ≥ 8、right ≤ viewport 宽 - 8 | 决策:D3;一手观察:反馈#3 |
