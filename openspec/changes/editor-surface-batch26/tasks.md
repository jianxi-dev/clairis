# 任务 — editor-surface-batch26

> 切片原则：每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=editor-surface-batch26/<任务号>]`；1 任务 = 1 票。
> 依赖：3 依赖 1（搜索浮窗形态/高度先定）；4/5/6 在 3 之后并行。
> 集成 checkpoint（QG-6，票数 ≥6）：每完成 ≤3 票合并到集成分支跑一次四件套并浏览器打开一次，记录「用户现在能看到什么」；首个 checkpoint 在 1–3 完成后。

## 1. MD 大纲

- [ ] 1.1 [change=editor-surface-batch26/1.1] 大纲面板可拖拽宽高 + 随窗格自适应 + 内容完整滚动
  - 面板右缘/下缘/右下角 resize 把手，复用 `previewAnchor` 的 `RESIZE_EDGES`/`resizePreview`/`clampPreviewSize`；尺寸存组件 state（会话内，默认宽 240px、上限 `min(50vh, 420px)` 引用 `design-system:§3` 尺寸 token）；`max-height` 取「配置上限」与「所在窗格高度 - 边距」较小者；列表区 `overflow-y: auto` 完整滚动，标题行固定；`DRAG_THRESHOLD_PX=4` 沿用
  - e2e：拖右缘/下缘/右下角后面板计算宽高随之变化；把窗格调矮后 `max-height` ≤ 窗格可用高且列表 `scrollHeight > clientHeight` 时可滚动；重开回默认尺寸
  - **数据面**: 无

- [ ] 1.2 [change=editor-surface-batch26/1.2] 大纲列表跟随当前标题
  - 复用既有 `listRef`/`highlighted`，`currentIndex` 变化时对高亮项 `scrollIntoView({ block: "nearest" })`；不改 `currentIndex` 计算（`OutlineMenu.tsx:225-244`）；点击跳转与预览/编辑两态共用
  - e2e：滚动正文使当前项从第 1 项变第 5 项后，第 5 项 `data-current=true` 且在大纲列表可视区内（`getBoundingClientRect` 落在列表容器内）
  - **数据面**: 无

## 2. 搜索浮窗形态与高度

- [ ] 2.1 [change=editor-surface-batch26/2.1] 移除右栏停靠/拖离（撤销 #1850）
  - 删除 `docked` state、`EDGE_MARGIN` 吸附判定（`SearchReplacePanel.tsx:913-921`）、`data-search-float-form="right-dock"` 分支与右栏态样式（`right:0/height:100%/z-index`）；重开分支的 `if (docked) setPlacement(null)` 一并删除；复核 `EDGE_MARGIN` 是否仍被位置三档使用（删过头则保留）；删除/改写 `e2e/search-float.spec.ts` #1850 区段（3303-3459）
  - e2e：拖到窗格右缘 24px 内后浮窗计算 `position` 仍为浮窗态，`data-search-float-form` 非 `right-dock`（或属性不存在）；全文不存在右栏停靠态节点
  - **数据面**: 无

- [ ] 2.2 [change=editor-surface-batch26/2.2] 内容区高度随行数收缩 + 空态收缩 + 9 行封顶
  - 面板 `height` 由固定 460px 改为内容驱动（`height: auto`）；结果区复用既有 `resultsMaxHeight`（`min(hits.length, 9) × 行高 + padding`，`SearchReplacePanel.tsx:608-629`）；空查询/无关键字时结果区不渲染、面板收缩为「输入行 + 分布条 + 状态栏」高度；用户手动缩放（`sessionHeight`）优先
  - e2e：空查询时结果区节点数 0 且面板计算高度 < 有结果时；命中 1→5 行时面板高度随之增大；命中 >9 行时结果区高度 ≈ 9 × 行高（±2px）且面板不撑高
  - **数据面**: 无

## 3. 搜索浮窗交互

- [ ] 3.1 [change=editor-surface-batch26/3.1] 悬停预览触发区改右 1/3
  - `isLeftHalf` 改 `isRightThird`：`event.clientX >= r.left + r.width * (2/3)` 才唤出预览卡，左 2/3 不唤出；默认关不变（`search_hover_preview` 默认 `false`）；改写 `e2e/search-hover-preview.spec.ts` 左半断言为右 1/3
  - e2e：默认（未开启）指针在结果行任意位置不弹卡；开启后指针在右 1/3（`x ≥ 行宽 2/3`）弹卡、左 2/3 不弹；关闭后右 1/3 也不弹
  - **数据面**: 规格,消费

- [ ] 3.2 [change=editor-surface-batch26/3.2] 重开浮窗清空关键词
  - `if (wasOpen !== open)` 的 `open` 分支补 `setQuery("")` 与 `setPrevQuery("")`，并把 `query` 纳入 `prevQuery` 同步 effect 依赖，避免清空后被旧 `prevQuery` 回写；与既有「重置悬停/选中残留」合并
  - e2e：搜索「属性」后关闭浮窗，再按 ⌘F 打开，搜索输入框值为空、结果区节点数 0；悬停与选中残留同时被重置
  - **数据面**: 无
