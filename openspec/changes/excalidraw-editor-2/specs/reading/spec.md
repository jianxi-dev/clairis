## MODIFIED Requirements

### Requirement: excalidraw 只读查看

应用 SHALL 支持打开 excalidraw 白板，**默认**为只读预览：默认预览 SHALL 以官方引擎只读视图（`viewModeEnabled`，无编辑工具条）渲染场景，SHALL NOT 使用自定义静态 SVG 近似渲染；手绘压感笔迹（freedraw + pressures）与全部受支持元素 SHALL 保真显示，SHALL NOT 显示「N 项不支持元素」告警。只读预览背景 SHALL 跟随应用当前主题的背景色（亮 / 暗 / 暖等各主题主题背景 token），SHALL NOT 采用场景文件自带的 `viewBackgroundColor`；预览 SHALL 全幅画布显示（不受正文阅读栏宽度限制）。默认预览 SHALL NOT 编辑、SHALL NOT 存回；只读视图 SHALL 提供显式「编辑」入口进入编辑态。损坏 / 非 excalidraw / 超限文件 SHALL 显示可读错误态。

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

### Requirement: excalidraw 只读 view 模式

excalidraw 页签默认 SHALL 为只读预览类：默认 SHALL 以官方引擎只读视图（`viewModeEnabled`）渲染，SHALL NOT 挂载可编辑编辑器（Edit 态工具栏 / 可编辑画布）、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写；只读视图 SHALL 提供「编辑」入口进入编辑态（见「excalidraw 编辑会话与保存」）。只读预览 SHALL 全幅画布（无正文阅读栏宽度限制），背景 SHALL 跟随应用当前主题的背景色。打开失败（损坏 / 非 excalidraw / 超限）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认只读视图
- **THEN** 页签 SHALL NOT 挂载可编辑编辑器或 EditorView，编辑 / 源码切换入口 SHALL NOT 出现，只读视图 SHALL 出现「编辑」入口

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.excalidraw` 并尝试拖拽 / 编辑元素
- **THEN** 默认画布 SHALL 保持只读，元素位置 / 尺寸 SHALL NOT 改变，直到用户显式进入编辑态

### Requirement: excalidraw 编辑会话与保存

excalidraw SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 进入可编辑画布（官方编辑器）；编辑态 SHALL 只手动保存（⌘S / 按钮），SHALL NOT 自动保存。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`：磁盘 hash ≠ base 时 SHALL 拒收不覆盖并给出可读冲突提示，编辑仍保持脏状态。保存成功 SHALL 留在编辑态继续可编辑（dirty 清零、`base_sha256` 更新为新值），SHALL NOT 自动退出回只读预览。保存 SHALL 把编辑后场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知顶层键，更新 `appState` / `files` / 元素 id。编辑态有未保存改动时关闭 / 离开页签 SHALL 被拦截。单源大小上限 SHALL 为 32MB，超限 SHALL 整体失败并聚合告警。编辑态内撤销 / 重做 SHALL 由官方编辑器处理：Ctrl+Z / Cmd+Z 撤销、Ctrl+Shift+Z / Cmd+Shift+Z 重做生效。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 进入可编辑画布（官方编辑器工具条出现）；界面 SHALL 跟随应用亮 / 暗主题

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

excalidraw 导出 SHALL 使用官方编辑器自带的菜单导出入口（SHALL NOT 在编辑态工具栏额外提供「导出 SVG」「导出 PNG」按钮）；导出产物 SHALL 带内嵌 scene（可再编辑），导出 SHALL NOT 修改原文件字节。

#### Scenario: 导出 SVG / PNG 不改原文件

- **WHEN** 用户从官方引擎菜单导出 SVG 或 PNG
- **THEN** SHALL 写出带内嵌 scene 的副本；原文件 sha256 SHALL 保持不变；导出的副本重开 SHALL 可再编辑；编辑态工具栏「导出 SVG」「导出 PNG」按钮数量 SHALL 为 0

### Requirement: Markdown 内嵌白板

Markdown 正文 SHALL 支持 `![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 与裸 `.md` 白板的内嵌只读白板预览（以官方引擎只读视图 `viewModeEnabled` 渲染，不再使用静态近似渲染）；内嵌块 SHALL 提供「编辑白板」入口进入编辑态。`.excalidraw.svg` / `.excalidraw.png` SHALL 保持既有图片内嵌。目标缺失 / 损坏 SHALL 显示可读回退，移除后 SHALL 无残留。真实已保存文档的相对路径引用 SHALL 正确解析到文档目录并在内嵌块显示白板，SHALL NOT 显示「无法读取白板」。

#### Scenario: 内嵌只读白板与编辑入口

- **WHEN** 文档含 `![alt](x.excalidraw)` 或 `![alt](x.excalidraw.md)`（或裸 `.md` 白板）
- **THEN** 正文 SHALL 内嵌只读白板（官方只读视图，无编辑工具条），块上 SHALL 出现「编辑白板」入口

#### Scenario: 内嵌缺失与残留

- **WHEN** 内嵌目标缺失 / 损坏，或文档移除该引用
- **THEN** SHALL 显示可读回退；移除后内嵌节点 SHALL 无残留

### Requirement: drawio 只读查看

应用 SHALL 支持**只读**打开 `.drawio`（Draw.io 图）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 drawio。打开 SHALL 经「检测 → 读文本 → 解析受控图节点 → 官方 viewer 沙箱渲染」四步，全程零执行、离线（本地打包 viewer）。渲染 SHALL 在 sandbox iframe 内进行，支持页面切换 / 适应画布 / 缩放；SHALL NOT 使用自研 SVG 近似渲染；预览 SHALL 全幅画布显示（不受正文阅读栏宽度限制）。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.drawio` 但不含有效图的 XML
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过单文件大小上限的 `.drawio`
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控图节点解析

- **WHEN** 用户打开一个含节点与连线的 `.drawio`
- **THEN** 解析产物 SHALL 为受控图节点（节点 label + 位置 / 尺寸 / 连线），SHALL NOT 含任意 HTML 透传

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.drawio` 并尝试编辑 / 保存
- **THEN** 页签 SHALL 保持只读视图，文件字节 SHALL 保持不变

#### Scenario: 零执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 `.drawio`
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.drawio`，或把 `.drawio` 拖入窗口
- **THEN** 页面 SHALL 出现该 drawio 的只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏的 `.drawio`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

#### Scenario: 预览全幅画布

- **WHEN** 用户打开 `.drawio` 只读预览
- **THEN** 预览容器 SHALL 全幅显示（`max-width` 不受正文阅读栏宽度限制，宽度等于窗格内容宽度），缩放 / 页面切换保留

## ADDED Requirements

### Requirement: excalidraw 编辑器语言与主题

excalidraw 编辑器界面语言 SHALL 由语言设置函数决定、默认中文（`zh-CN`），语言资源 SHALL 从本地包加载（零远程请求）；后续语言切换 SHALL 仅改语言设置，无需改引擎调用。白板背景（预览与编辑）SHALL 跟随应用当前主题的背景色（亮 / 暗 / 暖等各主题背景 token），SHALL NOT 采用场景自带 `viewBackgroundColor`。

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
