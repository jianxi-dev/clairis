# lamp-pet Specification

## Purpose
TBD - created by archiving change lamp-pet. Update Purpose after archive.
## Requirements
### Requirement: 灯宠 7 状态状态机

系统 SHALL 提供灯宠（灵灯）功能域，灯宠 SHALL 有且仅有 7 个状态：专注阅读 / AI 思考 / 写作模式 / 影音休闲 / 网页浏览 / 节日 / 休眠。同一时刻 SHALL 只有一个状态生效。状态推导 SHALL 是宿主行为，SHALL NOT 由 content 或 asset 包承载。

状态推导优先级 SHALL 为：用户显式交互（点击 / 长按）> 活动推导（当前活动类型）> 节日命中 > 闲置超时。状态转换触发 SHALL 包括：活动变化（打开文档 / 进入 AI / 播放媒体 / 网页加载 / 新建笔记）、时间（闲置超时 → 休眠；跨日重算节日）、交互（点击 / 长按 / 灯谜答对）、节日（命中 / 失效）。活动检测失败时 SHALL 保持上一状态，SHALL NOT 切到错误状态。

#### Scenario: 打开文档切专注阅读

- **WHEN** 用户打开一个文档 / PDF / Markdown 进入阅读
- **THEN** 灯宠 SHALL 切到「专注阅读」状态，渲染对应素材与台词

#### Scenario: AI 对话切 AI 思考

- **WHEN** 用户进入 AI 提问 / 生成 / 思路梳理
- **THEN** 灯宠 SHALL 切到「AI 思考」状态

#### Scenario: 节日命中切节日状态

- **WHEN** `today_festival_hits` 命中当日节日规则
- **THEN** 灯宠 SHALL 切到「节日」状态并选对应节日素材

#### Scenario: 闲置超时切休眠

- **WHEN** 用户闲置超过阈值且无活动
- **THEN** 灯宠 SHALL 切到「休眠」状态

#### Scenario: 活动检测失败保持上一状态

- **WHEN** 活动检测无法判定当前活动类型
- **THEN** 灯宠 SHALL 保持上一状态，SHALL NOT 切到错误状态

### Requirement: 灯宠素材走 asset 层

灯宠皮肤 / 光晕素材 SHALL 由 `kind=asset` 扩展包提供，沿用既有 asset 层边界（本地、限尺寸、限条目、无外链、无脚本）。状态→素材 id 的映射 SHALL 是宿主行为（初始内置映射：专注阅读→素盏、AI→灵灯光晕、写作→烛火、影音→暖光、网页→微光、节日→花灯、休眠→余光）。素材缺失时 SHALL 回落内置默认（素盏灵灯 + 内置光晕参数），SHALL NOT 崩溃或空白。

#### Scenario: 素材包可安装并生效

- **WHEN** 用户安装一个含灯宠皮肤素材的 `kind=asset` 包
- **THEN** 灯宠在对应状态 SHALL 渲染该素材

#### Scenario: 素材缺失回落内置默认

- **WHEN** 当前状态对应的素材 id 在已安装 asset 包中不存在
- **THEN** 灯宠 SHALL 回落内置默认素材，并聚合一条告警

### Requirement: 灯宠台词与灯谜走 content 层

灯宠台词（`type=line`）、典故卡（`type=allusion`）、诗词（`type=poem`）、灯谜（`type=riddle`）SHALL 由 `kind=content` 扩展包提供，沿用既有 content 层净化展示（不渲染任意 HTML / 不执行脚本 / 不加载外链）。状态→台词池的映射 SHALL 是宿主行为。点击灯宠 SHALL 从当前状态的台词池随机取一句展示；长按 SHALL 唤起既有 AI 入口（「点灯问智」）；灯谜 SHALL 复用既有 `festival` 模块出题与判分（计分是宿主行为，不进 content）。台词池缺失时 SHALL 回落内置默认台词。

#### Scenario: 点击随机台词

- **WHEN** 用户点击灯宠
- **THEN** 灯宠 SHALL 从当前状态的台词池随机展示一句台词

#### Scenario: 长按唤起 AI

- **WHEN** 用户长按灯宠
- **THEN** 系统 SHALL 唤起既有 AI 入口

#### Scenario: 灯谜复用 festival 判分

- **WHEN** 用户在灯谜面板作答
- **THEN** 系统 SHALL 复用既有 `festival` 模块出题与判分，content 包 SHALL 只承载题目数据

