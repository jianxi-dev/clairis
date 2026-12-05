# 验收锚点 — table-interaction-v2

锚点来源：用户 7 项 + 两张截图（`插入行图标和边框线效果.png`、`边框线高亮.png`）+ design D1–D8。

## R-1 纵向居中 + 整表宽度

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | th/td `vertical-align` | `middle` | 用户③ |
| A-1.2 | exact | 编辑态表格左右缘与正文列左右缘差（px） | ≤1 | 用户④ |
| A-1.3 | exact | 预览态表格左右缘与正文列差（px） | ≤1 | 用户④ |
| A-1.4 | exact | 表格容器双向溢出（px） | 0 | 既有零滚动条 |

## R-2 插入 pin

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | pin 圆形直径（px） | 20（hover 24） | 用户⑤ / 截图 |
| A-2.2 | visual | pin 含白色 `+` | 1 | 用户⑤ |
| A-2.3 | exact | 列插入线高 / 表格高 | ≈1 | 用户⑤ / 截图 |
| A-2.4 | exact | 行插入线宽 / 表格宽 | ≈1 | 用户⑤ / 截图 |

## R-3 列宽悬停高亮

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | hover 后边界高亮线 2px 主色 | 1 | 用户⑥ / 截图 |
| A-3.2 | exact | 离开后高亮 opacity | 0 | 用户⑥ |

## R-4 工具条一致

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 表格工具条按钮集 = 正文工具条格式集（B/I/S/U/代码/链接/颜色/对齐/清除） | 1 | 用户② |
| A-4.2 | exact | 链接写入 `[text](url)` | 1 | 用户② |

## R-5 背景色

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 选色写 `mdb-bg-*` span | 1 | 用户⑦ |
| A-5.2 | exact | 编辑态 `<td>` 背景色生效 | 1 | 用户⑦ |
| A-5.3 | exact | 预览背景生效 | 1 | 用户⑦ |

## R-6 WYSIWYG 编辑

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 多行宽单元格点击后仍换行 | 1 | 用户① |
| A-6.2 | exact | 粗体在编辑态显示为粗体 | 1 | 用户① |
| A-6.3 | exact | 提交后源码 = 原 markdown（除编辑内容） | 1 | 用户① / 源码无损 |

## R-7 行列拖拽

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | state-machine | 拖列 0→2 后列序 | 0→2 | 用户⑦ |
| A-7.2 | exact | 拖拽后其余字节变化 | 0 | AGENTS 源码无损 |
| A-7.3 | exact | 拖拽后 undo 步数 | 1 | Quiet §5 |

## R-8 默认列宽最少行数

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 长文本列占比 > 短列占比，短 `#` 列 ≤15（压到最小） | 1 | #2176 |
| A-8.2 | exact | 默认列宽下整表高度 ≤ 均分，且 ≤ 旧「最宽单元格」算法 | ≤ | #2176 |
| A-8.3 | exact | 各列占比和 = 100 且每列 ≥ min(12, floor(100/列数)) | 1 | #2176 |
| A-8.4 | exact | 零滚动条（wrap 与文档横向无溢出） | 0 | 既有零滚动条 |
