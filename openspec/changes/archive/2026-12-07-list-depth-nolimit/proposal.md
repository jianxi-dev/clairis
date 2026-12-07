## Why

用户实测（#2248 / #2249）暴露列表深度有两套口径：主装饰用块树深度，标注 / 容器显示态用行启发 `floor(indentLen/2)`。4 空格缩进一层时，标注内第 3 层被读成第 5 层，圆点变 `-`、光标跑到标记前；同时 `LIST_DEPTH_CAP=6` 让第 7 层起塌成同一档。用户 2026-12-07 裁定「9 层支持取消，改为不限制」，本 change 把深度口径统一到块树、去掉上限，并把缩进改为计算式。

## What Changes

- **深度口径统一**：所有路径（主装饰、标注 / 分栏 / 表格单元格 DOM 孪生、内嵌编辑器）统一从 `buildBlockTree` / `listLineDepths` 取树深度；删除 `floor(indentLen/2)` 作为显示态深度来源（仅保留为树缺位时的回落）。
- **层级不限制**：删除 `LIST_DEPTH_CAP` 的三处作用（`listLineDepths` clamp、Tab 守卫、`computeOrderedNumbers` 计数器表长）；缩进改为行内 `--list-depth: N` + CSS `calc(var(--list-indent-step) * min(var(--list-depth), 8))`，视觉在约 8 层饱和，逻辑深度不设限。
- **标注 / 容器管线**：`createContentLineElement` 接收树深度，按树的 marker 位置剥前缀（4 空格缩进不再残留 `-`）；内嵌编辑器与主编辑器共用同一 smart-input。
- **BREAKING**（内部契约）：`cm-list-depth-1..6` 装饰类退役，改由内联自定义属性 `--list-depth` 驱动缩进；`LIST_DEPTH_CAP` 常量移除。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：E-45 列表层级缩进与编号一致性（深度口径统一、层级不限制、视觉饱和）。

## Impact

- 前端：`src/editors/list-number.ts`、`src/editors/decorations/list.ts`、`src/editors/decorations/block-dom.ts`、`src/editors/smart-input.ts`、`src/styles/editor.css`。
- 测试：`src/__tests__/list-depth-unify-2248-2249.test.ts`（新增）、`src/__tests__/list-nesting-blocktree.test.ts`、`src/__tests__/editors/decorations/list.test.ts`、`src/__tests__/editors/list-number.test.ts`；e2e `e2e/list-depth-unify-2248-2249.spec.ts`（新增）与既有列表 / 显示同貌用例。
- 无新增外部依赖；无数据库迁移；无配置字段变更（不触及数据面）。
