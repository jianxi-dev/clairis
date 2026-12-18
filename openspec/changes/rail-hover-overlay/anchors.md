# 验收锚点 — rail-hover-overlay

锚点来源：spec issue #2821（需求定义与对账锚点）、输入对账 4 条（用户确认「全按默认」）、`docs/agents/menu-hover-contract.md` 时序取值（dwell 90ms / 宽限 120ms / 契约上限 150ms）、`docs/design/approved/popup-lifecycle/spec.md` R1–R6、现行 `navigation` 规格两态口径、design.md D1–D6、一手观察（input-package 的 file:line）。R-1…R-3 对应 `tasks.md` 任务组。

本 change 无原型（无 `baseline/*.png`），锚点全部走 `exact` / `state-machine`（时序行为用 state-machine 往返断言，几何用 exact 值），无 `perceptual` 锚点（故不建 `baseline/` 目录）。

## R-1 悬停浮层唤出与保持

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 隐藏态入口悬停 ≥90ms 后浮层展开；不足 90ms（飞过）不展开 | ≥90ms → 浮层可见；40ms 内离开 → 浮层出现数 = 0 | #2821 对账 #3 / design D3 |
| A-1.2 | exact | 浮层几何：宽度 280px、贴窗口左缘（x=0）且正文宽度不因浮层改变 | 浮层宽度 = 280px（偏差 ≤1px）；浮层贴左缘（x = 0，偏差 ≤1px）；展开前后正文宽度差 = 0 | #2821 对账 #2 / design D2 |
| A-1.3 | state-machine | 指针从入口经桥接区滑入面板，浮层保持不收 | 入口 → 面板连续移动期间浮层可见性翻转次数 = 0 | R1 / design D1 |
| A-1.4 | state-machine | 同时离开入口与浮层后 ≤150ms 浮层收起；离开后正文恢复满宽 | 离开 → 收起完成 ≤150ms（宽限取 120ms）；收起后正文宽度增量 > 0 | #2821 对账 #1 / design D3 |
| A-1.5 | exact | 显示态悬停入口时浮层出现数 | 0 | #2821 对账 #1 / spec delta 显示态悬停无效果 |
| A-1.6 | state-machine | 持久两态切换不回归：点击 / `⌘\` 切换显示↔隐藏往返 | 显示→隐藏→显示往返；恢复宽度 = 记忆值 | #2821 对账 #1 / spec delta 持久两态不回归 |

## R-2 逃生与可访问性

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 浮层展开时按 Esc：浮层收起且焦点归还入口 | 收起完成数 = 1 且焦点归还数 = 1（焦点元素 = 入口按钮） | R6 / design D4 |
| A-2.2 | exact | 浮层展开时外部点击（入口与面板之外）的关闭 | 1 次点击内收起 = 1 | R3 / design D3 |
| A-2.3 | exact | 浮层展开时页面滚动的关闭 | 滚动后收起 = 1 | R3 |
| A-2.4 | exact | 浮层展开时窗口尺寸变化的关闭 | resize 后收起 = 1 | R3 |
| A-2.5 | exact | 入口 `aria-expanded` 与真实状态的一致性 | 隐藏态 = false；浮层展开 = true；持久显示态 = true（翻转数 = 0） | R6 / design D5 |
| A-2.6 | exact | 入口聚焦 Enter 打开浮层 | Enter 后浮层可见 = 1（键盘路径） | R6 / #2821 对账 #3 |
| A-2.7 | exact | 组件卸载后残留计时器 / 监听器数量 | 0（R4；e2e 以反复挂载/卸载后无幽灵行为断言） | R4 / design D3 |

## R-3 分隔线拖拽收起

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 显示态拖动分隔线至 <240px 松手 → 栏收起为隐藏态 | 松手后收起 = 1（railState 归隐藏，正文占满宽度） | #2821 对账 #4 / design D6 |
| A-3.2 | exact | 拖线收起后再次展开的宽度 | = 收起前记忆值（默认 280px） | #2821 对账 #4 / spec delta 拖线收起与记忆恢复 |
| A-3.3 | exact | 拖动位置 ≥240px 松手保持显示并持久化 | 保持显示；宽度 = 松手位置值（偏差 ≤1px） | spec delta 拖线收起与记忆恢复 |
| A-3.4 | exact | 浮层形态的分隔线出现数 | 0（浮层不可拖拽） | #2821 对账 #4 / design D6 |
