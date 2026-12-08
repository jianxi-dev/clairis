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

代码块、引用块与 mermaid 块在编辑态的左右边框 SHALL 与正文文本块的左右边框对齐，且三者彼此一致；宽度补偿 SHALL 通过块自身最大宽度 / 内边距实现，SHALL NOT 改动 `.cm-line` 的基础行宽。

**对齐整体校准（本批收口）**：

- 表格：编辑态 `.cm-table-wrap` SHALL 有 `max-width` 约束，表格渲染宽度 SHALL NOT 超过正文纸宽（宽内容走满纸宽，但不得超出）。
- 有序列表：编辑态有序 marker（`.cm-list-marker`）SHALL 与无序 marker 缩进一致（补负外边距），编辑态与预览态左缘 SHALL 对齐。
- 引用块：编辑态引用块左右缘 SHALL 与预览态一致（`max-width` 取 `calc(var(--type-measure) + 2em + 2px)`）。
- 代码块：编辑态代码块纵向内边距 SHALL 与预览态统一。

**媒体引擎同貌**：编辑态的 MD 视频块与容器内嵌视频（标注 / 表格单元格 / 分栏）SHALL 与预览态内嵌视频共用同一播放器（`VideoPlayer` / ArtPlayer 的 `embedded` 分支），SHALL NOT 退化为原生 `<video>` 控件。编辑态与预览态的控制条 / 快捷键 / 点击模型 / 续播 SHALL 一致。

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

#### Scenario: 编辑态视频块与预览态同引擎

- **WHEN** 用户打开含 `![alt](clip.mp4)` 的 Markdown 并进入编辑模式
- **THEN** 该视频块 SHALL 显示 ArtPlayer 控制条（与预览态同一控件），SHALL NOT 出现原生 `<video>` 控件；键入、装饰重建、切预览再切回后播放 SHALL NOT 重启或中断

#### Scenario: 容器内嵌视频同引擎

- **WHEN** 视频引用出现在标注、表格单元格或分栏内
- **THEN** 编辑态该视频 SHALL 与顶层视频块共用同一播放器与控制条，SHALL NOT 退化为原生 `<video>`；容器媒体节点的 `data-media-src` SHALL 为 `media://`（由 `resolveEmbed` 的本地绝对路径重建，支持 Range 流式），SHALL NOT 用 `asset://`（不支持 Range）


### Requirement: 编辑态媒体播放

编辑模式的 MD 视频块与容器内嵌视频 SHALL 挂 `VideoPlayer`（ArtPlayer）的 `embedded` 分支，与预览态内嵌视频同一实例口径。

**占位注册**：编辑态媒体 widget 与容器媒体节点 SHALL 输出带 `data-media-slot`（所属格 paneId）与 `data-media-src`（`media://` URL）的占位容器，由既有常驻播放器宿主（`MediaPlayerHost`）的 embedded 分支定位并覆盖；SHALL NOT 在 widget 内直接持有播放器实例。容器内嵌视频的块级 key SHALL 为「容器块在文档里的起点 + 容器内局部偏移」，使同格不同容器（标注 / 表格单元格 / 分栏）的视频块各持一个源。

**重建不重启**：装饰的等价判定 SHALL 把源码偏移（`_from`）纳入比较——CM6 的复用是两段式，`eq` 为真时整块复用且**不调** `updateDOM`，只有 `eq` 为假才走 `updateDOM`；偏移若被排除会让占位 DOM 被直接复用、`data-media-from` 停在旧值。偏移漂移 SHALL 命中 `updateDOM`，只刷 dataset（含 `data-media-from`），占位 DOM SHALL NOT 被销毁重建。键入、装饰重建、模式切换（preview/edit/source）与页签切换 SHALL NOT 重启或中断正在播放的视频。

**按格独立**：同一格内的视频源按格持有；不同格的播放器 SHALL 互不影响。**同一格内的多个视频块 SHALL 各持一个源**（按块级 key `paneId@from` 区分），互不覆盖；切换源 SHALL 更新为最近一次注册的源。

**首帧 poster**：未播放的视频块 SHALL 显示首帧 poster（取帧，由 `VideoPlayer` 的 `preload=auto` + `loadedmetadata` seek 0.1 呈现），SHALL NOT 呈现黑屏；取帧失败 SHALL 回落到类型色占位而非黑屏。

**非 Tauri 回落**：浏览器 dev / 无 Tauri 环境（`media://` 不可用）SHALL 显示占位 poster（带 `data-media-poster` 标记的显式占位），SHALL NOT 崩溃或白屏。

**编辑态点击模型**：编辑态覆盖层根 SHALL NOT 拦截指针（`pointer-events:none`），占位保持可选中 / 缩放手柄；播放交互由控制条承担（播放 / 暂停 / 进度 / 菜单）。预览态与独立页签保持既有点击模型不变。

**在线 URL 约束**：http(s) 视频链接 SHALL 保持既有远程媒体 / iframe 链路，SHALL NOT 走 `media://` 或 ArtPlayer（防盗链与 referer 约束，见 file-management C-6）。

#### Scenario: 编辑态视频块显示 ArtPlayer

- **WHEN** 用户在编辑模式打开含本地 MP4 引用的 Markdown
- **THEN** 视频块 SHALL 显示 ArtPlayer 控制条，SHALL NOT 出现原生 `<video>` 控件

#### Scenario: 键入不重启播放

- **WHEN** 视频块正在播放，用户在相邻行键入文字
- **THEN** 视频播放位置 SHALL 严格等于键入前位置（不重置、不暂停、不黑屏）

#### Scenario: 模式切换不中断

- **WHEN** 视频块正在播放，用户在预览 / 编辑 / 源码模式间切换
- **THEN** 视频 SHALL 保持播放，切回编辑态后控制条与位置不变

#### Scenario: 容器内嵌视频同引擎

- **WHEN** 视频引用出现在标注、表格单元格或分栏内
- **THEN** 该视频 SHALL 与顶层视频块共用同一播放器与控制条

#### Scenario: 非 Tauri 不崩溃

- **WHEN** 在浏览器 dev（无 Tauri）打开含内嵌视频的 Markdown 编辑态
- **THEN** 视频块 SHALL 显示占位 poster（`[data-media-poster]` 节点数 = 1），页面 SHALL NOT 崩溃或白屏

#### Scenario: 同格多视频块各持播放器

- **WHEN** 同一格内有一个以上视频块
- **THEN** 每个视频块 SHALL 各持一个播放器（按 `paneId@from` 区分），SHALL NOT 互相覆盖
