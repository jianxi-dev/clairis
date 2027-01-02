# reading — 核心阅读体验当前规格

## Purpose

reading 域定义标月桌面端的核心阅读体验：文件打开后的可读性保障（冷启动性能、GFM/HTML 渲染、主题、滚动性能）、沉浸阅读模式、全局字号缩放与阅读进度恢复。本规格是 reading 域可验收功能行为的唯一真相源；条目编号（A-1 至 A-9）与 `docs/MVP-需求跟踪表.md` 模块 A 一一对应。

## 设计来源与参考

- A-5 批准设计：`docs/design/approved/immersive-reading/spec.md`（v2，2026-07-12 定稿，Codex R1 对抗复审）
- A-6 批准设计：`docs/design/approved/font-size-scaling/spec.md`（v3，2026-07-12 定稿，Codex 两轮对抗）
- A-9 批准设计：`docs/design/approved/reading-progress/spec.md`（v2，2026-07-12 定稿）
- 需求基线：`docs/CORE-REQUIREMENTS-clairis.md` §二 阶段矩阵（Phase M / Phase R）、§三 快捷键体系；`docs/MVP-需求跟踪表.md` 模块 A（A-1 至 A-9 均标 ✅）
## Requirements
### Requirement: A-1 冷启动秒开

应用 SHALL 在冷启动后 1.0 秒内达到可交互状态（TTI < 1.0s），且从系统双击文件到内容可读 SHALL 在 1.5 秒内完成。

#### Scenario: 冷启动可交互时间

- **WHEN** 用户从关闭状态启动标月
- **THEN** 应用从冷启动到可交互（TTI）SHALL 小于 1.0 秒

#### Scenario: 双击文件可读时间

- **WHEN** 用户在 Finder 中双击一个 Markdown 文件打开标月
- **THEN** 文件内容 SHALL 在 1.5 秒内变为可读

### Requirement: A-2 GFM 完整渲染

预览/阅读模式 SHALL 完整渲染 GitHub Flavored Markdown：标题、有序/无序列表、代码块、表格、链接、图片、粗体/斜体、任务列表、分割线、引用块。

#### Scenario: GFM 元素齐全渲染

- **WHEN** 用户打开一篇包含标题、列表、代码块、表格、链接、图片、粗斜体、任务列表、分割线、引用块的 Markdown 文档
- **THEN** 以上全部元素 SHALL 以对应的排版样式渲染，无元素以纯文本形式回退

### Requirement: A-3 HTML 预览

`.html` 文件 SHALL 以 iframe 方式在预览模式打开，iframe SHALL 通过 asset 协议加载真实本地文件（`asset://localhost/<path>`）；无文件路径时 SHALL 回退为 srcdoc 渲染。脚本 SHALL 默认允许执行（内联脚本与外部 CDN 脚本均可运行），iframe 与主窗口跨源隔离（脚本 SHALL 无法访问父页面 DOM、应用状态与 Tauri 命令）。预览内相对路径资源（图片、CSS、字体、内嵌页面，含 `..` 引用）SHALL 由 asset 协议按文件相对路径加载。目录锚点链接（`#id`）SHALL 在 iframe 内正常导航不崩溃。复杂 CSS（布局、动画、变量、`@font-face`、媒体查询、Tailwind 等运行时生成样式）SHALL 正常渲染。

#### Scenario: HTML 文件 iframe 预览

- **WHEN** 用户打开一个 `.html` 文件
- **THEN** 内容 SHALL 通过 iframe（asset:// 直载）渲染

#### Scenario: 脚本默认允许

- **WHEN** 预览的 HTML 含内联脚本或外部 CDN 脚本（如 Tailwind Play CDN、内联 CSS 变量注入）
- **THEN** 脚本 SHALL 执行，依赖脚本的样式/组件（callout、调色板、Tailwind class）SHALL 正常显示

#### Scenario: 脚本跨源隔离

- **WHEN** 预览 HTML 的脚本尝试访问父窗口
- **THEN** 跨源限制 SHALL 阻止访问（脚本无法读取父页面 DOM、状态或调用 Tauri 命令）

#### Scenario: 相对资源加载

- **WHEN** 预览 HTML 引用同目录或上级目录（`..`）的图片、CSS、字体
- **THEN** 资源 SHALL 按相对路径经 asset 协议加载成功

#### Scenario: HTML 文件沙箱预览

- **WHEN** 用户打开一个 `.html` 文件
- **THEN** iframe SHALL 经 asset 协议直载真实文件；脚本 SHALL 默认允许执行但与主窗口跨源隔离（旧 srcdoc + `script-src 'none'` 禁脚本方案已不再用于 asset 直载分支，无路径时 srcdoc 回退分支仍维持禁脚本）

#### Scenario: 相对资源加载

- **WHEN** 预览 HTML 引用同目录或上级目录（`..`）的图片、CSS、字体
- **THEN** 资源 SHALL 按相对路径经 asset 协议加载成功

#### Scenario: 本地媒体不受拦截

- **WHEN** 预览 HTML 含 `<video>` / `<audio>` 本地媒体或 `@font-face` 本地字体
- **THEN** 媒体与字体 SHALL 不受 CSP 拦截正常加载（`font-src` / `media-src` 放行 `asset:` / `media:`）

#### Scenario: 内嵌页面延续禁脚本

- **WHEN** 预览 HTML 通过 iframe 内嵌同目录子文档
- **THEN** 内嵌子文档 SHALL 可加载，且与主窗口保持跨源隔离（脚本无法访问父页面 DOM、状态或 Tauri 命令）

#### Scenario: 目录锚点导航

- **WHEN** 用户点击预览内目录链接（`<a href="#id">`）
- **THEN** iframe SHALL 滚动到对应锚点，不崩溃不白屏

#### Scenario: 复杂 CSS 样式渲染

- **WHEN** 预览 HTML 含复杂 CSS（布局/动画/变量/`@font-face`/媒体查询/运行时生成样式）
- **THEN** 样式 SHALL 完整呈现

### Requirement: A-7 Dark/Light 主题

应用界面与正文渲染 SHALL 提供暗色/亮色两套主题，默认跟随系统外观，并 SHALL 支持手动切换；手动选择 SHALL 持久化。

#### Scenario: 默认跟随系统

- **WHEN** 主题设置为自动且操作系统切换为暗色外观
- **THEN** 应用 SHALL 跟随显示暗色主题

#### Scenario: 手动切换持久化

- **WHEN** 用户手动切换到亮色主题并重启应用
- **THEN** 应用 SHALL 仍显示亮色主题

### Requirement: A-8 滚动顺滑

正文滚动 SHALL 以 60fps 为目标保持顺滑；对超过 500KB 的文件 SHALL 自动降级渲染策略以维持滚动可用性（大文件保护，不绕过）。

#### Scenario: 常规文件滚动性能

- **WHEN** 用户在 500KB 以下的文档中连续滚动
- **THEN** 滚动 SHALL 保持顺滑（目标 60fps，无可感知卡顿）

#### Scenario: 大文件自动降级

- **WHEN** 用户打开一个超过 500KB 的文件
- **THEN** 应用 SHALL 自动关闭/降级装饰类渲染以维持滚动可用

### Requirement: A-5 沉浸阅读模式

