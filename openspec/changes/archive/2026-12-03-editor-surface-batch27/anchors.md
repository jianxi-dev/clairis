# 验收锚点 — editor-surface-batch27

锚点来源：spec issue #2015（输入对账行 1 / 3 / 4 / 5 / 6）+ 现状一手观察（`OutlineMenu.tsx:638` / `outlineResize.ts:25` / `search-float.css:4` / `table.ts:1735` / `SearchReplacePanel.tsx:311/398`）+ `design.md` D1–D5。R-1…R-5 对应 5 条 change 线（行 1 / 3 / 4 / 5 / 6）；kind 仅取 exact / state-machine（本批无 perceptual，无 baseline 图）。

## R-1 大纲拖拽高度真正生效（行 1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 拖拽大纲面板下缘把手向上拖高，面板高度真实增大 | '高度变化量 > 0' | issue#2015 |
| A-1.2 | state-machine | 拖高后可拉至接近窗格底（超 420 不被压回） | '高度 > 420 且 ≤ 窗格可用高' | issue#2015 |
| A-1.3 | exact | 未拖拽过的默认态高度上限仍为 420 | 'max-height ≤ 420' | spec:capture:D-1 |

## R-2 大纲缩放把手扩为 w / sw（行 3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 拖左缘把手面板左移变宽、右缘锚死 | '宽度增大且左缘 x 左移' | issue#2015 |
| A-2.2 | state-machine | 拖左下角把手面板左移变宽变高 | '宽度与高度均增大' | issue#2015 |
| A-2.3 | state-machine | 左缘拖拽钳制不越窗格左界 | '面板左缘 x ≥ 窗格左缘 x' | spec:capture:D-1 |

## R-3 命中高亮实底高对比（行 4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 命中标记底为实底（非透明 / 非半透明浅底） | 'background-color 非 transparent 且非 rgba alpha<1' | design-system:§6 |
| A-3.2 | state-machine | 代码块 / 引用标注 / 高亮块内命中词一眼可辨 | '命中标记节点存在且底色与块底色不同' | issue#2015 |
| A-3.3 | exact | 亮暗双主题命中标记均可辨识 | '两主题下命中标记底色均为实底' | design-system:§6; §7.8 |

## R-4 编辑态表格内命中高亮（行 5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 编辑态表格单元格内命中词渲染命中标记 | '单元格内命中标记节点数 = 命中数' | issue#2015 |
| A-4.2 | exact | 表格命中标记与正文同一视觉语义（同一 token 对） | '底色 = --app-accent-fill 解析值' | design-system:§6 |
| A-4.3 | state-machine | 文档变更后装饰重建时命中区间重算正确 | '变更后命中标记节点数与新命中数一致' | spec:search-replace-float:S-7 |

## R-5 预览态正文命中持久高亮（行 6）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 预览态搜索多次命中词，预览正文全部命中渲染标记 | '预览命中标记节点数 = 命中数' | issue#2015 |
| A-5.2 | state-machine | 修改查询后旧标记移除、新标记出现 | '旧标记节点数 = 0 且新标记节点数 = 新命中数' | spec:reading:预览态正文命中高亮 |
| A-5.3 | state-machine | 清空 / 关闭浮窗后预览标记归 0 | '预览命中标记节点数 = 0' | spec:reading:预览态正文命中高亮 |
| A-5.4 | state-machine | 切到编辑态后预览标记已移除、编辑态按自身状态渲染 | '预览标记 = 0 且编辑态标记与编辑态命中数一致' | spec:reading:预览态正文命中高亮 |
