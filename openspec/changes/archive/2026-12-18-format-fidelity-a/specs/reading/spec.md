# delta — reading（format-fidelity-a）

> 变更性质：MODIFIED `docx 受控文档节点` / `xlsx 受控表格节点` / `drawio 受控图节点` / `drawio 只读查看` / `只读 view 内容安全边界`；ADDED docx / xlsx / drawio 三条 L2 保真 requirement。依据：定稿方案 §3 / §3.1 / §9 / §16.2，spec issue #2787 输入对账 1–8。

## ADDED Requirements

### Requirement: docx L2 版面忠实

docx 只读视图 SHALL 达到 L2 版面忠实（支持矩阵内）：多级编号列表 SHALL 恢复编号字形（`•` / `1.` / `1.1`）；字号 / 段距 / 表格样式 SHALL 按原样式呈现；页眉页脚 SHALL 可读；`word/media` 内的本地嵌入图片 SHALL 经受控通路显示。远程图片 / 字体 / 样式资源 SHALL NOT 加载（对齐 `只读 view 内容安全边界`）。视觉层 SHALL 使用 `docx-preview` 在独立容器渲染；`docx-preview` 生成的 DOM SHALL 经 DOMPurify 净化。不承诺精确页码与浮动文本框 / 艺术字 / 复杂分栏的像素一致。

#### Scenario: 编号列表恢复

- **WHEN** 打开一份含多级编号列表的 `.docx`
- **THEN** 列表 SHALL 显示编号字形（`•` / `1.` / `1.1`），SHALL NOT 只显示裸文本段落

#### Scenario: 样式与页眉页脚可读

- **WHEN** 打开一份含字号差异 / 段距 / 表格样式 / 页眉页脚的 `.docx`
- **THEN** 各差异 SHALL 在只读视图中可辨识，页眉页脚内容 SHALL 可读

#### Scenario: 本地嵌入图显示且远程不发起

- **WHEN** 打开一份含 `word/media` 嵌入图片与外链图片引用的 `.docx`
- **THEN** 嵌入图片 SHALL 显示（经受控通路），外链引用 SHALL NOT 发起网络请求

### Requirement: docx 引用锚点（spike 门槛）

docx SHALL 产出稳定引用锚点：Rust 解析 `word/document.xml` 顶层元素（段落 / 标题 / 表格 / 列表），合成 `blockKey`（标题路径 + 块序 + 原文 hash）；DOM 生成后按「标题路径 + 段落序号」匹配并打 `data-biaoyue-anchor="<blockKey>"`。**spike 为硬门槛**：spike 验证表格 / 列表 / 合并单元格三类形态，未通过 SHALL 降级为仅读取 / 选中提取——锚点 requirement 不承诺引用 chip，验收按降级路径判定，SHALL NOT 阻塞 xlsx / drawio 的实现。

#### Scenario: 锚点按标题路径与块序定位

- **WHEN** spike 在含标题层级 / 列表 / 表格的夹具 docx 上运行
- **THEN** 三类形态的块 SHALL 各自获得可定位的 `data-biaoyue-anchor`，且同文档重复解析的 blockKey SHALL 一致（稳定）

#### Scenario: spike 未过降级

- **WHEN** spike 未通过（三类形态无法对齐）
- **THEN** DOCX SHALL 降级为仅读取 / 选中提取，引用 chip SHALL NOT 承诺，验收按降级路径判定；xlsx / drawio 票 SHALL NOT 被阻塞

### Requirement: xlsx L2 样式与网格保真

xlsx 只读视图 SHALL 达到 L2 保真（§3.1 支持矩阵）：列宽 / 行高按原文件呈现；合并单元格按 merge range 渲染；隐藏行列不渲染；冻结窗格（冻结行 / 列）在视口常驻；数字格式按内置编号或格式串呈现显示值（常规 / 整数 / 小数 / 千分位 / 百分比 / 货币 / 内置及常见日期时间，日期序列号换算）。渲染 SHALL 采用虚拟网格（虚拟滚动优先：只渲染可视区间 + 缓冲，分块流式供数并释放旧区间）。契约上限（单块约 256 行 / 单次区间单元格约 100k / 区间等待约 750ms）超限或不安全 SHALL 整体失败并聚合告警（fail-closed），SHALL NOT 静默降级成纯文本。后台解析 SHALL 可取消。

#### Scenario: 列宽与数字格式保真

