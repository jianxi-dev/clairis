## Why

现有表格交互以「外缘圆点 + 双按钮气泡」承载行列插入与删除（`src/editors/decorations/table.ts` 的 `renderBoundaries`，约 1450-1656 行）：指针滑入表格后圆点常显，悬停变「+」，点击展开「＋插入列/行、－删除列/行」气泡。用户实测反馈这套气泡效果不好：入口与删除混在同一气泡里、圆点按相邻两列**中点**定位（与真实列边界错位）、列宽无法调整、宽表只能靠 `.cm-table-wrap` 的 `overflow-x:auto` 横向滚动。

竞品 Quiet.md 的富文本表格（逆向见 `docs/research/competitors/quiet-md/tables.md` §1.1、§4.1-4.5、§7.1）给出了一套更成熟的交互：**边界插入手柄**（列 pin 15×16 → hover 22×24、行 pin 19×15 → hover 24×22，0.2s scale，悬停点亮 2px 主色插入线，点击直插）、**列宽拖拽**（10px 热区、相邻两列此消彼长、最小 50px、松手一步 undo）、**删除走整行/整列选区 + 工具条**（而非插入手柄旁挂删除）。本次 change 把 Clairis 的表格交互对齐 Quiet 模型，并补上列宽持久化与零滚动条。

## What Changes

- **边界插入手柄 Quiet 化**：列/行插入手柄改为 Quiet 式边界 pin（悬停放大 + 2px 主色插入线，点击直插），不再弹双按钮气泡。pin 落在列/行**边界**（非中点），列 pin 位于表格上边缘之上、行 pin 位于左边缘之左；resize 热区在表格内部边界线上，与 pin 空间分离。
- **删除行/列入入口按 Quiet 模型**：选中整列/整行后走现有选区工具条删除；插入手柄旁不再挂「－删除」。最后一列受保护（不可删）。
- **列宽拖拽**：拖动列边界只重新分配相邻两列宽度，表格总宽固定（= 容器宽）；右拖压缩右列、左拖压缩左列；最小列宽 50px；松手一次 undo。
- **列宽持久化**：表格上一行隐藏 HTML 注释 `<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100），无注释回退均分。
- **零滚动条**：`.cm-table-wrap` 不再是滚动容器，改 `table-layout: fixed` + 长内容换行；任何方向都不出滚动条。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：
  - **E-7 编排层交互契约**：表格行列插入由「外缘圆点 + 中点 + 双按钮气泡」改为「边界 pin + 点击直插」；删除入口迁移到整行/整列选区 + 工具条。
  - **E-8 编辑态与预览态同貌**：`.cm-table-wrap` 去掉 `overflow-x:auto`，改 `table-layout: fixed` + 换行，任何方向不出滚动条；保留 `max-width` 约束。
  - **新增需求：表格列宽与零滚动条**（见 `specs/editing/spec.md` ADDED）：列宽拖拽此消彼长、最小 50px、注释行持久化、固定布局。

## Impact

- 前端：`src/editors/decorations/table.ts`（`renderBoundaries`、`buildTableMarkdown`、`findTables`、`addColumn`/`addRow`/`deleteColumn`/`deleteRow`、指针委托）、`src/editors/decorations/cell-selection.ts`（整行/整列选区）、`src/styles/editor.css`（`.cm-table-wrap` / `.cm-table` / `.cm-table-boundary-*` / `.cm-table-hotspot-*`）、`src/editors/orchestration/*`（选区工具条删除入口）。
- 测试：既有 e2e 中对圆点/气泡的断言须同步修订（不得删除）；新增列宽拖拽、pin 插入、持久化、零滚动条断言。
- 无新增外部依赖；无数据库迁移；无配置字段/主题/图标/菜单/开关改动（数据面未命中信号）。

## 未决（拆票前需确认）

- 无。7 项输入已全部对账并取默认（见 `input-alignment.md`）：删除走 Quiet 模型（选区 + 工具条），列宽持久化走注释行；标题行/列开关与删除整表为显式范围外。

## 输入对账（7 项）

1. 边界交互改成 Quiet 式边界手柄（悬停放大 + 2px 主色插入线，点击直插；不再弹双按钮气泡）。
2. 删除行/列入入口按 Quiet 模型：选中整列/整行 + 现有工具条删除；插入手柄旁不再挂「－删除」。
3. 列宽拖拽：相邻两列此消彼长，总宽固定；右拖压缩右列、左拖压缩左列；最小列宽 50px；松手一次 undo。
4. 列宽持久化：表格上一行隐藏 HTML 注释 `<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100），无注释回退均分。
5. 标题行/列开关：不做（保留首行 = 标题行默认）。
6. 删除整表：不做（沿用块转换手柄菜单「删除」，`src/editors/orchestration/block-menu.ts:156` 已有）。
7. 零滚动条：`.cm-table-wrap` 不再是滚动容器，`table-layout: fixed` + 长内容换行；任何方向都不出滚动条。

> 第 5、6 项为显式范围排除。
