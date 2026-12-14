# configuration Specification

## Purpose
TBD - created by archiving change text-config-layer. Update Purpose after archive.
## Requirements
### Requirement: CF-1 配置三层与合并

配置 SHALL 分为三层：`defaults/settings.json`（只读默认）、`user/settings.json`（用户与 AI 可写）、`state/state.json`（派生状态）。应用加载的**有效配置** SHALL 为 defaults 与 user 的深合并（user 同名键覆盖 defaults），`recentFiles` 与 `scrollPositions` SHALL 只来自 state 层。对外暴露的 `AppConfig` JSON 结构 SHALL 保持不变。

#### Scenario: user 覆盖 defaults

- **WHEN** defaults 的 `theme` 为 `light`，user 的 `theme` 为 `dark`
- **THEN** 有效配置的 `theme` SHALL 为 `dark`

#### Scenario: 派生状态不写进 user 层

- **WHEN** 应用保存一次配置
- **THEN** `user/settings.json` SHALL NOT 含 `recentFiles` 或 `scrollPositions`

### Requirement: CF-2 原子写与失败不变

保存配置 SHALL 先写同目录临时文件再原子 rename 到目标路径。任何一步失败 SHALL 保留写入前的原文件，不得留下截断或半截 JSON。

#### Scenario: 写入失败保留旧文件

- **WHEN** 原子写在中途失败
- **THEN** `user/settings.json` 的内容 SHALL 与写入前逐字节一致

### Requirement: CF-3 快照与回滚

每次成功写入 user 配置前，应用 SHALL 先把当前 `user/settings.json` 复制进 `snapshots/`；快照 SHALL 只保留最近 10 份。应用 SHALL 提供列出快照与恢复快照的能力，恢复前 SHALL 先为当前状态创建一份快照。

#### Scenario: 保留十份

- **WHEN** 连续保存 12 次
- **THEN** `snapshots/` 下的快照 SHALL 恰好为 10 份，且为最新的 10 份

#### Scenario: 恢复前先快照

- **WHEN** 用户恢复到某个历史快照
- **THEN** 恢复前的当前内容 SHALL 作为一份新快照存在，可再次恢复

### Requirement: CF-4 校验失败拒绝写入

保存配置前 SHALL 校验：字号 8–96、阅读宽度 480–2400、侧栏宽度 0–800、分栏比例 0–1、主题属于 `light|dark|warm|system`、皮肤属于 `paper|plain`。任一非法 SHALL 返回校验错误且不写盘。

#### Scenario: 非法字号不落盘

- **WHEN** 提交 `fontSize = 200`
- **THEN** 保存 SHALL 返回校验错误，`user/settings.json` SHALL 保持原内容

### Requirement: CF-5 外部改动热应用

`user/settings.json` 被外部进程修改后，应用 SHALL 在 1 秒内向前端发出一次配置变更事件；前端 SHALL 据此重载配置且不打断当前编辑。

#### Scenario: 外部改主题

- **WHEN** 应用运行中有人把 user 配置的 `theme` 改成 `dark`
- **THEN** 前端 SHALL 在 1 秒内收到 `config-changed` 并对新配置生效

### Requirement: CF-6 阅读设置归属与设置窗自适应

字号、行宽、配色 SHALL 仅在设置场景提供入口，SHALL NOT 在正文右上角常驻浮层。设置场景 SHALL 在窄窗口内可纵向滚动且不越出视口；阅读空间的布局/密度/卡片高度 SHALL 保留在设置中。「沉浸」SHALL 作为阅读模式的唯一用户可见名称。

设置中 SHALL 提供「左边栏固定隐藏」开关，写入 `rail_pin_hidden` 并即时生效；标题逐级字体（H1–H6）的选择入口 SHALL 位于设置场景内。

#### Scenario: 正文无设置浮层
- **WHEN** 用户打开 Markdown 阅读态
- **THEN** 正文右上角 SHALL NOT 显示字号/行宽/配色浮层

