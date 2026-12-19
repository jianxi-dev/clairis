## MODIFIED Requirements

### Requirement: E-8 编辑态与预览态同貌

编辑模式 SHALL 与预览模式呈现同一份排版。二者 SHALL 共享纸面宽度、内边距、纸面底色与投影、正文字体族、字号、行高、标题配色与阅读强调色；编辑态正文 SHALL 与预览正文同宽（同一窄栏），宽内容（表格/分栏/图片/媒体）SHALL 走满纸宽。

编辑模式 SHALL NOT 出现只有编辑器才有的外壳：行号槽、折叠箭头、活动行高亮。

语法高亮 SHALL 只用于代码 token，SHALL NOT 改写标题与正文的排版（不得给标题加下划线或覆盖字重）。**行内代码在编辑态 SHALL 显示与预览态一致的底色 / 圆角 / 等宽字体效果**（复用既有 `cm-inline-code` 装饰与其 CSS），SHALL NOT 退化为无样式的纯文本。

块级渲染 SHALL 与预览一致：

1. 连续 `>` 行 SHALL 渲染为**一张**引用卡片，行距与预览一致，不得逐行加纵向内边距。
2. `> [!TYPE]` 高亮块 SHALL 只有高亮块自身的一层卡片，不得再叠加引用底色。
3. 围栏代码块 SHALL 不因开启/闭合围栏行而多出空白行。
4. 缩进列表 SHALL 保持嵌套缩进与项目符号，不得把 `- ` 原样显示。

**引用块内容编辑**：引用块内的代码块、表格、嵌套标注、分栏 SHALL 在编辑态渲染为与正文同貌的块级结构（代码卡片 / 真正的表格 / 标注卡片 / 多栏布局），SHALL NOT 退化为源码文本（行内代码高亮 / `| |` 文本 / 内层 `> ` 残留 / 围栏被当段落）。引用块内的列表深层与媒体（图片 / 视频）SHALL 保持既有能力不退化。引用块编辑态与预览态的左右缘 SHALL 仍对齐（≤2px）。引用块内的块级结构 SHALL 与正文、预览使用同一块渲染语言（`renderBlockDom`），SHALL NOT 新造第三套口径；分栏围栏（`::: {.col-N}`）SHALL 被识别为分栏结构，SHALL NOT 被当普通段落。

代码块、引用块与 mermaid 块在编辑态的左右边框 SHALL 与正文文本块的左右边框对齐，且三者彼此一致；宽度补偿 SHALL 通过块自身最大宽度 / 内边距实现，SHALL NOT 改动 `.cm-line` 的基础行宽。

**对齐整体校准（本批收口）**：

- 表格：编辑态 `.cm-table-wrap` SHALL 有 `max-width` 约束，表格渲染宽度 SHALL NOT 超过正文纸宽（宽内容走满纸宽，但不得超出）。
- 有序列表：编辑态有序 marker（`.cm-list-marker`）SHALL 与无序 marker 缩进一致（补负外边距），编辑态与预览态左缘 SHALL 对齐。
- 引用块：编辑态与预览态引用块默认外沿宽度 SHALL 与正文文字列同宽（`max-width` 取 `var(--type-measure)`，`box-sizing: border-box`，内边距在卡片内收敛）；左右缘与正文段落列对齐（差 ≤2px），SHALL NOT 叠加 `+2em` 外扩补偿。
- 代码块：编辑态代码块纵向内边距 SHALL 与预览态统一。

**媒体引擎同貌**：编辑态的 MD 视频块与容器内嵌视频（标注 / 表格单元格 / 分栏 / 引用块）SHALL 与预览态内嵌视频共用同一播放器（`VideoPlayer` / ArtPlayer 的 `embedded` 分支），SHALL NOT 退化为原生 `<video>` 控件。编辑态与预览态的控制条 / 快捷键 / 点击模型 / 续播 SHALL 一致。

#### Scenario: 行内代码显示同预览

- **WHEN** 用户在同一段 Markdown 中查看行内代码 `code`
- **THEN** 编辑态该 token 的计算背景色、圆角与 `font-family` SHALL 与预览态一致，SHALL NOT 为无样式纯文本

#### Scenario: 标题不被高亮器改写

- **WHEN** 用户打开一份含 `#` ~ `####` 标题的文档并进入编辑模式
- **THEN** 每个标题只按 `--heading-hN` 着色，计算样式 `text-decoration-line` 为 `none`

