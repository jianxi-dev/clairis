## MODIFIED Requirements

### Requirement: drawio 编辑会话与保存

drawio SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 动态加载官方编辑器（独立 chunk，默认读路径不加载），进入页签级编辑态；编辑态界面 SHALL 默认中文（官方中文语言包，侧栏分类与形状库名随之中文），SHALL 跟随应用亮 / 暗主题；编辑画布 SHALL 全幅显示（不受正文阅读栏宽度限制）且默认 SHALL NOT 显示纸张页面边界；drawio 顶栏 SHALL NOT 显示未同步的文件名。编辑态 SHALL 只手动保存（⌘S / drawio 自身保存动作），SHALL NOT 自动保存；SHALL NOT 渲染宿主编辑按钮区（状态提示 / 保存 / 退出编辑）；「退出编辑」SHALL 位于 drawio 顶栏右上（Share 位置，Share SHALL 不显示）。编辑变更 SHALL 经 200ms 防抖回传宿主 buffer；保存前 SHALL 经 `flush` 同步编辑产物到宿主。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`：磁盘 hash ≠ base 时 SHALL 拒收不覆盖并给出可读冲突提示，编辑仍保持脏状态。保存产物 SHALL 为 editor 序列化的 mxfile XML，多页（含压缩 diagram）SHALL 保持，自定义 `mxfile` 属性 SHALL 保留。编辑态有未保存改动时关闭 / 离开页签 SHALL 被拦截。编辑态 SHALL 在切到其它页签再切回后保持内容（不空白），打开编辑另一个 drawio 文件 SHALL 正常。drawio 的本地存储（设置 / 便笺本 Scratchpad / 更多图例库）SHALL 跨应用重启保留，便笺本 SHALL 默认加载且在重启后恢复；便笺本在无选区时点击添加 SHALL 给非阻塞提示而非模态错误框，画布元素 SHALL 可拖入便笺本且不重复。Visio `.vsdx` SHALL 默认进入只读预览（可点「编辑」进入编辑，退出编辑 SHALL 回到只读预览）。形状选择框 SHALL 在鼠标从悬停箭头移入前保持可见、移入后保持可操作，移出后关闭。侧栏分类标题与图形条目名 SHALL 尽可能以中文显示（专有名词可保留原文；BPMN/ER/Mockup/Basic/UML/ArchiMate/SysML/iOS/Android/Flowchart 等核心库图形名 SHALL 全量中文），中英混合名称 SHALL 将中文放在英文/专名之前；字体菜单与格式面板选中字体框 SHALL 显示本地化中文名，写入仍用原 family，符号/图标字体 SHALL 不显示（避免名称渲染为乱码图标）；drawio 顶栏「折叠 / 展开」按钮 SHALL 隐藏。只读预览态按下 ⌘+/⌘-/⌘0 SHALL 缩放/复位 drawio 图形画布，SHALL NOT 修改全局字号或放大界面按钮。drawio 标题栏 SHALL 折叠为菜单行单行（退出编辑位于菜单行最右，Share SHALL 永久隐藏）；编辑宿主 SHALL 横向铺满（底部保留状态热区）。drawio 界面的强调色/面板色 SHALL 跟随应用主题变量，字体列表 SHALL 包含本机字体。drawio 文件菜单打印与页签右键打印 SHALL 输出按图形内容包围盒生成的 SVG（fit 纸张、多页分页），关闭打印窗口后 SHALL 无屏幕闪回。.vsdx 只读预览转换结果 SHALL 缓存（同内容重开/重启后不再启动官方导入引擎），离屏导入引擎 SHALL 复用单例，打开速度 SHALL 明显快于每次重建。只读预览加载期间 SHALL NOT 显示「正在读取 Draw.io 图」等加载文案（保持空白壳，无文字闪烁）。官方 stencil 库 SHALL 在离线沙箱内可解码加载（工程/电路等分类 SHALL 显示图形），侧栏搜索 SHALL 正常（不报 JSON 解析错误），图片型图形（Atlassian/Web Logos 等）SHALL 正常加载本地图片资源；Web Logos/Web Icons 品牌名与电路/箭头/常用工程图形名（含 Sub Topic/Orgchart/Organization/Division、流程工程 PID 等）SHALL 尽可能汉化；仅多词缩写/专有代号可保留原文；侧栏图形标题 SHALL NOT 显示 `[object Element]` 等对象字符串；图形名的整词短语 SHALL 作为一个整体翻译（如 Directed / Directed Data Association→有向数据关联、Sankey Link→桑基图连线、Jump-In Arrow→跳入箭头、bzzzzt/bzzzt→调用编排活动）；图形分类与添加元素窗口中的分类名称 SHALL 显示中文；Web Icons/Web Logos 图形库 SHALL 提供当前主流互联网品牌与热门 AI/开发工具（含中美 AI 模型、网站与工具，以及 OpenCode、Pi、Orca、Omarchy、Claude Code、Cline、Amp、Trae、Warp、VS Code、Zed、Neovim、Ghostty、Obsidian、Raycast、Homebrew、Arch Linux、Hyprland 等，共 206 个）的本地 SVG 徽标与图标；网页徽标 SHALL 使用品牌色圆角底，网页图标 SHALL 使用透明底图形，两者视觉 SHALL 可区分；TikTok 条目 SHALL 默认显示「抖音」；箭头/标识/运动（signs/*）等通用图形库名称 SHALL 全部中文（多词缩写除外，如 TDD/USB），中英混合分类标题（如 标识 / Sports）SHALL 翻译英文段。vsdx 导入 SHALL 按 stencil 语义不填充无 fill 指令的形状（不出现整页主题蓝底）。加载完成后 SHALL NOT 出现未保存状态条。安全上限 SHALL 为：单文件 16MB、压缩数据 8MB、最多 100 页 / 100,000 个 XML 元素（详见下方场景）。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 动态加载编辑引擎并进入可编辑画布；默认读路径 SHALL NOT 加载编辑引擎 chunk；界面 SHALL 默认中文（菜单与侧栏分类名称为中文），SHALL 跟随应用亮 / 暗主题（应用暗色时编辑器 `.geEditor` 含 `geDarkMode` 类且 `color-scheme` 为 `dark`），画布容器 SHALL 全幅（计算 `max-width` 为 `none`）且默认 `pageVisible = false`，drawio 顶栏文件名 SHALL NOT 可见

#### Scenario: 形状与连线编辑

- **WHEN** 用户在编辑态拖放形状 / 连线 / 输入文本
- **THEN** 画布 SHALL 呈现编辑结果，撤销 / 重做 SHALL 可用，多页 SHALL 可切换与保持

#### Scenario: 手动保存原子写与联动

- **WHEN** 用户在编辑态按 ⌘S 或触发 drawio 自身保存动作
- **THEN** 改动 SHALL 原子写回原文件（temp + rename），只读预览 SHALL 刷新为最新内容，drawio 未保存提示（`geStatusAlert`）SHALL 清除

#### Scenario: 退出编辑入口

- **WHEN** 用户点击 drawio 顶栏右上的「退出编辑」
- **THEN** SHALL 退出回只读视图，编辑宿主 SHALL NOT 残留，宿主顶栏的编辑状态 / 保存 / 退出编辑按钮 SHALL NOT 存在，Share 按钮 SHALL NOT 显示

#### Scenario: 冲突拒收不覆盖

- **WHEN** 文件被外部程序改动后用户保存（磁盘 hash ≠ `base_sha256`）
- **THEN** 保存 SHALL 被拒收，磁盘字节 SHALL 保持不变，编辑态 SHALL 保持脏并给出可读冲突提示

#### Scenario: 保存保真与多页保持

- **WHEN** 原文件含多页（含压缩 diagram）与自定义 `mxfile` 属性时用户保存
- **THEN** 保存后页清单 SHALL 完整（不丢页），自定义 `mxfile` 属性 SHALL 保留，编辑产物 SHALL 为合法 mxfile XML

#### Scenario: 脏状态关闭守卫

- **WHEN** 编辑态有未保存改动时用户关闭页签 / 离开
- **THEN** SHALL 弹出拦截提示，确认放弃后才关闭

#### Scenario: 切页签保持内容

- **WHEN** 用户在编辑态切换到其它页签后再切回
- **THEN** 画布 SHALL 仍显示该图内容（不空白），SHALL 保留编辑态；再打开并编辑另一个 `.drawio` 文件 SHALL 正常显示画布

#### Scenario: 本地存储持久化

- **WHEN** 用户在编辑态添加便笺本（Scratchpad）图例或启用更多图例库后重启应用并再次进入编辑态
- **THEN** drawio 本地存储（`.drawio-config` / `.scratchpad` 等）SHALL 恢复，便笺本条目与更多图例库 SHALL 仍在，便笺本入口 SHALL 可见

#### Scenario: 打印图形

- **WHEN** 用户触发 drawio 文件菜单的打印（⌘P）或本应用页签右键菜单「打印」（drawio 页签）
- **THEN** 打印视图 SHALL 输出按图形内容包围盒生成的渲染 SVG（含 viewBox），SHALL NOT 输出 XML 源码文本；多页 SHALL 逐页分页并 fit 纸张高度；关闭打印窗口后 SHALL 延迟清理打印根、无闪回

#### Scenario: 便笺本默认加载与拖入

- **WHEN** 用户进入 drawio 编辑态并打开侧栏便笺本
- **THEN** 便笺本 SHALL 默认加载可见，用户可把画布图形拖入便笺本（数据增长），重启应用后便笺本 SHALL 仍加载且条目保留

#### Scenario: vsdx 默认只读预览

- **WHEN** 用户打开一个 `.vsdx` 文件
- **THEN** SHALL 默认显示只读预览（出现「编辑」入口，不直接挂载编辑宿主）并渲染导入后的图形；点「编辑」SHALL 进入编辑画布；退出编辑 SHALL 回到只读预览

#### Scenario: vsdx 预览缓存与复用

- **WHEN** 用户首次打开 `.vsdx` 后再次打开其他 `.vsdx`，或重启后重新打开同一 `.vsdx`
- **THEN** 离屏导入引擎 SHALL 单例复用（同会话仅一个转换 iframe）；转换结果 SHALL 按内容 sha 缓存，缓存命中时 SHALL NOT 启动转换引擎并直接渲染预览

#### Scenario: 预览加载无文案闪烁

- **WHEN** 用户打开 `.drawio` / `.vsdx` 只读预览
- **THEN** 加载期间 SHALL 保持空白壳，SHALL NOT 出现「正在读取 Draw.io 图…」或「正在加载渲染器…」等加载文案闪烁；就绪后直接显示预览

#### Scenario: 图形选择框悬停保护

- **WHEN** 用户在画布形状的悬停箭头上等待出现「下一个图形」选择框并移动鼠标进入
- **THEN** 选择框 SHALL 不因悬停图标复位而提前消失，鼠标进入后保持可见，移出后关闭

#### Scenario: 便笺本添加提示与拖入

- **WHEN** 用户在未选中任何元素时点击便笺本「+」或把画布图形拖入便笺本
- **THEN** 无选中点击 SHALL 给应用内轻提示而非模态错误框；拖入 SHALL 新增且仅新增一个便笺本条目

#### Scenario: 离线 stencil / 搜索 / 图片资源

- **WHEN** 用户在编辑态展开工程/电路等 stencil 分类、搜索图形或使用 Web Logos/Atlassian 等图片型图形
- **THEN** stencil 分类 SHALL 正常显示图形；搜索 SHALL NOT 报 JSON 解析错误；图片型图形 SHALL 加载本地资源不显示问号占位

#### Scenario: 侧栏与字体本地化

- **WHEN** 用户查看 drawio 侧栏与字体菜单
- **THEN** 侧栏分类与图形条目 SHALL 显示中文名（专有名词除外），混合名称 SHALL 中文在前（如 图标 iOS、分析 / AWS17）；字体菜单及选中后的字体框 SHALL 显示中文名（如 苹方-简），写入仍用原 family，符号/图标字体 SHALL 被过滤不显示乱码名称；顶栏「折叠 / 展开」按钮 SHALL 隐藏

#### Scenario: 只读预览缩放快捷键

- **WHEN** 用户在 drawio/vsdx 只读预览态按下 ⌘+ / ⌘- / ⌘0
- **THEN** SHALL 缩放或复位 drawio 图形画布（⌘0 回到 100%），SHALL NOT 修改全局字号或放大界面按钮

#### Scenario: 整词翻译与分类本地化

- **WHEN** 用户在编辑态查看图形名、图形分类或打开「更多图形」添加元素窗口
- **THEN** 整词短语 SHALL 整体翻译（有向数据关联、桑基图连线、跳入箭头、调用编排活动、再沸器、蛇形等）；图形分类与添加元素窗口分类/条目 SHALL 显示中文（标准/软件/网络/商务/其他、阿里云、谷歌云平台等）

#### Scenario: 现代网页品牌徽标与图标

- **WHEN** 用户启用 Web Icons 图形库并展开「网页徽标」或「网页图标」
- **THEN** 侧栏 SHALL 显示当前主流互联网品牌（微信、哔哩哔哩、小红书、OpenAI、Claude、GitHub、YouTube 等，至少 60 个），本地 SVG 可加载，SHALL NOT 出现 Windows/Skype/Picasa 等过时品牌

#### Scenario: 箭头/标识/运动名称补全

- **WHEN** 用户在编辑态查看箭头、标识/运动（Signs/Sports）或其他标识分类图形
- **THEN** 图形名 SHALL 显示中文（如 三向箭头、四向箭头、弹出、露天剧场、越野滑雪 1、水上摩托、野餐桌 1、观鲸、标识 / 运动），除 TDD/USB 等多词缩写外 SHALL NOT 残留英文

#### Scenario: 网页徽标与网页图标区分及现代品牌覆盖

- **WHEN** 用户启用 Web Icons 图形库并展开「网页徽标」「网页图标」
- **THEN** 网页徽标 SHALL 显示品牌色圆角底图标，网页图标 SHALL 显示透明底品牌色图形；两栏各 SHALL 包含 206 个现代品牌，覆盖中美 AI 模型、网站与工具（如 DeepSeek、Kimi、通义千问、OpenAI、Claude、Google Gemini、Perplexity、Cursor、GitHub Copilot、网易云音乐、快手、Vercel、Cloudflare、OpenCode、Pi、Orca、Omarchy 等）；TikTok 条目 SHALL 显示为「抖音」

#### Scenario: vsdx 导入配色

- **WHEN** 用户打开包含无 fill 指令 stencil 形状（如 Visio「阶段列表」容器）的 `.vsdx`
- **THEN** 该形状 SHALL NOT 被填充为主题色，泳道/说明区配色与本地 drawio 一致，文字保持可读

#### Scenario: 超限整体失败

- **WHEN** 编辑源超过 16MB / 压缩数据超过 8MB / 超过 100 页 / 超过 100,000 个 XML 元素
- **THEN** 打开 / 进入编辑 / 保存 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果

#### Scenario: 无效文件错误态

- **WHEN** 用户打开一个缺 `<mxGraphModel>` / `<mxfile>` 或 XML 畸形的 `.drawio` 并进入编辑
- **THEN** SHALL 显示可读错误并保留源文，SHALL NOT 用空图覆盖源文件

#### Scenario: 零远程请求

- **WHEN** 用户在断网环境下进入编辑态并编辑 / 保存
- **THEN** 远程请求数 SHALL 为 0，CSP 违规数 SHALL 为 0