- **WHEN** 打开一份含自定义列宽、千分位 / 百分比 / 货币 / 日期时间格式单元格的 `.xlsx`
- **THEN** 列 SHALL 按原列宽渲染（宽表可横向滚动不挤压），日期序列号 SHALL 换算为日期显示（如 `46336→2026-11-10`），数字 SHALL 按格式显示

#### Scenario: 合并与冻结保真

- **WHEN** 打开一份含合并单元格与冻结窗格的 `.xlsx`
- **THEN** 合并 SHALL 按 merge range 呈现，冻结行 / 列 SHALL 在视口常驻

#### Scenario: 虚拟滚动有界视口

- **WHEN** 在大表（超过单块行数）中滚动
- **THEN** 视口 SHALL 只加载可见区间 + 缓冲并释放旧区间，区间单元格总数 SHALL NOT 超过契约上限

#### Scenario: 超限 fail-closed

- **WHEN** 打开一个超过契约上限（单次区间单元格约 100k）的 `.xlsx`
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 静默降级成纯文本

### Requirement: drawio 官方渲染与多页

drawio 渲染 SHALL 使用本地打包的官方 `viewer.min.js`（Apache-2.0）在 sandbox iframe 内离线渲染，替换自研 SVG；渲染全流程 SHALL NOT 发起任何远程请求。多页文件（`<diagrams>` 含压缩 diagram）SHALL 由 Rust 解码出页清单；用户 SHALL 可切换页面、适应画布、缩放（+/−/重置）。viewer 不支持的自定义 stencil SHALL 显示显式告警，SHALL NOT 静默丢弃。

#### Scenario: 官方 shape 保真

- **WHEN** 打开一份含官方 shape（如 cylinder / document）与拐点正交边、父子相对坐标的 `.drawio`
- **THEN** 图 SHALL 按官方渲染器呈现，SHALL NOT 用自研近似替代

#### Scenario: 多页切换

- **WHEN** 打开一份含多页（含压缩 diagram）的 `.drawio`
- **THEN** 页清单 SHALL 可见，切换页后画布 SHALL 呈现对应页内容

#### Scenario: 画布操作

- **WHEN** 用户对打开的 `.drawio` 执行适应画布 / 缩放
- **THEN** 画布 SHALL 相应变化，且文件 SHALL NOT 被写回

#### Scenario: 离线渲染

- **WHEN** 在断网环境下打开 `.drawio`
- **THEN** 渲染 SHALL 正常完成，SHALL NOT 发起远程请求

## MODIFIED Requirements

### Requirement: docx 受控文档节点

`word/document.xml` SHALL 解析为受控节点闭集：`paragraph` / `heading` / `run`（文本 + 粗体 / 斜体 / 下划线 / 删除线 / 行内代码标记）/ `table`（行 × 单元格，含合并单元格 span）/ `list`（编号层级）。每个顶层块 SHALL 附带结构锚点元数据（标题路径 + 块序 + 原文 hash）合成稳定 `blockKey`。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。`w:t` 文本（含 `xml:space="preserve"`）SHALL 保留。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 docx 解析产物
- **THEN** 产物 SHALL 为受控节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 文本 run 保留

- **WHEN** 打开一个含 `xml:space="preserve"` 前导 / 尾随空格的 run
- **THEN** 该 run 的空格 SHALL 保留

#### Scenario: blockKey 稳定且含合并单元格

- **WHEN** 对同一含合并单元格表格的 docx 解析两次
- **THEN** 两次产物的 blockKey SHALL 逐块一致，合并单元格 SHALL 以 span 形式进入 table 节点

### Requirement: xlsx 受控表格节点

xlsx SHALL 解析为受控节点闭集：`workbook`（sheet 列表，含顺序与名称）/ `sheet`（`name` + `rows` + `cols`（列宽 / 隐藏）+ `rowHeights`（行高 / 隐藏）+ `merges`（合并 range）+ `freeze`（冻结窗格））/ `row`（`cells`）/ `cell`（格值 + 类型标记 + 样式引用）。样式 SHALL 从 `styles.xml` 解析（字体名称 / 字号 / 粗斜体 / 颜色、填充、边框、水平 / 垂直对齐、wrap、旋转 0/90、数字格式）。共享字符串 SHALL 从 `sharedStrings.xml` 按索引解析；`t="s"` 查表、`t="inlineStr"` 取内联文本、数值取原文本。公式单元格 SHALL 只呈现缓存值 / 原式文本，SHALL NOT 重算。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 xlsx 解析产物
- **THEN** 产物 SHALL 为受控表格节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 公式不重算