应用 SHALL 提供二元沉浸阅读：`Cmd+\` 切换进入/退出，进入与退出各 SHALL 有 0.3 秒过渡动画（chrome 淡出/淡入，主文档区不动），`Esc` SHALL 直接退出。沉浸态 SHALL 不做状态快照——工具栏可见性是独立用户偏好，不随进出翻转；沉浸态不创建独立字号（字号即全局字号，见 A-6）。沉浸只隐藏界面 chrome，SHALL 不触发任何文件操作（不弹未保存确认、不自动保存）。

沉浸态下，每格页签条 SHALL 以**浮层**形式出现：`.app-chrome` SHALL 脱离流式布局（`position: absolute`），指针进入该格顶部热区后 SHALL 以背景、阴影与圆角浮出，SHALL NOT 改变正文区高度、SHALL NOT 推挤正文。

沉浸态下的 PDF 预览，其顶部按钮栏 SHALL 在 1.2 秒无指针交互后自动收起（计算 `opacity` 为 0、`transform` 上移），指针进入预览顶部 24px 区域或容器内移动 SHALL 使其复现；收起与复现 SHALL NOT 改变正文区高度（用 `transform`/`opacity`，SHALL NOT 用 `display: none`）。

#### Scenario: 进入沉浸

- **WHEN** 用户在工具栏可见状态下按 `Cmd+\`
- **THEN** 工具栏/侧栏/Tab 栏 SHALL 在 0.3 秒内淡出并进入沉浸态

#### Scenario: Esc 退出沉浸

- **WHEN** 用户在沉浸态按 `Esc`
- **THEN** 应用 SHALL 在 0.3 秒内淡入退出沉浸，不做"轻退出/完全退出"区分

#### Scenario: 工具栏可见性不翻转

- **WHEN** 用户（工具栏偏好为显示）进入沉浸再退出
- **THEN** 工具栏 SHALL 回到用户设置的可见性状态，进出前后一致

#### Scenario: 编辑态进入不触发文件操作

- **WHEN** 用户在编辑态且文档有未保存修改时按 `Cmd+\`
- **THEN** 应用 SHALL 直接进入沉浸，不弹出未保存确认，不执行保存；退出后光标位置按现有 `cursorPos` 字段恢复

#### Scenario: 沉浸态浮出 chrome

- **WHEN** 用户在沉浸态将鼠标悬停在屏幕上边缘 2px 区域超过 400ms
- **THEN** 工具栏 SHALL 淡入显示；鼠标移出上边缘 2 秒后 SHALL 淡出
- **AND** `Shift+Cmd+T` SHALL 以 toggle 方式切换所有 chrome 的显示/隐藏

#### Scenario: 全屏下 Esc 只退沉浸

- **WHEN** 用户在 macOS 原生全屏 + 沉浸态下按 `Esc`
- **THEN** 应用 SHALL 只退出沉浸，保留全屏；退出全屏需再次使用系统全屏控制或 `Ctrl+Cmd+F`

#### Scenario: 分屏下沉浸

- **WHEN** 用户在双栏分屏下进入沉浸
- **THEN** 分割线 SHALL 隐藏，两个文档并排显示且字号相同（共享全局字号）

#### Scenario: 沉浸态页签条为浮层

- **WHEN** 用户在沉浸态把指针移入某一格的顶部 16px 热区
- **THEN** 该格页签条 SHALL 可见，其计算 `position` SHALL 为 `absolute` 或 `fixed`
- **AND** 该格正文区高度 SHALL 与热区未触发时相同（浮层不占流式高度）

#### Scenario: 沉浸态 PDF 顶栏自动收起

- **WHEN** 用户在沉浸态打开 PDF 并把指针移出预览区 1.5 秒
- **THEN** PDF 顶部按钮栏的计算 `opacity` SHALL 为 0
- **AND** 正文区高度 SHALL 与收起前一致

#### Scenario: 沉浸态 PDF 顶栏复现

- **WHEN** 指针移入沉浸态 PDF 预览顶部 24px 区域
- **THEN** PDF 顶部按钮栏 SHALL 恢复可见（计算 `opacity` 为 1）

### Requirement: A-6 全局字号缩放

同一时间全应用 SHALL 只有一个全局字号（默认 17px），任何模式（阅读/编辑/预览/沉浸）下修改的都是同一个值；不存在每文档字号记忆、不存在"阅读字号/编辑字号"区分。范围 SHALL 为 12px ≤ fontSize ≤ 32px，步进 1px；入口 SHALL 仅为 `Cmd+=` / `Cmd+-`（同时拦截系统缩放，不触发 macOS 系统缩放）。字号 SHALL 以 CSS 自定义属性 + 固定倍率层级缩放（正文 1.0x、H1 1.85x、H2 1.6x、H3 1.4x、H4 1.25x、H5 1.15x、H6 1.1x、代码 0.9x），保持标题与正文的比例关系恒定。字号 SHALL 持久化到 `config.json` 现有 `fontSize` 字段（调整后 500ms debounce 写盘，零新文件零新字段）。字号调整 SHALL 无数字 toast 提示、边界处 SHALL 无额外提示。

#### Scenario: 层级比例缩放

- **WHEN** 用户在编辑态或预览态按 `Cmd+=`
- **THEN** 全局字号 SHALL +1px，且 H1 SHALL 恒为正文的 1.85 倍、代码 SHALL 恒为正文的 0.9 倍（所有元素按固定倍率同步缩放）

#### Scenario: 上下限钳制无提示

- **WHEN** 字号已为 32px 时用户再按 `Cmd+=`，或已为 12px 时再按 `Cmd+-`
- **THEN** 字号 SHALL 保持不变，且 SHALL 不出现任何数字提示或边界提示信息

#### Scenario: HTML 内容 rem 跟随、px 不变

- **WHEN** 用户在 HTML 预览中调整全局字号
- **THEN** 使用 rem/em/% 单位的元素 SHALL 随全局字号变化（通过向同源 iframe 注入根字号样式）
- **AND** 使用 px 写死字号的元素 SHALL 保持不变（尊重原作者意图）；跨域 iframe SHALL 静默放弃注入

#### Scenario: 持久化与沉浸联动

- **WHEN** 用户调整字号后重启应用
- **THEN** 字号 SHALL 恢复为上次关闭时的值（存于 `config.json.fontSize`，零新字段）
- **AND** 在沉浸态按 `Cmd+=`/`Cmd+-` SHALL 修改同一个全局字号，退出沉浸后字号不变

#### Scenario: 分栏字号统一

- **WHEN** 用户在左右/上下双栏下调整字号
- **THEN** 两个分栏 SHALL 共享同一个全局字号

### Requirement: A-9 阅读进度与位置恢复

阅读模式下 SHALL 常驻一条"墨线"进度指示：位于滚动区域右边缘（距右边距 3px）、宽 2px、高度覆盖整个文档滚动区域；已读部分（上）为 rgba(0,0,0,0.14)、未读部分（下）为 rgba(0,0,0,0.04)，以自然明暗过渡为分界，无额外标记。墨线 SHALL 在滚动时实时更新（requestAnimationFrame，约 16ms 节流），不 hover 展开、无章节节点、无剩余时间/字数面板；沉浸态与编辑态 SHALL 不显示墨线。位置恢复 SHALL 基于 tabs store 的 `tabs[].scrollPos` + `contentHeight` 运行时字段，跨会话持久化 SHALL 存放于现有 `config.json` 的 `scrollPositions` 映射（key 为文件路径，不新建 JSON 文件）：滚动停止 200ms debounce 写入，切换/关闭 tab 与关闭窗口时立即写入；恢复时高度未变按像素跳转、高度变化按百分比恢复、无记录跳顶部。

**模式切换保持位置**：edit / preview / source 三种模式之间切换时，内容区 SHALL 保留当前阅读位置，SHALL NOT 滚回顶部。位置映射 SHALL 基于「当前视口中心行的文档偏移」（行锚点），切回时按同一偏移恢复；SHALL NOT 依赖 `scrollTop` 像素值。

#### Scenario: 墨线随滚动更新

- **WHEN** 用户在阅读模式下滚动文档
- **THEN** 右边缘墨线 SHALL 实时反映已读/未读比例（上深下浅），快速滚动 SHALL 不卡顿

#### Scenario: 沉浸态与编辑态隐藏墨线

- **WHEN** 用户进入沉浸态或切换到编辑态
- **THEN** 墨线 SHALL 不显示
- **AND** 沉浸态按 Esc 浮出工具栏后（退出沉浸）墨线 SHALL 重新显示

#### Scenario: 关闭再打开恢复位置

- **WHEN** 用户关闭一篇已读到中部的文档后重新打开，且文档未被修改
- **THEN** 滚动位置 SHALL 恢复到关闭前的 `scrollPos`（像素级）

#### Scenario: 文档高度变化按百分比恢复

- **WHEN** 用户在文档增加段落后重新打开
- **THEN** 应用 SHALL 按 `scrollPos / 旧内容高度` 的百分比恢复位置（文档未大改时误差 < 5%）

#### Scenario: 无历史记录跳顶部

- **WHEN** 用户打开一篇没有保存过滚动位置的新文档
- **THEN** 视图 SHALL 定位到顶部

#### Scenario: 分栏墨线归属

- **WHEN** 用户处于"编辑 + 预览"左右分栏
- **THEN** 仅预览 pane SHALL 显示墨线，编辑区无墨线；上下双栏时两个 pane 各自显示自己的墨线

#### Scenario: 模式切换不回顶

- **WHEN** 用户在编辑态滚动到文档中部后切到预览态，再切回编辑态
- **THEN** 两次切换后内容区 SHALL 定位到切换前的文档偏移（视口中心行差异 ≤ 2 行），SHALL NOT 回到顶部

### Requirement: A-10 阅读宽度与标题配色

预览阅读宽度 SHALL 默认为 880px（`min(880px, 可用宽度 - 48px)`），标题 SHALL 应用用户配置的标题配色（`headingColors`，经 CSS 变量注入，明暗主题均生效）。用户可选的页面宽度最大值 SHALL 为 1400px；三档预设 SHALL 为 紧凑 720px / 标准 960px / 宽松 1200px。

每一级标题（H1–H6）SHALL 应用用户配置的标题字体（`headingFonts`）；未配置时 SHALL 回落到 md-bundle 预览态字体（`--type-font-sans`）。标题字体是标题面的覆盖，SHALL NOT 改变正文与代码字体。

#### Scenario: 阅读宽度

- **WHEN** 用户选择宽松档
- **THEN** 正文行宽变量 `--type-measure` SHALL 为 1200px，宽内容上限 `--type-measure-wide` SHALL 不超过 1400px

#### Scenario: 标题配色

- **WHEN** 预览渲染 markdown 标题
- **THEN** h1-h6 SHALL 应用 `headingColors` 配置的颜色

#### Scenario: 标题字体逐级应用

- **WHEN** 用户为 H1 选择字体 A、为 H2 选择字体 B 后预览渲染标题
- **THEN** h1 计算 `font-family` SHALL 等于字体 A，h2 SHALL 等于字体 B，正文 `font-family` SHALL 不变

#### Scenario: 标题字体默认回落

- **WHEN** 用户未配置任何标题字体
- **THEN** h1-h6 计算 `font-family` SHALL 等于 `--type-font-sans`

### Requirement: A-11 预览表格宽度与自动换行

预览态表格 SHALL 占满内容区可用宽度（100%），表格宽度 SHALL 不随单元格内容长度横向延展；单元格文本 SHALL 自动换行，长句、长 URL、长英文单词/标识符 SHALL 可断行。常规文本内容 SHALL 不触发横向滚动；仅极端不可断内容（如内嵌固定宽度媒体）SHALL 以 `.table-wrap` 容器内横向滚动兜底，不得溢出内容区。

#### Scenario: 长内容表格不横向延展

- **WHEN** 用户预览含长句/长 URL 单元格的 Markdown 表格
- **THEN** 表格宽度 SHALL 不超过内容区可用宽度，SHALL 不出现横向滚动条

#### Scenario: 单元格内容自动换行

- **WHEN** 单元格文本超出该列可用宽度
- **THEN** 文本 SHALL 在单元格内自动换行（长单词/URL 可断行），SHALL 不撑宽表格

#### Scenario: 短内容表格满宽

- **WHEN** 用户预览内容较短的表格
- **THEN** 表格 SHALL 占满内容区可用宽度（不缩至内容宽度）

#### Scenario: 行宽设置联动

- **WHEN** 用户调整阅读行宽（紧凑/标准/宽松）或窗口宽度变化
- **THEN** 表格宽度 SHALL 随内容区宽度同步变化，SHALL 不出现横向延展

#### Scenario: 极端内容兜底

- **WHEN** 单元格含不可断的固定宽度内容（如内嵌宽图片）
- **THEN** 超出部分 SHALL 仅在 `.table-wrap` 容器内横向滚动，不得溢出内容区

### Requirement: A-13 悬浮预览的离开关闭与媒体渲染

悬浮预览窗 SHALL 在指针离开窗口且未钉住、未拖动、未缩放时自动关闭；SHALL 在指针仍位于阅读空间触发条目上时保持打开。

预览 SHALL 对图片、视频、音频渲染真实媒体元素并支持播放。图片 SHALL 按预览内容区宽度适配：当图片原始宽度大于内容区宽度时，其渲染宽度 SHALL 等于内容区宽度，高度按比例自适应；当原始宽度小于内容区宽度时 SHALL 保持原始宽度，SHALL NOT 放大。内容区 SHALL 可纵向滚动，长图 SHALL NOT 被压缩到适应高度。该行为 SHALL 与主预览区的图片行为一致。

HTML SHALL 以本地资源地址直接载入沙箱 iframe，并 SHALL 允许脚本执行与同源访问；SHALL NOT 使用内联文档字符串（`srcDoc`）承载整份文件，SHALL NOT 禁用脚本。HTML 中引用的外链样式与脚本 SHALL 按浏览器默认策略执行；SHALL NOT 显示源码文本。对于已保存的 HTML、图片、视频、音频、PDF 文件，预览 SHALL NOT 先经 IPC 读取完整内容再渲染；仅 Markdown、纯文本与代码类 SHALL 读取文本内容。

**内嵌 MD 视频**：悬浮预览窗打开含内嵌视频的 Markdown 文档时，渲染出的媒体占位 SHALL 被 hydrate 为播放器（ArtPlayer），SHALL NOT 停留在占位 div；播放行为 SHALL 与主预览区一致。

#### Scenario: 离开关闭

- **WHEN** 悬浮预览未钉住，指针移出预览窗且不在触发条目上
- **THEN** 预览窗 SHALL 自动关闭

#### Scenario: 媒体真实渲染

- **WHEN** 用户预览图片、视频或音频文件
- **THEN** 预览窗 SHALL 渲染 `img` / `video` / `audio` 元素而非纯文字占位

#### Scenario: 长图按宽适配并可滚动

- **WHEN** 用户在悬浮窗中预览一张高度远大于窗口高度的图片
- **THEN** 图片渲染宽度 SHALL 等于预览内容区宽度，内容区的 `scrollHeight` SHALL 大于其 `clientHeight`，用户可向下滚动查看其余部分

#### Scenario: 小图不被放大

- **WHEN** 用户在悬浮窗中预览一张宽度小于内容区的图片
- **THEN** 图片渲染宽度 SHALL 等于其原始宽度，SHALL NOT 被拉伸到内容区宽度

#### Scenario: HTML 允许脚本

- **WHEN** 用户在悬浮窗中预览一个依赖内联脚本与外链样式构建布局的自包含 HTML 文件
- **THEN** iframe SHALL 以本地资源地址载入（无 `srcDoc`），沙箱 SHALL 允许脚本，页面 SHALL 按自身样式与脚本正常布局

#### Scenario: 不预读二进制内容

- **WHEN** 用户预览一张图片或一个 HTML 文件
- **THEN** 预览 SHALL NOT 先通过 IPC 读取完整文件内容；图片与 HTML SHALL 由渲染器直接加载

#### Scenario: 内嵌 MD 视频可播放

- **WHEN** 用户在悬浮预览窗打开含 `![alt](clip.mp4)` 的 Markdown 文档
- **THEN** 视频占位 SHALL 被 hydrate 为 ArtPlayer 播放器，控制条可见且可播放，SHALL NOT 停留在占位 div

### Requirement: A-14 HTML 摘要文本化

阅读空间与门户中的 HTML 文件摘要 SHALL 显示去标签后的正文文字，SHALL NOT 显示 HTML 源码；缩略图 SHALL 显示中性占位图，不伪造 HTML 页面缩略图。HTML 卡片缩略图 SHALL 为**确定性**渲染结果：同一文件在任何滚动位置、任何挂载顺序下 SHALL 显示同一可见缩略图，SHALL NOT 依赖并发配额、加载成功或重试，SHALL NOT 渲染 `<iframe>`。

#### Scenario: HTML 摘要去标签

- **WHEN** 某 HTML 文件进入最近列表
- **THEN** 其摘要 SHALL 不包含 `<tag>` 形式的源码文本

#### Scenario: HTML 缩略图恒可见

- **WHEN** 最近列表含 6 个及以上 HTML 文件，用户逐个滚动到每张卡片
- **THEN** 每张卡片的缩略图区域 SHALL 显示可见的中性占位（类型色底 + 文档字形），SHALL NOT 为空白
- **AND** 卡片内 SHALL NOT 出现 `iframe` 节点

### Requirement: A-15 阅读空间宽度可调

阅读空间（左侧栏）SHALL 在「钉住」与「悬浮」两种可见状态下都提供 4px 宽的垂直拖拽手柄；宽度 SHALL 钳制在 200–360px；松手后宽度 SHALL 持久化到视图配置，并在下次启动时恢复。折叠态 SHALL 仅保留 12px 边缘触发条，不渲染拖拽手柄。

#### Scenario: 悬浮态可拖宽

- **WHEN** 阅读空间处于悬浮（未钉住）状态，用户拖动其右缘手柄
- **THEN** 阅读空间宽度 SHALL 随指针变化，且 SHALL 保持在 200–360px

#### Scenario: 宽度持久化

- **WHEN** 用户把宽度拖到 300px 后重启应用
- **THEN** 阅读空间宽度 SHALL 恢复为 300px

### Requirement: A-16 正文行宽连续可调

设置「阅读空间」区 SHALL 提供连续行宽滑块：范围 480–2400px、步长 20px，并实时显示当前像素值；拖动滑块 SHALL 写入 `config.readerWidth` 并即时更新正文 `--type-measure`。既有 720 / 1080 / 1200 三档预设 SHALL 保留为快捷按钮，点击后滑块 SHALL 同步到对应值。

#### Scenario: 滑块改变正文行宽

- **WHEN** 用户在设置中把行宽滑块从 1080 拖到 1400
- **THEN** 正文容器的 `--type-measure` SHALL 为 `1400px`，且设置中显示的当前值 SHALL 为 1400

#### Scenario: 预设与滑块同步

- **WHEN** 用户点击「宽松」预设
- **THEN** 滑块值 SHALL 变为 1200，正文行宽 SHALL 随之更新

### Requirement: A-17 HTML 预览首屏不阻塞

打开 `.html` 文件且处于预览模式时，应用 SHALL NOT 将完整文档同步进隐藏的代码编辑器用于语法解析；编辑器内容 SHALL 在首次切换到编辑或源码模式时再同步。iframe 加载期间 SHALL 显示骨架占位，加载完成后 SHALL 移除。

#### Scenario: 预览态不同步编辑器

- **WHEN** 用户打开一个 50KB HTML 文件并停留在预览模式
- **THEN** 隐藏的 CodeMirror 文档长度 SHALL 为 0，预览 iframe SHALL 正常渲染

#### Scenario: 切到源码时再同步

- **WHEN** 用户在预览态打开同一文件后切换到源码模式
- **THEN** CodeMirror 文档 SHALL 等于文件完整内容

#### Scenario: 加载骨架

- **WHEN** HTML 预览 iframe 尚未触发 `load`
- **THEN** 预览区 SHALL 显示骨架占位；`load` 后骨架 SHALL 消失

### Requirement: PDF 预览缩放

PDF 预览 SHALL 移除放大 / 缩小工具条按钮（SHALL NOT 在顶栏渲染独立的 +/− 缩放按钮），缩放 SHALL 由触控板双指捏合（或等价的缩放输入）驱动。缩放百分比输入 / 菜单 SHALL 保留可用。

#### Scenario: 无放大缩小按钮

- **WHEN** 用户打开一个 PDF
- **THEN** PDF 顶栏 SHALL NOT 出现独立的放大/缩小按钮

#### Scenario: 双指捏合缩放

- **WHEN** 用户在 PDF 上做双指捏合手势
- **THEN** PDF 缩放 SHALL 随之变化

### Requirement: PDF 页码工具条位置

PDF 的页码 / 翻页控件 SHALL 位于顶部按钮区，SHALL NOT 在滚动时于底部浮现页码工具条。页码区容器 SHALL NOT 绘制外边框——它是顶栏唯一不应带框的控件；PDF 外围背景 SHALL 跟随主题（`--app-bg`），在亮色 / 暗色 / 暖色之间切换时 SHALL 自动更新，SHALL NOT 固定为组件默认白或灰。PDF 页面纸面 SHALL NOT 被主题染色。

#### Scenario: 页码区无外框

- **WHEN** 用户打开一个 PDF
- **THEN** 顶栏页码区容器的计算 `border-width` SHALL 为 0px，页码 / 翻页控件 SHALL 仍可用

#### Scenario: PDF 外围底色跟随主题

- **WHEN** 用户把主题从亮色切到暗色
- **THEN** PDF 外围背景的计算颜色 SHALL 等于当前主题的 `--app-bg`，且页面纸面颜色 SHALL 不随之变暗

#### Scenario: 滚动不浮现底栏

- **WHEN** 用户滚动 PDF
- **THEN** SHALL NOT 在底部浮现页码/翻页工具条

#### Scenario: 顶部可翻页

- **WHEN** 用户需要翻页
- **THEN** 页码 / 上一页 / 下一页控件 SHALL 位于顶部按钮区可用

### Requirement: PDF 卡片缩略图

阅读空间与网格的 PDF 文件卡片 SHALL 显示真实的首页缩略图，SHALL NOT 只显示确定性的占位矩形（无内容的类型色块 + 线条）。

#### Scenario: PDF 卡片显示首页缩略图

- **WHEN** 用户查看一张 PDF 文件的卡片
- **THEN** 缩略图区域 SHALL 显示该 PDF 首页的真实图像

### Requirement: PDF 悬浮预览隐藏缩放条

PDF 悬浮预览 SHALL 与阅读空间卡片缩略图一致，隐藏 embedpdf 自带的放大 / 缩小工具条按钮；预览仍 SHALL 可滚动与翻页。

#### Scenario: 悬浮预览无缩放按钮

- **WHEN** 用户悬停一张 PDF 卡片唤出悬浮预览
- **THEN** 预览内 SHALL NOT 出现 `data-epdf-i="zoom-toolbar"` 的缩放按钮

### Requirement: 卡片缩略图高度

阅读空间卡片缩略图 SHALL 保持 4:3 比例并降低高度（宽 64 × 高 48），SHALL NOT 与上方标题/摘要或下方动作行重叠。视频卡片的缩略图 SHALL 显示真实首帧画面，SHALL NOT 只显示类型色底 + 图标；卡片存在进度/时间文字时，标题 SHALL NOT 与其重叠。

#### Scenario: 缩略图不与文字重叠

- **WHEN** 卡片处于最小高度
- **THEN** 缩略图矩形 SHALL NOT 与标题、摘要、底部动作行任一矩形相交

#### Scenario: 视频卡片显示真实首帧

- **WHEN** 阅读空间显示一个视频文件卡片
- **THEN** 其缩略图内 SHALL 存在取帧后的 `<video>`（`currentTime` > 0 或已绘制首帧），SHALL NOT 只有图标占位

#### Scenario: 文本卡片标题不压进度

- **WHEN** 阅读空间显示一个含阅读进度的文本文件卡片
- **THEN** 标题矩形与进度/时间文字矩形的交集面积 SHALL 为 0

### Requirement: 页面宽度控件与 PDF 主题（第十一批）

状态栏页面宽度控件 SHALL 默认不可见，指针进入其区域时 SHALL 淡入，离开后 SHALL 淡出；控件 SHALL NOT 绘制虚线边框；三个宽度挡位 SHALL 使用强调色并保持可辨识。

PDF 查看器的文件选项、大纲/书签面板、页数、缩放菜单与按钮栏下边线 SHALL 使用应用主题 token，亮/暗/暖三主题下 SHALL 跟随主题变化。

#### Scenario: 页面宽度滑入显示

- **WHEN** 指针进入状态栏页面宽度区域
- **THEN** 控件计算 `opacity` SHALL 在 150ms 内变为 1；移出后 200ms 内回到 0

#### Scenario: PDF 跟随主题

- **WHEN** 用户在亮/暗/暖主题间切换并打开 PDF
- **THEN** 按钮栏下边线与面板文字颜色 SHALL 随主题变化，SHALL NOT 保持固定色值

### Requirement: HTML 卡片真实缩略图

系统 SHALL 在阅读空间 HTML 卡片中渲染受控 iframe 首屏缩略图；加载失败时回退到可见的类型色占位，不得出现空白卡。

#### Scenario: 多个 HTML 卡片

- **WHEN** 最近列表含至少 3 个 HTML 文件
- **THEN** 每个卡片含 iframe 且加载后 opacity 为 1；失败项仍显示类型色占位（A-9.1–A-9.2）

### Requirement: PDF 工具栏显式收起与顶部悬浮

系统 SHALL 默认显示 PDF 工具栏；双击工具栏收起并让正文填充，再双击固定；收起后仅当指针从容器顶部 16px 滑入时以悬浮栏显示，正文区域滑入不触发；不得在沉浸模式自动收起。

#### Scenario: 双击收起与顶部滑入

- **WHEN** 用户双击 PDF 工具栏，随后分别从顶部与正文中部滑入指针
- **THEN** 收起后顶栏 opacity 为 0 且正文高度增加至少 24px；顶部滑入时顶栏以 absolute 悬浮显示，正文中部滑入仍为 0（A-10.1–A-10.5）

### Requirement: 悬浮小窗可切换预览/编辑

系统 SHALL 在 md/html/文本悬浮小窗的钉住按钮右侧提供预览/编辑切换，编辑态可修改并保存文件。

#### Scenario: 小窗编辑并保存

- **WHEN** 用户钉住 md 悬浮小窗并点击切换按钮修改内容后按 ⌘S
- **THEN** 出现 1 个编辑 textarea，写文件命令被调用，再次预览显示新内容（A-11.1–A-11.3）

### Requirement: 视频连播与画面适配

视频播放结束后 SHALL 自动播放下一个可播放项；带旋转元数据的视频 SHALL 按元数据转正，并 SHALL 在可用区域内完整显示（不横躺、不溢出容器）。

#### Scenario: 连播与竖拍视频
- **WHEN** 用户播放列表中的第一个视频直到结束，或打开一个竖拍视频
- **THEN** 当前播放项变为第 2 项；竖拍画面朝向正确且完整落在容器内（A-1.1–A-1.3）

### Requirement: PDF 按钮栏固定显隐

PDF 顶部按钮栏 SHALL 支持固定显示与固定隐藏两种状态，并 SHALL 提供对应快捷键；该状态 SHALL 只影响当前 PDF 视图，SHALL NOT 改写文档。快捷键 SHALL 在 PDF 视图内部（shadow DOM 焦点）也生效，SHALL 在 document capture 阶段处理并 `preventDefault`；快捷键条目 SHALL 在快捷键总览中可见。

#### Scenario: 固定隐藏与快捷键恢复

- **WHEN** 用户对 PDF 执行固定隐藏，再按快捷键
- **THEN** 按钮栏计算 display 为 none，快捷键切换后可见；切换文档后恢复默认且无残留（A-8.1–A-8.2）

#### Scenario: 视图内部快捷键生效

- **WHEN** 用户把焦点放进 PDF 视图的 shadow DOM 控件后按 `⌘⇧D`
- **THEN** 宿主 class 含 `pdf-chrome-pinned-hidden`；再按一次后不含；快捷键总览中 `mode-pdf-toolbar-pin` 行数 SHALL 为 1

### Requirement: A-18 预览宽度与字体同源

预览态引用块的文字列宽度 SHALL 与正文段落相同。预览态标题与正文的字体族 SHALL 与 md-bundle 预览（`packages/renderer/src/readerCss.ts` 的 `--type-font-sans`）逐字一致；等宽文本 SHALL 使用 `--type-font-mono`。

#### Scenario: 引用块与段落等宽

- **WHEN** 用户在预览态打开含引用块与段落的文档
- **THEN** 两者文字列宽度差 SHALL 为 0px

#### Scenario: 字体族一致

- **WHEN** 用户分别测量预览态正文、标题、行内代码的计算 `font-family`
- **THEN** 正文与标题 SHALL 等于 `--type-font-sans` 的解析值，行内代码 SHALL 等于 `--type-font-mono` 的解析值

### Requirement: A-19 预览图片圆角

预览态图片的四个角 SHALL 为圆角，且其圆角半径 SHALL 与视频块使用的圆角一致（取同一设计系统 token），上下两角半径 SHALL 相同。

#### Scenario: 四角半径一致

- **WHEN** 用户在预览态打开含图片的文档
- **THEN** 图片四个角的计算 `border-radius` SHALL 相同

#### Scenario: 图片圆角与视频一致

- **WHEN** 同一文档同时含图片与视频块
- **THEN** 图片与视频块的计算 `border-radius` SHALL 相等

### Requirement: 预览分栏渲染

预览态 SHALL 把 `::: {.col-N}`（兼容 `cols=N`）围栏渲染为 N 栏布局（N=1..6），输出 `.layout-col-N` 容器，栏数与顺序 SHALL 与编辑态一致。不支持的属性和不含 `col` 的 `:::` 围栏 SHALL 保持原样，SHALL NOT 吞掉内容。窄视口下多栏 SHALL 折叠为单列。分栏内容区 SHALL 与正文一致地渲染（标题、列表、粗斜体、代码），SHALL NOT 退化为源码格式。

#### Scenario: 分栏渲染为多栏

- **WHEN** 用户打开含 `::: {.col-2}` … `:::` 的文档并进入预览态
- **THEN** `.preview-content .layout-col-2` 节点数 SHALL 为 1，可见文本含 `:::` 次数 SHALL 为 0，两栏子项的水平坐标差 SHALL 大于 0

#### Scenario: 无 col 围栏保持原样

- **WHEN** 文档含 `::: {.align-left}` 或普通 `:::` 围栏
- **THEN** 预览态 SHALL 按既有规则处理，SHALL NOT 生成 `.layout-col-*` 容器

#### Scenario: 分栏内外渲染一致

- **WHEN** 分栏内容区含标题 / 列表 / 粗斜体并进入预览态
- **THEN** 分栏内 SHALL 按正文渲染，可见源码标记（`**` / `##`）节点数 SHALL 为 0

### Requirement: 嵌入视频显示与播放

Markdown 预览/编辑态与 HTML 预览中嵌入的视频 SHALL 正常显示并可播放；内嵌播放控件的音量与进度滑块 SHALL 可见且可拖动，SHALL NOT 被白色色块覆盖。

**首帧 poster**：未播放的视频块 SHALL 显示首帧 poster（取帧），SHALL NOT 呈现黑屏。取帧 SHALL 复用阅读空间卡片的做法（注册 `media://` → `preload` → `onLoadedMetadata` seek 取帧）；取帧失败 SHALL 回落到类型色占位而非黑屏。

**编辑态与容器上下文**：编辑模式的 MD 视频块，以及标注 / 表格单元格 / 分栏内的内嵌视频，SHALL 与预览态内嵌视频共用同一播放器（ArtPlayer 的 `embedded` 分支），SHALL NOT 退化为原生 `<video>` 控件；控制条 / 快捷键 / 点击模型 SHALL 一致。编辑态与容器上下文的播放行为见 editing 域「编辑态媒体播放」条款。

嵌入视频在编辑态与预览态的默认宽度 SHALL 为页面宽度的三分之二（约内容区宽的 2/3）。视频右键菜单 SHALL 提供「全屏」，点击后 SHALL 脱离文档页面、以整个计算机屏幕显示；速率控件左侧 SHALL 提供宽度档菜单，含「满页面宽度」与「全屏」两档，编辑态与预览态 SHALL 都支持。

#### Scenario: 两处视频可播放

- **WHEN** 用户打开含视频链接的 Markdown 与 HTML 文档
- **THEN** 两处 `video` 节点数 SHALL 各为 1，`controls` SHALL 为 `true`，播放后 `currentTime` SHALL 大于 0

#### Scenario: 滑块可见

- **WHEN** 用户查看内嵌视频控件
- **THEN** 音量滑块 thumb 的宽度 SHALL 大于 0，且与轨道颜色有可见对比

