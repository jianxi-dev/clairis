## MODIFIED Requirements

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

### Requirement: excalidraw 只读 view 模式

excalidraw 页签默认 SHALL 为只读预览类：默认 SHALL 以官方引擎只读视图（`viewModeEnabled`）渲染，SHALL NOT 挂载可编辑编辑器（Edit 态工具栏 / 可编辑画布）、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写；只读视图 SHALL 在画布左上角官方主菜单第一项提供带图标的「编辑」入口进入编辑态（见「excalidraw 编辑会话与保存」），SHALL NOT 在画布外顶部提供独立「编辑」按钮 / 按钮区。只读预览 SHALL 全幅画布（无正文阅读栏宽度限制），背景 SHALL 跟随应用当前主题的背景色。打开失败（损坏 / 非 excalidraw / 超限）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认只读视图
- **THEN** 页签 SHALL NOT 挂载可编辑编辑器或 EditorView，编辑 / 源码切换入口 SHALL NOT 出现，只读视图 SHALL 在画布左上角官方主菜单第一项出现带图标的「编辑」入口，画布外顶部独立「编辑」按钮数量 SHALL 为 0

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.excalidraw` 并尝试拖拽 / 编辑元素
- **THEN** 默认画布 SHALL 保持只读，元素位置 / 尺寸 SHALL NOT 改变，直到用户显式进入编辑态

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