#### Scenario: 设置窗自适应
- **WHEN** 应用窗口高度小于设置内容高度
- **THEN** 设置内容区 SHALL 可滚动，底部内容 SHALL 可到达且不越出窗口

#### Scenario: 沉浸命名
- **WHEN** 用户查看顶栏阅读入口
- **THEN** 按钮文案 SHALL 为「沉浸」

#### Scenario: 左边栏固定隐藏开关
- **WHEN** 用户在设置中切换「左边栏固定隐藏」开关
- **THEN** 配置 `rail_pin_hidden` SHALL 写入并持久化，左边栏行为 SHALL 即时变化

#### Scenario: 标题字体设置入口
- **WHEN** 用户打开设置场景
- **THEN** SHALL 存在 H1–H6 逐级字体选择入口

### Requirement: 提示信息显示时长可配置

系统 SHALL 允许配置提示信息的显示时长，单位为秒，取值 0.1–10，允许 1 位小数；配置 SHALL 持久化并在重启后生效；非法值 SHALL 被拒绝并回落到默认值。该配置 SHALL 同时约束悬停提示的显示时机：悬停提示 SHALL 在配置时长到达时出现，未配置时 SHALL 回退 0.4 秒，实际延迟 SHALL 钳制在 100–10000ms。

#### Scenario: 配置并观察提示时长

- **WHEN** 用户在设置中把提示时长改为 1.5 秒并触发一次提示
- **THEN** 配置持久值为 1.5；提示在 1.4–1.7 秒之间消失；取消设置后恢复默认（A-4.1–A-4.2）

#### Scenario: 悬停提示按时长出现

- **WHEN** 用户把提示时长配置为 1.0 秒后悬停触发提示
- **THEN** 1100ms 处 `.app-tip` 节点数 SHALL 为 1；移出指针后为 0；未配置时 400ms 处 `.app-tip` 节点数 SHALL 为 1

### Requirement: 轮盘开关与形态配置

系统 SHALL 提供轮盘开关快捷键与默认形态（圆心 / 整个轮盘）配置；快捷键 SHALL 可开启与关闭，关闭时该快捷键 SHALL NOT 触发轮盘；双击圆心 SHALL 在两种形态间切换并写回配置；轮盘位置 SHALL 可通过鼠标中键拖动并持久化。

#### Scenario: 快捷键与形态
- **WHEN** 用户按配置的开关快捷键，或双击轮盘圆心
- **THEN** 轮盘出现（节点数 1）；默认形态为圆心时只显示圆心；双击后切换为整盘；拖动后位置在重载后保持（A-2.2–A-2.5）

### Requirement: 标题字体逐级配置

系统 SHALL 支持为每一级标题（H1–H6）配置字体，字体从本机已安装字体中选择。配置字段为 `heading_fonts`（按级别键控），SHALL 持久化并在重启后生效。**配置值来源 SHALL 区分「显式配置」与「默认栈」**：某级未被显式配置（含历史遗留的默认栈值）时，设置面板该级输入框 SHALL 显示「默认」占位（placeholder），SHALL NOT 显示整串字体栈；清空输入并提交 SHALL 取消该级显式配置并回落默认；仅当该级被显式设置过才显示字体名。未配置时 SHALL 回落到 md-bundle 预览态字体（`--type-font-sans`）。非法字体值 SHALL 被拒绝并回落到默认值。该配置 SHALL 同时作用于编辑态、预览态与大纲面的标题面，SHALL NOT 改变正文字体（正文由 `body_font` 独立承载）与代码字体。**候选列表 SHALL 为自绘受控列表**，SHALL NOT 使用浏览器原生 `<datalist>`；候选列表 SHALL 跟随主题 token 渲染，SHALL 支持指针选择、键盘导航（↑/↓ 移动、Enter 选择、Esc 关闭）与点击外部关闭。候选名 SHALL 显示本机字体族的**本地化中文名**（经 `NSFontManager.localizedName(forFamily:face:)` 获取，跟随系统首选语言），排序 SHALL 中文优先（本地化名为 CJK 的字体族排在非 CJK 之前，组内按本地化名排序）。**显示名与存储名 SHALL 分离**：候选与输入框显示本地化名，写盘值为原始字体族名。设置面板 SHALL 在加载时通过原生命令枚举本机已安装字体族并填充候选列表；枚举失败时 SHALL 降级为可手输并给出提示。

