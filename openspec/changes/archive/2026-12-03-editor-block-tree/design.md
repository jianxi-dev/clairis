# 设计 — editor-block-tree

来源：spec issue #2055（输入对账）；现状实现 `src/editors/decorations/columns.ts`、`list-number.ts`、`smart-input.ts`、`block-model.ts`、`src/renderers/markdown.ts`；参考 `docs/research/competitors/quiet-md/layout-lists.md`（第 6 层 research，仅背景）。

## Context

- Clairis 是 **Markdown 文本编辑器**：落盘 `.md`，CM6 文档的纯文本是持久化格式。Quiet 是自有 XML 持久化的富文档模型（Core 拥有整棵树）。因此本 change **不**把 CM6 文本模型换成自定义富文本，而是引入**派生块树**（文本 → 树 → 渲染/结构编辑 → 序列化回文本）。
- 现有 `block-model.ts` 已用 Lezer 语法树枚举顶层块，仅用于块手柄；`list-number.ts` 已计算有序编号并在结构变化时同步字面量，但深度用 `indentLen/2` 行启发；`columns.ts` 是 fence-div + widget + textarea + `renderBlockDom` 逐行孪生；`markdown.ts preprocessColumnDivs` 是第二套递归解析。
- 规范基线：E-45（列表缩进/编号/三态回车）、E-46（分栏防双活/stale）、E-8（编辑态与预览同貌）。本 change 让实现对齐并升级到块树。

## Goals / Non-Goals

**Goals：**
- 唯一解析/结构/编号真相源：块树核心是纯函数、无 DOM、可单测 + property/fuzz。
- 列表深度/编号/样式从树推导；列表结构操作收敛到核心（缩进/反缩进/分裂/合并）。
- 分栏单元按块级切分，栏内块渲染复用同一块渲染模型，预览消费同一列树。
- 行为对齐 E-45/E-46，消除两套渲染真相源导致的重复显示、格式错乱、错层。

**Non-Goals：**
- 不改落盘语法（`.md` + `::: {.col-N}`）。
- 不做「每栏显式多块分隔符」的语法升级（需新语法决策，后续 change）。
- 不把 CM6 文档模型换成 Quiet 式自定义富文本。
- 不引外部 fuzz 框架（vitest property 测试）。
- 缺陷线独立 `[bug]` 票不在本 change。

## Decisions

### D1 派生块树核心（无 GUI、可单测 + fuzz）

新增 `src/editors/block-tree/`，纯函数、不碰 DOM：

- `buildBlockTree(state: EditorState): DocTree`：复用 `ensureSyntaxTree`/`syntaxTree` 的 Lezer 树，产出带嵌套的 `BlockNode` 树（段落/标题/引用/列表(ListItem→children)/代码/表格/图片/分割线）。
- `parseColumns(text: string): GridTree[]`：`::: {.col-N}` 围栏 → `{ from, to, ratios, columns: [{ from, to, blocks: BlockRange[] }] }`；**单元 = 围栏内顶层块**（块级切分，代码块/表格内部空行不再切断），块 i→栏 i（溢出并入末栏，少则空栏）。
- 纯函数：`listDepth(node)`、`orderedNumber(siblings, idx)`（run 起点 + 显式 seq）、`bulletGlyph(depth)`、`orderedMarker(n, depth)`。
- 结构操作返回**文本变更**（`Change[]`），由 CM6 层 dispatch：`indentList`、`outdentList`、`splitListItem`、`mergeListItem`、`addColumn`、`dropEmptyColumn`、`dissolveGrid`、`normalizeRatios`。
- 不变量（fuzz 断言）：Grid 子级只含 Column；空 Column 溶解；Grid ≤1 栏溶解（children 平铺回原位）；ratios 归一累加 ≈ 1；有序编号在兄弟 run 内从 `seq` 起单调。

> **差异说明**：Quiet 的 Core 拥有树、view 只翻译事件；Clairis 的文本仍是持久化真相，树是**派生 + 结构编辑**层。两者共享的设计要点是「编号纯函数、容器空了 normalize 溶解、结构操作收敛到一处」，非持久化格式。

### D2 列表嵌套改走块树

- `list-number.classifyListLine` 的 `depth = floor(indentLen/2)` 改为从块树 `ListDepth` 推导；保留 `ListLineInfo` 接口，depth 来源替换。
- `computeOrderedNumbers` 的作用域从「行计数」改为「树兄弟 run」；`orderedNumberSync` 保留（结构变化时把字面量同步为显示值），撤销语义仍单事务。
- Tab/Shift-Tab：列表行按当前 marker 宽度递进/回退（对齐 E-45），非列表行保持默认；空项回车三态沿用 `list-indent.emptyItemEnterAction` 并接到树判定。
- 预览：`markdown.ts` 的列表渲染与编辑态共用同一 `bulletGlyph`/`orderedMarker` 规则，编辑态与预览态层数一致。

### D3 分栏改走块树 + 单一渲染源

- `columns.ts splitCells` 用 `parseColumns` 的块级单元替换空行正则。
- `renderBlockDom`（容器内块渲染）升级为**复用预览渲染管线**（marked/Markdown AST），不再逐行孪生——容器内标题/列表/代码/表格与正文、预览一致。
- `markdown.ts preprocessColumnDivs` 消费同一 `parseColumns`：每栏单元渲染后放进对应 grid cell，编辑态与预览态列归属一致；嵌套 `:::` 围栏显式处理（不再静默失效）。
- E-46 的 `.cm-column-editor` 防双活/stale 机制保留（本 change 不重写 textarea 为 CM6 内联区），但 commit 定位改由块树节点稳定键（围栏原文 + 列数 + 各栏块内容指纹），比纯 offset 更稳。

### D4 expand-contract 增量

1. expand：新增块树核心 + 测试（无 UI 变化）。
2. migrate：列表走块树（UI 可见）。
3. migrate：分栏走块树（UI 可见）。
4. contract：删重复解析/孪生，CSS manifest，e2e，verify.sh。

### D5 测试与 fuzz

- 单测：解析、列切分、编号、深度、样式、结构操作。
- Property/fuzz（vitest）：随机 Markdown → `buildBlockTree`/`parseColumns` 不抛错；`normalize` 幂等；列树不变量；有序编号单调。不引新依赖。
- e2e：深层嵌套、编号随结构重算、空项三态、分栏多格式、无重复显示。

## 数据面

无新增配置字段（分栏/列表行为不落配置）→ 无六栏表。

## Risks / Trade-offs

- **风险-high**：触及编辑核心，回归面大。缓解：expand-contract 增量、核心纯函数 fuzz、保留 CM6 history、每票 e2e + QG-5。
- **列单元语义**：块 i→栏 i 是对现状（空行切顶层块）的兼容升级；每栏多块留后续（需语法决策），在票据 Non-goal 写明。
- **textarea 保留**：本 change 不消灭第二编辑器，但把定位/渲染收敛到同一棵树；彻底去掉 textarea 需 CM6 内联区方案，列为后续评估。

## Migration Plan

无落盘迁移；旧 `.md` 文档原样可读。块级列切分对「一栏一块」的既有文档行为不变；对「一栏多块」既有文档按块 i→栏 i 解释（与旧空行切分在多数情况下一致），差异处以预览为准。

## Open Questions

- 每栏多块的显式分隔符语法（后续 change，需用户裁决）。
