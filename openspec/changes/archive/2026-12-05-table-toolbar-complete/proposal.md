## Why

表格单元格工具条目前只有 B / I / S / `</>` / 删除（#2118）。参考 Quiet 的单元格工具条还提供 U 下划线、ƒx 行内公式、≡ 列对齐、T 文字色。本仓已有落点：`mdb-color-*` 语义色类、预览放行 `<u>`、`$…$` KaTeX 渲染（`renderMathHtml`）、GFM 分隔行对齐。补齐这四项，让编辑态工具条与参考一致，且全部落在 markdown 可表达的范围内（不引入私有列/行语法）。

## What Changes

- 工具条新增 U / ƒx / ≡ / T：
  - U：`<u>…</u>` 行内 HTML；单元格与预览同貌。
  - ƒx：`$…$` 行内公式；单元格复用 `renderMathHtml`（capability `math` 关闭时不渲染）。
  - ≡：列对齐写入分隔行（`:---` / `:---:` / `---:`），表头与正文单元格同步 `text-align`；循环 默认→左→中→右→默认。
  - T：文字色写入 `<span class="mdb-color-*">…</span>`（8 色 + 默认），复用现有语义色。
- 删除仍只对整行/整列出现；最后一列保护不变。
- 上述格式操作均作用于选区（单元格/整行/整列）内文本；改写只动目标单元格或分隔行，其余字节不变。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：新增「表格单元格工具条」要求（行内 marks、列对齐、删除保护、源码无损）。

## Impact

- 前端：`src/editors/decorations/table.ts`（工具条、`applyInlineMark`、`TableBlock`/parse/build 对齐）、`src/editors/decorations/cell-text.ts`（`<u>` / `mdb-color-*` / `$…$` 渲染）、`src/styles/editor.css` / `src/styles/reader.css`（工具条按钮与色板）、`src/lib/math.ts`（复用 `renderMathHtml`）。
- 测试：`cell-text` 单测、table 对齐单测、表格 e2e（四按钮 + 分隔行 + 渲染 + 预览）。
- 无新增外部依赖；无数据库迁移；无配置字段/主题/图标/菜单/开关改动（数据面未命中「可配置面」信号，工具条为编辑器内只读格式操作）。

## 未决

- 无。四项均 markdown 可表达；合并单元格、单元格背景色、垂直对齐仍为显式范围外（与 Quiet 的 markdown 模式一致）。