#### Scenario: 未播放显示首帧

- **WHEN** 用户打开含视频链接的文档且视频尚未播放
- **THEN** 视频块 SHALL 显示首帧画面（poster 或取帧），SHALL NOT 为黑屏

#### Scenario: 编辑态与容器同引擎

- **WHEN** 用户在编辑模式查看顶层视频块、标注 / 表格 / 分栏内的视频
- **THEN** 这些视频 SHALL 显示与预览态同一 ArtPlayer 控制条，SHALL NOT 出现原生 `<video>` 控件

#### Scenario: 默认宽度为页面三分之二

- **WHEN** 用户在编辑态或预览态查看嵌入视频
- **THEN** 视频显示宽度 SHALL 约为内容区宽度的 2/3（容差 ±5%）

#### Scenario: 宽度档菜单

- **WHEN** 用户点击速率控件左侧的宽度图标
- **THEN** SHALL 弹出含「满页面宽度」与「全屏」两档的菜单，选择后视频宽度 SHALL 相应切换

#### Scenario: 全屏脱离文档

- **WHEN** 用户在视频右键菜单点击「全屏」
- **THEN** 视频 SHALL 脱离当前文档页面、以整个屏幕显示，退出后 SHALL 回到原文档位置

### Requirement: 含图片文档可滚动回顶部

预览中含图片（含裁剪属性、大尺寸图、以图片语法引用的视频）的 Markdown 文档 SHALL 能从任意滚动位置回到文档开头：向上滚动与把滚动条拖到顶端两种方式 SHALL 都能到达 `scrollTop = 0`，且文档首行 SHALL 进入视口。图片加载完成导致内容高度变化时 SHALL NOT 使可达的顶部位置丢失。图片裁剪在预览中的显示宽度 SHALL NOT 超过内容容器宽度，高度 SHALL 按裁剪矩形比例缩放。

#### Scenario: 滚轮回顶

- **WHEN** 用户把含图片文档滚到底部，再用滚轮/触控板持续向上滚动
- **THEN** 滚动容器的 `scrollTop` SHALL 到达 0，且文档第一个内容块 SHALL 进入视口

#### Scenario: 滚动条回顶

- **WHEN** 用户把含图片文档的滚动条拖到最上端
- **THEN** 滚动容器的 `scrollTop` SHALL 为 0，且文档第一个内容块 SHALL 可见

#### Scenario: 图片加载后仍可回顶

- **WHEN** 文档图片在打开后异步加载完成、内容高度增大
- **THEN** 用户仍 SHALL 能滚动到 `scrollTop = 0`，顶部位置 SHALL NOT 被图片加载挤掉

#### Scenario: 裁剪图不超出容器

- **WHEN** 文档图片带 `crop` 属性且裁剪宽度大于预览容器宽度
- **THEN** 图片渲染宽度 SHALL ≤ 容器宽度，高度 SHALL 保持裁剪矩形比例

### Requirement: 内嵌文件渲染

Markdown 中插入的 pdf / md / html / 内嵌页面等文件 SHALL 在正文中内嵌渲染真实内容，SHALL NOT 只显示文件名 / 链接。内嵌块默认高度 SHALL 约一屏，SHALL 支持调整显示高宽，内容 SHALL 可滚动。滚动到某区域后鼠标滑出 SHALL 定格，再次打开 SHALL 保持该定格（持久化到文档级 view-state）。内嵌块 SHALL 支持切换「只显示文件名 / 链接」与「显示内容」；仅显示名称 / 链接时鼠标滑入 SHALL 弹出悬浮窗预览内容。点击支持本产品打开的链接文件 SHALL 在新标签页打开。

**三视图交互**：内嵌文件块 SHALL 支持 `embed`（文本视图）/ `card`（卡片视图）/ `preview`（预览视图）三态，工具条以三个图标（列表 / 卡片 / 图片，顺序固定）切换，当前态高亮。各态点击语义：`embed` 滑入显示工具条、点击文件名打开；`card` / `preview` 单击显示工具条、再点文件名打开；`preview` 先点击选中、再点打开。头部 `.cm-embed-name` 的 click SHALL NOT 无条件劫持为 `openInNewTab`，SHALL 按当前态语义分发。卡片视图宽度 SHALL 取 quiet 基准（400px）。

#### Scenario: 内嵌渲染内容

- **WHEN** 用户在 Markdown 中插入一个 pdf / md / html 文件
- **THEN** 正文中 SHALL 出现内嵌内容节点（iframe / 渲染容器），SHALL NOT 只显示文件名

#### Scenario: 默认一屏高与可调

- **WHEN** 用户插入一个内嵌文件
- **THEN** 内嵌块默认高度 SHALL 约一屏；拖拽边缘后其高度 / 宽度 SHALL 随之变化

#### Scenario: 滚动定格与重开保持

- **WHEN** 用户把内嵌内容滚动到某区域后把鼠标滑出，再重新打开该文档
- **THEN** 内嵌块 SHALL 恢复到滑出时的定格位置

#### Scenario: 名称态与悬浮预览

- **WHEN** 用户把内嵌块切换为「只显示文件名 / 链接」
- **THEN** 内容节点 SHALL 隐藏；鼠标滑入时 SHALL 出现悬浮窗预览内容

#### Scenario: 链接新标签页打开

- **WHEN** 用户点击内嵌块中支持本产品打开的链接文件
- **THEN** 该文件 SHALL 在新标签页中打开

#### Scenario: 三态图标切换

- **WHEN** 用户选中内嵌文件块并查看工具条
- **THEN** 工具条 SHALL 含三个图标（列表 / 卡片 / 图片，顺序固定）；点击切换后当前态图标 SHALL 高亮，视图 SHALL 随之变化

#### Scenario: 卡片态单击不打开

- **WHEN** 内嵌块处于卡片视图，用户单击卡片
- **THEN** 工具条 SHALL 显示，文件 SHALL NOT 被打开；再次点击文件名后 SHALL 打开

#### Scenario: 预览态先选中再打开

- **WHEN** 内嵌块处于预览视图，用户单击预览区
- **THEN** 该块 SHALL 进入选中态，文件 SHALL NOT 被打开；再次点击文件名后 SHALL 打开

### Requirement: 文本与脚本预览语法

预览态对纯文本 / 脚本（代码）文件 SHALL 显示语法颜色与代码块缩进格式，SHALL NOT 以无差别纯文本回退。语法颜色 SHALL 复用既有代码高亮 token 与语言别名表；代码块前导缩进 SHALL 保留。**预览态对纯文本 / 脚本文件 SHALL 显示行号列**：每个可见行 SHALL 对应一个行号；行号的字体族与颜色 token SHALL 复用编辑态口径，行号与分隔线之间 SHALL 保留非零间隙（取设计系统小刻度）。Markdown 预览 SHALL NOT 引入行号列。**整文件预览分支 SHALL 按文件扩展名查 LANGUAGES 表**：命中语言的扩展名 SHALL 渲染语法颜色，未命中的扩展名 SHALL 回退纯文本，SHALL NOT 新写高亮器。

#### Scenario: 语法颜色

- **WHEN** 用户预览一个 `.js` / `.py` 等脚本文件
- **THEN** 代码 token 节点（`.tok-*`）数 SHALL ≥1

#### Scenario: 缩进保留

- **WHEN** 用户预览含缩进的代码块
- **THEN** 前导空白 SHALL 保留，行首缩进不丢失

#### Scenario: 预览态行号列

- **WHEN** 用户以预览态打开一个 `.txt` 或 `.js` 文件
- **THEN** 行号槽节点数 SHALL ≥1，且每个可见行对应一个行号

#### Scenario: 行号样式与间隙

- **WHEN** 用户查看预览态文本文件的行号
- **THEN** 行号计算 `font-family` 与颜色 SHALL 等于编辑态口径；行号与分隔线之间的水平间距 SHALL 大于 0

#### Scenario: Markdown 预览无行号

- **WHEN** 用户以预览态打开一个 `.md` 文件
- **THEN** 行号槽节点数 SHALL 为 0

#### Scenario: 整文件预览扩展名查表

- **WHEN** 用户以预览态打开一个 `.js` 文件
- **THEN** 预览分支 SHALL 按扩展名 `js` 查 LANGUAGES 表并渲染语法颜色

- **AND WHEN** 用户以预览态打开一个 `.unknownext` 文件
- **THEN** 预览分支 SHALL 回退纯文本渲染，SHALL NOT 渲染语法颜色

### Requirement: 预览态选区工具条

预览态选中文字后出现的工具条，其横向位置 SHALL 取**鼠标落点优先、否则选区中心**：存在鼠标落点时，工具条水平中心 SHALL 对齐鼠标落点 x（容差取设计系统小刻度）；无鼠标落点（如键盘/脚本选区）时回落到选区中心。工具条 SHALL 做**视口左右边界钳制**，整体包围盒 SHALL 完整落在视口内，SHALL NOT 越出左右边缘；纵向 SHALL 保持在选区上方。工具条内容与既有编辑态选区动作保持一致。

**显示时机**：工具条 SHALL NOT 在拖选过程中（鼠标按下后未松开）显示；SHALL 在选区完成（鼠标松开）后于鼠标落点显示。

#### Scenario: 拖选完成后再显示

- **WHEN** 用户在预览态按下鼠标并拖动选中文字（未松开）
- **THEN** 工具条节点数 SHALL 为 0；鼠标松开后工具条 SHALL 出现

#### Scenario: 工具条对齐鼠标落点

- **WHEN** 用户在预览态用鼠标选中文字
- **THEN** 工具条水平中心与鼠标落点 x 的偏差 SHALL ≤4px

#### Scenario: 视口钳制

- **WHEN** 选区靠近视口右缘
- **THEN** 工具条右缘 SHALL ≤ 视口宽度，左缘 SHALL ≥ 0

#### Scenario: 纵向在选区上方

- **WHEN** 用户选中文字并唤出工具条
- **THEN** 工具条下缘 SHALL 位于选区上缘之上

#### Scenario: 无鼠标落点回落选区中心

- **WHEN** 选区由键盘触发（无鼠标落点）
- **THEN** 工具条水平中心 SHALL 对齐选区中心 x

### Requirement: 链接文件点击打开与修饰键悬停浮窗

文档内指向本地文档的链接 SHALL 支持：普通点击 = 打开该文档；⌘/Ctrl + 鼠标悬停 = 显示文件卡片式悬浮窗（复用 `openPreview` / `FloatingPreview`）。非修饰键悬停 SHALL NOT 唤出悬浮窗（避免误触）。

#### Scenario: 点击打开本地文档链接

- **WHEN** 用户点击正文中指向本地文档的链接
- **THEN** 该文档 SHALL 被打开（新标签页或当前页签，按既有打开语义）

#### Scenario: 修饰键悬停显示浮窗

- **WHEN** 用户按住 ⌘（macOS）或 Ctrl 并把指针悬停在一个本地文档链接上
- **THEN** 文件卡片式悬浮窗 SHALL 出现，内容与被链接文档一致

#### Scenario: 非修饰键悬停不显示浮窗

- **WHEN** 用户不按修饰键直接把指针悬停在一个本地文档链接上
- **THEN** 悬浮窗 SHALL NOT 出现

### Requirement: 预览态正文命中高亮

预览态（阅读模式）下搜索浮窗打开且查询非空时，预览正文 SHALL 持久高亮全部命中词，与编辑态正文命中高亮同一视觉语义（同一 token 对，见 `docs/design/system/spec.md` §6「搜索命中高亮」）。命中标记 SHALL 注入在预览内容子树内，随命中序数定位（与点击 / ⌘N 定位同一套序数语义）。

**清理时机**：出现以下任一情形时预览态命中标记 SHALL 被移除——查询变化为空、一键清空关键词、重开浮窗清词、关闭浮窗、切换模式（preview ↔ edit / source）；SHALL NOT 在预览正文残留已失效的命中标记，SHALL NOT 把预览态标记泄漏到编辑态。

#### Scenario: 预览态命中持久高亮

- **WHEN** 用户在预览态打开搜索浮窗并输入一个多次出现的词
- **THEN** 预览正文全部命中词 SHALL 渲染命中标记，与编辑态同一视觉语义

#### Scenario: 预览态命中随查询更新

- **WHEN** 用户修改查询关键词
- **THEN** 预览正文命中标记 SHALL 按新查询重算，旧标记被移除

#### Scenario: 清空查询移除预览高亮

- **WHEN** 用户一键清空关键词或查询变为空
- **THEN** 预览正文命中标记节点数 SHALL 为 0

#### Scenario: 关闭浮窗移除预览高亮

- **WHEN** 用户关闭搜索浮窗
- **THEN** 预览正文命中标记节点数 SHALL 为 0

#### Scenario: 切换模式不残留

- **WHEN** 用户从预览态切换到编辑态
- **THEN** 预览态命中标记 SHALL 被移除，编辑态按自身搜索状态渲染命中高亮

### Requirement: 独立图片页签窗格内查看

独立图片页签 SHALL 在窗格内直接查看与操作，SHALL NOT 存在双击全屏查看层。

**默认尺寸**：图片初始渲染宽 SHALL 为 `min(960px, 窗格内容宽)`（容差 ±1px），高度 SHALL 按原始纵横比；窗格宽度变化时 SHALL 按新内容宽重算。

**缩放**：SHALL 支持 25%–400% 缩放（步进 <10%）；`Ctrl/⌘+滚轮` 与双指捏合 SHALL 缩放，普通滚轮 SHALL 滚动；缩放以图片中心为锚点。

**旋转**：控制条 SHALL 提供左旋/右旋 90°，连续点击 SHALL 累加。

**复位**：双击画面、点击百分比读数、`⌘/Ctrl+0` 均 SHALL 复位为缩放 100% + 旋转 0°；`⌘/Ctrl+±` SHALL 缩放。

**滚动**：内容尺寸超出窗格时容器 SHALL 双向滚动（`overflow: auto`），SHALL NOT 裁切不可达区域；容器 SHALL 抑制弹性回弹（`overscroll-behavior: contain`）。

**键盘（无需聚焦）**：当活动页签是图片查看器时（窗格或全屏），`←/→` SHALL 切换同目录图片、`↑/↓` SHALL 平移内容、`T` SHALL 开关缩略图、`Esc` SHALL 关闭缩略图或退出全屏。这些键 SHALL 在窗口级生效，SHALL NOT 要求用户先点击图片；焦点在输入框 / 文本域 / 可编辑元素内时 SHALL NOT 拦截；每次平移 SHALL 立即夹取在边界内（到边即停）。

**拖动平移**：内容超出窗格时，鼠标左键拖动 SHALL 平移内容，位移 SHALL 夹取在边界内；位移超过 4px SHALL 视为拖动，未超过 SHALL NOT 拦截点击/双击；内容未超出窗格时 SHALL NOT 启动拖动。

**控制条**：窗格顶部居中 SHALL 常驻**浮层**控制条（overlay，水平对齐图片中心）：SHALL NOT 占据布局高度或挤压图片，SHALL 浮在图片之上，滚动/缩放时 SHALL 保持可见；控件 SHALL 包含：全屏/退出全屏、上一张、下一张、−、百分比、+、左旋、右旋、缩略图；SHALL NOT 提供独立「复位」按钮（点击百分比读数即复位）。**显隐**：默认 SHALL 淡出（`opacity: 0`）；指针进入顶部居中热区或控制条时 SHALL 显示（显示态 `opacity: 0.9`，条上 hover `1.0`），移出后 SHALL 淡出；过渡 SHALL 为 200ms；淡出态 SHALL NOT 关闭 `pointer-events`（仍可点）；`focus-within` 时 SHALL 保持显示。

**全屏呈现**：控制条「全屏」按钮 SHALL 进入全屏呈现；全屏 SHALL 复用同一查看器与控制条（同一缩放/平移/切换逻辑），SHALL NOT 另建第二套实现；全屏层 SHALL 覆盖整个应用窗口，工具条位置与窗格一致（顶部居中浮层）；`Esc` SHALL 退出；点击背景 SHALL NOT 退出；退出后 SHALL 继续显示当前这张图片，SHALL NOT 回到进入前的图片。

**同目录切换**：查看器 SHALL 列出当前图片所在文件夹中的图片（按文件名自然序，上限 500），并提供上一张/下一张按钮与 `←/→` 快捷键切换；切换后 SHALL 将缩放重置为 100%、旋转重置为 0°、滚动归零。只有一张图片时 SHALL 隐藏切换控件；上一张/下一张 SHALL **循环切换**（第一张的上一张 = 最后一张，最后一张的下一张 = 第一张），SHALL NOT 在首尾禁用。独立图片页签切换时 SHALL 同步更新页签路径与标题。文档内联图片不提供全屏入口（沿用双击无动作）。

**缩略图抽屉**：控制条「缩略图」按钮 SHALL 打开/关闭缩略图抽屉；抽屉 SHALL 以网格展示同目录图片，文件名显示在缩略图下方，当前图片 SHALL 高亮；缩略图 SHALL 从图片**顶部**对齐裁切显示（`object-position: top`），SHALL NOT 垂直居中裁切。**单击**缩略图 SHALL 切换到该图片；点击抽屉外部区域 SHALL 关闭抽屉，关闭后焦点 SHALL 回到查看器（键盘可继续操作），全屏内同样适用；抽屉高度 SHALL NOT 被固定上限截断（随缩略图尺寸向上增高，最高到容器高度，超出部分在网格内滚动）；**尺寸条 SHALL 固定在抽屉底部**、高度 SHALL 不随缩略图尺寸变化，调整尺寸时 SHALL 保持可见且位置不移动；尺寸条默认 SHALL 置灰，鼠标悬停 SHALL 高亮；滑块调整缩略图尺寸（96–240px，默认 132px），尺寸 SHALL 持久化到 `localStorage` 且读取时夹取；抽屉打开时 `↑/↓` SHALL 按网格行上下切换缩略图（到边不越界），`←/→` SHALL 左右切换并循环；`Esc` SHALL 先关闭抽屉；缩略图 SHALL 懒加载。

**右键菜单**：SHALL 保留另存为、打开所在文件夹、复制路径、关闭预览。

#### Scenario: 默认宽度 960px

- **WHEN** 用户打开一个独立图片页签，窗格内容宽 ≥960px
- **THEN** 图片渲染宽 SHALL 为 960px（容差 ±1px），纵横比 SHALL 与原始一致

#### Scenario: 窄窗格按内容宽封顶

- **WHEN** 窗格内容宽小于 960px
- **THEN** 图片渲染宽 SHALL 等于窗格内容宽（容差 ±1px），SHALL NOT 出现横向溢出

#### Scenario: 缩放与百分比读数

- **WHEN** 用户按住 `Ctrl/⌘` 滚动滚轮或用双指捏合
- **THEN** 缩放倍率 SHALL 连续变化且步进 <10%，百分比读数 SHALL 同步，范围 SHALL 限制在 25%–400%

#### Scenario: 缩放后滚动可达

- **WHEN** 缩放使图片尺寸超出窗格
- **THEN** 容器 SHALL 可滚动到图片四边，SHALL NOT 出现不可达区域

#### Scenario: 方向键平移到边即停

> 场景名沿用旧名；自本 change 起方向键仅上下平移（左右改为切图）。

- **WHEN** 用户按住 `↑` 或 `↓` 把图片平移到边界并继续按住
- **THEN** 容器滚动位置 SHALL 停在边界，SHALL NOT 在松开后回弹

#### Scenario: 拖动平移并夹取

- **WHEN** 图片超出窗格，用户按住左键拖动
- **THEN** 内容 SHALL 随指针平移，滚动位置 SHALL 夹取在边界内；拖到边界后继续拖 SHALL NOT 越界

#### Scenario: 拖动不吞双击

- **WHEN** 用户在同一位置按下并松开（位移 ≤4px）
- **THEN** SHALL NOT 视为拖动，双击复位 SHALL 正常触发

#### Scenario: 未溢出不可拖

- **WHEN** 图片尺寸小于窗格
- **THEN** 左键拖动 SHALL NOT 产生平移（滚动位置保持不变）

