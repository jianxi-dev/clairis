## ADDED Requirements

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

应用 SHALL 支持**只读**打开 `.excalidraw`（Excalidraw 白板）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 excalidraw。打开 SHALL 经「检测 → 读文本 → 解析受控静态场景节点 → 静态渲染」四步，全程零执行。

#### Scenario: 扩展名与内容检测

- **WHEN** 用户打开一个扩展名为 `.excalidraw` 但不含 `type: "excalidraw"` / `elements` 的 JSON
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Excalidraw 画布」，SHALL NOT 出现正文

#### Scenario: 超大文本整体失败

- **WHEN** 用户打开一个超过单文件大小上限的 excalidraw
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控静态场景节点解析

- **WHEN** 用户打开一个含 rectangle / ellipse / text / arrow / line / freedraw 元素的 `.excalidraw`
- **THEN** 解析产物 SHALL 为受控静态场景节点（元素类型 + 位置 / 尺寸 / 文本），SHALL NOT 含任意 JSON 透传，未知元素类型被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.excalidraw` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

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

excalidraw 检测 SHALL 按「扩展名 `.excalidraw`（大小写不敏感）+ 内容为 JSON（含 `type: "excalidraw"` 与 `elements` 数组）」判定；扩展名与内容冲突时以内容为准。解包 SHALL 直接读文本并受单文件大小上限约束；超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 excalidraw 的 JSON 被拒

- **WHEN** 用户打开一个不含 `type: "excalidraw"` / `elements` 的 `.json`
- **THEN** 该文件 SHALL NOT 走 excalidraw 解析路径

### Requirement: excalidraw 受控静态场景节点

excalidraw SHALL 解析为受控节点闭集：`scene`（`elements`）/ `element`（`type`（`rectangle` / `ellipse` / `text` / `arrow` / `line` / `freedraw`）+ `x` / `y` / `width` / `height` + `text` + `points` + 描边 / 填充色最小集）。未知元素类型 SHALL 被跳过并聚合告警。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器、SHALL NOT 支持交互式编辑。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 excalidraw 解析产物
- **THEN** 产物 SHALL 为受控静态场景节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 未知元素跳过

- **WHEN** 打开一个含未知元素类型的 `.excalidraw`
- **THEN** 该元素 SHALL 被跳过并聚合告警，其余元素 SHALL 正常解析

### Requirement: excalidraw 只读 view 模式

excalidraw 页签 SHALL 为只读预览类（与既有媒体类及 docx / xlsx / pptx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.excalidraw`。打开失败（损坏 / 非 excalidraw / 超限 / 缺 `type` / `elements`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.excalidraw` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.excalidraw` 并尝试拖拽 / 编辑元素
- **THEN** 画布 SHALL 保持静态只读，元素位置 / 尺寸 SHALL NOT 改变

### Requirement: excalidraw 零执行

查看 SHALL NOT 执行任何脚本 / 外链资源；SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含脚本 / 外链的元素 SHALL 被忽略并聚合告警。

#### Scenario: 脚本不执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 excalidraw
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: drawio 只读查看

应用 SHALL 支持**只读**打开 `.drawio`（Draw.io 图）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 drawio。打开 SHALL 经「检测 → 读文本 → 解析受控图节点 → 静态渲染」四步，全程零执行。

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
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.drawio`，或把 `.drawio` 拖入窗口
- **THEN** 页面 SHALL 出现该 drawio 的静态只读渲染

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `<mxGraphModel>` / `<mxfile>` 的 `.drawio`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: drawio 检测与读文本

drawio 检测 SHALL 按「扩展名 `.drawio`（大小写不敏感）+ 内容为 XML（含 `<mxGraphModel>` 或 `<mxfile>` 根）」判定；扩展名与内容冲突时以内容为准。解包 SHALL 直接读文本并受单文件大小上限约束；超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 drawio 的 XML 被拒

- **WHEN** 用户打开一个不含 `<mxGraphModel>` / `<mxfile>` 的 `.xml`
- **THEN** 该文件 SHALL NOT 走 drawio 解析路径

### Requirement: drawio 受控图节点

drawio SHALL 解析为受控节点闭集：`diagram`（`cells`）/ `cell`（`type`（`shape` / `edge` / `text`）+ `value`（文本）+ `style`（形状 / 颜色最小集）+ `geometry`（`x` / `y` / `width` / `height`）+ `source` / `target`（连线））。取自 `<mxGraphModel><root><mxCell/></root></mxGraphModel>`。未知单元格 SHALL 被跳过并聚合告警。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器、SHALL NOT 支持交互式编辑。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 drawio 解析产物
- **THEN** 产物 SHALL 为受控图节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 未知单元格跳过

- **WHEN** 打开一个含未知单元格的 `.drawio`
- **THEN** 该单元格 SHALL 被跳过并聚合告警，其余单元格 SHALL 正常解析

### Requirement: drawio 只读 view 模式

drawio 页签 SHALL 为只读预览类（与既有媒体类及 docx / xlsx / pptx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.drawio`。打开失败（损坏 / 非 drawio / 超限 / 缺 `<mxGraphModel>` / `<mxfile>`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.drawio` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 静态渲染不可交互编辑

- **WHEN** 用户打开一个 `.drawio` 并尝试拖拽 / 编辑单元格
- **THEN** 画布 SHALL 保持静态只读，单元格位置 / 尺寸 SHALL NOT 改变

### Requirement: drawio 零执行

查看 SHALL NOT 执行任何脚本 / 外链资源；SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含脚本 / 外链的元素 SHALL 被忽略并聚合告警。

#### Scenario: 脚本不执行

- **WHEN** 用户打开一个含脚本 / 外链元素的 drawio
- **THEN** 脚本 SHALL NOT 执行，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容
