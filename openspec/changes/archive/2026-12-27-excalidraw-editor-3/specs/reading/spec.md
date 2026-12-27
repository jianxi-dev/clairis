## MODIFIED Requirements

### Requirement: excalidraw 只读查看

应用 SHALL 支持打开 excalidraw 白板，**默认**为只读预览：默认预览 SHALL 以官方引擎只读视图（`viewModeEnabled`，无编辑工具条）渲染场景，SHALL NOT 使用自定义静态 SVG 近似渲染；手绘压感笔迹（freedraw + pressures）与全部受支持元素 SHALL 保真显示，SHALL NOT 显示「N 项不支持元素」告警。只读预览背景 SHALL 跟随应用当前主题的背景色（亮 / 暗 / 暖等各主题主题背景 token），SHALL NOT 采用场景文件自带的 `viewBackgroundColor`；暗色主题下预览背景 SHALL 为应用暗色背景 token 经官方暗色渲染后的实际背景（不得发灰 / 反色）；预览 SHALL 全幅画布显示（不受正文阅读栏宽度限制）。默认预览 SHALL NOT 编辑、SHALL NOT 存回；只读视图 SHALL 提供显式「编辑」入口进入编辑态。损坏 / 非 excalidraw / 超限文件 SHALL 显示可读错误态。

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
- **THEN** 页签 SHALL 保持只读预览（无编辑工具条、无保存入口），文件字节 SHALL 保持不变；只读视图 SHALL 出现「编辑」入口；手绘压感笔迹 SHALL 与编辑态显示一致，SHALL NOT 出现「项不支持元素」告警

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

### Requirement: excalidraw 编辑会话与保存