#### Scenario: 双击复位

- **WHEN** 用户在任何缩放/旋转状态双击画面
- **THEN** 缩放 SHALL 回到 100%、旋转 SHALL 回到 0°，渲染宽 SHALL 回到基准宽

#### Scenario: 旋转 90°

- **WHEN** 用户点击左旋或右旋
- **THEN** 图片 SHALL 旋转 90°，连续点击 SHALL 累加；旋转后图片 SHALL 仍可滚动可达

#### Scenario: 无全屏查看层

> 场景名沿用旧名；全屏查看层仅在工具条按钮触发时出现，双击不再弹层。

- **WHEN** 用户双击图片
- **THEN** SHALL NOT 出现独立全屏浮层节点；全屏仅能通过工具条按钮进入

#### Scenario: 控制条常驻且可操作

- **WHEN** 用户打开独立图片页签
- **THEN** 顶部居中 SHALL 存在浮层控制条；默认 `opacity` SHALL 为 0，指针进入热区后 SHALL 变为 0.9（条上 hover 1.0），移出后 SHALL 回到 0；点击各控件 SHALL 产生对应行为；控件中 SHALL NOT 含独立复位按钮

#### Scenario: 工具条进入与退出全屏

- **WHEN** 用户点击控制条的「全屏」按钮
- **THEN** SHALL 进入全屏呈现，控制条仍在顶部居中；按 `Esc` 或点击「退出全屏」SHALL 退出，并显示当前这张图片

#### Scenario: 全屏点击背景不退出

- **WHEN** 用户在全屏查看时点击图片以外的背景
- **THEN** SHALL NOT 退出全屏

#### Scenario: 同目录按钮切换并重置

- **WHEN** 用户点击「上一张/下一张」或按 `←/→`
- **THEN** SHALL 切换到同目录相邻图片，缩放 SHALL 重置为 100%、旋转 SHALL 重置为 0°，滚动 SHALL 归零

#### Scenario: 首尾禁用且单图隐藏

- **WHEN** 当前图片是文件夹中的第一张/最后一张，或目录中只有一张图片
- **THEN** 切换 SHALL 循环（第一张的上一张 = 最后一张、最后一张的下一张 = 第一张）；目录中只有一张图片时 SHALL 隐藏切换控件

#### Scenario: 独立页签切换同步标题

- **WHEN** 用户在独立图片页签中切换到另一张图片
- **THEN** 页签路径与标题 SHALL 更新为新图片；退出全屏后仍显示新图片

#### Scenario: 缩略图抽屉与文件名

- **WHEN** 用户点击「缩略图」按钮
- **THEN** SHALL 打开缩略图抽屉，网格展示同目录图片，文件名显示在图下，当前图片高亮；再次点击或按 `T` SHALL 关闭

#### Scenario: 缩略图尺寸滑块与持久化

- **WHEN** 用户拖动缩略图尺寸滑块到 96–240px 之间
- **THEN** 缩略图尺寸 SHALL 实时变化；重开查看器后 SHALL 保持该尺寸；越界的持久化值 SHALL 被夹取到范围内

> 场景名沿用旧名；自本 change 起单击即切换。

#### Scenario: 双击缩略图切换

- **WHEN** 用户单击某个缩略图
- **THEN** SHALL 切换到该图片并重置缩放/旋转

#### Scenario: 缩略图抽屉优先关闭

- **WHEN** 缩略图抽屉打开时用户按 `Esc`
- **THEN** SHALL 先关闭抽屉；再按 `Esc` SHALL 退出全屏

#### Scenario: 无需聚焦即可方向键切图

- **WHEN** 用户只点击了图片页签、未点击图片本体，然后按 `←`/`→`
- **THEN** SHALL 切换同目录图片，SHALL NOT 影响其他文档/编辑器；`↑`/`↓` SHALL 平移当前图片

#### Scenario: 点击缩略图外部关闭并恢复键盘

- **WHEN** 缩略图抽屉打开时用户点击图片区域（抽屉外）
- **THEN** 抽屉 SHALL 关闭且不切图；关闭后无需点击图片，`←/→` SHALL 立即可切图

#### Scenario: 全屏内缩略图单击与外点关闭

- **WHEN** 用户在全屏内打开缩略图并单击某缩略图 / 点击背景
- **THEN** 单击 SHALL 切图并保持全屏；点击背景 SHALL 关闭抽屉且不退出全屏

#### Scenario: 缩略图抽屉随尺寸撑高且滑块可见

- **WHEN** 用户把缩略图尺寸调到最大
- **THEN** 抽屉 SHALL 继续增高（不被 40vh 上限截断），网格超出时 SHALL 在网格内部滚动，尺寸滑块 SHALL 始终可见可拖

#### Scenario: 上一张/下一张循环

- **WHEN** 当前是第一张并按上一张/`←`，或当前是最后一张并按下一张/`→`
- **THEN** SHALL 循环到另一端，SHALL NOT 禁用或停住

#### Scenario: 缩略图顶部对齐

- **WHEN** 缩略图以固定高度展示一张横图
- **THEN** 显示内容 SHALL 从图片顶部开始（`object-position` 顶部），SHALL NOT 居中裁切

#### Scenario: 尺寸条固定底部且置灰

- **WHEN** 用户调整缩略图尺寸或滚动网格
- **THEN** 尺寸条 SHALL 保持在抽屉底部、高度不变且可见；默认置灰，悬停 SHALL 高亮

#### Scenario: 抽屉内上下键按行切换

- **WHEN** 缩略图抽屉打开时按 `↑`/`↓`
- **THEN** SHALL 切换到网格中上一行/下一行对应缩略图（同列），到第一行/最后一行 SHALL NOT 越界

#### Scenario: 无独立复位按钮

- **WHEN** 查看器控制条显示
- **THEN** SHALL NOT 存在「复位」按钮；点击百分比读数 SHALL 复位到 100% + 0°，双击与 `⌘/Ctrl+0` 复位 SHALL 保留

### Requirement: docx 只读查看

应用 SHALL 支持**只读**打开 `.docx`（OOXML Word 文档）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 docx。打开 SHALL 经「检测 → 受限解包 → 解析受控节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 双条件检测

- **WHEN** 用户打开一个扩展名为 `.docx` 但不含 `word/document.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Word 文档」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 docx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控节点解析

- **WHEN** 用户打开一个含标题 / 段落 / 粗体 run / 表格 / 列表的 `.docx`
- **THEN** 解析产物 SHALL 为受控节点（段落 / 标题 / run / 表格 / 列表），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.docx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`vbaProject.bin`）或外链图片引用的 docx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.docx`，或把 `.docx` 拖入窗口
- **THEN** 页面 SHALL 出现该 docx 的只读文档视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `word/document.xml` 的 `.docx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: docx 检测与受限解包

docx 检测 SHALL 按「扩展名 `.docx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `word/document.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 docx 的 ZIP SHALL NOT 走 docx 解析路径。

解包 SHALL 复用既有 `extract_zip` 的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只读 `word/document.xml` 及必要的最小关系 / 样式条目；解包到临时目录，读完即删。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 docx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `word/document.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 docx 解析路径

#### Scenario: 临时目录不残留

- **WHEN** 用户打开一个正常 `.docx` 后关闭页签
- **THEN** 解包临时目录 SHALL 被删除，无残留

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

### Requirement: docx 只读 view 模式

docx 页签 SHALL 为只读预览类（与既有媒体类同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.docx`。打开失败（损坏 / 非 docx / 超限 / 缺 `word/document.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.docx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `word/document.xml` 的 `.docx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: docx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `word/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含 `vbaProject.bin` 的 docx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 docx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: xlsx 只读查看

应用 SHALL 支持**只读**打开 `.xlsx`（OOXML Excel 表格）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 xlsx。打开 SHALL 经「检测 → 受限解包 → 解析受控表格节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 与结构三条件检测

- **WHEN** 用户打开一个扩展名为 `.xlsx` 但不含 `xl/workbook.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Excel 表格」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 xlsx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控表格节点解析

- **WHEN** 用户打开一个含多 sheet / 共享字符串 / 数值 / 内联字符串单元格的 `.xlsx`
- **THEN** 解析产物 SHALL 为受控表格节点（sheet 名 + 行 / 单元格格值），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.xlsx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`.xlsm` 或 `vbaProject.bin`）或外链图片引用的 xlsx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.xlsx`，或把 `.xlsx` 拖入窗口
- **THEN** 页面 SHALL 出现该 xlsx 的只读表格视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `xl/workbook.xml` 的 `.xlsx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: xlsx 检测与受限解包

xlsx 检测 SHALL 按「扩展名 `.xlsx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `xl/workbook.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 xlsx 的 ZIP SHALL NOT 走 xlsx 解析路径。

解包 SHALL 复用既有只读查看的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只按名读取 `xl/workbook.xml` / `xl/_rels/workbook.xml.rels` / `xl/sharedStrings.xml` / `xl/worksheets/sheetN.xml`；不解压整包到磁盘。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 xlsx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `xl/workbook.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 xlsx 解析路径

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

### Requirement: xlsx 只读 view 模式

xlsx 页签 SHALL 为只读预览类（与既有媒体类及 docx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.xlsx`。打开失败（损坏 / 非 xlsx / 超限 / 缺 `xl/workbook.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.xlsx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `xl/workbook.xml` 的 `.xlsx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: xlsx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `xl/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`.xlsm` 或 `vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含宏的 xlsx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 xlsx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: pptx 只读查看

应用 SHALL 支持**只读**打开 `.pptx`（OOXML PPT 演示）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 pptx。打开 SHALL 经「检测 → 受限解包 → 解析受控幻灯片节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 与结构三条件检测

- **WHEN** 用户打开一个扩展名为 `.pptx` 但不含 `ppt/presentation.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 PPT 演示」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 pptx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控幻灯片节点解析

- **WHEN** 用户打开一个含多页 / 标题 / 正文文本 / 图片占位的 `.pptx`
- **THEN** 解析产物 SHALL 为受控幻灯片节点（每页文本块 / 标题 / 图片占位），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.pptx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`.pptm` 或 `vbaProject.bin`）或外链图片引用的 pptx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.pptx`，或把 `.pptx` 拖入窗口
- **THEN** 页面 SHALL 出现该 pptx 的只读幻灯片视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `ppt/presentation.xml` 的 `.pptx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: pptx 检测与受限解包

pptx 检测 SHALL 按「扩展名 `.pptx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `ppt/presentation.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 pptx 的 ZIP SHALL NOT 走 pptx 解析路径。

解包 SHALL 复用既有只读查看的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只按名读取 `ppt/presentation.xml` / `ppt/_rels/presentation.xml.rels` / `ppt/slides/slideN.xml`；不解压整包到磁盘。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 pptx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `ppt/presentation.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 pptx 解析路径

### Requirement: pptx 受控幻灯片节点

pptx SHALL 解析为受控节点闭集：`presentation`（slide 列表）/ `slide`（`index` + `title` + `blocks` + `diagnostics`）/ `block`（文本段落 / 形状 / 表格 / 图片节点）/ `shape`（几何 + 样式 + 文本行 + `shapeId` + `autofit`）。标题 SHALL 取自 `<p:ph type="title">` / `<p:ph type="ctrTitle">` 属性识别的标题占位，SHALL NOT 把 `p:title` XML 元素误当标题。本地嵌入媒体（`ppt/media`）SHALL 经受控通路显示，SHALL NOT 渲染为可执行内容；未知 / 不支持元素 SHALL 产出占位节点 + 诊断。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 pptx 解析产物
- **THEN** 产物 SHALL 为受控幻灯片节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 图片占位不渲染为可执行内容

- **WHEN** 打开一个含图片的 `.pptx`
- **THEN** 本地嵌入图片 SHALL 经受控通路显示，SHALL NOT 渲染为可执行内容（无脚本 / 无外链执行）

### Requirement: pptx 只读 view 模式

pptx 页签 SHALL 为只读预览类（与既有媒体类及 docx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.pptx`。打开失败（损坏 / 非 pptx / 超限 / 缺 `ppt/presentation.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.pptx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `ppt/presentation.xml` 的 `.pptx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: pptx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `ppt/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`.pptm` 或 `vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含宏的 pptx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 pptx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: xmind 只读查看

应用 SHALL 支持**只读**打开 `.xmind`（XMind 思维导图）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 xmind。打开 SHALL 经「检测 → 受限解包 → 解析受控大纲节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 与结构三条件检测

- **WHEN** 用户打开一个扩展名为 `.xmind` 但不含 `content.json` / `content.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 XMind 思维导图」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 xmind
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控大纲节点解析

- **WHEN** 用户打开一个含多 sheet / 多层子主题的 `.xmind`
- **THEN** 解析产物 SHALL 为受控大纲节点（sheet 标题 + topic 树），SHALL NOT 含任意 JSON / XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.xmind` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与外链拒绝

- **WHEN** 用户打开一个含外链图片引用或脚本元素的 xmind
- **THEN** 网络请求 SHALL NOT 发起，脚本 SHALL NOT 执行，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.xmind`，或把 `.xmind` 拖入窗口
- **THEN** 页面 SHALL 出现该 xmind 的只读大纲视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `content.json` / `content.xml` 的 `.xmind`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: xmind 检测与受限解包

xmind 检测 SHALL 按「扩展名 `.xmind`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `content.json` 或 `content.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 xmind 的 ZIP SHALL NOT 走 xmind 解析路径。

解包 SHALL 复用既有只读查看的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只按名读取 `content.json`（缺省回退 `content.xml`）；不解压整包到磁盘。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 xmind 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `content.json` / `content.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 xmind 解析路径

### Requirement: xmind 受控大纲节点

xmind SHALL 解析为受控节点闭集：`sheet`（`title` + `rootTopic`）/ `topic`（`title` + `children`（子主题数组，递归））。取自 `content.json`（`sheets[].rootTopic`）或 `content.xml`（`<sheet><topic><title>...`）。备注 / 超链接 / 图标 / 优先级 SHALL NOT 进入节点。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 xmind 解析产物
- **THEN** 产物 SHALL 为受控大纲节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 富文本不入节点

- **WHEN** 打开一个含备注 / 超链接 / 图标 / 优先级的 `.xmind`
- **THEN** 解析产物 SHALL 只含标题层级与子主题树，SHALL NOT 含备注 / 超链接 / 图标 / 优先级

### Requirement: xmind 只读 view 模式

xmind 页签 SHALL 为只读预览类（与既有媒体类及 docx / xlsx / pptx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.xmind`。打开失败（损坏 / 非 xmind / 超限 / 缺 `content.json` / `content.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.xmind` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `content.json` / `content.xml` 的 `.xmind`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: xmind 零执行

查看 SHALL NOT 执行任何脚本 / 宏 / 外链资源；SHALL NOT 加载包内图片 / 附件为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含脚本 / 外链的元素 SHALL 被忽略并聚合告警。

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 xmind
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: excalidraw 只读查看

应用 SHALL 支持打开 excalidraw 白板，**默认**为只读预览：默认预览 SHALL 以官方引擎只读视图（`viewModeEnabled`，无编辑工具条）渲染场景，SHALL NOT 使用自定义静态 SVG 近似渲染；手绘压感笔迹（freedraw + pressures）与全部受支持元素 SHALL 保真显示，SHALL NOT 显示「N 项不支持元素」告警。只读预览背景 SHALL 跟随应用当前主题的背景色（亮 / 暗 / 暖等各主题主题背景 token），SHALL NOT 采用场景文件自带的 `viewBackgroundColor`；暗色主题下预览背景 SHALL 为应用暗色背景 token 经官方暗色渲染后的实际背景（不得发灰 / 反色）；预览 SHALL 全幅画布显示（不受正文阅读栏宽度限制）。默认预览 SHALL NOT 编辑、SHALL NOT 存回；只读视图的编辑入口 SHALL 位于画布左上角官方主菜单（`☰`）展开后的第一项「编辑」（带编辑图标），SHALL NOT 在画布外顶部提供独立「编辑」按钮 / 按钮区；只读原因 / 编辑加载中 / 错误提示 SHALL 保留。损坏 / 非 excalidraw / 超限文件 SHALL 显示可读错误态。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.excalidraw` 但不含 `type: "excalidraw"` / `elements` 的 JSON
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Excalidraw 画布」，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过单文件大小上限（32MB）的 excalidraw
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控静态场景节点解析

- **WHEN** 用户打开一个含 rectangle / ellipse / text / arrow / line / freedraw 元素的 `.excalidraw`
- **THEN** 解析产物 SHALL 为受控场景（含元素类型 + 位置 / 尺寸 / 文本），SHALL NOT 含任意脚本透传，未知元素类型 SHALL 有可读处置且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认只读预览
- **THEN** 页签 SHALL 保持只读预览（无编辑工具条、无保存入口），文件字节 SHALL 保持不变；只读视图 SHALL 在画布左上角官方主菜单第一项出现带图标的「编辑」入口，画布外顶部独立「编辑」按钮数量 SHALL 为 0；手绘压感笔迹 SHALL 与编辑态显示一致，SHALL NOT 出现「项不支持元素」告警

#### Scenario: 零执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 excalidraw
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.excalidraw`，或把 `.excalidraw` 拖入窗口
- **THEN** 页面 SHALL 出现该 excalidraw 的只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `type` / `elements` 的 `.excalidraw`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

#### Scenario: 暗色预览背景正确

- **WHEN** 应用主题为暗色时用户打开 excalidraw 只读预览
- **THEN** 预览实际背景 SHALL 为应用暗色背景 token（如 `#131316`），SHALL NOT 出现发灰 / 反色；元素颜色 SHALL 经官方暗色渲染正常显示；亮 / 暖主题预览背景 SHALL NOT 回归

### Requirement: excalidraw 检测与读文本

excalidraw 检测 SHALL 按「扩展名 `.excalidraw`（大小写不敏感）+ 内容为 JSON（含 `type: "excalidraw"` 与 `elements` 数组）」判定；扩展名与内容冲突时以内容为准。解包 SHALL 直接读文本并受单文件大小上限约束；超限 SHALL 整体失败并聚合告警。编辑源读取 SHALL 返回**原始 JSON**（非静态场景节点）并携带磁盘 `base_sha256` 供保存冲突检测。

#### Scenario: 非 excalidraw 的 JSON 被拒

- **WHEN** 用户打开一个不含 `type: "excalidraw"` / `elements` 的 `.json`
- **THEN** 该文件 SHALL NOT 走 excalidraw 解析路径

#### Scenario: 编辑源为原始 JSON

- **WHEN** 用户进入编辑态读取 `.excalidraw`
- **THEN** 读取产物 SHALL 为原始 JSON（含 `appState` / `files` / 元素 id / 未知顶层字段）与 `base_sha256`，SHALL NOT 为裁剪后的静态场景节点

### Requirement: excalidraw 受控静态场景节点

excalidraw SHALL 解析为受控节点闭集：`scene`（`elements` + `files` + `diagnostics`）/ `element`（`type`（`rectangle` / `ellipse` / `diamond` / `text` / `arrow` / `line` / `freedraw` / `image`）+ `x` / `y` / `width` / `height` + `angle` + `opacity` + `strokeStyle`（虚线）+ `startBinding` / `endBinding`（箭头）+ `text` + `points` + 描边 / 填充色最小集 + `id` / `kind`）。`isDeleted` 元素 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；未知元素类型 SHALL 显示可见诊断、SHALL NOT 静默跳过。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器、SHALL NOT 支持交互式编辑。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 excalidraw 解析产物
- **THEN** 产物 SHALL 为受控静态场景节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 未知元素跳过

- **WHEN** 打开一个含未知元素类型的 `.excalidraw`
- **THEN** 该元素 SHALL 显示可见诊断，SHALL NOT 被静默跳过，其余元素 SHALL 正常解析

### Requirement: excalidraw 只读 view 模式

