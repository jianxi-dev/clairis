# Design — 折叠单图标 / 右格式面板 / 形状选择浮层

## 决策

### D1 折叠/展开合并为单个状态切换图标

- 移除两个独立操作按钮，仅保留「折叠/展开切换」+「更多图形」两个按钮。
- 切换按钮根据当前展开状态动态显示实心三角箭头：任意可见分类已展开时显示向上三角 `▲`（title/aria-label = 折叠所有），点击折叠全部分类；所有分类均收起时显示向下三角 `▼`（title/aria-label = 展开所有），点击展开全部分类。
- 保持 22px 点击区 / 14px SVG、默认次文本灰色；每次同步展开状态时更新按钮 `title`、`aria-label`、`data-biaoyue-state` 与 SVG 路径，确保磁贴、瀑布标题、搜索清空后的状态变化都同步图标。

### D2 左侧栏滚动规则限定范围（修复右侧格式面板布局）

- 将 `.geSidebarContainer > div:first-child` 的 `height:100%; max-height:100%!important; overflow:hidden auto` 规则限定为 `.geSidebarContainer:not(.geFormatContainer, .mxWindowPane *) > div:first-child`。
- 右侧格式面板同为 `.geSidebarContainer.geFormatContainer`，其首列是 `.geFormatTitleContainer`（原生高度 34px）；不再被左侧栏规则拉满高度，恢复样式/文本/排列三列紧凑布局与底部样式设置区。

### D3 形状选择浮层离开隐藏与预览方向

- 移除上一轮 `ensureShapePickerGrace` 的 `insidePicker` 粘性布尔值与无限延迟行为；改为基于最近鼠标坐标 + 浮层 rect 判断指针是否仍在浮层内：
  - 包装 `showShapePicker`：显示前取消定时器并强制移除已有浮层（保证同一时刻至多一个），记录其第 5 个参数（方向 east/west/north/south）到浮层 `data-biaoyue-picker-dir`。
  - 包装 `hideShapePicker`：指针在浮层内时不隐藏；在浮层外则延迟短宽限（180ms）后再次校验，仍在浮层外才调用原生隐藏；隐藏时同时隐藏侧栏悬停预览 tooltip。
  - 文档捕获 mouseout/pointerout：指针离开 `.geShapePicker` 到非浮层目标时立即取消定时器并原生隐藏 + 隐藏 tooltip；图标区域 mouseover/pointermove 进入浮层时取消隐藏；`pointerleave`/`mouseleave` 离开文档也隐藏。
- 包装 `Sidebar.prototype.getTooltipOffset`：对 `.geShapePicker` 内条目，根据浮层方向选择预览外侧：`west` 放浮层左侧，`east` 放浮层右侧；`north`/`south`/未指定时按浮层在视口左右半区选择空间较大一侧；预览垂直居中对齐浮层并夹紧在视口 8px 内，避免重叠与出屏。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design:D1/D2/D3 | — | 单切换图标、格式面板布局、浮层行为以 D1–D3 为准 |
| 存储 | public/viewers/drawio/editor/biaoyue.html | mxSettings | 无新增持久化，沿用现有设置 |
| 校验 | public/viewers/drawio/editor/biaoyue.html | syncExpansionState | 切换按钮图标/title/state 与展开集合严格同步 |
| 桥接 | public/viewers/drawio/editor/biaoyue.html | ensureShapePickerGrace | 包装 show/hideShapePicker 与 tooltip offset |
| 消费 | public/viewers/drawio/editor/biaoyue.html | installSidebarNavigation | 左侧栏单按钮渲染与点击切换 |
| 回滚 | public/viewers/drawio/editor/biaoyue.html | fallbackSidebarView | 初始化异常缺省回落原瀑布；浮层隐藏逻辑可 git revert |
