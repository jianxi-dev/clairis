## Why

分栏与列表嵌套目前是「文本约定 + 装饰近似」，不是结构，导致两套渲染真相源：

- **分栏**：`::: {.col-N}` 围栏整体被 `Decoration.replace` 换成 widget，栏内正文由 `renderBlockDom` 逐行 DOM 孪生渲染，点击栏再开独立 `<textarea>`；预览 `preprocessColumnDivs` 是另一套递归解析。同一内容两处渲染，长期出现「文字重复显示」「栏内多格式内容格式错乱」。
- **列表嵌套**：深度用 `Math.floor(indentLen / 2)` 行启发式（封顶 6），Tab 宽度与识别规则无一致性保证；预览由 marked 按 CommonMark 解析，编辑态与预览态嵌套层数可能不一致。`block-model.ts` 已能拿到 Lezer 块树，但只用于块手柄。

根因（`docs/research/competitors/quiet-md/layout-lists.md`）：Quiet.md 的分栏/列表在模型层就是树、编辑层只有一套真相源；Clairis 的两套真相源是全部症状的共同根源。本 change 采用根治路线，把分栏与嵌套升级为块树模型，并以 Quiet `crates/core`（无 GUI、可单测 + fuzzer）为参考，引出本仓的纯函数块树核心。

## What Changes

- 新增**纯函数块树核心**（`src/editors/block-tree/`）：Lezer 块树 + 列围栏树 + `normalize`/不变量 + 有序编号/深度/样式纯函数 + 结构操作（缩进/反缩进/分裂/合并/加删栏/比例归一）。无 DOM，可单测 + property/fuzz。
- **列表嵌套改走块树**：深度/编号/项目符号样式从树推导，替换 `indentLen/2`；Tab/Shift-Tab 按 marker 宽度递进/回退、空项回车三态与 E-45 对齐，编辑态与预览态嵌套层数一致。
- **分栏改走块树**：`splitCells` 空行正则改为块级切分（代码块/表格不被内部空行切开）；栏内块渲染复用同一块渲染模型（不再逐行孪生）；预览消费同一列树，编辑态与预览态列归属一致；嵌套围栏显式处理。
- **收口**：删除重复解析/孪生，CSS manifest 同步，`scripts/verify.sh` 全绿，e2e 覆盖深层嵌套 / 编号重算 / 栏内多格式 / 预览一致。

落盘格式不变：Markdown `.md` + `::: {.col-N}`。块树是派生模型（解析视图 + 结构编辑层），不是新持久化格式——这是 Clairis 与 Quiet 的关键差异。

## Capabilities

### New Capabilities

- 无新增能力域（编辑能力仍归 `editing`）。

### Modified Capabilities

- `editing`：E-45 列表层级缩进与编号一致性（深度/编号改为块树推导，保留既有行为）；E-46 分栏编辑防双活与 stale 提交（列单元块级切分 + 单一渲染源 + 嵌套围栏处理）；新增 E-51 分栏与嵌套的块树单一真相源。

## Impact

- 前端：`src/editors/block-tree/`（新增核心与测试）、`src/editors/list-number.ts` / `smart-input.ts` / `decorations/list.ts` / `decorations/block-dom.ts` / `decorations/columns.ts`、`src/renderers/markdown.ts`、`src/styles/editor.css` / `src/styles/reader.css`（列渲染如需新类）。
- 测试：`src/__tests__/block-tree*.test.ts`（单测 + property/fuzz）、`e2e/list-nesting-blocktree.spec.ts`、`e2e/columns-blocktree.spec.ts`。
- 数据面：无新增配置字段（分栏/列表行为不落配置）→ 无六栏表。
- 无新增外部依赖；无数据库迁移；无后端改动。