excalidraw 页签默认 SHALL 为只读预览类：默认 SHALL 以官方引擎只读视图（`viewModeEnabled`）渲染，SHALL NOT 挂载可编辑编辑器（Edit 态工具栏 / 可编辑画布）、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写；只读视图 SHALL 在画布左上角官方主菜单第一项提供带图标的「编辑」入口进入编辑态（见「excalidraw 编辑会话与保存」），SHALL NOT 在画布外顶部提供独立「编辑」按钮 / 按钮区。只读预览 SHALL 全幅画布（无正文阅读栏宽度限制），背景 SHALL 跟随应用当前主题的背景色。打开失败（损坏 / 非 excalidraw / 超限）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认只读视图
- **THEN** 页签 SHALL NOT 挂载可编辑编辑器或 EditorView，编辑 / 源码切换入口 SHALL NOT 出现，只读视图 SHALL 在画布左上角官方主菜单第一项出现带图标的「编辑」入口，画布外顶部独立「编辑」按钮数量 SHALL 为 0

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.excalidraw` 并尝试拖拽 / 编辑元素
- **THEN** 默认画布 SHALL 保持只读，元素位置 / 尺寸 SHALL NOT 改变，直到用户显式进入编辑态

### Requirement: excalidraw 零执行

查看 SHALL NOT 执行任何脚本 / 外链资源；SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含脚本 / 外链的元素 SHALL 被忽略并聚合告警。

#### Scenario: 脚本不执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 excalidraw
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: drawio 只读查看

应用 SHALL 支持打开 `.drawio`（Draw.io 图），**默认**为只读预览：默认打开 SHALL 经「检测 → 读文本 → 解析受控图节点 → 官方 viewer 沙箱渲染」四步，全程零执行、离线（本地打包 viewer）；默认视图 SHALL NOT 编辑、SHALL NOT 存回。只读视图 SHALL 提供显式「编辑」入口，进入编辑态后 SHALL 支持编辑与保存（见「drawio 编辑会话与保存」）。渲染 SHALL 在 sandbox iframe 内进行，支持页面切换 / 适应画布 / 缩放；SHALL NOT 使用自研 SVG 近似渲染。损坏 / 非 drawio / 超限文件仍 SHALL 显示可读错误态。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.drawio` 但不含 `<mxGraphModel>` / `<mxfile>` 的 XML
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Draw.io 图」，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过只读单文件大小上限（2MB）的 drawio
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控图节点解析

- **WHEN** 用户打开一个含基本形状 / 连线 / 文本的 `.drawio`
- **THEN** 解析产物 SHALL 为受控图节点（单元格类型 + 文本 + 几何 + 连线端点），SHALL NOT 含任意 XML 透传，未知单元格被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.drawio` 并停留在默认视图
- **THEN** 页签 SHALL 保持只读预览，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变；只读视图 SHALL 出现「编辑」入口（默认只读的可编辑例外，见「drawio 编辑会话与保存」）

#### Scenario: 零执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 drawio
- **THEN** 脚本 SHALL NOT 在宿主执行（viewer 脚本只在 sandbox iframe 内），网络请求 SHALL NOT 发起（渲染离线、不依赖远程资源），文件内容 SHALL NOT 注入宿主 DOM

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.drawio`，或把 `.drawio` 拖入窗口
- **THEN** 页面 SHALL 出现该 drawio 的官方 viewer 只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `<mxGraphModel>` / `<mxfile>` 的 `.drawio`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

#### Scenario: 预览全幅画布

- **WHEN** 用户打开 `.drawio` 只读预览
- **THEN** 预览容器 SHALL 全幅显示（`max-width` 不受正文阅读栏宽度限制，宽度等于窗格内容宽度），缩放 / 页面切换保留

### Requirement: drawio 检测与读文本

drawio 检测 SHALL 按「扩展名 `.drawio`（大小写不敏感）+ 内容为 XML（含 `<mxGraphModel>` 或 `<mxfile>` 根）」判定；扩展名与内容冲突时以内容为准。解包 SHALL 直接读文本并受只读单文件大小上限（2MB）约束；超限 SHALL 整体失败并聚合告警。编辑源读取 SHALL 返回**原始 mxfile XML**（非受控图节点）并携带磁盘 `base_sha256` 供保存冲突检测。

#### Scenario: 非 drawio 的 XML 被拒

- **WHEN** 用户打开一个不含 `<mxGraphModel>` / `<mxfile>` 的 `.xml`
- **THEN** 该文件 SHALL NOT 走 drawio 解析路径

#### Scenario: 编辑源为原始 XML

- **WHEN** 用户进入编辑态读取 `.drawio`
- **THEN** 读取产物 SHALL 为原始 mxfile XML（含 `<diagrams>` 页清单 / 压缩页 / 自定义 `mxfile` 属性）与 `base_sha256`，SHALL NOT 为裁剪后的受控图节点

### Requirement: drawio 受控图节点

drawio SHALL 解析为受控节点闭集：`mxfile`（`diagrams` 页清单）/ `diagram`（`cells`）/ `cell`（`type`（`shape` / `edge` / `text`）+ `value`（文本）+ `style`（形状 / 颜色最小集）+ `geometry`（`x` / `y` / `width` / `height`）+ `source` / `target`（连线））。多页文件 SHALL 解码 `<diagrams>` 列表（含压缩 diagram 的 base64 + deflate 解码）。未知单元格 SHALL 被跳过并聚合告警。只读渲染产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器；编辑态的产物契约见「drawio 编辑会话与保存」。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 drawio 只读解析产物
- **THEN** 产物 SHALL 为受控图节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 多页与压缩 diagram 解码

- **WHEN** 打开一份含多页且其中一页为压缩 diagram 的 `.drawio`
- **THEN** 解析产物 SHALL 含全部页清单，压缩页 SHALL 解码为 cell 结构，SHALL NOT 丢页

#### Scenario: 未知单元格跳过

- **WHEN** 打开一个含未知单元格的 `.drawio`
- **THEN** 该单元格 SHALL 被跳过并聚合告警，其余单元格 SHALL 正常解析

### Requirement: drawio 只读 view 模式

drawio 页签默认 SHALL 为只读预览类（与既有媒体类及 docx / xlsx / pptx 同构）：默认 SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写；只读视图 SHALL 提供「编辑」入口进入编辑态（见「drawio 编辑会话与保存」），进入后该页签 SHALL 可编辑与手动保存。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.drawio`。打开失败（损坏 / 非 drawio / 超限 / 缺 `<mxGraphModel>` / `<mxfile>`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.drawio` 并停留在默认只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现，只读视图 SHALL 出现「编辑」入口

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.drawio` 并尝试拖拽 / 编辑单元格
- **THEN** 默认画布 SHALL 保持静态只读，单元格位置 / 尺寸 SHALL NOT 改变，直到用户显式进入编辑态

### Requirement: drawio 零执行

查看 SHALL NOT 执行任何脚本 / 外链资源；SHALL NOT 解析为 HTML 或注入宿主 DOM、SHALL NOT 发起网络请求。含脚本 / 外链的元素 SHALL 被忽略并聚合告警。编辑态的安全边界见「drawio 编辑会话与保存」：编辑引擎脚本 SHALL 只在 sandbox iframe 内执行，宿主 DOM SHALL NOT 注入 drawio HTML。

#### Scenario: 脚本不执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 drawio
- **THEN** 脚本 SHALL NOT 在宿主执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: Markdown 演示模式

应用 SHALL 支持把当前 Markdown 文档按**分页规则**切成若干幻灯片，以**只读全屏演示视图**逐页呈现。演示 SHALL 复用既有 Markdown 渲染管线（`renderMarkdown`），SHALL NOT 进入 CM6 编辑器、SHALL NOT 改变文档本身、SHALL NOT 新增常驻 UI（无边栏、零弹窗）。演示态是只读的：SHALL NOT 可编辑、SHALL NOT 可保存或自动保存回写。

分页规则 SHALL 固定（非用户可配置）：`---`（thematic break，含 `***` / `___` 等价形态）为主分页符；文档不含任何 `---` 时 SHALL 按 ATX 标题（`#` / `##`）分节回退。切片 SHALL 对剥离 frontmatter 后的正文进行；代码块 / 围栏内的 `#` 与 `---` SHALL NOT 作分页符。空文档 / 无可演示内容 SHALL NOT 可进入演示。

#### Scenario: 分页规则

- **WHEN** 用户打开一篇含 2 个 `---` 的 Markdown 并进入演示
- **THEN** 演示 SHALL 把它切为 3 张有序幻灯片，页码指示 SHALL 显示 `1 / 3`

#### Scenario: 标题分节回退

- **WHEN** 用户打开一篇不含 `---` 但含 2 个 `##` 的 Markdown 并进入演示
- **THEN** 演示 SHALL 按标题分节为 3 张幻灯片

#### Scenario: 代码块内不分页

- **WHEN** 文档的代码块内含 `#` 或 `---`
- **THEN** 该代码块 SHALL NOT 被误切为分页点

#### Scenario: 空文档不可进入

- **WHEN** 用户打开一个空 / 纯空白 / 只有 frontmatter 的 Markdown
- **THEN** 演示入口 SHALL 禁用，或进入后 SHALL 立即退出并提示「无内容可演示」

### Requirement: 只读全屏演示视图

演示视图 SHALL 逐页渲染当前幻灯片的 HTML（复用 `renderMarkdown` 与其 post-process：callout / 图片属性 / 公式 / 链接 / 深色变量注入），铺满视口、水平垂直居中、按视口**等比缩放**（保持宽高比）。演示态 SHALL NOT 挂载 EditorView、SHALL NOT 渲染页签条 / 侧栏 / 属性面板 / 工具条；唯一 chrome SHALL 为右下角轻量页码指示 `n / N`。演示态内文档链接 SHALL NOT 触发跳转。

#### Scenario: 全屏只读

- **WHEN** 用户进入演示
- **THEN** 页面 SHALL 出现全屏只读视图，当前页内容可见、居中、等比缩放，页面上 SHALL NOT 出现页签条 / 侧栏 / 工具条 / 保存入口

#### Scenario: 页码指示

- **WHEN** 用户进入一个 3 张幻灯片的演示
- **THEN** 右下角 SHALL 显示 `1 / 3`，翻页后同步更新

#### Scenario: 渲染与预览一致

- **WHEN** 文档含 callout / 图片 / 公式 / 链接
- **THEN** 演示视图的排版 SHALL 与预览态一致（同一渲染管线）

#### Scenario: 不挂载编辑器

- **WHEN** 用户在演示态尝试切换编辑 / 源码模式或触发保存
- **THEN** 页签 SHALL 保持只读演示，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

### Requirement: 演示零执行

演示视图 SHALL NOT 执行任何脚本 / 宏 / 外链资源；SHALL 沿用既有 sanitize 与 CSP 边界（`SANITIZE_CONFIG`、DOMPurify 白名单、媒体解析器）。含脚本 / 外链的元素 SHALL 被既有 sanitize 剥离，SHALL NOT 执行、SHALL NOT 发起网络请求。

#### Scenario: 脚本不执行

- **WHEN** 文档含 `<script>` 或外链图片
- **THEN** 演示态 SHALL NOT 执行脚本、SHALL NOT 发起网络请求

### Requirement: 演示键盘翻页与退出

演示态内 `→` / `空格` / `PageDown` SHALL 下一页，`←` / `PageUp` SHALL 上一页，`Home` / `End` SHALL 跳首 / 末张；到头 / 尾 SHALL 停住（不循环、不越界）。`Esc` SHALL 退出演示，回到进入前的视图（保留原页签、原模式、原滚动位置）。上述键位 SHALL 仅演示态生效（局部上下文键），SHALL NOT 注册进全局 `keybindings` 数据面；演示态外键位行为 SHALL 不变。

#### Scenario: 翻页与边界

- **WHEN** 用户在 3 张幻灯片的演示中按 `→` 三次
- **THEN** 页码 SHALL 依次到 `2 / 3`、`3 / 3`，第三次按 `→` 停在 `3 / 3`

#### Scenario: 首末跳转

- **WHEN** 用户按 `End` 后按 `Home`
- **THEN** 页码 SHALL 到 `3 / 3` 后回到 `1 / 3`

#### Scenario: Esc 退出

- **WHEN** 用户按 `Esc`
- **THEN** 应用 SHALL 退出演示，回到进入前的视图，页签、模式与滚动位置 SHALL 保持

#### Scenario: 键位仅演示态

- **WHEN** 用户退出演示后按 `→` / `空格`
- **THEN** 键位行为 SHALL 与进入演示前一致

### Requirement: 演讲者视图（可选）

演示态 SHALL 提供可选的演讲者视图开关：左窗格显示当前页，右窗格显示下一页与备注。备注 SHALL 取该页正文纯文本摘要或 frontmatter `speaker` 字段（若有）。演讲者视图 SHALL 为同一演示态的另一种布局，SHALL NOT 引入独立状态机；末页时右窗格 SHALL 显示「末页」而非空白。

#### Scenario: 双窗格

- **WHEN** 用户开启演讲者视图
- **THEN** 左窗格 SHALL 显示当前页，右窗格 SHALL 显示下一页与其备注；翻页时两窗格 SHALL 同步更新

#### Scenario: 末页

- **WHEN** 用户在末页开启演讲者视图
- **THEN** 右窗格 SHALL 显示「末页」，SHALL NOT 为空白

### Requirement: 演示入口与只读约束

当前 Markdown 页签 SHALL 提供演示入口（格头 ⋯ 菜单「演示」项 + 局部快捷键）；非 Markdown 页签 SHALL NOT 出现该入口。进入演示 SHALL NOT 改变文档字节、SHALL NOT 触发保存 / 自动保存、SHALL NOT 改变页签 `editorMode`；退出后 SHALL 回到进入前状态。

#### Scenario: 入口可见性

- **WHEN** 用户打开一个 Markdown 页签
- **THEN** 格头 ⋯ 菜单 SHALL 含「演示」项
- **AND WHEN** 用户打开一个图片 / 视频页签
- **THEN** 格头 ⋯ 菜单 SHALL NOT 含「演示」项

#### Scenario: 只读不改文档

- **WHEN** 用户进入演示再退出
- **THEN** 文件字节 SHALL 保持不变，页签模式与滚动位置 SHALL 保持

### Requirement: 只读格式查看的样式隔离

各只读格式 view（docx / xlsx / pptx / xmind / excalidraw / drawio）SHALL 使用独立样式作用域，SHALL NOT 共用 Markdown 预览的通用排版；系统 SHALL 修正「表格被强制撑满宽度」的规则，使 Excel 表格按列横向排布而非竖排。

#### Scenario: Excel 横向排布

- **WHEN** 打开一份多列 `.xlsx`
- **THEN** 表格 SHALL 横向呈现（列并排、可横向滚动），SHALL NOT 被压成单列竖排

#### Scenario: 独立作用域不污染 Markdown

- **WHEN** 打开一份 docx 后再切换到 Markdown 预览
- **THEN** Markdown 预览排版 SHALL 不受 docx view 样式影响

### Requirement: 只读 view 内容安全边界

docx 渲染 SHALL 关闭 altChunk 与远程图片 / 字体 / 样式 / 脚本引用并做 DOM 净化（`docx-preview` + DOMPurify）；`word/media` 内的本地嵌入图片经受控通路展示 SHALL NOT 视为远程资源加载。drawio SHALL 在独立 sandbox（iframe）内以本地打包官方 viewer 渲染，渲染不依赖远程资源；SVG viewer 保持独立 sandbox 约定。含 HTML 的预览 SHALL 保持既有脚本 / 外链能力，SHALL NOT 靠全局收紧 CSP。

#### Scenario: 远程资源被阻断

- **WHEN** docx 内含指向远程服务器的图片或字体引用
- **THEN** 渲染 SHALL 不发起该远程请求，内容按净化结果呈现

#### Scenario: 本地嵌入图不视为远程

- **WHEN** docx 内含 `word/media` 本地嵌入图片
- **THEN** 该图片 SHALL 经受控通路显示，SHALL NOT 被当作远程资源拦截

### Requirement: docx 宏检测

docx 打开流程 SHALL 检测 `word/vbaProject.bin`；命中 SHALL 拒绝打开或显式告警，SHALL NOT 静默当纯文本读取。

#### Scenario: 含宏 docx 被拒

- **WHEN** 打开一份含 `word/vbaProject.bin` 的 docx
- **THEN** 系统 SHALL 拒绝或告警并返回可读错误，SHALL NOT 当作纯文本显示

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

drawio 渲染 SHALL 使用本地打包的官方 `viewer.min.js`（Apache-2.0）在 sandbox iframe 内离线渲染，替换自研 SVG；渲染全流程 SHALL NOT 发起任何远程请求。多页文件（`<diagrams>` 含压缩 diagram）SHALL 由 Rust 解码出页清单；用户 SHALL 可切换页面、适应画布、缩放（+/−/重置）。viewer 不支持的自定义 stencil SHALL 显示显式告警，SHALL NOT 静默丢弃。编辑态渲染 SHALL 使用本地打包的官方 editor 构建（与 viewer 同版本族、固定上游提交），SHALL NOT 发起任何远程请求。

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

- **WHEN** 在断网环境下打开 `.drawio`（只读或编辑态）
- **THEN** 渲染 SHALL 正常完成，SHALL NOT 发起远程请求

### Requirement: pptx 全屏演示隐藏底部工具条

pptx 全屏演示（`PresentationOverlay`）SHALL NOT 渲染底部悬浮工具条（上一页 / 页码 / 下一页 / 退出按钮）；演示态 SHALL 只呈现幻灯片。翻页 SHALL 由键盘（`→` / `←` / `PageUp` / `PageDown` / `空格` / `Enter`）与点击舞台驱动，`Esc` SHALL 退出演示并回到原页签与滚动位置。本要求只作用于 pptx 全屏演示，SHALL NOT 改变 Markdown 演示模式的既有条款（含右下角页码指示与不循环语义）。

#### Scenario: 演示态无底部工具条

- **WHEN** 用户进入 pptx 全屏演示
- **THEN** `.pptx-presentation-controls` 节点数 SHALL 为 0，`[data-testid="pptx-presentation"]` SHALL 可见且只呈现幻灯片

#### Scenario: 键盘与点击翻页、Esc 退出

- **WHEN** 用户在演示态按 `→` / `←` / `PageUp` / `PageDown` / `空格` / `Enter` 或点击舞台
- **THEN** 幻灯片 SHALL 相应翻页；按 `Esc` SHALL 退出演示并回到原页签与滚动位置

### Requirement: pptx 全屏演示翻页循环

pptx 全屏演示的翻页 SHALL 首尾循环：末页再「下一页」SHALL 回到第 1 页，第 1 页再「上一页」SHALL 跳到末页。键盘、点击舞台与翻页控件 SHALL 行为一致；`Home` / `End` SHALL 仍直达首 / 末页；SHALL NOT 在首尾夹取或禁用。本要求只作用于 pptx 全屏演示。

#### Scenario: 末页与首页循环

- **WHEN** 3 页演示停在第 3 页，用户按 `→`；或停在第 1 页，用户按 `←`
- **THEN** 演示 SHALL 分别回到第 1 页与第 3 页，SHALL NOT 停住

#### Scenario: 点击舞台与 Home/End

- **WHEN** 用户在末页点击舞台，或按 `Home` / `End`
- **THEN** 点击舞台 SHALL 回到第 1 页；`Home` / `End` SHALL 分别直达第 1 页与第 3 页

### Requirement: pptx 全屏演示入场动画

pptx SHALL 解析每页 `<p:timing>` 的入场动画为有序步骤（目标 shape id、效果类型、触发方式 onClick / withPrevious / afterPrevious、delay），随受控幻灯片节点下发。演示进入含动画的页时，尚未播放动画的对象 SHALL 先隐藏，按点击或自动延时逐步出现（出现 / 淡入 / 飞入 / 擦除 / 缩放等常见入场动画）；当前页动画未播完时「下一页」SHALL 先推进动画步骤，动画播完再翻页；无动画页 SHALL 立即翻页。动画 SHALL 只用受控属性 / 样式（CSS transition / opacity / transform），SHALL NOT 执行脚本 / 外链。强调 / 退出 / 路径动画 / 切换效果不在本要求范围。

#### Scenario: 入场动画逐步出现

