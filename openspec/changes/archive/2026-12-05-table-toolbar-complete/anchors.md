# 验收锚点 — table-toolbar-complete

锚点来源：用户「继续完善其他功能」+ 上一轮未完成清单；`docs/research/competitors/quiet-md/tables.md` §3.3（cell 工具条 marks）；design.md D1–D4。

## R-1 U 下划线

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 选中单元格点 U 后源码出现 `<u>` 包裹 | 1 | quiet tables.md §3.3 / design D1 |
| A-1.2 | exact | 编辑态 `<u>` 渲染数 | ≥1 | design D1 |
| A-1.3 | exact | 再次点 U 后 `<u>` 包裹数 | 0 | design D1 |

## R-2 ƒx 公式

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 点 ƒx 后源码出现 `$…$` | 1 | quiet tables.md §3.3 / design D1 |
| A-2.2 | exact | 编辑态 `.katex` 数 | ≥1 | design D1 |
| A-2.3 | exact | 预览 `.katex` 数 | ≥1 | design D1 |

## R-3 ≡ 列对齐

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 连点 ≡ 后分隔行该列取值序列 | `:---`→`:---:`→`---:`→`---` | design D2 |
| A-3.2 | exact | 表头/正文该列 `text-align` | `left`/`center`/`right` 同步 | design D2 |
| A-3.3 | exact | 预览该列 `text-align` | 与编辑态一致 | GFM 原生 |

## R-4 T 文字色

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 选色后源码出现 `mdb-color-*` span | 1 | design D1 |
| A-4.2 | exact | 编辑态该格文字颜色 | 与色板一致 | design D1 |
| A-4.3 | exact | 选默认后 span 数 | 0 | design D1 |

## 通用

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-C.1 | exact | 工具条操作后目标单元格/分隔行之外的字节变化 | 0 | AGENTS.md 源码无损 |
| A-C.2 | exact | 最后一列删除入口数 | 0 | #2118 行为 |
