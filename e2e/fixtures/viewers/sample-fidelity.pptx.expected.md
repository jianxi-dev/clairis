# sample-fidelity.pptx — 断言锚点

合成夹具（无真实用户数据）。python3 `zipfile` + 手写 OOXML 生成，PNG 用 8x8 纯色最小 PNG 内嵌。
覆盖形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位 / 不支持项占位样例，供 PPTX 渲染各票与汇验票共用。
解析器：Rust `parse_pptx_document`（`src-tauri/src/pptx_viewer.rs`）→ `pptx_render::parse_slide_render`。

## 包结构

| 部件 | 说明 |
|---|---|
| `[Content_Types].xml` | 覆盖 rels / xml / png + presentation / master / layout / theme / tableStyles / slide1 / slide2 |
| `ppt/presentation.xml` | 16:9 `sldSz cx=12192000 cy=6858000`，`sldIdLst` 声明 slide1 → slide2 |
| `ppt/slideMasters/slideMaster1.xml` | 标题 36pt `#1F3864`、正文 20pt `#222222`、其他 18pt；白底 |
| `ppt/slideLayouts/slideLayout1.xml` | `title` + `body` 占位（继承 master 几何 / 字号） |
| `ppt/theme/theme1.xml` | `accent1=#4472C4` 等 10 色 |
| `ppt/tableStyles.xml` | `Medium Style 2 - Accent 1`（firstRow 填充 accent1） |
| `ppt/slides/slide1.xml` | 标题 + 正文 + 4 形状 + 1 连线 + 1 图片 + 1 表格 |
| `ppt/slides/slide2.xml` | 不支持项样例：chart / 未知 prstGeom / glow / outerShdw |
| `ppt/media/image1.png` | 8x8 纯色 PNG（base64 硬编码） |

## slide1 期望可见结果

| 锚点 | 期望值 |
|---|---|
| 页面尺寸 | 16:9，`width=12192000`、`height=6858000`（EMU） |
| 标题文本 | 严格等于 `保真夹具 · 第一页`（来自 `p:ph type="title"`） |
| 正文段落 | 3 段：① `第一段：项目符号正文`（buChar `•`，lnSpc 130%，spcAfter 600）② `第二段：行距 150% 与段后距`（buChar `•`，lnSpc 150%，spcAfter 1200）③ `第三段：无项目符号的普通段落`（buNone，lnSpc 100%） |
| 形状数量 | 8（不含标题 / 正文占位） |
| rect | `geom=rect`，纯色填充 `#4472C4`，文本 `矩形` |
| roundRect | `geom=roundRect`，线性渐变 `ED7D31 → FFC000`（两 stop，pos 0 / 100000），文本 `圆角渐变` |
| ellipse | `geom=ellipse`，线性渐变 `5B9BD5 → 70AD47`，文本 `椭圆渐变` |
| line | `kind=line`，`geom=line`，描边 `#C00000`，线宽 28575 EMU |
| 图片 | `kind=image`，`image` 以 `data:image/png;base64,` 开头，descr（alt）= `嵌入的 8x8 纯色 PNG 图片` |
| 表格 | `kind=table`，3 列 × 3 行；`firstRow=true`；表头填充 `#4472C4`；第 2 行首格 `gridSpan=2`、次格 `hidden=true`（hMerge）；单元格四边框 `#4472C4` |
| 渐变解析 | `parse_fill` 产 `linearGradient`：roundRect stops `[#ED7D31@0, #FFC000@1]`、ellipse stops `[#5B9BD5@0, #70AD47@1]`；前端 CSS `linear-gradient(90deg, #ED7D31 0.00%, #FFC000 100.00%)` 两色都出现 |

## slide2 期望可见结果（不支持项样例）

| 锚点 | 期望值 |
|---|---|
| 标题文本 | 严格等于 `不支持项样例页` |
| chart graphicFrame | `kind` 不出现在 shapes（`walk_sp_tree` 对 graphicFrame 仅认 `a:tbl`，无 tbl → 返回 None）→ **静默跳过，无 warning** |
| 未知 prstGeom | `geom=weirdCustomPrst` 原样保留在 shape 上（解析器不校验 prst 白名单）→ **静默保留，无 warning** |
| glow 效果 | `a:effectLst/a:glow` 被忽略（`parse_shadow` 只认 `outerShdw`/`innerShdw`）→ **静默跳过，无 warning** |
| outerShdw（对照） | `shadow` 存在（blur 50800 / dist 38100 / dir 90°） |

## 夹具自证（Rust 解析器实测）

`cargo test ffb_probe_temp` 输出（原始见 `.artifacts/format-fidelity-b/1.2-raw/probe-run2.log`）：

```
FFB_PROBE file=sample-fidelity.pptx slides=2 shapes=12 shape=9 image=1 table=1 line=1
  img_ok=1 geom_empty=1 geom_known=10 geom_unknown=[weirdCustomPrst=1]
  tbl_merge=1 tbl_firstrow=1 shadow=1
```

- 页数 = 2 ✓
- slide1 标题占位文本命中 ✓
- slide2 产生 `geom_unknown=[weirdCustomPrst=1]`（未知 prstGeom 被识别为未知）✓
- chart / glow 当前**不产生 warning**（解析层静默），待 2.2 诊断票补

## 结论

夹具覆盖 L2 支持矩阵的形状 / 文本 / 表格 / 图片 / 主题继承 / 标题占位，并提供 3 类不支持项样例。
真实业务样本抽检存在缺口（见 `1.2-real-sample-report.md`），**未达到 L2**。