excalidraw SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 进入可编辑画布（官方编辑器）；进入编辑时 SHALL 忽略文件自带的 scroll / zoom，按内容适配并居中。编辑态画布背景 SHALL 跟随应用当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 surface token（不再纯白）。编辑态 SHALL 只手动保存（⌘S / 按钮），SHALL NOT 自动保存；保存按钮盒宽在保存 / 保存中状态下 SHALL 稳定（≤1px）。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`，冲突时拒收不覆盖。保存成功 SHALL 留在编辑态继续可编辑（dirty 清零、`base_sha256` 更新），SHALL NOT 自动退出回只读预览。保存 SHALL 把编辑后场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知顶层键。编辑态有未保存改动时关闭 SHALL 被拦截。撤销 / 重做由官方编辑器处理。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 进入可编辑画布（官方编辑器工具条出现）；界面 SHALL 跟随应用亮 / 暗主题

#### Scenario: 编辑态进入定位与主题

- **WHEN** 用户从预览进入编辑态（文件含偏移元素 / 旧 scroll / zoom）
- **THEN** 内容 SHALL 按内容适配并居中于可视区（元素中心 ≈ 画布中心），SHALL NOT 沿用旧 scroll / zoom；编辑态画布背景 SHALL 为当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 token

#### Scenario: 绑定文字编辑不变形

- **WHEN** 用户双击椭圆 / 菱形容器中央进入绑定文字编辑（文字原本单行放得下）
- **THEN** 文字 SHALL 保持单行，容器 width / height SHALL 不变；矩形 / 已有多行文本 SHALL 行为不变；保存往返后场景字段 SHALL 保真

#### Scenario: 保存按钮宽度稳定

- **WHEN** 用户在编辑态点击「保存」进入保存中状态
- **THEN** 保存按钮盒宽变化 SHALL ≤1px，SHALL NOT 向左拉长回弹

#### Scenario: 手动保存原子写

- **WHEN** 用户在编辑态按 ⌘S 或点「保存」
- **THEN** 改动 SHALL 原子写回原文件（temp + rename）；保存成功后 SHALL 留在编辑态（编辑工具条仍在、dirty 清零、可继续编辑），后续保存使用更新后的 `base_sha256`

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

### Requirement: excalidraw 导出

excalidraw 导出 SHALL 使用官方编辑器自带的菜单导出入口（SHALL NOT 在编辑态工具栏额外提供「导出 SVG」「导出 PNG」按钮）；官方菜单中「保存到...」项 SHALL 被隐藏（避免打开无可用项的空弹窗），「导出图片」（saveAsImage）SHALL 保持可用；导出产物 SHALL 带内嵌 scene（可再编辑），导出 SHALL NOT 修改原文件字节。

#### Scenario: 导出 SVG / PNG 不改原文件

- **WHEN** 用户从官方引擎菜单导出 SVG 或 PNG
- **THEN** SHALL 写出带内嵌 scene 的副本；原文件 sha256 SHALL 保持不变；导出的副本重开 SHALL 可再编辑；编辑态工具栏「导出 SVG」「导出 PNG」按钮数量 SHALL 为 0

### Requirement: Markdown 内嵌白板

Markdown 正文 SHALL 支持 `![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 与裸 `.md` 白板的内嵌只读白板预览（以官方引擎只读视图 `viewModeEnabled` 渲染，不再使用静态近似渲染）；内嵌块 SHALL 提供「编辑白板」入口进入编辑态。行内代码 span 内的图片 / 内嵌语法 SHALL NOT 被解析为内嵌块（渲染为代码文本）；无显式宽度的内嵌**白板**块 SHALL 默认全宽（等于正文宽度，SHALL NOT 缩成窄条）。`.excalidraw.svg` / `.excalidraw.png` SHALL 保持既有图片内嵌。目标缺失 / 损坏 SHALL 显示可读回退，移除后 SHALL 无残留。真实已保存文档的相对路径引用 SHALL 正确解析到文档目录并在内嵌块显示白板，SHALL NOT 显示「无法读取白板」。

#### Scenario: 内嵌只读白板与编辑入口

- **WHEN** 文档含 `![alt](x.excalidraw)` 或 `![alt](x.excalidraw.md)`（或裸 `.md` 白板）
- **THEN** 正文 SHALL 内嵌只读白板（官方只读视图，无编辑工具条），块上 SHALL 出现「编辑白板」入口

#### Scenario: 行内代码图片语法不内嵌

- **WHEN** 文档行内代码 span 内含 `![alt](x.excalidraw)` 语法
- **THEN** 该语法 SHALL 渲染为代码文本（含原文），SHALL NOT 生成内嵌白板 widget，SHALL NOT 出现「无法读取白板」

#### Scenario: 无显式宽度内嵌白板全宽

- **WHEN** 文档含独占段的 `![白板](x.excalidraw)` 且未写 `{width=…}` 属性
- **THEN** 内嵌白板 SHALL 全宽显示（宽度等于正文宽度，无窄条），块上 SHALL 出现「编辑白板」入口

#### Scenario: 内嵌缺失与残留

- **WHEN** 内嵌目标缺失 / 损坏，或文档移除该引用
- **THEN** SHALL 显示可读回退；移除后内嵌节点 SHALL 无残留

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

## ADDED Requirements

### Requirement: excalidraw 编辑菜单与素材库

excalidraw 编辑态官方菜单 SHALL NOT 出现打开后无可用项的「保存到...」空弹窗（官方 `saveAsImage` 导出图片保持可用）；素材库侧栏「浏览素材库」SHALL 经应用内浏览器页签打开官方素材库 https 链接（限官方素材库域名），SHALL NOT 无响应。

#### Scenario: 菜单无「保存到...」空弹窗

- **WHEN** 用户在编辑态打开官方引擎菜单
- **THEN** 「保存到...」项数量 SHALL 为 0；「导出图片」项 SHALL 可用；应用自身保存按钮 / ⌘S SHALL 不变

#### Scenario: 浏览素材库应用内浏览器打开

- **WHEN** 用户点击素材库侧栏「浏览素材库」
- **THEN** SHALL 应用内新建 / 切换浏览器页签打开官方素材库 https 链接（`plus.excalidraw.com` / `excalidraw.com`），SHALL NOT 无响应；非 https / 非官方域名链接 SHALL 被拒绝

### Requirement: excalidraw 首次进入编辑

从只读预览首次进入 excalidraw 编辑态 SHALL 提供可感知的加载反馈，并在阈值内进入可编辑就绪态（无需二次点击）；加载失败 / 超时时 SHALL 给出可读错误。进入编辑的主题初始化 SHALL NOT 因主题解析时序导致重复挂载。

#### Scenario: 首次进入编辑加载与就绪

- **WHEN** 用户首次打开真实 excalidraw 场景并从预览点击「编辑」
- **THEN** 可感知加载反馈 SHALL 出现，画布 SHALL 在阈值内进入 ready 编辑态（host `data-status=ready`），无需二次点击；失败 / 超时 SHALL 给出可读错误

### Requirement: excalidraw 字体与本地字体

excalidraw 编辑态字体选择器 SHALL 可选「小赖字体（Xiaolai）」并正确渲染中文（无缺字方块 / 加载失败）；SHALL 列出并可选本机已安装的本地字体；字体加载 SHALL 离线可用（零远程请求）。

#### Scenario: 小赖字体可选并渲染

- **WHEN** 用户在编辑态打开字体选择器并选择小赖字体（Xiaolai）
- **THEN** 字体选择器 SHALL 列出该字族；选中后中文文本 SHALL 按该字族渲染；字体加载 SHALL NOT 发起远程请求

#### Scenario: 系统本地字体可选

- **WHEN** 用户在编辑态字体选择器查看本地字体并选择本机已安装字族
- **THEN** SHALL 列出本机字体（本地字体分组）；选中后文本 SHALL 按所选字族渲染；离线可用

### Requirement: excalidraw 白板缩放

excalidraw 白板只读预览 SHALL NOT 显示应用自研的重复缩放按钮（保留「编辑」入口），保留白板左下角官方缩放控件；⌘+ / ⌘- / ⌘0 SHALL 缩放白板（预览与编辑态），SHALL NOT 落到全局字号；分屏只作用于聚焦窗格。

#### Scenario: 自研缩放按钮去除

- **WHEN** 用户打开 excalidraw 白板只读预览
- **THEN** 应用工具条 SHALL NOT 出现缩放按钮（− % +）；「编辑」入口 SHALL 存在；白板左下角官方缩放控件 SHALL 可用

#### Scenario: 快捷键缩放白板

- **WHEN** 用户在白板预览或编辑态按 ⌘+ / ⌘- / ⌘0
- **THEN** 白板缩放 SHALL 变化（预览 / 编辑态均生效）；全局字号 SHALL NOT 改变；分屏仅聚焦窗格变化
