# 需求输入包 — rail-hover-overlay

## 来源可追溯

- 用户消息（2026-12-18）：「鼠标悬浮左侧边栏图标时浮窗显示左边栏，鼠标移出图标和左边栏都隐藏，只有鼠标在其内一项左边栏都显示」；当场对账确认「全按默认」（#1 选 A——两态保留 + hover 浮层叠加；时序按 R1–R6）。
- 规范锚点：`docs/design/approved/popup-lifecycle/spec.md` R1–R6（浮层生命周期：dwell 90ms / 宽限 ≤150ms / 间隙桥接 / 逃生 / 卸载清理 / 可访问性）；`docs/agents/menu-hover-contract.md`（实现契约：取值 dwell 90ms、宽限取 120ms 为既有浮层共用值，契约上限 150ms）。
- 现行规格：`openspec/specs/navigation/spec.md` 「阅读空间竖排栏」（两态：显示 280px / 隐藏不占宽度；明文「SHALL NOT 鼠标滑入左缘自动显示」与 12px 边缘条禁令、「hover 唤出已废弃」）。
- 现有实现（worktree `feat/rail-hover-overlay-planning` = main `89041921` 实测）：`src/stores/index.ts`（railState 两态 + normalizeRailState）、标题栏入口（`PaneTreeView.tsx` panelLeft 按钮 + `⌘\` 经 `nextRailState({type:"toggle-pin"})`）、`ReadingRail.tsx`（栏内容渲染）。
- spec issue：GitHub issue #2821（需求定义面与对账锚点）。
- 补充输入（同批，2026-12-18）：「左边栏显示后，拖动边栏与窗格的间线可以缩小边栏至隐藏」——对账表 #4（★释放判定：低于最小宽度 240px 松手即收起，宽度记忆保留）。

## 空白显式化

- 无遗留 `open-question`：交互模型（A 叠加 vs B 取代）已由用户确认（A）；浮层形态（完整 280px 可交互）已裁决；时序取值（dwell 90ms / 宽限 120ms）由 R1–R3 契约给定；拖拽收起判定（★释放判定 vs 实时收起）按对账表 #4 默认（释放判定）执行，如需实时收起回复「#4 选 B」。
- **不阻断的空白**：浮层实现承载方式（portal vs absolute 容器）由实施票按 R5（不随父级消失）与既有代码形态决定，契约不变。

## 一手证据

现状缺口（在本 worktree `feat/rail-hover-overlay-planning` = main `89041921` 核对）：

- 隐藏态（`railState: "collapsed"`）下访问栏内容的唯一路径：点击标题栏入口或 `⌘\`（`nextRailState({type:"toggle-pin"})`）→ 持久展开；无任何临时唤出路径。
- 标题栏入口（panelLeft 按钮）当前只有 click 语义；无 hover 行为、无 `aria-haspopup` / `aria-expanded`。
- 12px `rail-edge` 与左缘滑入唤出已删（change #1 裁定），R1–R6 浮层先例：状态栏主题/宽度面板、胶囊工具条、文档属性菜单均已实现。

## 冲突显式

1. **与现行 navigation 规格「hover 唤出已废弃」冲突**：本 change 修订该 requirement——左缘滑入与边缘条维持禁令；标题栏入口悬停浮层成为隐藏态的合法唤出路径。用户对账确认（2026-12-18「全按默认」）构成修订依据。
2. **交互 A vs B**：A（叠加，两态保留）为默认并经用户确认；B（删持久两态）会移除已确认能力，不采纳。
3. **浮层宽度 vs 常驻宽度**：浮层宽度取 280px（= 常驻宽度），可拖拽记忆值不作用于浮层（浮层为临时形态）。

## 验收锚点

见 `openspec/changes/rail-hover-overlay/anchors.md`：`A-1.x`…（`exact` / `state-machine`）。来源为 #2821 规格条目、`docs/agents/menu-hover-contract.md` 时序取值（90ms / 120ms / 150ms）、`navigation` 现行规格与本输入包 `file:line`。锚点门与一致性制品在 G0 阶段二 / G0-POST 由 `./scripts/cw-conformance.sh generate|lock|verify` 机检。
