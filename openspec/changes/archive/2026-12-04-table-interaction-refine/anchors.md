# 验收锚点 — table-interaction-refine

锚点来源：用户 6 项反馈 + `docs/research/competitors/quiet-md/tables.md`（§1.1、§4.1-4.5、§7.1 第 3/6/10 条）；design.md D1-D6 与「数据面」。R-1…R-6 对应 tasks.md 1.1–1.6。

## R-1 零滚动条与固定布局

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 表格容器 `scrollWidth === clientWidth` | 1 | 用户反馈⑥ / design D4 |
| A-1.2 | exact | 表格容器 `scrollHeight === clientHeight` | 1 | 用户反馈⑥ / design D4 |
| A-1.3 | exact | 文档横向溢出宽度（px） | 0 | 用户反馈②⑥ / design D4 |
| A-1.4 | exact | 长单词单元格撑破列宽的单元格数 | 0 | design D4 |

## R-2 列宽拖拽

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 右拖 +40px → 左列 +40 / 右列 −40 | 拖拽→此消彼长 | 用户反馈② / quiet tables.md §4.2 |
| A-2.2 | exact | 拖拽前后表格总宽之差（px） | 0 | 用户反馈② / design D2 |
| A-2.3 | exact | 列宽下限（px） | 50 | quiet tables.md §1.1 MIN_WIDTH |
| A-2.4 | exact | 一次拖拽松手后的 undo 步数 | 1 | quiet tables.md §5 / design D2 |

## R-3 列宽持久化

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 重开文档后各列宽度百分比 | "40,35,25" | 用户反馈② / design D3 |
| A-3.2 | exact | 非法注释回退后各列宽度是否均分 | 1 | design D3 |
| A-3.3 | exact | 注释行之外 pipe 表内容变化的字节数 | 0 | design D3 |

## R-4 边界插入手柄

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 悬停 pin 尺寸 15×16 → 22×24（列） | 悬停→放大 | quiet tables.md §4.1 |
| A-4.2 | exact | 悬停时边界插入线宽度（px） | 2 | quiet tables.md §4.1 / design D1 |
| A-4.3 | state-machine | 点击边界 2 → 列数 +1 且新列索引 | 点击→插入@2 | 用户反馈① / design D1 |
| A-4.4 | exact | pin 位置相对列边界（非中点）偏差（px） | 0 | design D1（MODIFIES E-7 中点措辞） |

## R-5 删除走选区

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 选中整列 → 删除 → 列数 | 删除→列数−1 | 用户反馈⑤ / quiet tables.md §2.3 |
| A-5.2 | exact | 唯一一列时删除入口可用数 | 0 | design D5 / table.ts deleteColumn |
| A-5.3 | exact | 插入手柄旁「－删除」按钮节点数 | 0 | 用户反馈⑤ / design D5 |

## R-6 范围排除

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 标题行/列开关控件节点数 | 0 | 用户反馈③ / design Non-Goals |
| A-6.2 | exact | 表格块菜单新增「删除整表」入口数 | 0 | 用户反馈④ / block-menu.ts:156 |
