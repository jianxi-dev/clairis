## MODIFIED Requirements

### Requirement: excalidraw 只读查看

应用 SHALL 支持打开 `.excalidraw`（Excalidraw 白板），**默认**为只读预览：默认打开 SHALL 经「检测 → 读文本 → 解析受控静态场景节点 → 静态渲染」四步，全程零执行；默认视图 SHALL NOT 编辑、SHALL NOT 存回。只读视图 SHALL 提供显式「编辑」入口，进入编辑态后 SHALL 支持编辑与保存（见「excalidraw 编辑会话与保存」）。损坏 / 非 excalidraw / 超限文件仍 SHALL 显示可读错误态。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.excalidraw` 但不含 `type: "excalidraw"` / `elements` 的 JSON
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Excalidraw 画布」，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过单文件大小上限（32MB）的 excalidraw
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控静态场景节点解析

- **WHEN** 用户打开一个含 rectangle / ellipse / text / arrow / line / freedraw 元素的 `.excalidraw`
- **THEN** 默认解析产物 SHALL 为受控静态场景节点（元素类型 + 位置 / 尺寸 / 文本），SHALL NOT 含任意 JSON 透传，未知元素类型被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认视图
- **THEN** 页签 SHALL 保持只读预览，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变；只读视图 SHALL 出现「编辑」入口（默认只读的可编辑例外，见「excalidraw 编辑会话与保存」）

#### Scenario: 零执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 excalidraw
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.excalidraw`，或把 `.excalidraw` 拖入窗口
- **THEN** 页面 SHALL 出现该 excalidraw 的静态只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `type` / `elements` 的 `.excalidraw`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: excalidraw 检测与读文本

excalidraw 检测 SHALL 按「扩展名 `.excalidraw`（大小写不敏感）+ 内容为 JSON（含 `type: "excalidraw"` 与 `elements` 数组）」判定；扩展名与内容冲突时以内容为准。解包 SHALL 直接读文本并受单文件大小上限约束；超限 SHALL 整体失败并聚合告警。编辑源读取 SHALL 返回**原始 JSON**（非静态场景节点）并携带磁盘 `base_sha256` 供保存冲突检测。

#### Scenario: 非 excalidraw 的 JSON 被拒

- **WHEN** 用户打开一个不含 `type: "excalidraw"` / `elements` 的 `.json`
- **THEN** 该文件 SHALL NOT 走 excalidraw 解析路径

#### Scenario: 编辑源为原始 JSON

- **WHEN** 用户进入编辑态读取 `.excalidraw`
- **THEN** 读取产物 SHALL 为原始 JSON（含 `appState` / `files` / 元素 id / 未知顶层字段）与 `base_sha256`，SHALL NOT 为裁剪后的静态场景节点

### Requirement: excalidraw 只读 view 模式

excalidraw 页签默认 SHALL 为只读预览类（与既有媒体类及 docx / xlsx / pptx 同构）：默认 SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写；只读视图 SHALL 提供「编辑」入口进入编辑态（见「excalidraw 编辑会话与保存」），进入后该页签 SHALL 可编辑与手动保存。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.excalidraw`。打开失败（损坏 / 非 excalidraw / 超限 / 缺 `type` / `elements`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.excalidraw` 并停留在默认只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现，只读视图 SHALL 出现「编辑」入口

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.excalidraw` 并尝试拖拽 / 编辑元素
- **THEN** 默认画布 SHALL 保持静态只读，元素位置 / 尺寸 SHALL NOT 改变，直到用户显式进入编辑态

## ADDED Requirements

### Requirement: excalidraw 编辑会话与保存

excalidraw SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 动态加载官方编辑器（独立 chunk，默认读路径不加载），进入页签级编辑态；编辑态 SHALL 只手动保存（⌘S / 按钮），SHALL NOT 自动保存。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`：磁盘 hash ≠ base 时 SHALL 拒收不覆盖并给出可读冲突提示，编辑仍保持脏状态。保存 SHALL 把编辑后场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知顶层键，更新 `appState` / `files` / 元素 id。编辑态有未保存改动时关闭 / 离开页签 SHALL 被拦截。单源大小上限 SHALL 为 32MB，超限 SHALL 整体失败并聚合告警。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 动态加载编辑引擎并进入可编辑画布；默认读路径 SHALL NOT 加载编辑引擎 chunk；界面 SHALL 跟随应用亮 / 暗主题

#### Scenario: 手动保存原子写

- **WHEN** 用户在编辑态按 ⌘S 或点「保存」
- **THEN** 改动 SHALL 原子写回原文件（temp + rename），只读预览 SHALL 刷新为最新内容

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

### Requirement: excalidraw 多格式容器兼容

excalidraw SHALL 支持四种容器格式的只读查看与编辑：`.excalidraw`（原生 JSON）、`.excalidraw.md`（Obsidian：`## Drawing` 块的 `json` 或 `compressed-json`）、`.excalidraw.svg` 与 `.excalidraw.png`（内嵌 scene）。`.excalidraw.md` 保存 SHALL 保持原编码（`json` 或 `compressed-json`）与其余字节（frontmatter / 正文）不变；`excalidraw-plugin: locked` 或缺失 `## Drawing` 块 SHALL 给可读错误态。`.excalidraw.svg` / `.excalidraw.png` 保存 SHALL 重导出图片并内嵌可再编辑场景。扩展名识别 SHALL 覆盖四种复合扩展名。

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

### Requirement: excalidraw 导出

excalidraw 编辑态 SHALL 提供「导出 SVG」「导出 PNG」入口，经主机另存对话框导出**带内嵌 scene** 的副本（可再编辑），导出 SHALL NOT 修改原文件字节。

#### Scenario: 导出 SVG / PNG 不改原文件

- **WHEN** 用户在编辑态导出 SVG 或 PNG
- **THEN** SHALL 弹出主机另存对话框并写出带内嵌 scene 的副本；原文件 sha256 SHALL 保持不变；导出的副本重开 SHALL 可再编辑

### Requirement: Markdown 内嵌白板

Markdown 正文 SHALL 支持 `![alt](x.excalidraw)` 与 `![alt](x.excalidraw.md)` 内嵌**静态只读**白板预览（不加载编辑引擎 chunk）；内嵌块 SHALL 提供「编辑白板」入口进入编辑态。`.excalidraw.svg` / `.excalidraw.png` SHALL 保持既有图片内嵌。目标缺失 / 损坏 SHALL 显示可读回退，移除后 SHALL 无残留。

#### Scenario: 内嵌只读白板与编辑入口

- **WHEN** 文档含 `![alt](x.excalidraw)` 或 `![alt](x.excalidraw.md)`
- **THEN** 正文 SHALL 内嵌静态只读白板（不加载编辑引擎 chunk），块上 SHALL 出现「编辑白板」入口

#### Scenario: 内嵌缺失与残留

- **WHEN** 内嵌目标缺失 / 损坏，或文档移除该引用
- **THEN** SHALL 显示可读回退；移除后内嵌节点 SHALL 无残留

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
