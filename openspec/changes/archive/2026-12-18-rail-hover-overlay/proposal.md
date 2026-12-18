# proposal — rail-hover-overlay

> 需求定义面：spec issue [#2821](https://github.com/jianxi-dev/clairis/issues/2821)（含 `## 输入对账` 评论，用户 2026-12-18 确认「全按默认」）；四要素：`docs/requirements/rail-hover-overlay/requirements.md`；输入包：`docs/requirements/rail-hover-overlay/input-package.md`。

## Why

左侧栏隐藏态下访问内容必须先持久展开（点击入口 / `⌘\`），临时瞄一眼的成本高。用户（2026-12-18）提出悬停唤出：入口悬停 → 浮层展开，移开即收，零点击快速查看。浮层生命周期契约（R1–R6）在本仓已有三个已批准先例（状态栏面板 / 胶囊工具条 / 属性菜单），本 change 把该契约用到左侧栏这一新触发面，并与既有持久两态叠加而非取代。

## What Changes

- **隐藏态悬停唤出浮层**：左侧栏隐藏态下，指针在标题栏左侧栏入口停留 ≥90ms（dwell，飞过不开）→ 左侧栏以浮层形态展开（完整可交互、宽度 280px、贴窗口左缘、浮于正文之上不挤压正文宽度）。
- **并集保持 + 宽限收起**：指针在「入口 ∪ 浮层面板」任一之内保持显示；同时离开两者（宽限 120ms，契约上限 150ms）→ 收起；入口与浮层间隙由浮层透明内边距桥接（不留空白死区）。
- **逃生与可访问性（R3/R4/R6）**：外部点击（contains 守卫）、Esc、页面滚动、窗口尺寸变化都关闭；卸载清 timer 与监听器；入口 `aria-haspopup` + `aria-expanded` 反映真实状态；Esc 关闭归还焦点；入口聚焦后 Enter 打开。
- **持久两态保留（交互 A）**：点击入口 / `⌘\` 切换显示/隐藏语义不变；显示态下悬停无效果；浮层仅作用于隐藏态。
- **分隔线拖拽收起（补充）**：显示态下向左拖动栏与窗格分隔线、越过最小宽度（240px）继续向左松手 → 栏收起为隐藏态；宽度记忆保留（再展开恢复记忆宽度）；浮层形态不适用（浮层不可拖拽）。
- **规格修订 + 勘误登记**：`navigation` 「阅读空间竖排栏」修订（左缘滑入与边缘条维持禁令；入口悬停浮层为隐藏态合法唤出路径；分隔线拖拽收起语义）；approved 设计勘误登记（layout-portal §4 追加浮层偏离）。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `navigation`: 「阅读空间竖排栏」增加隐藏态的**入口悬停浮层**唤出路径——dwell 90ms 打开、入口 ∪ 浮层并集保持、离开宽限收起、Esc / 滚动 / 外部点击 / resize 关闭、键盘通路与 aria 状态；持久两态（点击 / `⌘\`）保持原样；左缘滑入与边缘条维持禁令。

## Impact

- 规格：`openspec/specs/navigation/spec.md`（delta：MODIFIED `阅读空间竖排栏` + ADDED `左侧栏悬停浮层`）。`application-shell` 不动。
- 代码（前端）：`src/components/Content/PaneTreeView.tsx`（标题栏入口 hover 绑定 + aria）、`src/components/Rail/ReadingRail.tsx`（内容复用，浮层容器形态）、`src/stores/index.ts`（railState 两态语义不变，浮层为组件内瞬态不进 store）、`src/styles/viewers.css` 或 `reader.css`（浮层样式；无裸 px）。
- 数据面：不触及数据面路径清单内文件、不改配置 schema 与外观/入口类配置面（瞬态交互行为，无持久字段）。
- e2e：hover 唤出 / 并集保持 / 宽限收起 / 飞过不开 / 显示态 no-op / Esc·滚动·外部点击关闭 / `⌘\` 回归 / 键盘通路（mock 桥）。
- **明确不做**：右栏 hover；窄预览形态；左缘滑入与边缘条；浮层契约本身的修订。
