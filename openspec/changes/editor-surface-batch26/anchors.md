# 验收锚点 — editor-surface-batch26

锚点来源：spec issue #1981（输入对账 #3/#5/#6/#9/#10/#11）+ 现状一手观察（`OutlineMenu.tsx` / `editor.css:4032-4048` / `SearchReplacePanel.tsx` / `search-float.css:12`）+ `design.md` D1–D6。R-1…R-6 对应 6 条 change 线（#3/#5/#6/#9/#10/#11）；kind 仅取 exact / state-machine（本批无 perceptual，无 baseline 图）。

## R-1 大纲面板可拖拽宽高 / 随窗格自适应 / 内容完整滚动（#3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 拖拽大纲面板右缘/下缘/右下角把手，面板宽高随之实时变化 | 宽高变化量 > 0 | issue#1981 |
| A-1.2 | state-machine | 窗格变矮后面板高度收缩到窗格可用高度，内容区可完整滚动 | 'scrollHeight > clientHeight' | issue#1981 |
| A-1.3 | exact | 面板重开回默认尺寸（宽 240px、上限 min(50vh,420px)） | 'width=240px' | spec:capture:D-1 |

## R-2 大纲列表跟随当前标题（#5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 正文滚动使当前标题从第 1 项变第 5 项后，大纲列表自动滚动使第 5 项进入可视区 | 'data-current=true 且项矩形在列表容器内' | spec:capture:D-1 |
| A-2.2 | exact | 高亮项计算 `data-current` 为 `true`，其余项为 `false` | 'data-current=true' | spec:editing:E-10 |

## R-3 悬停预览触发区改右 1/3（#6）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | `search_hover_preview` 默认值为 `false` | 'false' | spec:search-replace-float:S-4 |
| A-3.2 | state-machine | 开启后指针在结果行右 1/3（x ≥ 行宽 2/3）唤出预览卡 | 预览卡节点数=1 | issue#1981 |
| A-3.3 | state-machine | 开启后指针在结果行左 2/3（x < 行宽 2/3）不唤出预览卡 | 预览卡节点数=0 | spec:search-replace-float:S-4 |

## R-4 内容区高度随行数收缩 / 空态收缩 / 9 行封顶（#9）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 空查询/无关键字时结果区节点不存在且面板高度小于有结果时 | 结果区节点数=0 | spec:search-replace-float:S-3 |
| A-4.2 | state-machine | 命中从 1 行增至 5 行时面板计算高度随之增大 | 'height 递增' | issue#1981 |
| A-4.3 | state-machine | 命中超过 9 行时结果区高度 ≈ 9 × 行高（±2px），面板不撑高 | '9 × 行高 ±2px' | spec:search-replace-float:S-3 |

## R-5 重开浮窗清空关键词（#10）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 搜索后关闭再按 ⌘F 打开，搜索输入框关键词为空 | 'query=""' | issue#1981 |
| A-5.2 | exact | 重开时悬停与选中残留同时被重置 | 'hover=null 且 selected=0' | spec:search-replace-float:S-4 |

## R-6 移除右栏停靠/拖离（#11）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 浮窗拖到窗格右缘 24px 阈值内仍保持浮窗态 | 'position=floating' | spec:search-replace-float:S-1 |
| A-6.2 | exact | 全文不存在右栏停靠态标记 `data-search-float-form="right-dock"` | 0 | issue#1981 |
