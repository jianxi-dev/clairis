# delta — extensions（plugin-invocation）

> 变更性质：MODIFIED `EXT-V2-1 manifest v2 字段与旧包兼容`（升 v4 开放 commands/skills，修正「v3 SHALL 拒绝」漂移）；MODIFIED `EXT-V2-2 贡献声明、命令目录校验与权限 scope 白名单`（贡献类型与 scope 扩展）；MODIFIED `EXT-V2-3 加载期投影与停用移除`（投影目标扩展）；MODIFIED `CP-4 manifest schema 扩展与旧包兼容`（json schema v4 与 execution 校验）；ADDED `X-5 插件命令与技能调用契约`。依据：总方案 §5.4，`docs/requirements/plugin-invocation/{requirements,input-package}.md`，`design.md` D1 / D2 / D3 / D5 / D7。

## MODIFIED Requirements

### Requirement: EXT-V2-1 manifest v2 字段与旧包兼容

扩展包 manifest SHALL 在既有 5 字段（`id`/`name`/`version`/`description`/`source`）之上支持 v2 字段：`schemaVersion`、`kind`、`contributes`、`permissions`、`minAppVersion`。`kind` SHALL 属于 `{config, registry, skill, theme, effect, asset, content}`；旧包缺省 `schemaVersion` SHALL 视为 1、缺省 `kind` SHALL 视为 `skill`、缺省 `contributes`/`permissions` SHALL 视为空。`source` SHALL 保留为声明元数据（仍校验属于 `builtin|ai|user`），但 SHALL NOT 参与启用态、贡献投影与 SKILL 注入的安全判断——信任标签以宿主计算的 `verifiedSource` 为准。

manifest SHALL 支持 `execution` 声明档（由宿主从 `contributes` 与 `commands[].execution` 推导，取值 `declarative|host|skill`），以及 `skills` / `commands` 两槽：`schemaVersion: 3` 的包二者必须为空数组（非空 SHALL 被拒并聚合告警）；`schemaVersion: 4` 的包 SHALL 正式解析两槽——`commands[]` 每条含 `{id, title, description?, icon?, keywords?, category?, contexts, execution, permissions?, confirmation?, surfaces}` 且 `id` SHALL 匹配 `plugin:<本包 id>:<command-id>`，`skills[]` 每条含 `{name, description?, triggers?}` 且引用包内 SKILL.md（包缺失 SKILL.md 的 skill 条目 SHALL 被拒）。旧 `schemaVersion`（1/2）包携带新字段（`execution`/`skills`/`commands` 等）SHALL 按未知字段告警并忽略（清空），SHALL NOT 拒绝整包；`schemaVersion > 4` SHALL 沿用「跳过贡献但保留包」降级。旧 5 字段包与 v3 空槽包的导入、列出与启用行为 SHALL 保持不变。

#### Scenario: 旧 5 字段包仍可用

- **WHEN** 用户导入一个只含 `id/name/version/description/source` 的包
- **THEN** 该包 SHALL 正常列出且默认启用，`kind` SHALL 显示为 `skill`，`contributes`/`permissions` SHALL 为空

#### Scenario: v2 包字段解析

- **WHEN** 用户导入一个含 `schemaVersion: 2`、`kind: "registry"`、非空 `contributes` 与 `permissions` 的包
- **THEN** 列表 SHALL 显示 `kind` 为 `registry` 与其声明的权限 scope 集合

#### Scenario: source 不再决定信任

- **WHEN** 用户包 manifest 写 `source: "builtin"`
- **THEN** 导入 SHALL 被拒并给出可读错误，该包 SHALL NOT 拿到内置徽章、SHALL NOT 被当作内置包静默跳过贡献

#### Scenario: v3 预留空槽非空拒收（语义不变）

- **WHEN** 某 `schemaVersion: 3` 包 manifest 写 `"skills": ["x"]` 或 `"commands": ["y"]`
- **THEN** 该包 SHALL 被拒并出现一条聚合告警；写 `"skills": []` / `"commands": []` 时 SHALL 正常列出

#### Scenario: v4 包 commands 正式解析

- **WHEN** 某 `schemaVersion: 4` 包声明 `commands: [{id: "plugin:demo:open-panel", title: "打开演示面板", contexts: ["always"], execution: "host", surfaces: ["palette"]}]`
- **THEN** 该包 SHALL 正常列出，命令 SHALL 进入合成目录并出现在 ⌘P；`id` 前缀非本包 id 时 SHALL 被拒并告警

#### Scenario: v4 skill 条目缺 SKILL.md 被拒

- **WHEN** 某 v4 包声明 skills 条目但包内无 SKILL.md
- **THEN** 该 skill 条目 SHALL 被拒并聚合告警，其余贡献不受影响

