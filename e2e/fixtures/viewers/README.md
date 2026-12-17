# e2e/fixtures/viewers — 六格式只读 viewer 夹具样本

`viewer-document-foundations` task 5.1（#2770）新增。每个文件是对应格式的最小有效样本，
供 e2e 断言「打开 → 渲染 → 损坏 → 不可保存」时使用。

| 文件 | 格式 | 结构 | 说明 |
|---|---|---|---|
| `sample.docx` | Word (OOXML/ZIP) | `[Content_Types].xml` + `_rels/.rels` + `word/document.xml` | 含标题 / 粗斜体段落 / 两格表格 |
| `sample.xlsx` | Excel (OOXML/ZIP) | `[Content_Types].xml` + `xl/workbook.xml` + `xl/sharedStrings.xml` + `xl/worksheets/sheet1.xml` | Sheet1，2 行 × 2 列 |
| `sample.pptx` | PowerPoint (OOXML/ZIP) | `ppt/presentation.xml` + `ppt/slides/slide1.xml` | 1 页，标题 + 2 文本块 |
| `sample.xmind` | XMind (JSON) | `content.json` 形状（`rootTopic` 树） | 根 / 子 / 孙三层 |
| `sample.excalidraw` | Excalidraw (JSON) | `type: "excalidraw"` + `elements[]` | 矩形 / 椭圆 / 文本 / 箭头 |
| `sample.drawio` | Draw.io (mxGraph XML) | `mxfile` + `mxGraphModel` | 两节点 + 一连线 |
| `sample-fidelity.docx` (+corrupt) | Word (OOXML/ZIP) | `word/{document,styles,numbering,header1,footer1}.xml` + `word/media/image1.png` | `format-fidelity-a` 保真夹具（#2789）：两级编号 / gridSpan+vMerge 合并 / 嵌入图 / 页眉页脚 / 字号段距差异；锚点见 `*.expected.md` |
| `sample-fidelity.xlsx` (+corrupt) | Excel (OOXML/ZIP) | `xl/workbook.xml` + `xl/styles.xml` + `xl/worksheets/sheetN.xml` | `format-fidelity-a` 保真夹具（#2789）：§3.1 矩阵逐项（含日期序列号 46336 / 公式缓存值 / 冻结 / 隐藏 / 两 sheet）；锚点见 `*.expected.md` |
| `sample-fidelity.drawio` (+corrupt) | Draw.io (mxGraph XML) | `mxfile` + 2×`diagram`（1 页 compressed） | `format-fidelity-a` 保真夹具（#2789）：官方 shape（cylinder3/document）/ 拐点正交边 + waypoint / 父子相对坐标；锚点见 `*.expected.md` |

## 与 mock 桥的关系

ZIP 格式（docx/xlsx/pptx）在 e2e 里**不经真实文件系统**：`e2e/mocks/tauri-mock.js` 的
`read_*_document` 命令按路径返回受控节点闭集（与 Rust serde 形状对齐）。本目录的样本
是**格式真实性参照**（真实 OOXML / mxGraph 结构），供：

- 人工核对 mock 节点形状与真实格式一致；
- 后续接入真实解析（`format-fidelity-a`）时作为回归夹具；
- 损坏样本（`broken.*`）由 mock 的 `__biaoyue_*_fail__` 注入，不在此目录。

文本格式（xmind/excalidraw/drawio）样本可直接被解析器读取，也可作为真实解析路径的输入。