**候选名自身字形**：候选列表每一项 SHALL 以该字体自身的字形渲染其名称（计算 `font-family` 等于该字体原始族名，SHALL NOT 为 `inherit`）；标题与正文字体选择器都适用。

**显示值与搜索词分离**：输入框显示值 SHALL 为当前已选字体的本地化名（未配置时显示「默认」占位）；搜索词 SHALL 为独立状态，仅在用户输入时更新。点击输入框展开候选 SHALL 显示**全量**候选（此时搜索词为空，SHALL NOT 用已选字体名当过滤词）；输入字符 SHALL 按搜索词过滤；删除字符到空 SHALL 恢复全量候选。

**显示契约（待裁决，见 #2345）**：未配置级别输入框的显示语义存在两条相反实现——#959 主张「显示当前生效字体（含默认栈）」，#1204（#1177）主张「显示『默认』占位、区分显式配置与默认栈」。当前 main 与主规格采用 #1204 语义；#959 的「预设不含国家专有字体」已由 #1143 改为本机 `NSFontManager` 枚举（不再有硬编码预设常量）。裁决后同步本条与设置面板实现。

#### Scenario: 逐级配置持久化

- **WHEN** 用户为 H1 选择字体 A 并保存设置
- **THEN** 配置 `heading_fonts` SHALL 含 H1 键且值为字体 A，重启后仍生效

#### Scenario: 默认回落

- **WHEN** 用户未配置任何标题字体
- **THEN** H1–H6 计算 `font-family` SHALL 等于 `--type-font-sans`

#### Scenario: 非法值拒绝

- **WHEN** 配置写入一个系统不可用 / 为空的字体值
- **THEN** 该校验 SHALL 拒绝并回落到默认值

#### Scenario: 本机字体候选列表

- **WHEN** 用户打开设置场景并加载标题字体设置
- **THEN** 自绘候选列表 SHALL 非空，其内容 SHALL 来自原生枚举命令返回的本机已安装字体族（含本地化名为 CJK 的族），SHALL NOT 是写死的常量数组，SHALL NOT 是浏览器原生 `<datalist>` 弹层

#### Scenario: 枚举失败降级手输

- **WHEN** 原生字体枚举命令返回失败或空数组
- **THEN** 设置面板 SHALL 降级为可手输，SHALL 显示枚举失败提示，手输合法字体值 SHALL 仍可保存并生效

#### Scenario: 默认占位显示

- **WHEN** 某级标题字体从未被显式配置（含历史遗留的默认栈值）
- **THEN** 该级输入框 SHALL 显示「默认」占位，SHALL NOT 显示整串默认字体栈

#### Scenario: 清空回落默认

- **WHEN** 用户清空某级输入框并提交（失焦或回车）
- **THEN** 该级显式配置 SHALL 被取消（写盘值为空 / 缺键），输入框回到「默认」占位，标题渲染 SHALL 回落 `--type-font-sans`

#### Scenario: 值来源区分

- **WHEN** 某级被显式设置为字体 A，另一级从未配置
- **THEN** 被设置的级输入框显示 A 的本地化名，未配置的级显示「默认」占位；两级写盘值 SHALL 可区分（前者为 A 的原始族名，后者为空）

#### Scenario: 自绘候选列表主题与键盘导航

- **WHEN** 用户聚焦某级输入框打开候选列表
- **THEN** 列表面板 SHALL 跟随当前主题 token 渲染（亮 / 暗 / 暖三主题均可读）；↑/↓ SHALL 移动高亮项、Enter SHALL 选中高亮项、Esc SHALL 关闭；点击面板外部 SHALL 关闭；选中后输入框显示该字体本地化名并写盘原始族名