#### Scenario: 旧包携带新字段

- **WHEN** 一个 `schemaVersion: 1` 或 `2` 的包携带 `execution` 字段
- **THEN** 该包 SHALL 正常列出，并出现一条未知字段告警；宿主推导的 `execution` 仍 SHALL 生效

#### Scenario: v4 包在旧版本降级

- **WHEN** 一个 `schemaVersion: 4` 包被低于 v4 支持的宿主加载
- **THEN** 宿主 SHALL 跳过其贡献但保留包（提示版本过高），SHALL NOT 崩溃或半装

### Requirement: EXT-V2-2 贡献声明、命令目录校验与权限 scope 白名单

`contributes` SHALL 允许八类声明：菜单项（`menus`）、工具条项（`toolbar`）、主题 token（`theme`）、片段（`snippets`）、效果（`effects`）、素材（`assets`）、内容（`content`）、斜杠命令（`slash`）、选区动作（`selection`），以及 manifest 顶层 `commands` / `skills` 两槽的声明（以 `commands:declare` scope 门控）。既有四类校验语义不变：菜单项 `action` SHALL 存在于「内置命令目录 ∪ 本包 commands 声明」；主题 token 值形状按 token 名校验；片段 id 匹配 `[a-z0-9-]+`。每类贡献 SHALL 要求包声明对应权限 scope：`menus:add`、`toolbar:add`、`theme:write`、`snippets:add`、`effect:apply`、`asset:read`、`content:read`、`slash:add`、`selection:add`、`commands:declare`；未声明对应 scope 的贡献项 SHALL 被拒并聚合为一条告警，包本身 SHALL 仍列出。`slash` 条目 `{id, title, icon?, keywords?, contexts, execution}` 与 `selection` 条目 `{id, title, icon?, contexts, execution}` 的 `execution` SHALL 为 `host` 或 `skill` 两型之一，其它值 SHALL 被拒。

SKILL.md 注入门控不变：仅当包 `kind == "skill"` 或包声明 `skill:inject` scope 时才注入 agent 上下文；超长截断到上限并告警；设置页「将注入哪些 SKILL」清单保留。

#### Scenario: 缺 scope 的贡献被拒

- **WHEN** 某包声明工具条贡献但未声明 `toolbar:add`
- **THEN** 该工具条贡献 SHALL 被拒并出现一条聚合告警，其余已声明 scope 的贡献 SHALL 正常生效

#### Scenario: 未知命令 id 被拒

- **WHEN** 某包菜单项的 `action` 不在「内置目录 ∪ 本包声明」中
- **THEN** 该项 SHALL 被拒并告警，其余贡献 SHALL 不受影响

#### Scenario: radius/shadow 不再被颜色校验误拒

- **WHEN** 某包 theme 贡献写 `"radius": "8px"` 或 `"shadow": "0 1px 2px rgba(0,0,0,.2)"`
- **THEN** 该值 SHALL 被接受并生效；写 `"radius": "red"` 等非法形状时 SHALL 被拒并告警

#### Scenario: 非 skill 包默认不注入

- **WHEN** 一个启用包 `kind: "config"` 且未声明 `skill:inject`
- **THEN** 其 SKILL.md SHALL NOT 进入 agent 注入上下文，设置页清单 SHALL 把它列在「未注入」侧并显示原因

#### Scenario: 声明 scope 后注入

- **WHEN** 一个启用包 `kind: "config"` 且声明 `skill:inject`
- **THEN** 其 SKILL.md SHALL 进入注入上下文，设置页清单 SHALL 把它列在「已注入」侧

#### Scenario: slash/selection 缺 scope 被拒

- **WHEN** 某包声明 `slash` 贡献但未声明 `slash:add`
- **THEN** 该斜杠贡献 SHALL 被拒并聚合告警，包仍列出

#### Scenario: execution 非法值拒收

- **WHEN** 某包命令声明 `execution: "recipe"`
- **THEN** 该命令 SHALL 被拒并聚合告警（recipe/sandbox 未开放），其余命令不受影响

### Requirement: EXT-V2-3 加载期投影与停用移除

启用包的 `contributes` SHALL 在加载期投影到有效集合：菜单项进入 `menus` 面有效集合、工具条项进入 `html-toolbar` 面有效集合、主题 token 进入主题 token 应用输入、片段进入片段集合、`slash` 条目进入编辑器斜杠菜单「插件」分组（内置命令分组不变、不迁移）、`selection` 条目进入选区胶囊动作区、`commands` 命令与 `skills` 技能进入统一注册表与 ⌘P 面板。投影 SHALL NOT 写入用户面文件（`menus.default.json` / `icons.default.json` 等），SHALL NOT 修改默认文件。包停用后其全部贡献 SHALL 立即从有效集合移除（含 ⌘P 条目、斜杠分组、胶囊动作与键位有效性）；重新启用后恢复。

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某包的启用开关
- **THEN** 该包的菜单项、工具条项、主题 token、片段、斜杠条目、胶囊动作与 ⌘P 命令 SHALL 同时从界面消失，默认项 SHALL 不残留

