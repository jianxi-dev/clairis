# design — pptx-sorter-refine

> 输入对账：spec issue #3340 `## 输入对账（6 行）`（#1 选备选 A，其余全按默认，2026-12-28 确认）。

## D1 浏览态缩放（#1，备选 A：独立记忆）

- 现状：阅读态 `useViewerZoom`（0.5–3，会话级记忆）只作用于 `.pptx-slides-inner`；页网格 `.pptx-sorter-grid` 固定 `minmax(11.25rem, 1fr)` 列宽，完全不读 zoom。
- 方案：新增浏览态独立 zoom 状态（`sorterZoom`，同样 0.5–3 上限、会话级记忆），与阅读态 zoom 互不覆写：
  - 页网格项基准尺寸 × `sorterZoom`：`.pptx-sorter-grid` 的 `minmax()` 列宽改为 `calc(11.25rem * var(--pptx-sorter-zoom))`（CSS 变量由组件写入，基准 11.25rem = 100%）；页码字号同步 `calc(0.72em * zoom)`？——不，页码用 `em` 相对项内字号，仅缩略图与列宽随 zoom 缩放（页码可读性优先，字号不缩放，与备选 C 部分重合但列宽/缩略图全缩放）。
  - 工具条 + / - / ⌘+ / ⌘- / ⌘0 / Ctrl+滚轮 / 捏合在浏览态作用于 `sorterZoom`；阅读态行为不变（960px 基准 × zoom）。
  - ⌘0 复位当前视图的 100%（浏览态复位 `sorterZoom`=1，阅读态复位阅读 zoom=1）。
  - 切换视图不重置：退出浏览再进入，沿用上次 `sorterZoom`；页签切换/卸载记忆随会话保留（与既有 zoom 记忆同口径）。
- 列数：仍由容器宽 auto-fill 自动换行——zoom 只改单项尺寸，不改换行算法。
- e2e：浏览态点击 + 后网格项宽 ≈ 11.25rem × zoom；⌘0 回基准；切阅读态再回浏览态缩放保留。

## D2 Esc 退出与开关文案互换（#2）

- Esc：浏览态挂 `keydown`（capture）绑定 `Escape` → `setSorter(false)`；**不清除选中集**；演示全屏（`PptxPresentation` 已有 Escape → onClose）与既有浮层打开时浮层优先——实现上沿用「浮层/演示存在时不注册浏览态 Esc」的顺序（浏览态 Esc 仅在非演示、无阻断浮层时生效）。
- 文案：开关按钮（`data-testid="pptx-sorter-toggle"`，`aria-pressed` 保留）文案随 `sorter` 互换——普通态「幻灯片浏览」、浏览态「阅读视图」；aria-label 同步。
- e2e：浏览态按 Escape → 页网格节点数 = 0、选中数保留；按钮文案互换断言。

## D3 分组标题：字号小一档 + 点击选整组（#3/#4）

- 字号：`.pptx-sorter-section-title` 0.75rem（12px）→ 11px；单点视觉裁决落 `docs/design/system/decisions.md` 追加一行（append-only）：`pptx 幻灯片浏览分组标题字号（pptx-sorter-refine 1.3）`。
- 整组选择：分组标题渲染为可点击（`data-testid="pptx-sorter-section-title"`，button 语义/role），点击 = 该组 indices **并入**当前选中集（不清空其他已选页，重复点击不取消，忽略修饰键）；anchor 更新为该组首索引；「已选 N 页」计数同步；无分区平铺态无分组标题（不涉及）。
- 纯函数：`src/lib/pptxSelection.ts` 新增 `groupSelection(selected, indices)`（并集），复用单测。
- e2e：点击分组标题 → 该组页全部选中（计数 = 组页数 + 其他已选数）；无边框残留（与 D4 一致口径）。

## D4 选中态单边框 + 单击替换（#5/#6 缺陷）

- 双边框根因：`.pptx-sorter-item.is-active` 画 `border-color: var(--app-accent)`（内圈）+ `.is-selected` 画 outline（外圈）叠加；缩略图栏同理（`.pptx-thumbnail.is-active` + `.is-selected`）。
- 修订口径（MODIFIED 上一 change「当前页标记与选中态可叠加」）：
  - **选中页**：outline 强调色边框（保留）；当前页若同时被选中，**不再画 border**（`.is-active` 的 border-color 改为 transparent/继承底色），改用页码高亮 + soft 底色标记当前页。
  - **当前页未选中**：保留页码高亮 + soft 底色（无 accent 边框线）。
  - 缩略图栏与页网格同规则。
- 单击残留（#6）：选中模型纯函数语义本就是「无修饰单击 = 替换选中集 + 单选 + anchor」；真机残留先红复现定位（候选：缩略图 `goToSlide` 触发的滚动/重渲染竞态、或选中集与 `is-selected` 类计算在某路径未同步）；修复后 e2e 断言「无修饰键单击第 3 页后，第 2 页 outline 色 ≠ accent、第 3 页 = accent」。
- e2e：单边框计算样式断言（选中页 outline 有 accent 且 border-color 透明；非选中当前页无 outline）；单击替换断言。

## 数据面

本 change 触及「工具条按钮文案 / 快捷键（Esc）」等触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1–D4（ledger:pptx 幻灯片浏览与多选选中态 / ledger:pptx 幻灯片浏览分组标题字号与整组选择） | 工具条开关文案 / Esc 快捷键 / 分组标题 / 选中边框线 | 沿用既有工具条与选中机制，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 浏览态缩放为会话级内存态（与既有 zoom 记忆同口径），不写配置文件，不新增数据文件 |
| 校验 | 缩放范围钳制（D1）/ 分组标题点击空组守卫（D3） | zoom 0.5–3 钳制 / 空 indices 不触发 | 只校验范围与空值，不落配置 |
| 桥接 | 既有 `useViewerZoom` 快捷键路由（D1）/ window keydown（D2） | 纯前端状态路由 | 零网络零执行，不新增 Tauri 命令，不落配置 |
| 消费 | 视图层页网格缩放 / 开关文案 / 分组标题按钮 / 选中态类名（D1–D4） | 现有 `.pptx-sorter-*` / `.pptx-thumbnail` 组件 | 只消费现有组件与 CSS 变量，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（网格固定列宽 / 无 Esc / 12px 分组标题 / 双边框），不破坏既有配置 |

> `./scripts/cw-data-surface.sh new pptx-sorter-refine` 预期：六栏齐全、无新增可配置字段。

## 测试与验收锚点

- anchors.md：R-1 浏览态缩放（A-1.1/A-1.2）、R-2 Esc 与文案（A-2.1）、R-3 分组标题（A-3.1/A-3.2）、R-4 单边框与单击替换（A-4.1/A-4.2）、R-5 汇验（A-5.1）。
- 全部 `exact` / `state-machine`；无原型 change（锚点来源 = #3340 输入对账 + 一手观察截图/描述）。