#### Scenario: 候选名本地化与中文优先排序

- **WHEN** 用户在中文系统下打开候选列表
- **THEN** 有本地化名的字体族 SHALL 显示中文本地化名（如「苹方-简」「宋体-简」）；本地化名为 CJK 的字体族 SHALL 排在非 CJK 字体族之前，组内按本地化名排序

#### Scenario: 点击展开全量候选

- **WHEN** 用户点击某级输入框（当前已选字体 A）展开候选
- **THEN** 候选列表 SHALL 显示全量字体（非只显示匹配 A 的项）；此时输入框显示值 SHALL 仍为 A 的本地化名

#### Scenario: 输入才过滤且删除恢复

- **WHEN** 用户在候选展开后输入「苹」
- **THEN** 候选 SHALL 只显示含「苹」的字体；把字符删空后候选 SHALL 恢复全量

#### Scenario: 候选名以自身字形渲染

- **WHEN** 用户打开标题或正文字体候选列表
- **THEN** 每个候选项的计算 `font-family` SHALL 等于该字体原始族名，SHALL NOT 为 `inherit`

### Requirement: CF-7 补丁写边界校验

`patch_config` 补丁 SHALL 在写入边界做已知键校验：补丁中的键（顶层与已知嵌套层级）SHALL 属于应用配置的已知键集，未知键 SHALL 返回列出键路径的结构化校验错误且磁盘不变；state 层专属键（`recentFiles`、`scrollPositions`、`embedScrollPositions`）SHALL 一律拒绝。补丁写入 SHALL 只落「合并后的 user 层」，SHALL NOT 把代码默认值固化进 user 层，SHALL NOT 写 state 层。读取端 SHALL 保持宽松：配置文件含未知键时 SHALL 正常加载。补丁返回值 SHALL 为真实有效配置（含 state 层读取结果）。

#### Scenario: 未知顶层键被拒

- **WHEN** `patch_config` 传 `{"fontSizeX": 20}`
- **THEN** SHALL 返回校验错误并列出键路径，`user/settings.json` SHALL 逐字节不变

#### Scenario: 嵌套未知键被拒

- **WHEN** `patch_config` 传 `{"propertyBar": {"unknownField": 1}}`
- **THEN** SHALL 返回校验错误列出 `propertyBar.unknownField`，磁盘不变

#### Scenario: state 专属键被拒

- **WHEN** `patch_config` 传 `{"recentFiles": []}`
- **THEN** SHALL 返回校验错误，`state/state.json` SHALL 逐字节不变

#### Scenario: 补丁只写 diff 不固化默认

- **WHEN** user 层仅含 `theme`，补丁打 `fontSize`
- **THEN** 写后 user 层 SHALL 恰含原有键与 `fontSize`，SHALL NOT 出现其它默认键

#### Scenario: 补丁不再清空 state

- **WHEN** `state/state.json` 已含 `recentFiles`，随后打任意合法补丁
- **THEN** `state/state.json` SHALL 逐字节不变，且补丁返回值 SHALL 含这些 `recentFiles`

#### Scenario: 旧配置兼容加载

- **WHEN** `user/settings.json` 含历史遗留未知键
- **THEN** `load_config` SHALL 正常加载，SHALL NOT 报错

### Requirement: CF-8 窗格预设配置（paneMode / paneScale）

