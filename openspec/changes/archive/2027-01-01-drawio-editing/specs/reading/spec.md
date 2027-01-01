## MODIFIED Requirements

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

## ADDED Requirements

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