#### Scenario: 不写用户面文件

- **WHEN** 某启用包含贡献菜单项
- **THEN** `user/menus.json` 与 `menus.default.json` SHALL 逐字节不变，投影只在加载期合成

#### Scenario: 停用后 ⌘P 与斜杠同步消失

- **WHEN** 停用某含 commands 与 slash 贡献的包后打开 ⌘P 与编辑器斜杠菜单
- **THEN** ⌘P SHALL NOT 列出该包命令，斜杠「插件」分组 SHALL 不含该包条目；重新启用后 SHALL 恢复

### Requirement: CP-4 manifest schema 扩展与旧包兼容

`manifest_json_schema` 的 `schemaVersion` enum SHALL 扩为 `[1, 2, 3, 4]`，`kind` enum 保持七类；`contributes_issues` 与 `accept_parts` SHALL 增 `commands` / `skills` / `slash` / `selection` 校验段；`derive_execution` SHALL 支持 `declarative|host|skill` 三档推导（`commands[].execution` 与 slash/selection 贡献参与推导），未知 `execution` 值 SHALL 拒收。未知 `kind` SHALL 仍被拒收。旧包（无新字段、`kind` 属既有七类、schemaVersion ≤ 3）SHALL 行为不变。新能力包 SHALL 沿用既有插件纪律：本地目录 / 本地 zip 安装、可禁用、卸载前确认 + 备份、零执行（`skill` 型由 Agent 经既有工具面执行）、无网络执行面。

#### Scenario: 未知 kind 仍拒收

- **WHEN** 导入一个 `kind: "widget"` 的包
- **THEN** manifest 校验 SHALL 拒收并给出「kind 不属于闭集」的错误

#### Scenario: 旧包行为不变

- **WHEN** 导入一个 `kind: "theme"`、无新字段的旧包
- **THEN** 该包 SHALL 与现状逐条一致地列出并激活

#### Scenario: execution 推导三档

- **WHEN** 某 v4 包仅声明 `execution: "skill"` 的命令
- **THEN** 包级推导 `execution` SHALL 为 `skill`；仅声明声明式贡献的包 SHALL 仍推导 `declarative`

## ADDED Requirements

### Requirement: X-5 插件命令与技能调用契约

v4 插件命令 SHALL 按两型执行：`host` 型 SHALL 引用宿主既有命令 id 或打开宿主面板，经统一注册表 `executeCommand` 执行，声明 `confirmation` 文本时 SHALL 在执行前弹出确认卡（展示命令名 / 插件名 / 确认文本，取消则不执行）；`skill` 型 SHALL 为零执行提示模板——从 ⌘P / 斜杠 / 选区 / Agent 技能目录触发时 SHALL 进入带技能上下文的 Agent 回合，展示插件名与所需权限，改文档 SHALL 只产生 Pending Suggestion（既有事务语义），SHALL NOT 直接写源文件。插件命令 id SHALL 命名空间化为 `plugin:<plugin-id>:<command-id>`；跨包引用、未声明引用、非两型 execution SHALL 全部拒绝并聚合告警。技能触发 SHALL 附加该技能全文到当轮上下文（沿用 8000 字截断上限），SHALL NOT 与注入背景叠加双份。

#### Scenario: host 命令确认卡

- **WHEN** 用户触发某声明 `confirmation` 的 `host` 型插件命令
- **THEN** SHALL 先弹确认卡（命令名 + 插件名 + 确认文本）；确认后 SHALL 执行；取消后 SHALL 不执行且无残留

#### Scenario: skill 命令进入 Agent 回合

- **WHEN** 用户从 ⌘P 触发某 `skill` 型插件命令
- **THEN** 右侧 Agent 边栏 SHALL 打开并进入带该技能上下文的回合，消息区 SHALL 标注插件名与所需权限

#### Scenario: skill 型不改源文件

- **WHEN** 技能回合产出文档修改意图
- **THEN** SHALL 只生成 Pending Suggestion（用户接受前源文件不变），SHALL NOT 出现直接写入

#### Scenario: 显式触发不叠加注入

- **WHEN** 某 `kind: "skill"` 包已被注入 prompt 背景，用户又显式从技能目录选择其技能
- **THEN** 当轮上下文 SHALL 只含一份该技能全文（显式附加），SHALL NOT 出现注入背景 + 显式附加的双份文本
