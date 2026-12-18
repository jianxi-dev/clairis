# design — rail-hover-overlay

> 输入：spec issue #2821（含输入对账 1 条，用户确认「全按默认」）；`docs/requirements/rail-hover-overlay/{requirements,input-package}.md`；浮层契约 `docs/design/approved/popup-lifecycle/spec.md` R1–R6 与 `docs/agents/menu-hover-contract.md`；现行 `navigation` 规格「阅读空间竖排栏」。

## 决策

### D1 交互语义：hover 浮层与持久两态叠加（对账 #1 选 A）

- **隐藏态**（`railState === "collapsed"`）：指针进入标题栏左侧栏入口 → 90ms dwell 计时（飞过不开）；停留达标 → 浮层展开。指针进入浮层面板（或桥接区）取消已排期关闭（R1）；同时离开「入口 ∪ 浮层」并集 → 排期关闭（宽限 120ms，上限 150ms）→ 收起。
- **显示态**（`pinned`）：入口悬停无效果（面板本来就在）；点击 / `⌘\` 收起为隐藏态的既有语义不变。
- **持久两态不回归**：`nextRailState({type:"toggle-pin"})` 路径、宽度记忆（默认 280，240–360 可拖拽持久化）全部保持；浮层为**瞬态**，不写 store、不持久化。

### D2 浮层形态与渲染承载

- 浮层 = **完整左侧栏内容**（复用 `ReadingRail` 渲染，不复制列表逻辑——服务层自检反模式禁止重复）：宽度 280px（与常驻默认一致；常驻的可拖拽记忆值不作用于浮层），贴窗口左缘，浮于正文之上（absolute/portal，阴影分层），正文不 reflow。
- 承载方式按 R5（不随父级消失）选择：优先 portal 到 `document.body`（既有胶囊/属性菜单先例）；内容仍走 `.viewer-scope` 之外的工作区既有 rail 样式作用域，避免样式漂移。
- R2 间隙桥接：浮层自身透明内边距承担入口与面板间的视觉间隙（不留空白死区；取值参照既有 `.capsule-panel` 先例）。

### D3 时序契约（R1–R3，取值与既有浮层一致）

| 参数 | 取值 | 来源 |
|---|---|---|
| dwell（入口悬停到展开） | 90ms，飞过（<90ms）不开 | menu-hover-contract（第三轮「滑过就开合」解药） |
| 宽限（离开并集到收起） | 120ms（契约上限 150ms） | menu-hover-contract 既有浮层共用值 |
| 逃生 | 外部 pointerdown（入口/面板分别 contains）、Esc、页面滚动（capture）、resize | R3 |
| 卸载清理 | 清 open/close timer 与全部监听器 | R4 |

### D4 可访问性（R6）与键盘通路

- 入口：`aria-haspopup="true"` + `aria-expanded`（反映浮层真实开合态）。
- 键盘：入口聚焦后 Enter/Space 打开浮层并把焦点移入面板首项；面板内 Esc 关闭并归还焦点到入口（`stopPropagation` 不触发全局 Esc）；Tab 移出即关闭。

### D5 与标题栏入口的接线

- 入口按钮增加 pointerenter/pointerleave（dwell/排期关闭）与键盘处理器；`aria-expanded` 反映「持久显示态 || 浮层开」的真实状态。
- 浮层关闭后焦点归还入口（键盘路径）。

### D6 分隔线拖拽收起（对账 #4 补充，★释放判定）

- **显示态**：向左拖动栏与窗格分隔线越过最小宽度（240px）继续向左、**松手时**位置低于最小宽度 → 栏收起为隐藏态（`toggle-pin` 之外的收起路径：直接置 `collapsed`，不经过持久宽度字段）。
- **拖动中不实时收起**（★默认）：低于 min 的拖拽由既有「钳在 240」改为「允许预览到低于 min、松手判定」——拖动中宽度可跟随到低于 240（视觉预览），松手时 <240 → 收起；≥240 → 保持显示并持久化该宽度。
- **宽度记忆保留**：收起后记忆值不变；再次展开（点击 / `⌘\` / 其他）恢复记忆宽度（现行语义）。
- **浮层不适用**：浮层为瞬态固定 280px，无分隔线、不可拖拽。
- 实施注意：拖拽 handle 的 pointerup 判定挂在显示态既有 resize 路径上（`ReadingRail` / 栏容器），不引入新持久字段。

## 数据面

本 change 不触及数据面路径清单内文件、不改配置 schema 与外观/入口类配置面（浮层为瞬态交互行为，不新增持久化字段、不新增能力启停项）。`./scripts/cw-data-surface.sh new rail-hover-overlay`（G0 阶段二）机检原始输出：

```
SKIP 数据面（未命中信号）: rail-hover-overlay
```

故无六栏表；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## Migration Plan

- 无配置 schema 变更、无持久化迁移。`railState` 两态语义与 `⌘\`、点击入口切换路径完全保留；浮层为纯瞬态（组件内状态），刷新后无残留。
- 勘误登记：G1 收口时在 `docs/design/approved/README.md` 勘误索引追加一行（layout-portal §4 两态勘误之上：隐藏态新增入口悬停浮层唤出），格式照既有行。

## 风险与权衡

| 风险 | 处置 |
|---|---|
| 浮层与正文 z-index / 层叠上下文冲突 | portal（R5 先例）+ 浮层 z 层级取既有浮层 token；e2e 断言浮于正文之上且关闭后正文恢复 |
| dwell/宽限抖动（快速来回） | R1 进入即取消排期；enter/leave 用 relatedTarget 判定真离并集（既有契约实现） |
| 复用 ReadingRail 内容引入重复渲染 | 抽同一内容渲染（不复制列表逻辑）；架构自检四反模式对照 |
| 键盘焦点丢失 | Esc 归还焦点入口（R6）；e2e 断言 |