- **WHEN** 打开一个含公式单元格的 `.xlsx`
- **THEN** 该单元格 SHALL 只呈现缓存值 / 原式文本，SHALL NOT 重算

#### Scenario: 样式与布局进节点

- **WHEN** 打开一个含字体 / 填充 / 边框 / 对齐 / 数字格式 / 列宽 / 行高 / 合并 / 冻结的 `.xlsx`
- **THEN** 解析产物 SHALL 含对应样式与布局字段，SHALL NOT 丢失后由前端猜测

### Requirement: drawio 受控图节点

drawio SHALL 解析为受控节点闭集：`mxfile`（`diagrams` 页清单）/ `diagram`（`cells`）/ `cell`（`type`（`shape` / `edge` / `text`）+ `value`（文本）+ `style`（形状 / 颜色最小集）+ `geometry`（`x` / `y` / `width` / `height`）+ `source` / `target`（连线））。多页文件 SHALL 解码 `<diagrams>` 列表（含压缩 diagram 的 base64 + deflate 解码）。未知单元格 SHALL 被跳过并聚合告警。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器、SHALL NOT 支持交互式编辑。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 drawio 解析产物
- **THEN** 产物 SHALL 为受控图节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 多页与压缩 diagram 解码

- **WHEN** 打开一份含多页且其中一页为压缩 diagram 的 `.drawio`
- **THEN** 解析产物 SHALL 含全部页清单，压缩页 SHALL 解码为 cell 结构，SHALL NOT 丢页

#### Scenario: 未知单元格跳过

- **WHEN** 打开一个含未知单元格的 `.drawio`
- **THEN** 该单元格 SHALL 被跳过并聚合告警，其余单元格 SHALL 正常解析

### Requirement: drawio 只读查看

应用 SHALL 支持**只读**打开 `.drawio`（Draw.io 图）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 drawio。打开 SHALL 经「检测 → 读文本 → 解析受控图节点 → 官方 viewer 沙箱渲染」四步，全程零执行、离线（本地打包 viewer）。渲染 SHALL 在 sandbox iframe 内进行，支持页面切换 / 适应画布 / 缩放；SHALL NOT 使用自研 SVG 近似渲染。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.drawio` 但不含 `<mxGraphModel>` / `<mxfile>` 的 XML
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Draw.io 图」，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过单文件大小上限的 drawio
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控图节点解析

- **WHEN** 用户打开一个含基本形状 / 连线 / 文本的 `.drawio`
- **THEN** 解析产物 SHALL 为受控图节点（单元格类型 + 文本 + 几何 + 连线端点），SHALL NOT 含任意 XML 透传，未知单元格被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.drawio` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 drawio
- **THEN** 脚本 SHALL NOT 在宿主执行（viewer 脚本只在 sandbox iframe 内），网络请求 SHALL NOT 发起（渲染离线、不依赖远程资源），文件内容 SHALL NOT 注入宿主 DOM

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.drawio`，或把 `.drawio` 拖入窗口
- **THEN** 页面 SHALL 出现该 drawio 的官方 viewer 只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `<mxGraphModel>` / `<mxfile>` 的 `.drawio`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: 只读 view 内容安全边界

docx 渲染 SHALL 关闭 altChunk 与远程图片 / 字体 / 样式 / 脚本引用并做 DOM 净化（`docx-preview` + DOMPurify）；`word/media` 内的本地嵌入图片经受控通路展示 SHALL NOT 视为远程资源加载。drawio SHALL 在独立 sandbox（iframe）内以本地打包官方 viewer 渲染，渲染不依赖远程资源；SVG viewer 保持独立 sandbox 约定。含 HTML 的预览 SHALL 保持既有脚本 / 外链能力，SHALL NOT 靠全局收紧 CSP。

#### Scenario: 远程资源被阻断

- **WHEN** docx 内含指向远程服务器的图片或字体引用
- **THEN** 渲染 SHALL 不发起该远程请求，内容按净化结果呈现

#### Scenario: 本地嵌入图不视为远程

- **WHEN** docx 内含 `word/media` 本地嵌入图片
- **THEN** 该图片 SHALL 经受控通路显示，SHALL NOT 被当作远程资源拦截