配置 SHALL 提供两个键：`paneMode` 与 `paneScale`，均**只存选中的 id**（既有存储值本就是 id，零迁移）。两键的档内参数定义来自数据面：`paneScale` 的倍率来自 `care-scale` 面（DS-10），`paneMode` 的热区高度 / 临时显现时长 / 提示线厚度来自 `pane-modes` 面（DS-11）。缺省（键缺失）SHALL 回落到默认 id（`standard` / `medium`）；`validate_config` SHALL 拒绝未知 id 且不写盘；配置变更 SHALL 经既有 `config-changed` 事件在 1 秒内热应用，SHALL NOT 要求重启。`paneScale` 的容器级 `zoom` SHALL 作用于界面 chrome 白名单：顶栏 `.app-chrome`、底部状态栏 `.app-status-bar`、设置场景容器、阅读轨 `.rail-root`（含浮层形态）、状态栏浮窗菜单、大纲菜单、文档属性面板、tooltip 提示层、右键菜单、AI 气泡、撤销条、QuickOpen、命令面板与快捷键帮助；SHALL NOT 作用于正文 / 预览 / 编辑器内容。两键的档内参数 SHALL 可由 AI 经 `patch_data_surface` 调整：`care-scale` 的 `scale` ∈ [0.8, 1.5]（步长 0.05，归整后校验），`pane-modes` 的 `hotzonePx` ∈ [12, 24]、`revealMs` ∈ [1000, 10000]（0 仅非 hardcore 行）、`hintLinePx` ∈ [0, 2]；越界项 SHALL 被过滤并聚合为一条告警，写入 SHALL 生成面级快照并可经 `restore_surface_snapshot` 回滚。

#### Scenario: 缺省回落默认

- **WHEN** 配置中 `paneMode` 与 `paneScale` 均缺失
- **THEN** 有效值 SHALL 分别为 `standard` 与 `medium`，界面 SHALL 与改动前一致

#### Scenario: 未知值拒绝

- **WHEN** 提交 `paneMode = "ultra"` 或 `paneScale = "huge"`
- **THEN** 保存 SHALL 返回校验错误，`user/settings.json` SHALL 保持原内容

#### Scenario: 缩放不触及正文

- **WHEN** `paneScale` 选中的档 `scale` 为 1.3
- **THEN** 顶栏、状态栏、设置场景、阅读轨、大纲菜单、文档属性面板的计算 `zoom` SHALL 为 1.3，正文 / 预览 / 编辑器的计算 `zoom` 与尺寸 SHALL 不变

#### Scenario: AI 调整生效

- **WHEN** AI 经 `patch_data_surface` 把 `care-scale` 某档 `scale` 改为 1.3，或把 `pane-modes` hardcore 行 `revealMs` 改为 5000
- **THEN** 有效值 SHALL 在本回合内生效并落盘到 user 层，面级快照 SHALL 记录写前状态且可回滚
- **AND WHEN** AI 提交越界值（如 `scale = 1.6` 或 `revealMs = 500`）
- **THEN** 该项 SHALL 被过滤、产生一条聚合告警，其余合法档 SHALL 保持不变

### Requirement: 正文字体配置

系统 SHALL 支持配置正文字体，配置字段为 `body_font`（原始字体族名），SHALL 持久化并在重启后生效。未配置时 SHALL 回落到现有正文栈（`--type-font-sans`）。该配置 SHALL 作用于编辑态与预览态的正文面，SHALL NOT 改变标题字体（由 `heading_fonts` 承载）与代码字体。非法字体值 SHALL 被拒绝并回落到默认值。设置面板 SHALL 提供「正文字体」选择入口，复用本机字体枚举与自绘候选列表（候选名以自身字形渲染）。

#### Scenario: 配置正文字体并重启生效

- **WHEN** 用户在设置中为正文选择字体 B 并保存，重启应用
- **THEN** 编辑态与预览态正文计算 `font-family` SHALL 等于字体 B 的原始族名

#### Scenario: 未配置回落正文栈

- **WHEN** 用户未配置 `body_font`
- **THEN** 正文计算 `font-family` SHALL 等于 `--type-font-sans`

#### Scenario: 正文字体不改标题

- **WHEN** 用户配置 `body_font` 为字体 B，标题字体配置为字体 A
- **THEN** 正文 `font-family` SHALL 等于 B，标题 `font-family` SHALL 等于 A（两者互不覆盖）

#### Scenario: 非法正文字体拒绝

