# table-interaction-refine 需求四要素

## What

- 边界插入交互 Quiet 化：行列插入手柄改为 Quiet 式边界 pin（悬停放大 + 2px 主色插入线，点击直插），不再弹双按钮气泡。
- 删除行/列入入口按 Quiet 模型：选中整列/整行 + 现有工具条删除；插入手柄旁不再挂「－删除」。
- 列宽拖拽：相邻两列此消彼长，总宽固定；右拖压缩右列、左拖压缩左列；最小列宽 50px；松手一次 undo。
- 列宽持久化：表格上一行隐藏 HTML 注释 `<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100），无注释回退均分。
- 零滚动条：`.cm-table-wrap` 不再是滚动容器，`table-layout: fixed` + 长内容换行；任何方向都不出滚动条。

## Why

- 现有「外缘圆点 + 双按钮气泡」效果不好：入口与删除混在一起、圆点按中点定位与真实列边界错位、列宽不可调、宽表只能横向滚动。
- Quiet.md 的边界 pin + 选区删除 + 列宽拖拽是更成熟的交互（`docs/research/competitors/quiet-md/tables.md` §4.1-4.5、§7.1 第 3/6/10 条），本次对齐。

## Scope

- `src/editors/decorations/table.ts`：`renderBoundaries`（pin + 热区）、`buildTableMarkdown` / `findTables`（注释行持久化）、`addColumn` / `addRow` / `deleteColumn` / `deleteRow` 与指针委托。
- `src/editors/decorations/cell-selection.ts`：整行/整列选区承接删除。
- `src/styles/editor.css`：`.cm-table-wrap`（去 `overflow-x`）、`.cm-table`（`table-layout: fixed`）、单元格换行、pin / 边界线 / 热区样式。
- `src/editors/orchestration/*`：选区工具条删除入口。
- 既有 e2e 中对圆点/气泡的断言同步修订（不删除），新增 pin / 列宽 / 持久化 / 零滚动条断言。

## Non-goals

- 标题行/列开关（保留首行 = 标题行默认）。
- 删除整表新入口（沿用块转换手柄菜单「删除」，`src/editors/orchestration/block-menu.ts:156` 已有）。
- 合并/拆分单元格、行高拖拽、单元格富文本。

## 源

- 用户 6 项反馈（2026-12-04）：
  1. 已有行/列边界气泡效果不好，可以参考 quiet 的效果。
  2. 调整列宽时不要出现滚动条，往右侧拖拽压缩右侧列的宽度，往左侧拖拽压缩左侧列宽度。
  3. 已有默认的标题头，标题行和标题列功能不需要。
  4. 删整表功能，在转换手柄菜单中已有不再需新增。
  5. 现有的添加列和删除列按钮功能按 quiet 的设计进行调整。
  6. 不要出现上下左右的滚动条。
- 竞品逆向：`docs/research/competitors/quiet-md/tables.md`（§1.1 结构定义、§4.1 行列条与插入 pin、§4.2 列宽拖拽、§4.5 表头吸顶与横滚、§7.1 第 3/6/10 条差距与借鉴）。