#### Scenario: 多行引用是一张卡片

- **WHEN** 文档中有两行以上连续 `>` 引用
- **THEN** 编辑态渲染为一张带左侧竖线的卡片，行间距与预览一致，不得出现行间空档

#### Scenario: 高亮块只有一层

- **WHEN** 文档中有 `> [!TIP]` 高亮块
- **THEN** 编辑态只显示高亮块卡片本身，卡片外不得有引用底色或竖线

#### Scenario: 围栏代码块无多余空行

- **WHEN** 文档中有围栏代码块且光标不在块内
- **THEN** 代码卡片内只显示代码行，开栏/闭栏行不占高度

#### Scenario: 嵌套列表

- **WHEN** 文档中有缩进嵌套列表
- **THEN** 编辑态 SHALL 保持嵌套缩进与项目符号，不得把 `- ` 原样显示

#### Scenario: 没有编辑器专属外壳

- **WHEN** 用户进入编辑模式
- **THEN** 编辑区不出现行号槽、折叠箭头与整行活动行高亮

#### Scenario: 三类块边框与正文对齐

- **WHEN** 文档同时含围栏代码块、引用块与 mermaid 块，用户进入编辑模式
- **THEN** 三类块的左边界 x 与正文文本块左边界 x 差 SHALL 为 0，三者彼此左边界 x 差 SHALL 为 0

#### Scenario: 表格不超正文纸宽

- **WHEN** 文档含一个宽表格，用户进入编辑模式
- **THEN** 表格渲染宽度 SHALL ≤ 正文纸宽（`.cm-table-wrap` 计算 `max-width` 生效），SHALL NOT 超出正文右缘

#### Scenario: 有序列表与无序缩进一致

- **WHEN** 文档含同级有序列表与无序列表，用户进入编辑模式
- **THEN** 有序 marker 与无序 marker 的左缘 x 差 SHALL ≤ 2px，且与预览态左缘差 SHALL ≤ 2px

#### Scenario: 引用块编辑态与预览态同缘

- **WHEN** 文档含引用块，用户分别在编辑态与预览态测量其左右缘
- **THEN** 编辑态引用块左缘 x 与预览态差 SHALL ≤ 2px，右缘 x 差 SHALL ≤ 2px

#### Scenario: 代码块纵向内边距与预览统一

- **WHEN** 文档含围栏代码块，用户分别在编辑态与预览态测量代码块上下内边距
- **THEN** 两者差 SHALL ≤ 2px

#### Scenario: 引用内代码块渲染成代码卡片

- **WHEN** 文档含 `> ```js` … `> ``` 的引用内围栏代码块，用户进入编辑模式
- **THEN** 该代码块 SHALL 渲染为代码卡片（与正文代码块同貌），SHALL NOT 退化为行内代码高亮；光标进入后源码可见可编辑

#### Scenario: 引用内表格渲染成真正的表格

- **WHEN** 文档含 `> | 列A | 列B |` … 的引用内管道表格，用户进入编辑模式
- **THEN** 该表格 SHALL 渲染为真正的 `<table>`，SHALL NOT 出现 `| |` 源码文本

#### Scenario: 引用内嵌套标注渲染成标注卡片

- **WHEN** 文档含 `> > [!TIP] 内层标注` 的引用内嵌套标注，用户进入编辑模式
- **THEN** 内层标注 SHALL 渲染为标注卡片，内层 `> ` 前缀 SHALL NOT 残留为文本

#### Scenario: 引用内分栏渲染成多栏布局

- **WHEN** 文档含 `> ::: {.col-2}` … `> :::` 的引用内分栏围栏，用户进入编辑模式
- **THEN** 该围栏 SHALL 渲染为多栏布局，SHALL NOT 被当普通段落；栏宽与栏序与预览一致

#### Scenario: 引用内列表深层与媒体不退化

- **WHEN** 文档含引用内深层列表与图片 / 视频引用，用户进入编辑模式
- **THEN** 列表深层缩进与项目符号 SHALL 保持（与独立成行的同一列表一致）；图片 / 视频 SHALL 正常显示与播放（视频走 ArtPlayer，非原生 `<video>`）

#### Scenario: 编辑态视频块与预览态同引擎

- **WHEN** 用户打开含 `![alt](clip.mp4)` 的 Markdown 并进入编辑模式
- **THEN** 该视频块 SHALL 显示 ArtPlayer 控制条（与预览态同一控件），SHALL NOT 出现原生 `<video>` 控件；键入、装饰重建、切预览再切回后播放 SHALL NOT 重启或中断

#### Scenario: 容器内嵌视频同引擎

- **WHEN** 视频引用出现在标注、表格单元格、分栏或引用块内
- **THEN** 编辑态该视频 SHALL 与顶层视频块共用同一播放器与控制条，SHALL NOT 退化为原生 `<video>`；容器媒体节点的 `data-media-src` SHALL 为 `media://`（由 `resolveEmbed` 的本地绝对路径重建，支持 Range 流式），SHALL NOT 用 `asset://`（不支持 Range）