- **WHEN** 配置写入一个系统不可用 / 为空的正文体质值
- **THEN** 该校验 SHALL 拒绝并回落到默认值

### Requirement: 媒体主题配置（mediaTheme）

系统 SHALL 支持配置音视频播放器表面主题，配置字段为 `mediaTheme`，取值 `dark`（固定暗色）与 `follow`（跟随应用主题）。字段缺省或为 `null` 时，有效值 SHALL 为 `dark`。

配置 SHALL 进入既有三层配置底座（defaults / user / state）：写入 user 层、参与补丁写边界校验、写前快照可回滚。`mediaTheme` 为 `dark`、`follow` 之外的值时，`validate_config` SHALL 拒绝写入并返回校验错误。

#### Scenario: 缺省固定暗色

- **WHEN** 用户配置中不存在 `mediaTheme`
- **THEN** 有效配置的 `mediaTheme` SHALL 归一化为 `dark`

#### Scenario: 合法值可写可读

- **WHEN** 补丁写入 `{"mediaTheme": "follow"}`
- **THEN** 写入 SHALL 成功，重新读取的有效值 SHALL 严格等于 `follow`

#### Scenario: 非法值拒绝写入

- **WHEN** 补丁写入 `{"mediaTheme": "light"}`
- **THEN** 校验 SHALL 返回错误，且用户配置文件内容 SHALL 不包含本次写入

#### Scenario: 快照可回滚

- **WHEN** 修改 `mediaTheme` 后从写前快照恢复
- **THEN** 有效 `mediaTheme` SHALL 回到修改前的值

### Requirement: CF-9 activeThemeId 配置字段

`AppConfig` SHALL 新增顶层字段 `activeThemeId`（`Option<String>`，缺省 `None`）。`None` / 空串 SHALL 表示「未选择任何主题包」，回落到内置基底主题。`activeThemeId` 指向未知或未启用主题包时，校验 SHALL 拒绝并回落，不阻塞启动。

若 `activeThemeId` 声明为 `skip_serializing_if = "Option::is_none"`，SHALL 同步登记进 `nested_defaults()`，使 `patch_config` 不把它误判为未知键。`patch_config` 写 `activeThemeId` SHALL 成功；写入值 SHALL 为非空字符串。`activeThemeId` SHALL 持久化，重启后保持。

`activeThemeId` 与既有 `theme`（明暗模式）字段 SHALL 解耦：`theme` 继续管 `:root` / `.dark` / `.warm` 的明暗与色温，`activeThemeId` 管 `--app-*` token 基底。

#### Scenario: 缺省回落内置基底

- **WHEN** `user/settings.json` 无 `activeThemeId` 或为空串
- **THEN** 有效配置 SHALL 视为未选择主题包，生效 token 回落内置基底主题

#### Scenario: 补丁写 activeThemeId

- **WHEN** 通过 `patch_config` 写 `{"activeThemeId": "<id>"}`
- **THEN** 写入 SHALL 成功且不报未知配置键，重启后该值 SHALL 保持

#### Scenario: 未知 id 校验拒绝

- **WHEN** 提交 `activeThemeId` 为未安装 / 未启用主题包 id
- **THEN** 校验 SHALL 返回错误且不落盘，生效 token SHALL 回落内置基底

#### Scenario: 与 theme 字段解耦

- **WHEN** `theme` 为 `dark` 且 `activeThemeId` 为某主题包
- **THEN** 明暗模式与 token 基底 SHALL 各自独立生效，互不覆盖

### Requirement: CF-10 节日主题配置字段（festivalThemeEnabled / festivalManualThemeId）

`AppConfig` SHALL 新增两个顶层字段：`festivalThemeEnabled`（`Option<bool>`，缺省 `None` = 开，向后兼容）与 `festivalManualThemeId`（`Option<String>`，缺省 `None` = 无手动覆盖）。两者若声明为 `skip_serializing_if = "Option::is_none"`，SHALL 同步登记进 `nested_defaults()`，使 `patch_config` 不误判为未知键。