- **WHEN** 演示进入含 2 个入场动画的页
- **THEN** 动画对象初始 SHALL 不可见；第 1 次点击 / `→` 出现第 1 组，第 2 次出现第 2 组，第 3 次 SHALL 翻到下一页

#### Scenario: 自动播放与无动画页

- **WHEN** 页含带 delay 的自动播放动画，或页无动画
- **THEN** 自动播放步骤 SHALL 无需点击也会出现；无动画页按 `→` SHALL 直接翻页

### Requirement: HTML 预览骨架无脉冲动画

HTML 预览（`HtmlPreview`）加载期间 SHALL 保留骨架占位（主规格 A-17），但骨架 SHALL NOT 带脉冲淡入淡出动画（`animate-pulse`）；骨架 SHALL 为静态占位且 opacity 稳定，iframe `load` 后 SHALL 移除骨架并直接显示页面，SHALL NOT 添加淡入淡出过渡。

#### Scenario: 骨架静态无脉冲

- **WHEN** HTML 预览 iframe 尚未触发 `load`
- **THEN** `[data-testid="html-preview-skeleton"]` SHALL 可见，计算 `animation-name` SHALL 为 `none`（改前为 `pulse`），opacity SHALL 稳定为 1

#### Scenario: load 后骨架移除

- **WHEN** iframe 触发 `load`
- **THEN** 骨架节点数 SHALL 为 0，iframe SHALL 直接可见

### Requirement: 只读查看器打开无整页文字加载态

PPTX / DOCX 只读查看器打开时 SHALL NOT 出现整页「正在读取…」文字加载态；查看器容器 SHALL 保持挂载，首屏 SHALL 直接呈现内容（解析 / 渲染并行或缓存、先出首屏再补全），加载期 SHALL NOT 出现整页文字占位闪烁。二次打开同一文件 SHALL 命中会话级缓存（不再等待 IPC 或立即显示）。本要求不改变只读 / 零执行边界。

#### Scenario: pptx 加载期无整页文字

- **WHEN** mock 延迟 `read_pptx_document` 期间
- **THEN** 页面文本 SHALL NOT 含「正在读取 PPT 演示」，查看器容器 SHALL 已挂载；就绪后幻灯片 SHALL 可见

#### Scenario: docx 加载期无整页文字与缓存命中

- **WHEN** mock 延迟 docx 读取期间，或二次打开同一 docx
- **THEN** 页面文本 SHALL NOT 含「正在读取 Word 文档」；二次打开 SHALL 命中缓存立即显示

### Requirement: 图片查看器加载无空白

图片查看器加载期间 SHALL NOT 出现整页空白：SHALL 保留上一帧（同查看器切换图片时）或显示占位（上一张 / 缩略图 / 低清），解码完成 SHALL 直接替换，SHALL NOT 添加淡入淡出（opacity 稳定 1，无 transition）。加载失败 SHALL 走既有错误 / 回退路径。

#### Scenario: 加载期非空白

- **WHEN** mock 延迟图片加载期间
- **THEN** `[data-testid="image-preview"]` 内 SHALL 仍有可见上一帧或占位（非空白）

#### Scenario: 就绪后无淡入

- **WHEN** 图片解码完成
- **THEN** `[data-testid="image-preview-img"]` SHALL 可见，计算 `opacity` SHALL 为 1 且 `transition` SHALL 无淡入

### Requirement: excalidraw 只读画布缩放不裁切

excalidraw 只读画布缩放 / 平移后 SHALL 按放大尺寸撑开布局，外层页面 SHALL 可滚动看到全部内容（含底部）；SHALL NOT 被容器 `overflow: hidden` 或 `max-height` 截断。缩放通道（0.5–3 倍、⌘+/−/0、捏合 / ⌘滚轮、工具条）与拖拽平移 SHALL 保留，reset SHALL 重置缩放与平移。

#### Scenario: 缩放后底部可达

- **WHEN** 用户把 excalidraw 画布缩放到 1.33 / 1.5
- **THEN** 滚动容器 `scrollHeight` SHALL 覆盖缩放后内容高度；滚动到底后底部元素 boundingRect 底边 SHALL 在可视区内，SHALL NOT 被 `overflow: hidden` 裁切

#### Scenario: 拖拽平移与 reset

- **WHEN** 用户拖动画布或点击 reset
- **THEN** 拖拽 SHALL 改变平移（`data-dragging` true→false、transform 变化）；reset SHALL 回到 100% 且平移归零

### Requirement: pptx L2 子集与支持矩阵

pptx 只读视图 SHALL 达到 L2 子集保真（支持矩阵内）：`sldSz`（含 16:9）/ `spTree` / `xfrm` / theme 与 clrMap / layout 与 master 占位继承；rect / roundRect / ellipse / line / connectors；文本段落 / run / align / indent / tabs / bullets / spacing / 垂直锚 / wrap / CJK 断行 / 二分 autofit；solid 与 2 段线性渐变填充、描边、基础阴影；`ppt/media` 本地嵌入图片（8MB / 32MB 配额）；基础表格（含 span / 边框 / 填充 / 表头样式）；标题占位（`<p:ph type="title">` / `ctrTitle`）。图表 / SmartArt / OLE / 3D / WordArt / 未知预设几何 / glow / reflection / pattern / 不支持媒体 / 缺失媒体 SHALL 原位显示可见占位卡并聚合诊断，SHALL NOT 静默丢失或降级纯文本；不安全（宏 / 路径穿越 / 超限）SHALL fail-closed 整体失败 + 聚合告警。动画不在本要求范围（由并行 `viewer-feedback-1221` 承接）。

#### Scenario: L2 子集与标题占位保真

- **WHEN** 打开一份含 16:9 页面、矩形 / 圆角矩形 / 椭圆 / 线、标题占位（`<p:ph type="title">`）、段落 / 项目符号 / 段距、2 段线性渐变、本地嵌入图片与基础表格的 `.pptx`
- **THEN** 上述对象 SHALL 按支持矩阵呈现（几何 / 颜色 / 字号层级可辨识），标题 SHALL 取自标题占位形状而非首个文本块

#### Scenario: 不支持项显式占位与 fail-closed

- **WHEN** 打开一份含图表 / SmartArt / OLE / 3D / 艺术字 / 未知预设几何 / glow / reflection / pattern / 缺失媒体的 `.pptx`
- **THEN** 对应对象 SHALL 原位显示可见占位卡并聚合诊断，SHALL NOT 静默丢失或降级纯文本；打开含宏 / 路径穿越 / 超限的 `.pptx` SHALL 整体失败并聚合告警

### Requirement: excalidraw 导出渲染与支持矩阵

excalidraw 只读视图 SHALL 经「检测 → 读文本 → 解析受控静态场景节点 → 静态渲染」渲染，渲染路径由官方导出 spike 决策门选定：达标 SHALL 用 `@excalidraw/excalidraw` `exportToSvg`（动态导入、本地字体、过滤 `isDeleted`、传入 `files`、外层 pan / zoom / fit）；不达标 SHALL 回退增强自研 SVG（旋转 / 透明度 / 线型 / 箭头 / 容器文本 / 图片）。两路径都 SHALL 给出显式支持矩阵；删除标记 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；未知元素 SHALL 显示可见诊断、SHALL NOT 静默跳过；渲染 SHALL NOT 发起远程请求、SHALL NOT 执行脚本。

#### Scenario: 42 元素对照与显式占位

- **WHEN** 打开一份含 42 个元素（rectangle / ellipse / diamond / text / arrow / line / freedraw，含旋转 / 透明度 / 虚线 / 箭头 / 容器文本 / 图片）的 `.excalidraw`
- **THEN** 支持矩阵内元素 SHALL 与官方导出 / 选定路径对照呈现（颜色 / 居中 / 箭头 / 虚线 / 绑定可辨识），不支持元素 SHALL 原位显示占位卡并聚合诊断

#### Scenario: 只读与零远程请求

- **WHEN** 打开一个含 `isDeleted` 标记、`files` 图片与外链引用的 `.excalidraw`
- **THEN** `isDeleted` 元素 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；渲染 SHALL NOT 发起远程请求、SHALL NOT 执行脚本

### Requirement: 只读查看器锚点输出（SourceRef）

pptx / excalidraw 只读查看器 SHALL 输出稳定 SourceRef 锚点：pptx 形状 `shapeId` 取自 `p:cNvPr/@id` 与 1 起 `slide` 序号；excalidraw 输出元素 id 与 kind。锚点 SHALL 对齐既有 `SourceRef.locator`（`slide` / `shape_id` / `unit_id`）契约；`docKey` / `sourceId` / `revision` SHALL 由调用方句柄或数据源层绑定；SHALL NOT 向 Agent 暴露路径参数，SHALL NOT 新增或改动 Agent 工具。

#### Scenario: 锚点稳定与无路径

- **WHEN** 同一份 `.pptx` / `.excalidraw` 被解析两次并输出锚点
- **THEN** 两次锚点 SHALL 稳定一致（pptx `slide` + `shapeId`；excalidraw 元素 id + kind），且输出结构 SHALL NOT 含路径参数

### Requirement: A-20 二进制查看器首屏可读

打开 docx / pptx / xlsx / pdf 等二进制文件时，首屏内容 SHALL 在 1.5 秒内可读（常规文件 ≤10MB）；打开过程 SHALL NOT 产生超过 1 秒的主线程长任务；常规文件内存峰值 SHALL ≤512MB。

#### Scenario: 常规二进制文件首屏

- **WHEN** 用户打开 ≤10MB 的 docx / pptx / xlsx / pdf
- **THEN** 首屏内容 SHALL 在 1.5 秒内可读，且 `PerformanceObserver('longtask')` 无 >1s 记录

#### Scenario: 传输不放大

- **WHEN** 打开任一二进制文件
- **THEN** 前端 SHALL NOT 使用 base64 逐字节解码路径；xlsx / pptx 模型 JSON SHALL ≤ 文件字节的 8 倍

### Requirement: A-21 超大文档首屏优先

超过 16MB 的 docx SHALL NOT 被直接拒绝；打开后首屏 SHALL 在 12 秒内可读（33MB / `document.xml` 45.7MB 量级；`parseAsync` 解析 XML 约 3s 为硬瓶颈），常规文件（≤10MB）首屏 SHALL 在 1.5 秒内可读；滚动后正文内容 SHALL 完整；渲染期 SHALL NOT 产生超过 1 秒的主线程长任务。

#### Scenario: 33MB docx 首屏

- **WHEN** 用户打开 33MB docx（`document.xml` 45.7MB）
- **THEN** 首屏在 12 秒内可读；滚动后正文完整（DOM 增长到全量）；内存峰值 ≤512MB

#### Scenario: 超大文件不拒绝

- **WHEN** 打开 `document.xml` ≤64MB 的 docx
- **THEN** SHALL NOT 显示「文档过大」拒绝提示

### Requirement: A-22 HTML 预览外链降级

HTML 预览的外链资源 2 秒未就绪时，页面内容 SHALL 仍可读；外链就绪后 SHALL 增强（样式/字体生效）；SHALL NOT 改变脚本执行与沙箱安全模型。

#### Scenario: 外链超时仍可读

- **WHEN** 打开含外链 CDN 的 HTML 且外链 >2s 未就绪
- **THEN** 页面正文 SHALL 已可见（不阻塞在空白/骨架）

#### Scenario: 外链就绪后增强

- **WHEN** 外链在超时后到达
- **THEN** 样式/字体 SHALL 生效，页面不闪烁或重排到不可读

### Requirement: excalidraw 编辑会话与保存

excalidraw SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口（画布左上角官方主菜单第一项）SHALL 进入可编辑画布（官方编辑器）；进入编辑时 SHALL 忽略文件自带的 scroll / zoom，按内容适配并居中。编辑态画布背景 SHALL 跟随应用当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 surface token（不再纯白）。编辑态的「取消」「保存」「退出编辑」SHALL 位于画布左上角官方主菜单顶部前三项（各带图标，顺序固定），SHALL NOT 在画布外顶部提供独立工具条（标题 + 按钮区）；取消 / 退出编辑 SHALL 退出回预览，保存 SHALL 走现有手动保存。编辑态 SHALL 只手动保存（⌘S / 菜单项），SHALL NOT 自动保存；保存项在保存中 SHALL 禁用并显示「保存中…」，菜单项布局 / 宽度 SHALL NOT 因状态文案跳变。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`，冲突时拒收不覆盖。保存成功 SHALL 留在编辑态继续可编辑（dirty 清零、`base_sha256` 更新），SHALL NOT 自动退出回只读预览。保存错误 SHALL 在画布上方显示可读告警。保存 SHALL 把编辑后场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知顶层键。编辑态有未保存改动时关闭 SHALL 被拦截。撤销 / 重做由官方编辑器处理。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点官方主菜单第一项「编辑」
- **THEN** SHALL 进入可编辑画布（官方编辑器出现）；界面 SHALL 跟随应用亮 / 暗主题；画布外顶部独立工具条数量 SHALL 为 0

#### Scenario: 编辑态菜单操作

- **WHEN** 用户在编辑态展开画布左上角官方主菜单
- **THEN** 顶部前三项 SHALL 依次为带图标的「取消」「保存」「退出编辑」；点「取消」/「退出编辑」SHALL 退出回预览；点「保存」SHALL 触发保存，保存中该项 SHALL 禁用并显示「保存中…」，保存错误 SHALL 在画布上方显示告警

#### Scenario: 编辑态进入定位与主题

- **WHEN** 用户从预览进入编辑态（文件含偏移元素 / 旧 scroll / zoom）
- **THEN** 内容 SHALL 按内容适配并居中于可视区（元素中心 ≈ 画布中心），SHALL NOT 沿用旧 scroll / zoom；编辑态画布背景 SHALL 为当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 token

#### Scenario: 绑定文字编辑不变形

- **WHEN** 用户双击椭圆 / 菱形容器中央进入绑定文字编辑（文字原本单行放得下）
- **THEN** 文字 SHALL 保持单行，容器 width / height SHALL 不变；矩形 / 已有多行文本 SHALL 行为不变；保存往返后场景字段 SHALL 保真

#### Scenario: 绑定文字垂直居中

- **WHEN** 用户双击椭圆 / 菱形容器中央进入绑定文字编辑
- **THEN** 文字中心 y SHALL ≈ 容器中心 y（偏移 ≤2px，与预览位置一致，不下移）；保存往返后位置 / 尺寸 SHALL 保持

#### Scenario: 保存按钮宽度稳定

- **WHEN** 用户在编辑态点击「保存」进入保存中状态
- **THEN** 保存按钮盒宽变化 SHALL ≤1px，SHALL NOT 向左拉长回弹；按钮宽度 SHALL 等于 1.8 加宽前原宽（不含 `min-width` 撑宽）；文案 SHALL 保持「保存」；保存中指示（spinner / disabled / aria-busy）SHALL 存在

#### Scenario: 保存项状态稳定

- **WHEN** 用户在编辑态点菜单「保存」进入保存中状态
- **THEN** 保存项 SHALL 禁用并显示「保存中…」；菜单项盒宽变化 SHALL ≤1px，SHALL NOT 因状态文案跳变或无指示

#### Scenario: 手动保存原子写

- **WHEN** 用户在编辑态按 ⌘S 或点菜单「保存」
- **THEN** 改动 SHALL 原子写回原文件（temp + rename）；保存成功后 SHALL 留在编辑态（编辑菜单仍在、dirty 清零、可继续编辑），后续保存使用更新后的 `base_sha256`

#### Scenario: 冲突拒收不覆盖

- **WHEN** 文件被外部程序改动后用户保存（磁盘 hash ≠ `base_sha256`）
- **THEN** 保存 SHALL 被拒收，磁盘字节 SHALL 保持不变，编辑态 SHALL 保持脏并给出可读冲突提示

#### Scenario: 保存保真 merge

- **WHEN** 原文件含 `source` / 未知顶层字段 / `appState` / `files` 时用户保存
- **THEN** 保存后原 `source` 与未知顶层键 SHALL 保留，`appState` / `files` / 元素 id SHALL 更新为编辑产物

#### Scenario: 脏状态关闭守卫

- **WHEN** 编辑态有未保存改动时用户关闭页签 / 离开
- **THEN** SHALL 弹出拦截提示，确认放弃后才关闭

#### Scenario: 超限整体失败

- **WHEN** 编辑源超过 32MB
- **THEN** 打开 / 进入编辑 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果

#### Scenario: 撤销重做快捷键

- **WHEN** 编辑态内按 Ctrl+Z / Cmd+Z（或 Shift+Z）
- **THEN** 撤销 / 重做 SHALL 由编辑器生效（画布元素回退 / 恢复），App 全局撤销 SHALL NOT 劫持焦点或作用于其他编辑器；macOS 下 md 编辑器 Cmd+Z / Cmd+Shift+Z 撤销 / 重做 SHALL 同样生效（Ctrl 变体保留）

### Requirement: excalidraw 多格式容器兼容

excalidraw SHALL 支持四种容器格式的只读查看与编辑：`.excalidraw`（原生 JSON）、`.excalidraw.md`（Obsidian：`## Drawing` 块的 `json` 或 `compressed-json`）、`.excalidraw.svg` 与 `.excalidraw.png`（内嵌 scene）。扩展名 `.md` 但内容为 Obsidian Excalidraw（frontmatter 含 `excalidraw-plugin:` 且含 `## Drawing` 块）的文件 SHALL 按 excalidraw md 容器打开（文件名保持 `.md`，不按 Markdown 渲染）；普通 `.md` SHALL 仍按 Markdown。`.excalidraw.md` 与裸 `.md` 白板保存 SHALL 保持原编码（`json` 或 `compressed-json`）与其余字节（frontmatter / 正文）不变；`excalidraw-plugin: locked` 或缺失 `## Drawing` 块 SHALL 给可读错误态。`.excalidraw.svg` / `.excalidraw.png` 保存 SHALL 重导出图片并内嵌可再编辑场景。扩展名识别 SHALL 覆盖四种复合扩展名；打开对话框 / 拖入 / 文件树 SHALL 同口径识别裸 `.md` 白板。

#### Scenario: `.excalidraw.md` 读写往返

- **WHEN** 用户打开并编辑 `.excalidraw.md`（`compressed-json` 或 `json` 编码）后保存
- **THEN** `## Drawing` 块 SHALL 按原编码回写，frontmatter 与正文其余字节 SHALL 逐字节不变，重开 SHALL 得到编辑后场景

#### Scenario: `.excalidraw.md` 锁定与缺块错误

- **WHEN** 用户打开 `excalidraw-plugin: locked` 或缺失 `## Drawing` 块的 `.excalidraw.md`
- **THEN** SHALL 显示可读错误态，SHALL NOT 静默按普通 Markdown 渲染

#### Scenario: SVG / PNG 内嵌 scene 往返

- **WHEN** 用户打开并编辑 `.excalidraw.svg` / `.excalidraw.png` 后保存
- **THEN** SHALL 生成新图片并内嵌可再编辑场景，重开 SHALL 得到编辑后场景

#### Scenario: 复合扩展名识别

- **WHEN** 打开 `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png`
- **THEN** 文件类型 SHALL 识别为 excalidraw 容器，SHALL NOT 误判为 Markdown / 图片

#### Scenario: 裸 `.md` 白板内容识别

- **WHEN** 用户打开扩展名 `.md` 且 frontmatter 含 `excalidraw-plugin:`、正文含 `## Drawing` 块的文件
- **THEN** SHALL 按白板页签打开（白板预览 + 「编辑」入口，文件名仍为 `.md`），SHALL NOT 按 Markdown 渲染出乱码文本；不含该 frontmatter 的普通 `.md` SHALL 仍按 Markdown 打开

### Requirement: excalidraw 导出

excalidraw 导出 SHALL 使用官方编辑器自带的菜单导出入口（SHALL NOT 在编辑态工具栏额外提供「导出 SVG」「导出 PNG」按钮）；**编辑态与只读预览态**官方菜单中「保存到...」项 SHALL 被隐藏（避免打开无可用项的空弹窗），「导出图片」（saveAsImage）SHALL 保持可用；导出产物 SHALL 带内嵌 scene（可再编辑），导出 SHALL NOT 修改原文件字节。