#### Scenario: 台词池缺失回落内置

- **WHEN** 当前状态的台词池在已安装 content 包中不存在
- **THEN** 灯宠 SHALL 回落内置默认台词，并聚合一条告警

### Requirement: 灯宠渲染与交互

灯宠 SHALL 是常驻小浮层（非模态、不抢焦点），渲染当前状态的素材与光晕动效。动画 SHALL 沿用 effect 层纪律：低强度呼吸光、无频闪、可关闭；动效频率上限为宿主常量（以 Rust 常量为单一真相源，不复制数值）。动画关闭时 SHALL 走静态灯宠（不渲染动效，仍显示素材）。

#### Scenario: 灯宠浮层渲染

- **WHEN** 灯宠开关开启且当前状态有对应素材
- **THEN** 界面 SHALL 出现灯宠浮层，渲染当前状态素材，不遮挡文档主体、不抢焦点

#### Scenario: 动画可关闭

- **WHEN** 用户关闭灯宠动画开关
- **THEN** 灯宠 SHALL 以静态形式显示（无呼吸光 / 光晕动效），素材仍可见

### Requirement: 灯宠配置字段与成长值

`AppConfig` SHALL 新增四个灯宠字段：`lampPetEnabled`（缺省 `None` = 开）、`lampPetMotionEnabled`（缺省 `None` = 开）、`lampPetSoundEnabled`（缺省 `None` = 关）、`lampPetSkinId`（缺省 `None` = 内置素盏）。四者 SHALL `skip_serializing_if = "Option::is_none"` 且 SHALL 同步登记 `nested_defaults()`。`validate_config` SHALL 校验三个开关为 bool、`lampPetSkinId` 非空白；未知皮肤 id SHALL 由灯宠素材选择回落内置并告警，SHALL NOT 在 `validate_config` 报错。

灯宠成长值（阅读 / 写作 / AI / 浏览积累）SHALL 是派生状态，落 `state/state.json`，SHALL NOT 进 user 层、SHALL NOT 归 `patch_config` 管。成长值写失败 SHALL 降级为不积累，SHALL NOT 阻塞启动。

#### Scenario: 灯宠开关写入与回落

- **WHEN** 用户写入 `{"lampPetEnabled": false}`
- **THEN** 配置 SHALL 持久化该字段，重启后灯宠不显示；写前快照可由 `restore_snapshot` 恢复

#### Scenario: 未知皮肤 id 回落

- **WHEN** 用户写入 `{"lampPetSkinId": "unknown-skin"}`
- **THEN** `validate_config` SHALL 通过，灯宠 SHALL 回落内置默认素材并聚合一条告警

#### Scenario: 成长值不进 user 层

- **WHEN** 应用保存一次配置
- **THEN** `user/settings.json` SHALL NOT 含灯宠成长值，成长值 SHALL 只来自 `state/state.json`

### Requirement: 灯宠节日联动

灯宠 SHALL 读既有 `today_festival_hits` 的命中结果，命中时切「节日」状态并选对应节日素材。灯宠 SHALL NOT 写 `activeThemeId`、SHALL NOT 调用 `resolve_festival_theme_id`——灯宠状态与主题切换是独立维度。节日失效（跨日 / 手动覆盖）时 SHALL 回到活动推导状态。

#### Scenario: 节日命中切节日状态

- **WHEN** 当日命中节日规则
- **THEN** 灯宠 SHALL 切「节日」状态并选对应节日素材，SHALL NOT 改变 `activeThemeId`

#### Scenario: 节日失效回到活动状态

- **WHEN** 跨日节日失效或用户手动覆盖主题
- **THEN** 灯宠 SHALL 回到活动推导状态

### Requirement: 灯宠零执行与边界

灯宠功能域 SHALL NOT 引入第三方依赖、SHALL NOT 引入网络执行面、SHALL NOT 新增第五层、SHALL NOT 改 token 层语义、SHALL NOT 改节日策略模型。灯宠素材 SHALL 沿用 asset 层门（本地、限尺寸、无外链、无脚本）；台词 / 典故 / 灯谜 SHALL 沿用 content 层净化展示。

#### Scenario: 零执行边界

- **WHEN** 灯宠渲染素材与台词
- **THEN** 素材 SHALL 来自本地 asset 包，台词 SHALL 经净化展示，SHALL NOT 执行脚本、SHALL NOT 加载外链、SHALL NOT 发起网络请求

