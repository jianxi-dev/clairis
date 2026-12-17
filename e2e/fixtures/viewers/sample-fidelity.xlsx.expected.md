# sample-fidelity.xlsx — 断言锚点

合成夹具（无真实用户数据）。openpyxl 生成 + zipfile 后处理注入公式缓存值。
§3.1 样式矩阵逐项覆盖，供 XLSX 保真（Rust `read_xlsx_model` + 前端虚拟网格）单测与 e2e 引用。
配套损坏样本：`sample-fidelity-corrupt.xlsx`（截断坏 ZIP）。

## sheet 顺序与名称

| 锚点 | 期望值 |
|---|---|
| sheet[0] 名称 | `StyleMatrix` |
| sheet[1] 名称 | `SecondSheet` |
| SecondSheet!A1 | `Second` |

## §3.1 样式矩阵逐项（StyleMatrix）

| 锚点 | 单元格 | 期望值 |
|---|---|---|
| 列宽 A | A | `30.0` |
| 列宽 B | B | `12.5` |
| 列宽 C | C | `22.0` |
| 行高 1 | 1 | `30.0` |
| 行高 2 | 2 | `18.0` |
| 行高 3 | 3 | `24.0` |
| 隐藏行 | 26 | `hidden=true` |
| 隐藏列 | D | `hidden=true` |
| 合并单元格 | A25:B25 | `merged` |
| 冻结窗格 | — | `A2`（冻结首行） |
| 字体-名称/字号 | B2 | Calibri 11 |
| 字体-粗体 | B3 | bold=true |
| 字体-斜体 | B4 | italic=true |
| 字体-粗斜体 | B5 | bold=true, italic=true |
| 字体-颜色 | B6 | `FFFF0000` |
| 字体-字号 20 | B7 | size=20 |
| 字体-名称 Times | B8 | Times New Roman 11 |
| 填充-黄 | B9 | `FFFFFF00` |
| 填充-绿 | B10 | `FF00B050` |
| 边框 | B11 | left/right=thick `FF0000FF`，top/bottom=thin |
| 对齐-水平/垂直居中 | B12 | center / center |
| 对齐-右/底 | B13 | right / bottom |
| wrap | B14 | wrap_text=true, vertical=top |
| 旋转 0 | B15 | text_rotation=0 |
| 旋转 90 | B16 | text_rotation=90 |
| 数字格式-常规 | B17 | `General`，值 1234.5 |
| 数字格式-整数 | B18 | `0`，值 1234 |
| 数字格式-小数 2 位 | B19 | `0.00`，值 1234.567 |
| 数字格式-千分位 | B20 | `#,##0.00`，值 1234.567 → 显示 `1,234.57` |
| 数字格式-百分比 | B21 | `0.00%`，值 0.8567 → 显示 `85.67%` |
| 数字格式-货币 | B22 | `"¥"#,##0.00`，值 1234.567 → 显示 `¥1,234.57` |
| 数字格式-日期 | B23 | `yyyy-mm-dd`，序列号 `46336` → `2026-11-10` |
| 数字格式-日期时间 | B24 | `yyyy-mm-dd hh:mm:ss`，值 2026-11-10 14:30:00 |
| 公式缓存值 | B27 | 公式 `B18+B19`，缓存 `<v>2468.567</v>` |
| 表头填充 | A1:D1 | `FF4472C4`，白色粗体 |
| 表头对齐 | A1:D1 | center / center |

## 关键序列号

| 锚点 | 期望值 |
|---|---|
| B23 序列号 | `46336`（2026-11-10） |
| B23 number_format | `yyyy-mm-dd` |
| B27 公式缓存 | `<f>B18+B19</f><v>2468.567</v>` |
