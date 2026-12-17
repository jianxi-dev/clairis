# sample-fidelity.drawio — 断言锚点

合成夹具（无真实用户数据）。手写 mxGraph XML，压缩页用 URL-encode + raw deflate + base64。
供 DRAWIO 官方 viewer 沙箱（多页/解码/cell 元数据）单测与 e2e 引用。
配套损坏样本：`sample-fidelity-corrupt.drawio`（截断非法 XML）。

## 页面

| 锚点 | 期望值 |
|---|---|
| mxfile 子页数 | 2 |
| diagram[0] name | `Page-1`（uncompressed，文本为 mxGraphModel XML） |
| diagram[1] name | `Compressed-Page`，`compressed="True"` |
| diagram[1] 编码 | URL-encode → raw deflate（wbits=-15）→ base64 |
| diagram[1] 解码后根 | `<mxGraphModel>` |

## 页 1（Page-1）锚点

| 锚点 | 期望值 |
|---|---|
| 官方 shape cylinder3 | `shape=cylinder3`（id=3，Database） |
| 官方 shape document | `shape=document`（id=4，Document） |
| 拐点正交边 | `edgeStyle=orthogonalEdgeStyle` + 显式 `<Array as="points">`（id=8、9） |
| 父子相对坐标 | id=6、7 `parent="5"`，几何相对父容器（x=40/160, y=60） |
| 容器 | id=5 `swimlane`，geom 240×160 |
| 顶点 | id=2 `rounded=1`，id=3 cylinder3，id=4 document |

## 页 2（Compressed-Page）锚点

| 锚点 | 期望值 |
|---|---|
| 解码后可解析 | base64 解码 + raw deflate + URL-decode 得 `<mxGraphModel>` |
| 官方 shape cylinder3 | `shape=cylinder3`（id=11，Beta） |
| 官方 shape document | `shape=document`（id=12，Gamma） |
| 拐点正交边 | `edgeStyle=orthogonalEdgeStyle` + 显式 waypoint（id=13、14） |
| 顶点 | id=10 `ellipse`，id=11 cylinder3，id=12 document |

## 损坏样本

| 锚点 | 期望值 |
|---|---|
| `sample-fidelity-corrupt.drawio` | XML 解析失败（截断，未闭合标签） |