#### Scenario: 导出 SVG / PNG 不改原文件

- **WHEN** 用户从官方引擎菜单导出 SVG 或 PNG
- **THEN** SHALL 写出带内嵌 scene 的副本；原文件 sha256 SHALL 保持不变；导出的副本重开 SHALL 可再编辑；编辑态工具栏「导出 SVG」「导出 PNG」按钮数量 SHALL 为 0

#### Scenario: 预览态菜单无「保存到...」空弹窗

- **WHEN** 用户在只读预览态打开官方引擎菜单
- **THEN** 「保存到...」项数量 SHALL 为 0；「导出图片」项 SHALL 可用；与编辑态一致

### Requirement: Markdown 内嵌白板

Markdown 正文 SHALL 支持 `![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 与裸 `.md` 白板的内嵌只读白板预览（官方引擎只读视图 `viewModeEnabled`）；内嵌块（含 MD 编辑态 `.cm-embed-excalidraw` 与阅读 / 预览态 `.preview-embed-excalidraw`）的编辑入口 SHALL 位于该内嵌白板自身画布左上角官方主菜单第一项「编辑」（带编辑图标），SHALL NOT 在块内提供独立「编辑白板」按钮；点击 SHALL 经现有链路打开目标文件并进入编辑态。内嵌白板（编辑态与预览态）初始视图 SHALL 按容器宽度等比适配并居中（横向全部图形可见、不越界），容器 resize SHALL 重新适配，用户手动缩放后 SHALL NOT 被强制覆盖；预览态 SHALL 正常显示图形（不空白、不窄条）；点编辑入口打开的目标文件进入编辑后 SHALL 按内容适配居中。内嵌白板主题 / 背景 SHALL 跟随当前实际生效应用主题（亮 / 暗 / 暖），切换主题 SHALL 实时刷新。行内代码 span 内的图片 / 内嵌语法 SHALL NOT 被解析为内嵌块；无显式宽度的内嵌**白板**块 SHALL 默认全宽。`.excalidraw.svg` / `.excalidraw.png` SHALL 保持既有图片内嵌。目标缺失 / 损坏 / 无文件路径 / 非 Tauri 等不可编辑态 SHALL 不出现编辑项并显示可读回退，移除后 SHALL 无残留。相对路径引用 SHALL 解析到文档目录并显示白板，不出现读取失败提示。

#### Scenario: 内嵌只读白板与编辑入口

- **WHEN** 文档含 `![alt](x.excalidraw)` 或 `![alt](x.excalidraw.md)`（或裸 `.md` 白板）
- **THEN** 正文 SHALL 内嵌只读白板（官方只读视图，无编辑工具条），内嵌白板自身官方主菜单第一项 SHALL 出现带图标的「编辑」入口，块内独立「编辑白板」按钮数量 SHALL 为 0

#### Scenario: 行内代码图片语法不内嵌

- **WHEN** 文档行内代码 span 内含 `![alt](x.excalidraw)` 语法
- **THEN** 该语法 SHALL 渲染为代码文本（含原文），SHALL NOT 生成内嵌白板 widget，SHALL NOT 出现「无法读取白板」

#### Scenario: 无显式宽度内嵌白板全宽

- **WHEN** 文档含独占段的 `![白板](x.excalidraw)` 且未写 `{width=…}` 属性
- **THEN** 内嵌白板 SHALL 全宽显示（宽度等于正文宽度，无窄条），内嵌白板自身官方主菜单第一项 SHALL 出现带图标的「编辑」入口

#### Scenario: 内嵌缺失与残留

- **WHEN** 内嵌目标缺失 / 损坏 / 无文件路径 / 非 Tauri，或文档移除该引用
- **THEN** SHALL 显示可读回退；编辑项数量 SHALL 为 0；移除后内嵌节点 SHALL 无残留

#### Scenario: 编辑态内嵌按容器宽度适配

- **WHEN** 文档含内嵌白板且用户处于编辑态（CM6 widget 内嵌只读视图）
- **THEN** 内嵌白板初始视图 SHALL 按容器宽度等比适配并居中（横向全部图形可见、右边界不越界）；容器 resize 后 SHALL 重新适配；用户手动缩放后 SHALL NOT 被强制覆盖

#### Scenario: 预览态内嵌显示图形

- **WHEN** 文档含内嵌白板且用户处于预览态
- **THEN** 内嵌白板 SHALL 正常显示图形（canvas 可见且有内容，正常宽度非窄条，无空白，无「无法读取白板」）

#### Scenario: 编辑白板打开适配居中

- **WHEN** 用户在预览态内嵌白板点官方主菜单第一项「编辑」
- **THEN** 打开的目标文件 SHALL 进入编辑态且内容按内容适配居中（与直接打开该文件进入编辑一致），SHALL NOT 停在左上角小图

#### Scenario: 内嵌白板主题跟随

- **WHEN** 应用主题为亮 / 暖 / 暗任一时查看内嵌白板（编辑态或预览态）
- **THEN** 内嵌白板主题 / 背景 SHALL 跟随当前实际生效应用主题（亮 / 暗 / 暖），SHALL NOT 在亮 / 暖下显示暗色；切换主题后 SHALL 实时刷新

### Requirement: excalidraw 编辑态安全与离线边界

excalidraw 打开与编辑全程 SHALL NOT 发起远程请求、SHALL NOT 触发 CSP 违规（CSP 保持无 `unsafe-eval`）；场景内远程资源（远程图片 / embeddable 远程库 / 外链）SHALL 被拒绝或剥离，场景内脚本 / AI / OCR SHALL NOT 执行；外部导航 SHALL 需显式确认；SHALL NOT 从文件内容构造 `eval` / `new Function`。

#### Scenario: 零远程与零违规

- **WHEN** 用户打开并编辑 excalidraw（含四格式）
- **THEN** 远程请求数 SHALL 为 0，CSP 违规数 SHALL 为 0

#### Scenario: 场景内远程资源拒止

- **WHEN** 场景含远程图片 / embeddable / 外链元素
- **THEN** 远程资源 SHALL 被拒绝或剥离并聚合告警，SHALL NOT 发起远程请求

#### Scenario: 场景内脚本不执行

- **WHEN** 场景含脚本 / AI / OCR 标记
- **THEN** SHALL NOT 执行，SHALL NOT 从文件内容构造 `eval` / `new Function`

### Requirement: excalidraw 编辑器语言与主题

excalidraw 编辑器界面语言 SHALL 由语言设置函数决定、默认中文（`zh-CN`），语言资源 SHALL 从本地包加载（零远程请求）；zh-CN 语言包 SHALL 补齐全部缺失键（含字体选择器 tooltip「显示字体选择器」等），界面 SHALL NOT 残留英文文案；后续语言切换 SHALL 仅改语言设置，无需改引擎调用。白板背景（预览与编辑）SHALL 跟随应用当前主题的背景色（亮 / 暗 / 暖等各主题背景 token），SHALL NOT 采用场景自带 `viewBackgroundColor`；暖色主题下官方工具条 / 岛屿按钮等 UI SHALL 跟随应用暖色 surface token。

#### Scenario: 默认中文界面

- **WHEN** 用户进入 excalidraw 编辑态（默认语言设置）
- **THEN** 官方引擎界面文案 SHALL 显示中文；语言设置函数缺省返回 `zh-CN`

#### Scenario: 多语言预留

- **WHEN** 语言设置切换为其他受支持语言（如 `en`）
- **THEN** 引擎界面 SHALL 使用该语言（本 change 仅预留读取入口，默认 `zh-CN`）；语言包加载 SHALL NOT 发起远程请求

#### Scenario: 背景跟随应用主题色

- **WHEN** 应用主题为亮色 / 暗色 / 暖色任一时打开 excalidraw（场景自带 `viewBackgroundColor` 为其他颜色）
- **THEN** 白板背景 SHALL 显示当前应用主题的背景色（如暖色纸面 `#f2e9da`），SHALL NOT 显示场景自定义底色

### Requirement: excalidraw 分屏缩放隔离

多个窗格同时打开 excalidraw 时，缩放状态 SHALL 按窗格 / 页签独立：触控板捏合手势 SHALL 仅作用于发生捏合的窗格，SHALL NOT 联动其他窗格；`preview-scale` 缩放事件 SHALL 仅由当前活动 / 焦点查看器消费；滚轮缩放行为保持。

#### Scenario: 左右窗格捏合缩放互不影响

- **WHEN** 左右窗格各打开一个 excalidraw，用户在左窗格捏合缩放
- **THEN** 仅左窗格缩放变化，右窗格缩放保持原值；反之亦然

#### Scenario: 滚轮缩放独立

- **WHEN** 用户在任一窗格用滚轮缩放
- **THEN** 仅该窗格缩放变化，另一窗格不变；各窗格缩放记忆按页签独立

### Requirement: excalidraw 编辑菜单与素材库

excalidraw 编辑态官方菜单 SHALL NOT 出现打开后无可用项的「保存到...」空弹窗（官方 `saveAsImage` 导出图片保持可用）；素材库侧栏「浏览素材库」SHALL 经应用内浏览器页签打开官方素材库 https 链接（限官方素材库域名），SHALL NOT 无响应；素材库页「Add to Excalidraw」/ `#addLibrary=` 深链 SHALL 被拦截并导入当前编辑器（SHALL NOT 在浏览器页签加载本应用页面）；「浏览素材库」右侧「...」菜单的打开 / 导入 SHALL 弹出系统本地文件选择窗口并导入所选 `.excalidrawlib`；编辑会话（dirty / 编辑器状态）SHALL 跨应用内浏览器页签切换保持。

#### Scenario: 菜单无「保存到...」空弹窗

- **WHEN** 用户在编辑态打开官方引擎菜单
- **THEN** 「保存到...」项数量 SHALL 为 0；「导出图片」项 SHALL 可用；应用自身保存按钮 / ⌘S SHALL 不变

#### Scenario: 浏览素材库应用内浏览器打开

- **WHEN** 用户点击素材库侧栏「浏览素材库」
- **THEN** SHALL 应用内新建 / 切换浏览器页签打开官方素材库 https 链接（`plus.excalidraw.com` / `excalidraw.com`），SHALL NOT 无响应；非 https / 非官方域名链接 SHALL 被拒绝

#### Scenario: 编辑会话跨页签保持

- **WHEN** 用户在编辑态点「浏览素材库」打开应用内浏览器页签后切回白板页签
- **THEN** 白板 SHALL 仍处于编辑态（编辑工具条在，非预览只读）；dirty / 编辑器状态 SHALL 不丢

#### Scenario: addLibrary 深链拦截导入

- **WHEN** 素材库页「Add to Excalidraw」/ `#addLibrary=` 深链在应用内浏览器触发
- **THEN** 该导航 SHALL 被拦截，素材库条目 SHALL 经官方库导入通路安装进当前 Excalidraw 编辑器；SHALL NOT 在浏览器页签加载本应用页面

#### Scenario: 「...」菜单本地文件选择导入

- **WHEN** 用户点「浏览素材库」右侧「...」菜单的打开 / 导入
- **THEN** SHALL 弹出系统本地文件选择窗口；选择 `.excalidrawlib` 后 SHALL 导入到当前编辑器（库条目数 +≥1）；SHALL NOT 出现「错误 / 无法加载素材库」

### Requirement: excalidraw 首次进入编辑

从只读预览首次进入 excalidraw 编辑态 SHALL 提供可感知的加载反馈，并在阈值内进入可编辑就绪态（无需二次点击）；加载失败 / 超时时 SHALL 给出可读错误。进入编辑的主题初始化 SHALL NOT 因主题解析时序导致重复挂载。

#### Scenario: 首次进入编辑加载与就绪

- **WHEN** 用户首次打开真实 excalidraw 场景并从预览点击「编辑」
- **THEN** 可感知加载反馈 SHALL 出现，画布 SHALL 在阈值内进入 ready 编辑态（host `data-status=ready`），无需二次点击；失败 / 超时 SHALL 给出可读错误

### Requirement: excalidraw 字体与本地字体

excalidraw 编辑态字体选择器 SHALL 把中文名 / 本地化名字体排在英文字族之前；SHALL 列出并可选本机已安装的本地字体，选中后画布中文本 SHALL 按所选字族真实渲染（预览与编辑）且保存往返回显；官方「手绘」字体 SHALL 离线打包并真实渲染中文手写字形（零远程），SHALL NOT 出现独立「小赖字体 / Xiaolai」选择器项；字体分类按钮（手绘 / 正常 / 代码）提示 SHALL 为中文（无英文残留）；字体加载 SHALL 离线可用（零远程请求）。

#### Scenario: 系统本地字体可选

- **WHEN** 用户在编辑态字体选择器查看本地字体并选择本机已安装字族
- **THEN** SHALL 列出本机字体（本地字体分组）；选中后文本 SHALL 按所选字族渲染；离线可用

#### Scenario: 字体选择器中文名优先排序

- **WHEN** 用户在编辑态打开字体选择器
- **THEN** 中文名 / 本地化名字体（小赖 / 本地中文字体如苹方-简、宋体-简）条目 SHALL 排在英文字体（Excalifont / Nunito / Cascadia 等）之前

#### Scenario: 本地中文字体真实渲染并回显

- **WHEN** 用户在字体选择器选择本机已安装中文字族
- **THEN** 画布中文本 computed / canvas `font-family` SHALL 包含对应中文字族名（非回退字体）；保存重开 SHALL 回显同一字族；远程字体请求 SHALL 为 0

#### Scenario: 手绘字体生效

- **WHEN** 用户选文字并点「手绘」按钮
- **THEN** 中文字形 SHALL 由系统无衬线切为手绘（Xiaolai / 小赖）笔迹；本地字体资源 SHALL 加载成功（远程请求 = 0）；与正常 / 代码字体渲染不同

#### Scenario: 小赖字体可选并渲染

- **WHEN** 用户打开字体选择器
- **THEN** 独立「小赖字体 / Xiaolai」选择器项数量 SHALL 为 0（合并进官方「手绘」字体，不再出现独立重复项）；官方「手绘」字体本身 SHALL 可选并正确渲染中文手写字形（无缺字方块 / 加载失败，零远程请求）

#### Scenario: 字体分类按钮中文提示

- **WHEN** 用户查看文字属性面板的字体分类按钮（手绘 / 正常 / 代码）
- **THEN** 按钮提示 / 标签 SHALL 为中文；英文残留（Hand-drawn / Normal / Code）SHALL 为 0；按钮数量 SHALL 不变

### Requirement: excalidraw 白板缩放

excalidraw 白板只读预览 SHALL NOT 显示应用自研的重复缩放按钮，保留白板左下角官方缩放控件；编辑入口 SHALL 位于画布左上角官方主菜单第一项（带图标），SHALL NOT 在画布外顶部提供独立「编辑」按钮；所有白板视图（页签预览、编辑态、MD 内嵌、预览内嵌）SHALL NOT 显示右下角官方帮助按钮（`.help-icon`），SHALL NOT 保留占位 / 残留空白 / 改变画布布局；官方菜单其他项、帮助弹窗能力与快捷键 SHALL 保持不变。⌘+ / ⌘- / ⌘0 SHALL 缩放白板（预览与编辑态），SHALL NOT 落到全局字号；分屏只作用于聚焦窗格。

#### Scenario: 自研缩放按钮去除

- **WHEN** 用户打开 excalidraw 白板只读预览
- **THEN** 应用工具条 SHALL NOT 出现缩放按钮（− % +）；官方主菜单第一项「编辑」入口 SHALL 存在；白板左下角官方缩放控件 SHALL 可用；右下角 `.help-icon` 数量 SHALL 为 0

#### Scenario: 快捷键缩放白板

- **WHEN** 用户在白板预览或编辑态按 ⌘+ / ⌘- / ⌘0
- **THEN** 白板缩放 SHALL 变化（预览 / 编辑态均生效）；全局字号 SHALL NOT 改变；分屏仅聚焦窗格变化

#### Scenario: 帮助按钮隐藏

- **WHEN** 用户打开任一类白板视图（页签预览 / 编辑态 / MD 内嵌 / 预览内嵌）
- **THEN** 右下角 `.help-icon` 帮助按钮数量 SHALL 为 0（或 computed `display` = `none`）；官方菜单「帮助」项与快捷键 `?` 仍能打开帮助弹窗

### Requirement: pptx 查看器页面宽度自适应

pptx 查看器 SHALL 仅在其作用域内去除 `.viewer-scope` 的 1200px 居中列宽上限（对齐 drawio 全幅先例），以 960px 为 100% 基准显示宽；窗格可用宽 <960px 时幻灯片画布 SHALL 自动等比缩到可用宽且不产生横向滚动，≥960px 时 SHALL 保持 960px 居中；既有缩放（0.5–3 zoom、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合、会话级 zoom 记忆）SHALL 保留，100% 基准为 960px。改动 SHALL NOT 影响其他 viewer 与 Markdown 列宽，SHALL NOT 改变 pptx 只读 / 零执行 / 受控节点边界，SHALL NOT 修改原文件字节。

#### Scenario: 宽窗格全幅与 960px 基准

- **WHEN** 用户在宽窗格（可用宽 ≥1200px）打开 pptx
- **THEN** pptx 的 `.viewer-scope` SHALL 无 1200px 居中上限（内容盒铺满窗格）；幻灯片画布 100% 显示宽 SHALL = 960px 且水平居中（左右留白相等）；画布高 SHALL 按页比例

#### Scenario: 窄窗格自动等比缩小

- **WHEN** 用户把窗格可用宽缩到 <960px
- **THEN** 幻灯片画布宽 SHALL = 可用宽（误差 ≤1px）；SHALL NOT 产生横向滚动（scrollWidth ≤ clientWidth）；窗格恢复到 ≥960px 时画布 SHALL 回到 960px

#### Scenario: 既有缩放与 100% 基准

- **WHEN** 用户使用 ⌘+ / ⌘- / ⌘0 / Ctrl+滚轮 / 捏合缩放
- **THEN** 缩放交互 SHALL 保留；⌘0 回到 100% 时画布宽 SHALL = 960px；⌘+ 放大后画布宽 SHALL = 960×zoom（可超过窗格并产生滚动）；切页 / 卸载 SHALL 无残留监听

### Requirement: pptx 幻灯片浏览视图与多选

pptx 查看器 SHALL 提供工具条「幻灯片浏览」开关（按钮文案随状态互换：普通态「幻灯片浏览」、浏览态「阅读视图」，`aria-pressed` 保留），进入后主区域显示页网格（每项为缩略图 + 上方页码；解析到 `p14:sectionLst` 分区时按分区标题分组，无分区 / 解析失败时平铺）。页网格 SHALL 支持缩放：工具条 +/- 按钮、⌘+/⌘-/⌘0、Ctrl/⌘+滚轮、捏合在浏览态作用于页网格（缩略图与列宽等比缩放，页码字号不缩放），浏览态与阅读态各自记忆缩放（0.5–3、会话级），互相切换 SHALL NOT 覆写对方记忆，⌘0 复位当前视图 100%。浏览态按 Esc SHALL 退回阅读视图（演示全屏 / 阻断浮层打开时浮层优先）且 SHALL NOT 清除选中集。选中支持单击单选（无修饰键单击 = 替换选中集为该页并切当前页）、Ctrl/⌘ 跳选、Shift 连选、空白拖拽矩形圈选、点击分组标题选中该分组全部页（并入当前选中集，SHALL NOT 清空其他已选页，忽略修饰键）；选中页 SHALL 仅以一条 `--app-accent` 边框线（outline）标示，当前页 SHALL 以页码高亮 / 底色标记且被选中时 SHALL NOT 再叠加第二条边框。左侧缩略图栏 SHALL 支持同款多选并与幻灯片浏览共享选中集；Ctrl/Shift 选择 SHALL NOT 切页、SHALL NOT 滚动；无修饰键单击其他页后前一页 SHALL NOT 残留选中边框。双击页 SHALL 回到阅读视图并定位该页。改动 SHALL NOT 改变 pptx 只读 / 零执行边界，SHALL NOT 修改原文件字节。