#### Scenario: 引用块默认宽度与正文一致

- **WHEN** 文档含引用块，用户分别在编辑态与预览态测量引用块外沿与正文段落宽度
- **THEN** 引用块外沿宽度与正文段落宽度差 SHALL ≤ 2px；SHALL NOT 出现比正文宽出 2em 的外扩

## ADDED Requirements

### Requirement: 编辑态表格顶部无预留留白

编辑态表格容器（`.cm-table-wrap`）顶部 SHALL NOT 为行列插入 pin 预留布局空白（顶部 `padding` 为 0）；行列插入 pin SHALL 以溢出定位显示在表格上边框外并保持可命中；表格上方与上文的间距 SHALL 只来自既有行距与 `margin`；隐藏的列宽注释行 SHALL NOT 额外占用正文行高。

#### Scenario: 表格顶部无预留空间

- **WHEN** 用户编辑含表格的文档，表格上方有标题或段落
- **THEN** `.cm-table-wrap` 计算 `padding-top` SHALL 为 0px；表格上缘到上文内容的垂直间距 SHALL ≤ 既有 `margin`（不含 28px 预留）

#### Scenario: 插入 pin 仍可命中

- **WHEN** 用户把指针滑入编辑态表格
- **THEN** `.cm-table-pin` 节点数 SHALL ≥ 1 且位于表格上边框外；点击列 pin 后表格列数 SHALL 增加 1；指针离开表格后 pin 节点数 SHALL 为 0

### Requirement: 跨格式粘贴按目标文档格式规范化

从富文本来源（Word / 网页等）复制文字粘贴到应用内各类文档时，系统 SHALL 按目标文档格式规范化后再写入：Markdown 编辑态 SHALL 把 `text/html` 转换为合法 Markdown（粗体 / 斜体 / 删除线 / 下划线 / 行内代码 / 链接 / 列表 / 引用；剥除样式与脚本标记），无 HTML 时回落纯文本并清理零宽字符 / BOM / NBSP；HTML 可视化编辑 SHALL 只粘贴安全 HTML 子集（不含 `script`、`style`、`on*` 属性、`class` / `id` / `data-*`）；表格单元格、文档属性字段与其他纯文本目标 SHALL 得到纯文本、不含标签字符。粘贴 SHALL NOT 卡住：输入规模与遍历节点有上限，空剪贴板零变化，超限降级为纯文本截断且不崩溃。

#### Scenario: 富文本粘贴进 MD 编辑态

- **WHEN** 剪贴板同时含 `<b>粗</b><p>段</p>` 的 `text/html` 与 `粗 段` 的 `text/plain`，用户在 MD 编辑态粘贴
- **THEN** 写入文档的源码 SHALL 含合法 Markdown `**粗**`，原始 `<b>` / `<p>` 标签字符数 SHALL 为 0；页面渲染显示粗体且可见文本不含标签

#### Scenario: 富文本粘贴进 HTML 可视化编辑

- **WHEN** 用户把含 `<script>alert(1)</script><b onclick="x()">粗</b>` 的富文本粘贴进 HTML 可视化编辑
- **THEN** 写入结果 SHALL 不含 `<script>` 与 `on*` 属性（数量为 0），只保留安全语义标签

#### Scenario: 纯文本目标与表格单元格粘贴

- **WHEN** 用户把同一富文本粘贴进表格单元格编辑层或文档属性字段
- **THEN** 写入结果 SHALL 为纯文本，`<` 与 `>` 标签字符出现次数 SHALL 为 0

#### Scenario: 空与超大剪贴板不卡住

- **WHEN** 剪贴板为空时粘贴，或剪贴板含 1MB 富文本时粘贴
- **THEN** 空剪贴板 SHALL 使文档字节变化为 0 且无异常；1MB 富文本粘贴 SHALL 在 1000ms 内完成且文档无残留标签字符