`validate_config` SHALL 校验：`festivalThemeEnabled` 为 bool；`festivalManualThemeId` 非空白。`festivalManualThemeId` 指向未知或未启用主题包时，校验 SHALL NOT 在此报错，由主题合成层回落 + 告警（与 `activeThemeId` 同构），不阻塞启动。两字段 SHALL 持久化，重启后保持。

`festivalThemeEnabled` / `festivalManualThemeId` 与 `activeThemeId` / `theme`（明暗模式）SHALL 解耦：`activeThemeId` 是用户当前选择，`festivalManualThemeId` 是节日自动切换的手动钉住，二者按「手动覆盖 > 节日自动 > 用户当前」裁决。

#### Scenario: 缺省向后兼容

- **WHEN** `user/settings.json` 无 `festivalThemeEnabled` 与 `festivalManualThemeId`
- **THEN** 有效配置 SHALL 视为「节日自动开、无手动覆盖」，行为与现状一致

#### Scenario: 补丁写两个字段

- **WHEN** 通过 `patch_config` 写 `{"festivalThemeEnabled": false}` 或 `{"festivalManualThemeId": "<id>"}`
- **THEN** 写入 SHALL 成功且不报未知配置键，重启后该值 SHALL 保持

#### Scenario: 未知手动覆盖 id 回落

- **WHEN** 提交 `festivalManualThemeId` 为未安装 / 未启用主题包 id
- **THEN** 应用 SHALL NOT 崩溃，生效主题 SHALL 回落用户当前 `activeThemeId` 并出现一条可读告警

#### Scenario: 开关关闭停自动

- **WHEN** `festivalThemeEnabled` 为 `false`
- **THEN** 节日自动切换 SHALL 停用，生效主题 SHALL 为用户当前 `activeThemeId`

### Requirement: CF-11 灯宠配置字段与成长值

`AppConfig` SHALL 新增四个灯宠字段：`lampPetEnabled`（缺省 `None` = 开）、`lampPetMotionEnabled`（缺省 `None` = 开）、`lampPetSoundEnabled`（缺省 `None` = 关）、`lampPetSkinId`（缺省 `None` = 内置素盏）。四者 SHALL `skip_serializing_if = "Option::is_none"` 且 SHALL 同步登记 `nested_defaults()`，使 `patch_config` 补丁边界认键。`validate_config` SHALL 校验三个开关为 bool、`lampPetSkinId` 非空白；未知皮肤 id SHALL 由灯宠素材选择回落内置并告警，SHALL NOT 在 `validate_config` 报错（与 `activeThemeId` 同构）。

灯宠成长值（阅读 / 写作 / AI / 浏览积累）SHALL 是派生状态，落 `state/state.json`，SHALL NOT 进 user 层、SHALL NOT 归 `patch_config` 管（与 `recentFiles` / `scrollPositions` 同构）。成长值写失败 SHALL 降级为不积累，SHALL NOT 阻塞启动。

#### Scenario: 灯宠开关写入与回落

- **WHEN** 用户写入 `{"lampPetEnabled": false}`
- **THEN** 配置 SHALL 持久化该字段，重启后灯宠不显示；写前快照可由 `restore_snapshot` 恢复

#### Scenario: 补丁边界认灯宠键

- **WHEN** 通过 `patch_config` 写 `{"lampPetMotionEnabled": false}` 或 `{"lampPetSkinId": "<id>"}`
- **THEN** 补丁 SHALL 成功（键在 `nested_defaults()` 登记），不报未知键

#### Scenario: 未知皮肤 id 回落

- **WHEN** 用户写入 `{"lampPetSkinId": "unknown-skin"}`
- **THEN** `validate_config` SHALL 通过，灯宠 SHALL 回落内置默认素材并聚合一条告警

#### Scenario: 成长值不进 user 层

- **WHEN** 应用保存一次配置
- **THEN** `user/settings.json` SHALL NOT 含灯宠成长值，成长值 SHALL 只来自 `state/state.json`

