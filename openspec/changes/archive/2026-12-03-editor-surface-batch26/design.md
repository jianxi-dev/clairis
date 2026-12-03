# 设计 — editor-surface-batch26

来源：spec issue #1981（输入对账 #3/#5/#6/#9/#10/#11）；现状实现 `OutlineMenu.tsx` / `editor.css` / `SearchReplacePanel.tsx` / `search-float.css`。

## Context

本批 6 条是「已批准规格的增量修订 + 对 batch24 既有交付的显式回退」，全部落在编辑表面两块。程序化定位确认：

- **大纲**：`.biaoyue-outline-panel` 固定 `width: 240px` + `max-height: min(50vh, 420px)`（`editor.css:4032-4048`），无 resize 把手；`OutlineMenu.tsx` 已有 `currentIndex`/`highlighted` 与 `listRef`（`OutlineMenu.tsx:115/225-244/463`），但列表不做 `scrollIntoView`。
- **搜索浮窗**：`.search-float` 固定 `height: 460px`（`search-float.css:12`），结果区已有 `resultsMaxHeight` 按 `min(hits.length, 9) × 行高 + padding` 计算（`SearchReplacePanel.tsx:608-629`）但只作用于结果区 `max-height`，面板高度不随内容收缩；悬停判定 `isLeftHalf` 用 `clientX < r.left + r.width / 2`（`SearchReplacePanel.tsx:568-576`）；重开分支 `if (wasOpen !== open)` 只重置 hover/selected/collapsed/placement，不清 `query`（`SearchReplacePanel.tsx:368-383`）；停靠态由 `docked` state + `EDGE_MARGIN=24` 吸附 + `data-search-float-form="right-dock"` 承载（`SearchReplacePanel.tsx:266/62/913-921/1000`）。

设计第一原则：**收敛到既有 contract、只补差异**；确需回退契约的（#11 停靠态）显式 MODIFIED 并同步删/改 e2e。

## Goals / Non-Goals

**Goals:** 把 6 条用户可见终态落到既有实现面；对 batch24 冲突条款（S-1 停靠态、S-4 左半触发）做出显式修订；尺寸/行数/清空走既有状态与常量，不新增平行实现。

**Non-Goals:** 缺陷线条目（#1/#2/#4/#7/#8/#12/#1841）；大纲 `Cmd+Shift+E` 快捷键（D-1 未落地）；新增配置字段（`search_hover_preview` 已存在）；搜索浮窗位置三档语义改动；替换能力/事务语义改动。

## Decisions

### D1 大纲面板可拖拽宽高 + 可配置最大高度 + 随窗格自适应（#3）

- 面板由固定 `width: 240px` / `max-height: min(50vh, 420px)` 改为**会话内可拖拽**：右缘/下缘/右下角 resize 把手（复用 `previewAnchor` 的 `RESIZE_EDGES`/`resizePreview`/`clampPreviewSize` 能力，与搜索浮窗 8 向缩放同构，SHALL NOT 另写一套缩放数学）。
- **尺寸状态**：面板宽高存组件 state（会话内），默认值取现状（宽 240px、最大高度 `min(50vh, 420px)`）；拖拽后会话内保持，重开回默认。SHALL NOT 写入 config（本批无新增配置字段；「可配置最大显示高度」以默认上限 + 拖拽覆盖实现，上限值引用 `design-system:§3` 间距/尺寸 token，不写像素到票面）。
- **随窗格自适应**：面板 `max-height` 取 `min(配置上限, 所在窗格高度 - 边距)`，窗格变矮时内容区（`ul` 滚动容器）`overflow-y: auto` 完整滚动，SHALL NOT 被裁切；面板 `position: absolute` 锚点不变。
- **内容区滚动**：滚动容器从面板整体改为列表区（`ul` 外层），标题行固定不滚；`pointer-events` 现有「面板底/标题行不拦截、条目可点」语义保持。

### D2 大纲列表跟随当前标题（#5）

- 复用既有 `listRef` 与 `highlighted`：`currentIndex` 变化时对高亮项执行 `scrollIntoView({ block: "nearest" })`，SHALL NOT 改 `currentIndex` 计算（`OutlineMenu.tsx:225-244` 已按 scrollTop/预览容器算当前项）。
- 触发用 `useEffect` 依赖 `highlighted`；点击跳转（`jump`）已主动滚动正文，列表跟随同样生效，不冲突。
- 预览态与编辑/源码态共用同一跟随逻辑（高亮项即当前项）。

### D3 悬停触发区改右 1/3（#6）

- `isLeftHalf` 改为 `isRightThird`：`event.clientX >= r.left + r.width * (2/3)` 才唤出预览卡；左 2/3 不唤出。
- 默认关不变（`search_hover_preview` 默认 `false`，`useConfig.ts:734`）；S-4 条款与 e2e 同步翻转。

### D4 内容区高度随行数收缩 + 空态收缩 + 9 行封顶（#9）

