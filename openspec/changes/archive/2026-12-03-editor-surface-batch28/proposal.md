## Why

spec issue #2046 的三条已确认需求（2026-12-03 用户确认：折叠态不持久，其余全按 ★ 默认），全部落在 **MD 大纲** 与 **搜索浮窗** 两块编辑表面。这一批的特征是**已批准规格的增量修订 + 新增三个配置字段**：

- 大纲支持上级标题折叠（#1）：hover 标题层级徽标（H1/H2/H3）→ 图标变 ▼，点击折叠/展开该标题的子级；折叠仅作用于大纲列表层、不改文档、不持久（重开全展开）；有子级的标题才显示箭头。
- 大纲尺寸持久化（#2）：拖拽调整后的宽/高永久保存；保存的高度作为**上限**（默认最大高度），面板高度 = `min(内容高, 保存上限, 窗格可用高)`，内容不足时自动收缩。
- 搜索浮窗宽度持久化（#3）：宽度调整后永久保存，下次打开默认使用保存宽度；高度仍按内容驱动（#1992 语义不变）。

现状：`capture` D-1 规定大纲尺寸「会话内保持、重开回默认」（`OutlineMenu.tsx` 的 `size` state 关闭即丢）；搜索浮窗宽度在 `placement` 内（session 级，`SearchReplacePanel.tsx`）。两条持久化均需新增配置面。

## What Changes

- **MD 大纲（#1）**：层级折叠——hover 层级徽标变 ▼、点击折叠子级、不持久、仅列表层；与拖拽重排 / 跟随当前标题兼容（折叠隐藏的子级不参与跟随高亮时的滚动定位，取舍见 design.md）。
- **MD 大纲（#2）**：`outlineW`（默认 240）/ `outlineMaxH`（默认 420）落配置；重开 / 重启沿用；高度按「内容驱动、上限 = 保存值」；窗格变矮仍取较小者（不溢出）。
- **搜索浮窗（#3）**：`searchFloatW`（默认 300）落配置；每次打开用保存宽度；高度语义不变（#1992）；浮窗重开清关键词（#1994）语义不动。
- **搜索浮窗（#2044）**：结果行移除「序位 `1/7`」徽标（`L行号 · 块标题` 后不再渲染序位），行尾 `⌘N`/`↵` 键位徽标与其余结果行语义不变。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `capture`：D-1 大纲侧栏（尺寸语义从「会话内保持、重开回默认」改为「持久化保存（宽 + 高度上限）」；新增层级折叠条款）。
- `search-replace-float`：S-1 浮窗形态与默认位置（默认宽度改为持久化 `searchFloatW`；高度语义不变）；S-3 结果列表与行尾快捷键（移除序位 `1/7` 徽标，其余逐字保留）。

## Impact

- 前端：`src/components/Content/OutlineMenu.tsx`（折叠态、尺寸读配置）、`src/lib/outlineResize.ts`（默认宽度来源）、`src/components/Content/SearchReplacePanel.tsx`（宽度读配置）、`src/hooks/useConfig.ts`（新字段桥接）、`src/lib/searchPanelConfig.ts` 或新增 normalize（新字段归一化）、`src/types/index.ts`（`AppConfig` 新字段）、`src/stores/editorStore.ts`（config 合并）。
- 配置 / 后端：`src-tauri/src/config.rs`（`AppConfig` 新增 `outlineW` / `outlineMaxH` / `searchFloatW`，`validate_config` 范围校验，`nested_defaults` 登记，配置地图文档同步）；写入走既有 `save_config` / `patch_config` 通路（user 层 + 快照）。
- 测试：e2e `e2e/outline-menu.spec.ts` / `e2e/outline-border.spec.ts`（折叠、尺寸持久化断言）、`e2e/search-float.spec.ts`（宽度持久化断言、序位徽标移除断言）；Rust 单测（新字段 round-trip 与越界拒绝）。
- 数据面：命中「可配置 / 配置项」信号（新增三个配置字段）→ design.md「## 数据面」六栏表登记落点。
- 无新增外部依赖；无数据库迁移。

## Out of Scope

- 不改 `src/` 业务代码（本 change 只落制品，实现待 #2043 / #2045 合并后拆票）。
- 不改文档正文（折叠仅列表层）；不改搜索扫描规则（S-2）、替换事务语义、浮窗形态 / 位置三档。
- 折叠态不持久（重开全展开）；搜索浮窗高度不持久化（仍内容驱动）。
