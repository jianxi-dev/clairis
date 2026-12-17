# sample-fidelity.docx — 断言锚点

合成夹具（无真实用户数据）。手写 OOXML zip 生成，供 DOCX 保真（docx-preview + Rust 结构锚点）单测与 e2e 引用。
配套损坏样本：`sample-fidelity-corrupt.docx`（截断坏 ZIP）。

## 结构部件

| 部件 | 存在 | 说明 |
|---|---|---|
| `[Content_Types].xml` | ✓ | 声明 document/styles/numbering/header/footer/media/png |
| `word/document.xml` | ✓ | 正文 |
| `word/numbering.xml` | ✓ | `abstractNumId=0`（multiLevelType）+ `numId=1` |
| `word/styles.xml` | ✓ | Normal / Heading1 / Heading2 / TableGrid |
| `word/header1.xml` | ✓ | 页眉 |
| `word/footer1.xml` | ✓ | 页脚 |
| `word/media/image1.png` | ✓ | 1×1 PNG，69 字节 |

## 锚点

| 锚点 | 期望值 |
|---|---|
| 编号 abstractNum | `abstractNumId=0`，`multiLevelType=multilevel` |
| 编号 lvl0 lvlText | `%1.`（十进制，`1.`） |
| 编号 lvl1 lvlText | `%1.%2`（`1.1`） |
| 编号段落数 | 4 个 `numPr`（2 个 ilvl=0 + 2 个 ilvl=1） |
| 一级编号文本 | `First level item alpha` / `First level item beta` |
| 二级编号文本 | `Second level item alpha` / `Second level item beta` |
| 表格 gridSpan | `<w:gridSpan w:val="3"/>`（首行跨 3 列） |
| 表格 vMerge restart | 1 处（首列第 2 行） |
| 表格 vMerge continue | 1 处（首列第 3 行 `<w:vMerge/>`） |
| 合并表头文本 | `Merged header across three columns` |
| 嵌入图关系 | `r:embed="rId5"` → `word/media/image1.png` |
| 页眉文本 | `Fidelity Fixture Header` |
| 页脚文本 | `Confidential draft` |
| 字号集合 | `24`（12pt）/ `28`（14pt）/ `36`（18pt） |
| 段距 before | `0` 与 `400` 各一处 |
| 段距 after | `0` 与 `400` 各一处 |
| 标题样式 | Heading1（`Sample Fidelity Document`）/ Heading2（`Table and merges`、`Embedded image`） |

## 损坏样本

| 锚点 | 期望值 |
|---|---|
| `sample-fidelity-corrupt.docx` | ZIP 解析失败（截断，坏 ZIP） |