- 面板高度由固定 `460px` 改为**内容驱动**：`height: auto`，结果区 `max-height` 复用既有 `resultsMaxHeight`（`min(hits.length, 9) × 行高 + padding`，`SearchReplacePanel.tsx:608-629`），封顶 9 行；面板总高随结果行数收缩。
- **空态**：查询为空/无关键字时结果区节点不存在（既有 `query.trim() !== ""` 门禁，`SearchReplacePanel.tsx:1179`），面板收缩为「输入行 + 分布条 + 状态栏」高度，SHALL NOT 保留 460px 空壳。
- 拖拽缩放（`sessionHeight`）语义保持：用户手动缩放的尺寸优先；`SEARCH_FLOAT_MIN.h`（240）作为下限。SHALL NOT 让内容驱动高度覆盖用户显式缩放。

### D5 重开清空关键词（#10）

- 在 `if (wasOpen !== open)` 的 `open` 分支补 `setQuery("")` 与 `setPrevQuery("")`，并把 `query` 纳入 `prevQuery` 同步 effect 的依赖，避免清空后被旧 `prevQuery` 回写。
- 与既有「重置悬停/选中残留」合并到同一分支；S-4 增「重开清空关键词」条款。

### D6 移除右栏停靠/拖离（#11，撤销 #1850）

- 删除 `docked` state、`EDGE_MARGIN` 吸附判定（`SearchReplacePanel.tsx:913-921`）、`data-search-float-form="right-dock"` 分支与右栏态样式（`right:0/height:100%/z-index`），浮窗只保留浮窗态（`data-search-float-form` 恒为 `floating` 或移除该属性）。
- 重开分支的 `if (docked) setPlacement(null)` 随停靠态一并删除；`useLayoutEffect` 的 `docked` 依赖收敛为 `open`。
- S-1 的「两种形态」段与「拖到右缘停靠右栏 / 拖离右栏恢复浮窗」两 Scenario 由本 change 的 MODIFIED 移除；e2e `search-float.spec.ts` 的 #1850 用例（`3303-3459` 区段）删除/改写为「不存在右栏停靠态」。
- **BREAKING**：与 batch24 #1850 交付相反，属规格裁决；batch24 已归档，其 S-1 delta 为历史记录不改，本 change 在主规格 `search-replace-float` 上 MODIFIED。

### D7 数据面

见下节六栏表。本批**无新增配置字段**：`search_hover_preview` 已存在（默认 `false`），仅改触发区判定；大纲尺寸为会话内 state，不落配置。

## 数据面

> 本批命中信号：开关（`search_hover_preview`，已存在）。按 `docs/agents/data-surface.md` 六栏表登记；**无新增字段**，仅列既有落点与本批改动点。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | `search-replace-float` S-4 | `search_hover_preview` | 触发区由左半改右 1/3；默认值仍为 `false` |
| 存储 | `src-tauri/src/config.rs:109/325` | `search_hover_preview: Option<bool>` | 默认 `None` → 归一化 `false`；本批不改字段 |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | 布尔；非法值回落 `false`（既有） |
| 桥接 | `src/hooks/useConfig.ts:734` | `searchHoverPreview: raw.searchHoverPreview ?? false` | 默认 `false`；本批不改桥接 |
| 消费 | `src/components/Content/SearchReplacePanel.tsx:568-576` | `isRightThird` | 开启后仅 `clientX ≥ r.left + r.width*(2/3)` 唤出预览卡；左 2/3 与默认关均不唤出 |
| 回滚 | `snapshots/` | `restore_config_snapshot` | 写前快照 10 份，一步恢复（既有） |

## Risks / Trade-offs

- [D6 撤销 #1850 与 batch24 e2e 冲突] → 删除/改写 `search-float.spec.ts` #1850 区段与 `search-hover-preview.spec.ts` 左半断言；`data-search-float-form` 属性移除后确认无其他消费者。
- [D4 内容驱动高度与用户缩放争用] → 用户显式缩放（`sessionHeight`）优先，内容驱动只在不便缩放态生效；真机确认矮窗格下面板不溢出。
- [D1 大纲面板 resize 与既有 pointer-events 语义] → 把手落在面板边缘，条目点击区不受影响；`DRAG_THRESHOLD_PX=4` 沿用（AGENTS.md 硬约定）。
- [D1/D4 尺寸数值] → 票面/anchors 引用 `design-system:§3` 尺寸 token 与既有常量名，不写像素值。
- [D1 随窗格自适应需真机确认] → 交付说明标注「需真机确认」，本地绿灯不作验收证据。

## Open Questions

- D1「可配置最大显示高度」是否后续需要落配置（本批先会话内上限，不落盘）；若用户再提，另起 change。
- D6 移除停靠态后 `EDGE_MARGIN` 常量是否仍被位置三档（左/中/右）使用（需复核，避免删过头）。
