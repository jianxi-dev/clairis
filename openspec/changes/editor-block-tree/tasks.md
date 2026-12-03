# 任务 — editor-block-tree

> 切片原则：expand-contract 增量。T1 是纯核心（prefactor/expand，无 UI 变化），T2/T3 各自用户可见（migrate），T4 收口（contract/integrate-verify）。
> 票标题前缀 `[change=editor-block-tree/<任务号>]`；1 任务 = 1 票。
> 依赖：T2、T3 依赖 T1；T4 依赖 T2、T3。T2 与 T3 在 T1 后可并行（文件基本不重叠，但共用核心只读）。
> QG-6 集成 checkpoint：本 change 4 票，每完成 ≤2 票合并后构建 + 浏览器打开一次，记录「用户现在能看到什么」。

## 1. 块树核心（expand，无 UI 变化）

- [ ] 1.1 [change=editor-block-tree/1.1] 纯函数块树核心 + 单测 + property/fuzz
  - 新增 `src/editors/block-tree/index.ts`：`buildBlockTree(state)`（Lezer 块树，含列表项 children）、`parseColumns(text)`（`::: {.col-N}` → Grid/Column 树，单元=围栏内顶层块，块级切分）、纯函数 `orderedNumber(siblings, idx)` / `listDepth` / `bulletGlyph` / `orderedMarker` / `normalizeColumns`（空栏溶解 / Grid≤1 栏溶解 / 比例归一）；结构操作 `indentList` / `outdentList` / `splitListItem` / `mergeListItem` / `addColumn` / `dropEmptyColumn` / `dissolveGrid` 返回文本 `Change[]`
  - 单测 `src/__tests__/block-tree.test.ts`：解析、列切分（代码块/表格含内部空行不切断）、编号、深度、样式、结构操作
  - property/fuzz `src/__tests__/block-tree.fuzz.test.ts`：随机 Markdown → 解析不抛错；`normalizeColumns` 幂等；不变量（Grid 子级只含 Column、空栏溶解、比例归一无 NaN/负数）；有序编号单调
  - **数据面**: 无
  - **粒度**: expand（prefactor：导出核心 API，无用户可见面；接线由 2.1 / 3.1 承担）
  - **no-ui-impact**: 是（纯核心，无 UI 变化）

## 2. 列表嵌套走块树（migrate，用户可见）

- [ ] 2.1 [change=editor-block-tree/2.1] 列表深度/编号/样式从块树推导 + 列表感知 Tab/Shift-Tab + 空项三态 + 预览一致
  - `list-number.calssifyListLine`/`computeOrderedNumbers` 深度与编号改由块树（`buildBlockTree` 的 ListItem 嵌套 + `orderedNumber`）派生，保留 `ListLineInfo` 接口；`orderedNumberSync` 保留但作用域改树兄弟 run
  - `smart-input` 的 Tab/Shift-Tab 在列表行按 marker 宽度递进/回退（E-45），空项回车三态接 `list-indent`/树判定；非列表行默认行为不变
  - `decorations/list.ts` 序号 widget 与预览 `markdown.ts` 列表渲染共用同一 `orderedMarker`/`bulletGlyph`
  - e2e `e2e/list-nesting-blocktree.spec.ts`：深层嵌套（相对层数一致）、编号随结构重算、空项三态、编辑态与预览态层数一致
  - **数据面**: 无
  - **粒度**: 用户可见交付物
  - **接线归属**: 本票接入 `src/editors/decorations/list.ts`、`src/editors/list-number.ts`、`src/editors/smart-input.ts`、`src/renderers/markdown.ts`

## 3. 分栏走块树 + 单一渲染源（migrate，用户可见）

- [ ] 3.1 [change=editor-block-tree/3.1] 分栏单元块级切分 + 栏内块复用预览渲染 + 预览消费同一列树 + 嵌套围栏显式处理
  - `columns.ts` 用 `parseColumns` 的块级单元替换 `splitCells` 空行正则；`renderBlockDom` 升级为复用预览渲染管线（不再逐行孪生）
  - `markdown.ts preprocessColumnDivs` 消费同一 `parseColumns`，每栏单元渲染进对应 grid cell，编辑态与预览态列归属一致；嵌套 `:::` 显式处理（不再静默失效）
  - E-46 防双活/stale 保留，commit 定位改块树节点稳定键
  - e2e `e2e/columns-blocktree.spec.ts`：栏内标题/列表/代码/表格编辑态与预览一致、无重复显示、嵌套围栏不失效
  - **数据面**: 无
  - **粒度**: 用户可见交付物
  - **接线归属**: 本票接入 `src/editors/decorations/columns.ts`、`src/editors/decorations/block-dom.ts`、`src/renderers/markdown.ts`

## 4. 收口（contract / integrate-verify）

- [ ] 4.1 [change=editor-block-tree/4.1] 删除重复解析/孪生 + CSS manifest + 全量验证
  - 删除被取代的 `splitCells` 空行正则、`block-dom` 逐行孪生分支、`markdown.ts` 重复列解析；确认单一真相源
  - CSS manifest：新增/改名 `cm-*` 类同步 `src/styles/`；`bash scripts/verify.sh` 全绿
  - 集成验收：`npm run tauri dev` 手动走查「分栏增删/栏内多格式/深层列表/编号/空项回车/编辑↔预览切换」
  - **数据面**: 无
  - **粒度**: integrate-verify