#### Scenario: 幻灯片浏览页网格与分区

- **WHEN** 用户点击工具条「幻灯片浏览」
- **THEN** 页网格 SHALL 出现，页项数 SHALL 严格等于幻灯片总页数，每项含页码；有分区时分区标题文本与数量 SHALL 匹配（按 `p14:sectionLst`）；无分区时分组标题数 SHALL = 0；退出后页网格节点数 SHALL = 0、无残留

#### Scenario: 浏览态缩放与独立记忆

- **WHEN** 用户进入幻灯片浏览后点击工具条 + 按钮（或 ⌘+/⌘-/⌘0、Ctrl+滚轮）
- **THEN** 页网格缩略图与列宽 SHALL 随比例等比缩放（列宽 ≈ 基准 × zoom，页码字号不缩放）；放大后网格 SHALL 按窗格宽自动换行；⌘0 SHALL 复位到 100%（列宽 = 基准）；退出浏览切到阅读态再回到浏览态，浏览态缩放 SHALL 保留且阅读态缩放 SHALL 不被浏览态操作改变

#### Scenario: Esc 退出与开关文案互换

- **WHEN** 用户在浏览态按 Esc，或观察工具条开关按钮文案
- **THEN** Esc SHALL 退回阅读视图（页网格节点数 = 0）且选中数 SHALL 保留；普通态按钮文案 SHALL 为「幻灯片浏览」、浏览态 SHALL 为「阅读视图」，点击 SHALL 互切；演示全屏打开时 Esc SHALL 优先退出演示

#### Scenario: 分组标题字号与整组选择

- **WHEN** 用户观察含分区 PPTX 的分组标题字号，并点击某分组标题
- **THEN** 分组标题字号 SHALL 为设计系统台账所记小一档数值（`ledger:pptx 幻灯片浏览分组标题字号与整组选择`）；点击后该分组全部页 SHALL 进入选中集（已选的其他页 SHALL 保留、计数叠加）、重复点击 SHALL NOT 取消、修饰键 SHALL 被忽略；无分区平铺态 SHALL 无此交互

#### Scenario: 单边框选中语义与单击替换

- **WHEN** 用户单击第 2 页（选中 + 当前页），再无修饰键单击第 3 页
- **THEN** 第 2 页选中时 SHALL 仅显示一条 accent 边框（outline 色 = `--app-accent`，且 border-color 不再叠加 accent）；第 3 页单击后 SHALL 成为唯一选中页（outline = accent）并切为当前页，第 2 页 outline SHALL NOT 为 accent（无残留）；当前页未选中时 SHALL 以页码高亮/底色标记且无 accent 边框

#### Scenario: 多选四态与选中边框

- **WHEN** 用户在页网格中单击第 2 页，再 Ctrl 点第 4 页，再 Shift 点第 6 页，再在空白处拖拽矩形覆盖第 3–5 页
- **THEN** 选中数 SHALL 依次为 1 / 2 / 5（2–6 页）/ 3（3–5 页）；选中项边框线计算样式 SHALL 含 accent（outline 色 = `--app-accent`）；点击空白清除后选中数 SHALL = 0 且无 outline 残留

#### Scenario: 缩略图多选与共享选中集

- **WHEN** 用户在左侧缩略图栏单击第 2 页，再 Ctrl 点第 4 页、Shift 点第 6 页
- **THEN** 选中数 SHALL = 5；当前页 SHALL 仍为第 2 页（不滚动）；切到幻灯片浏览 SHALL 仍见同 5 页选中；选中缩略图边框线计算样式 SHALL 含 `--app-accent`；无修饰键单击其他缩略图后前一页 SHALL NOT 残留选中边框

#### Scenario: 双击页返回阅读视图

- **WHEN** 用户双击页网格第 3 页
- **THEN** SHALL 回到阅读视图且当前页 = 第 3 页；页网格节点数 SHALL = 0；选中残留数 SHALL = 0

### Requirement: pptx 多选复制页内容

pptx 查看器 SHALL 在选中页后支持把所选页全部可读内容（标题 / 正文 / 形状文本 / 表格单元格 / 图表标题与分类系列 / SmartArt 节点文本）按页内顺序、多页按页序写入系统剪贴板；多页时每页前 SHALL 加「第 N 页」分隔（N 为 1-based），单页不写页头。未选中任何页时 SHALL NOT 拦截原生 ⌘C / Ctrl+C；所选页无可复制文本时 SHALL NOT 写剪贴板并 SHALL 给出可读提示。复制 SHALL NOT 修改原文件字节。发送到 AI 窗口 SHALL NOT 在本要求范围内（后续考虑，仅预留扩展点）。

#### Scenario: 复制选中页全部内容

- **WHEN** 用户选中第 2、4 页后按 ⌘C（或点工具条「复制」按钮）
- **THEN** 剪贴板文本 SHALL 含第 2 页与第 4 页的标题 / 正文 / 形状 / 表格 / 图表文字；SHALL NOT 含未选第 1、3 页文本；页序 SHALL 为第 2 页在前、第 4 页在后（「第 2 页」「第 4 页」分隔）；pptx 文件字节 SHALL 不变

#### Scenario: 未选中不劫持与无文本提示

- **WHEN** 用户未选中任何页时按 ⌘C，或选中纯图片无文本页后点复制
- **THEN** 未选中时剪贴板 SHALL 不被写入、原生复制 SHALL 不被拦截；无文本时剪贴板 SHALL 不被写入且 SHALL 出现可读提示（`role="alert"`）；清空选择后提示 SHALL 清除、选中数 SHALL = 0

### Requirement: drawio 编辑会话与保存

drawio SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 动态加载官方编辑器（独立 chunk，默认读路径不加载），进入页签级编辑态；编辑态 SHALL 只手动保存（⌘S / 按钮），SHALL NOT 自动保存。编辑变更 SHALL 经 200ms 防抖回传宿主 buffer；保存前 SHALL 经 `flush` 同步编辑产物到宿主。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`：磁盘 hash ≠ base 时 SHALL 拒收不覆盖并给出可读冲突提示，编辑仍保持脏状态。保存产物 SHALL 为 editor 序列化的 mxfile XML，多页（含压缩 diagram）SHALL 保持，自定义 `mxfile` 属性 SHALL 保留。编辑态有未保存改动时关闭 / 离开页签 SHALL 被拦截。安全上限 SHALL 为：单文件 16MB、压缩数据 8MB、最多 100 页 / 100,000 个 XML 元素（详见下方场景）。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 动态加载编辑引擎并进入可编辑画布；默认读路径 SHALL NOT 加载编辑引擎 chunk；界面 SHALL 跟随应用亮 / 暗主题

#### Scenario: 形状与连线编辑

- **WHEN** 用户在编辑态拖放形状 / 连线 / 输入文本
- **THEN** 画布 SHALL 呈现编辑结果，撤销 / 重做 SHALL 可用，多页 SHALL 可切换与保持

#### Scenario: 手动保存原子写

- **WHEN** 用户在编辑态按 ⌘S 或点「保存」
- **THEN** 改动 SHALL 原子写回原文件（temp + rename），只读预览 SHALL 刷新为最新内容

#### Scenario: 冲突拒收不覆盖

- **WHEN** 文件被外部程序改动后用户保存（磁盘 hash ≠ `base_sha256`）
- **THEN** 保存 SHALL 被拒收，磁盘字节 SHALL 保持不变，编辑态 SHALL 保持脏并给出可读冲突提示

#### Scenario: 保存保真与多页保持

- **WHEN** 原文件含多页（含压缩 diagram）与自定义 `mxfile` 属性时用户保存
- **THEN** 保存后页清单 SHALL 完整（不丢页），自定义 `mxfile` 属性 SHALL 保留，编辑产物 SHALL 为合法 mxfile XML

#### Scenario: 脏状态关闭守卫

- **WHEN** 编辑态有未保存改动时用户关闭页签 / 离开
- **THEN** SHALL 弹出拦截提示，确认放弃后才关闭

#### Scenario: 超限整体失败

- **WHEN** 编辑源超过 16MB / 压缩数据超过 8MB / 超过 100 页 / 超过 100,000 个 XML 元素
- **THEN** 打开 / 进入编辑 / 保存 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果

#### Scenario: 无效文件错误态

- **WHEN** 用户打开一个缺 `<mxGraphModel>` / `<mxfile>` 或 XML 畸形的 `.drawio` 并进入编辑
- **THEN** SHALL 显示可读错误并保留源文，SHALL NOT 用空图覆盖源文件

#### Scenario: 零远程请求

- **WHEN** 用户在断网环境下进入编辑态并编辑 / 保存
- **THEN** 远程请求数 SHALL 为 0，CSP 违规数 SHALL 为 0

### Requirement: Visio 格式打开与导入

应用 SHALL 支持打开 `.vsdx`（Visio OOXML）文件：`.vsdx` SHALL 登记为受支持文档（打开对话框「文档」filter、拖入校验、最近扫描与检索），打开后 SHALL 路由至 drawio 编辑器表面，由官方 editor 客户端导入模块在内存中转换并渲染；原始 `.vsdx` 字节 SHALL NOT 被回写，保存 / 另存为 SHALL 产出 `.drawio`。老式 `.vsd`（二进制 Visio）SHALL NOT 登记为受支持文档，打开时 SHALL 显示可读提示（离线不支持老式二进制转换）。`.vsdx` 离线导入可行性 SHALL 以 spike 先验；不可用时 SHALL 降级为可读提示并引导另存为 `.drawio`，SHALL NOT 阻塞 drawio 编辑主线。

#### Scenario: 打开 .vsdx 进入编辑表面

- **WHEN** 用户通过 ⌘O 选中一个 `.vsdx` 或把 `.vsdx` 拖入窗口
- **THEN** 页面 SHALL 出现该 Visio 图经官方导入模块转换后的可编辑画布，原始 `.vsdx` 文件字节 SHALL 保持不变

#### Scenario: .vsdx 保存产出 .drawio

- **WHEN** 用户打开 `.vsdx` 后编辑并保存 / 另存为
- **THEN** 产出文件 SHALL 为 `.drawio`（mxfile XML），原 `.vsdx` SHALL NOT 被改写为 Visio 格式

#### Scenario: .vsd 可读提示

- **WHEN** 用户打开一个 `.vsd` 文件
- **THEN** 页面 SHALL 显示可读提示（离线不支持老式二进制 Visio 转换），SHALL NOT 静默按普通文档读取

#### Scenario: .vsdx 进入最近与检索

- **WHEN** 工作区存在 `.vsdx` 文件且执行最近扫描或检索
- **THEN** 该文件 SHALL 出现在结果中

### Requirement: 新建 Excalidraw / Drawio 文件命令

命令面板 SHALL 提供「新建 Excalidraw 白板」与「新建 Drawio 图」命令，窗格菜单 SHALL 提供对应入口。新建 SHALL 开一个无标题页签（`fileKind` 分别为 excalidraw / drawio，初始内容为种子最小内容——excalidraw 为最小场景 JSON、drawio 为最小 mxfile XML），直接进编辑态可编辑；首次保存 SHALL 走另存为落盘对应扩展名（`.excalidraw` / `.drawio`）。入口 SHALL NOT 占用快捷键。

#### Scenario: 新建 Excalidraw 白板

- **WHEN** 用户在命令面板点「新建 Excalidraw 白板」或在窗格菜单点对应项
- **THEN** SHALL 出现一个无标题 Excalidraw 页签并直接进入可编辑画布；首次 ⌘S SHALL 走另存为落盘 `.excalidraw`

#### Scenario: 新建 Drawio 图

- **WHEN** 用户在命令面板点「新建 Drawio 图」或在窗格菜单点对应项
- **THEN** SHALL 出现一个无标题 Drawio 页签并直接进入可编辑画布；首次 ⌘S SHALL 走另存为落盘 `.drawio`

#### Scenario: 不占快捷键

- **WHEN** 用户使用新建图表文件命令
- **THEN** 该命令 SHALL NOT 绑定全局快捷键，既有 ⌘N（新建 Markdown）行为 SHALL 保持不变

### Requirement: 用户图形库（AI 可增删）

用户 SHALL 可通过 AI 工具与设置页维护用户级图形库：`<app_config>/user/shape-library.json` 保存自定义 SVG 图形与隐藏的内置品牌 id；内置品牌 SHALL 只隐藏/恢复、不物理删除；drawio 的「网页徽标」「网页图标」palette SHALL 合并内置与用户图形并过滤隐藏项；SVG SHALL 经白名单与体积上限校验；每次写入 SHALL 先快照、支持恢复默认与恢复快照。内置品牌库 SHALL 保持 226 个品牌（含中国热门品牌与 AI 工具），图标/徽标 SHALL 只使用 CC0/MIT 等明确可商用来源，Orca 图标 SHALL 正常显示非空；品牌显示顺序本 change SHALL NOT 调整（排序调整暂停）。

#### Scenario: AI 添加自定义图形并在 drawio 中显示

- **WHEN** AI 调用 `shape_library_add` 添加合法 SVG（id/label/palettes），随后打开或已打开 drawio 编辑器
- **THEN** `user/shape-library.json` 保存该图形；drawio 对应 palette 出现该图形，显示名与 id 可用于搜索，SVG 以 data URL 正常渲染；已打开的编辑器热刷新且文档内容不丢失

#### Scenario: 删除用户图形 / 隐藏内置品牌 / 恢复

- **WHEN** AI 调用 `shape_library_remove` 删除自定义 id，或传入内置品牌 id；随后调用 `shape_library_restore`
- **THEN** 自定义项从用户清单与 palette 消失；内置品牌仅加入/移出 `hiddenBuiltins`，打包资产不变；`shape_library_restore` 无 id 恢复默认（清空自定义与隐藏），带 id 恢复该内置，带 snapshot 恢复指定快照

#### Scenario: SVG 安全校验与大小限制

- **WHEN** 添加含 `<script>`、`on*` 事件、外链 `href`、`foreignObject`、超过 48KB、非法 id/label/palettes 或超过 200 项的输入
- **THEN** 工具返回结构化校验错误，`user/shape-library.json` 字节不变，不写入快照

#### Scenario: 设置页图形库入口

- **WHEN** 用户打开设置「图形库」
- **THEN** SHALL 可查看自定义图形（预览/名称/id/显示位置/删除）、选择本地 SVG 添加、搜索并隐藏/恢复内置品牌、恢复默认；操作后状态即时刷新并通知已打开 drawio 编辑器热更新

#### Scenario: 内置品牌补充与版权来源

- **WHEN** 用户展开网页徽标/网页图标或查看内置品牌清单
- **THEN** 两套品牌库 SHALL 含 226 个品牌（含携程、搜狗、月之暗面、大疆、OPPO、vivo、联想、荣耀、米哈游、Dify、扣子等新 20 项）；Orca 图标 SHALL 为非空鲸鱼图形；图标来源 SHALL 限于 CC0/MIT 等明确可商用来源；排序 SHALL 保持现状（排序调整暂停）

### Requirement: drawio 左侧图形栏分类导航与搜索

drawio 左侧图形栏 SHALL 提供磁贴总览常驻的多分类瀑布展开视图、吸顶搜索与快捷操作、按钮深浅色自适应，并清理旧版/停用分类与重复品牌。默认显示当前可见分类的 2 列磁贴，无用户已保存排序时便笺本 SHALL 排第一；点击磁贴 SHALL 切换该分类在磁贴下方以瀑布样式展开/收起，并 SHALL 支持同时展开多个分类；磁贴 SHALL 支持拖拽排序并同步瀑布顺序与 drawio 原生分类顺序持久化；搜索框 SHALL 在滚动时保持吸顶可见并展示搜索结果；搜索框右侧 SHALL 提供折叠/展开状态切换（上下三角箭头）与更多图形共两个小尺寸默认灰色图标按钮，折叠/展开状态切换 SHALL 在磁贴总览即可生效；搜索/清除图标 SHALL 位于输入框右侧且点击清除可清空搜索并恢复先前视图；底部更多图形按钮 SHALL 不显示；主按钮文字 SHALL 在浅/深主题下保持足够对比度；品牌库 SHALL 拆分为网页徽标与网页图标两套互补且不重复的集合，并包含 WorkBuddy 等当前热门工具；旧版/停用分类与图形 SHALL NOT 显示。

#### Scenario: 分类磁贴与展开

- **WHEN** 用户打开 drawio 编辑器侧栏（无已保存排序）
- **THEN** 默认 SHALL 显示 2 列分类磁贴，便笺本 SHALL 排在第一位；点击磁贴 SHALL 保留磁贴并在其下方以瀑布样式展开该分类，再次点击 SHALL 收起；多个分类 SHALL 可同时展开并独立收起；磁贴 SHALL 支持拖拽重排并同步瀑布顺序与保存顺序

#### Scenario: 吸顶搜索与三图标

- **WHEN** 用户滚动侧栏、输入搜索词点击搜索框清除或切换折叠展开
- **THEN** 搜索框 SHALL 始终吸顶可见；输入时 SHALL 显示搜索结果并隐藏磁贴与分类内容，清空或点击清除图标 SHALL 恢复磁贴与之前已展开的分类；搜索框右侧 SHALL 有 22px 点击区/14px 图形、默认灰色的一个折叠/展开状态切换图标（有分类展开时显示向上三角并执行折叠所有，全部收起时显示向下三角并执行展开所有）与更多图形图标；搜索/清除图标 SHALL 位于输入框右侧原位置并可点击；更多图形 SHALL 打开弹窗；底部更多图形按钮 SHALL NOT 存在

#### Scenario: 主按钮深浅色对比

- **WHEN** 应用处于浅色或深色主题
- **THEN** 更多结果/更多图形等主按钮文字颜色 SHALL 取主题 on-accent 颜色，与按钮背景对比度足够（不出现深蓝字紫底）

#### Scenario: 品牌库去重与热门补充

- **WHEN** 用户展开网页徽标或网页图标
- **THEN** 两个库 SHALL 互补不重叠（同一内置品牌只出现于一个库）；Windows 重复项已移除；WorkBuddy、CodeBuddy、Replit、v0、NotebookLM、Framer、Arc、Zen Browser、Vivaldi、GitHub Actions、Jupyter、Kaggle 等 SHALL 可检索显示；品牌总数 237；来源仅 CC0 或自绘原创

#### Scenario: 标识分类中文与旧版清理

- **WHEN** 用户查看标识分类或更多图形窗口
- **THEN** 标识分类标题 SHALL 全部中文（如 标识 / 自然、标识 / 科学）；标题或 id 含旧版/已停用/legacy/deprecated/obsolete 的分类及同标记图形 SHALL NOT 显示

### Requirement: drawio 格式面板与形状选择浮层

drawio 编辑态的右侧格式面板 SHALL 保持原生紧凑布局，不受左侧图形栏滚动容器样式影响；形状选择浮层 SHALL 在鼠标离开后关闭，同一时刻最多一个浮层，且悬停预览缩略图 SHALL 按浮层展开方向显示在浮层外侧。

#### Scenario: 右侧格式面板布局

- **WHEN** 用户在 drawio 编辑态打开右侧格式面板
- **THEN** 格式面板标题区 SHALL 保持 34px 高度且样式/文本/排列列 SHALL 紧凑排布，左侧栏的整高滚动规则 SHALL NOT 作用于 `.geFormatContainer`

#### Scenario: 形状选择浮层离开收起

- **WHEN** 用户打开形状选择浮层并移动鼠标离开浮层
- **THEN** 浮层 SHALL 关闭且 `ui.shapePicker` 清空，悬停预览 SHALL 同时隐藏，再次触发时页面 SHALL 最多存在 1 个 `.geShapePicker`

#### Scenario: 悬停预览按展开方向定位

- **WHEN** 鼠标悬停在形状选择浮层内的图形缩略图上
- **THEN** 浮层向东（右）展开时预览 SHALL 位于浮层右侧，向西（左）展开时预览 SHALL 位于浮层左侧；纵向或未指定方向时 SHALL 按可用空间选择左侧或右侧，预览 SHALL 不与浮层重叠且保持在视口内

