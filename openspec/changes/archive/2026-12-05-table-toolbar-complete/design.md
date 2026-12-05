# 设计 — table-toolbar-complete

## D1 行内 marks 的存储形态

单元格文本始终是 markdown 真相源；工具条只在**单元格文本域内**加/去包裹，不新增私有列/行语法。

| 按钮 | 存储形态 | 渲染 |
|---|---|---|
| U 下划线 | `<u>inner</u>` | `renderCellText` 放行 `<u>`；预览 DOMPurify 放行 |
| ƒx 公式 | `$inner$` | `renderCellText` 调 `renderMathHtml(tex,false)`；预览 `mathInlineExtension` |
| T 文字色 | `<span class="mdb-color-red">inner</span>` | `renderCellText` 解析并渲染 span；预览已有 `mdb-color-*` 规则 |
| ≡ 对齐 | 分隔行 `:---` / `:---:` / `---:` | widget 按列给 `th/td` 设 `text-align`；预览 GFM 原生 |

- 与既有 `mdb-bg-*` 背景 span 同一族：背景 span 在外、行内 marks 在内（`<span class="mdb-bg-blue"><u>…</u></span>`），`parseCellBackground` 已负责外层。
- 切换（toggle）：再次点击同一按钮去掉包裹；`<u>` / `$…$` / `mdb-color` span 各自可逆。

## D2 TableBlock 对齐模型

- `TableBlock` 新增 `aligns: Align[]`（`"left"|"center"|"right"|null`），来自分隔行。
- `parseTable` 解析分隔行 `:---`/`:---:`/`---:`；缺省 null。
- `buildTableMarkdown` 按 `aligns` 生成分隔行；无对齐写 `---`。
- 列对齐是**列级**：一次操作写整列的对齐，不逐格写。

## D3 `renderCellText` 的渲染顺序

在现有「转义 → URL 槽 → 强调 → 锚点」链路内追加：
1. 先把 `mdb-color-*` 整段 span 与 `<u>…</u>` 槽出来（与背景 span 一样的整段匹配，避免被转义/强调规则破坏）；
2. 再套用 bold/italic/strike/code；
3. `$…$` 在最后一步、基于**已转义**文本匹配，用 `renderMathHtml` 生成 KaTeX HTML 内联插入（capability 关闭时输出原文 `$…$`）。
- 现有 `mdb-bg-*` 外层行为不变；`hits`（搜索命中）路径不变。

## D4 工具条 UI

- 按钮顺序：B / I / S / U / `</>` / ƒx / T / ≡ / 删除（删除仅整行/整列）。
- T 为色板浮层（8 色 + 默认），复用 `.mdb-color-*`；点外部/Esc 关闭。
- ≡ 单按钮循环：默认 → 左 → 中 → 右 → 默认（图标或 tooltip 标当前态）。
- 视觉锚点：`design-system:§5`（圆角/阴影）、`design-system:§6`（语义色）、`ledger:表格工具条`。

## 测试

- `cell-text.test.ts`：`<u>`、`mdb-color-*`、`$…$` 渲染；转义安全（`<script>` 仍被转义）。
- `table` 对齐单测：分隔行解析/生成、循环、缺省。
- e2e：四按钮写回源码正确、编辑态渲染、预览同貌、删除保护、其余字节不变。
