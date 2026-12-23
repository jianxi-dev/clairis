# extensions — 数据文件扩展点当前规格

## Purpose

P0 只做「放一个文件到某个目录就生效」的三类扩展：`snippets`（斜杠菜单额外命令）、
`templates`（新建页模板）、`theme.toml`（主题 token 覆盖），外加内置能力的幂等开关。
数据文件不执行任何代码，单文件非法只跳过该文件。

## 设计来源与参考

- `openspec/changes/extension-points/design.md`（D1–D6）
- `docs/research/technical/plugin-management-benchmark.md`
- Rust 侧实现：`src-tauri/src/extensions.rs`；前端：`src/lib/extensions/`、`src/editors/user-extensions.ts`
## Requirements
### Requirement: X-1 数据文件扩展点

系统 SHALL 从 `~/.config/clairis/snippets/*.md` 与 `~/.config/clairis/templates/*.md` 读取用户扩展，且 SHALL NOT 执行其中的任何代码。snippets SHALL 以 frontmatter 声明的 `id`/`label`/`keywords` 出现在斜杠菜单中，插入 SHALL 为单事务且可撤销；templates SHALL 以文件名作为模板名，并支持 `{{date}}` 与 `{{title}}` 两个占位符。单个文件格式非法 SHALL 只跳过该文件并记录原因，不得影响其它文件或启动。

#### Scenario: 放入 snippet 即可用

- **WHEN** 用户把带 `id/label` frontmatter 的 Markdown 放进 `~/.config/clairis/snippets/`
- **THEN** 斜杠菜单 SHALL 出现该命令，插入后源码等于文件正文，其余行逐字节不变

#### Scenario: 非法文件隔离

- **WHEN** 同一目录里有一个缺少 `id` 的文件
- **THEN** 该文件 SHALL 被跳过并在设置里列出原因，其它扩展 SHALL 正常可用

#### Scenario: 模板占位替换

- **WHEN** 用户选择名为 `周报` 的模板新建文件 `2026-11-02.md`
- **THEN** `{{title}}` SHALL 替换为 `2026-11-02`，`{{date}}` SHALL 替换为当天日期，未知占位符原样保留

### Requirement: X-2 主题 token 覆盖

系统 SHALL 支持 `~/.config/clairis/theme.toml` 覆盖内置设计 token；只接受已声明的 `--app-*` 名与合法颜色值，未知键或非法值 SHALL 被忽略并聚合为一条告警，不得导致样式崩溃或应用启动失败。

#### Scenario: 合法覆盖生效

- **WHEN** `theme.toml` 写入 `accent = "#c2410c"`
- **THEN** 界面的 `--app-accent` SHALL 生效，内置 CSS 文件不被修改

#### Scenario: 非法值被忽略

- **WHEN** `theme.toml` 写入 `accent = "url(http://evil)"` 或未声明的键
- **THEN** 该键 SHALL 被忽略，其余合法键仍生效，并产生一条聚合告警

### Requirement: X-3 核心能力开关

系统 SHALL 为内置能力提供幂等的 `enable()/disable()`，默认全开，入口位于设置深处，不出现常驻 UI、弹窗或红点。关闭能力 SHALL 移除其扩展与监听，但 SHALL NOT 删除用户数据。

#### Scenario: 关闭再打开

- **WHEN** 用户关闭「图表水合」后再打开
- **THEN** 关闭后图不再渲染、源码仍可见；重新打开后恢复渲染，且不出现重复监听或重复 DOM

#### Scenario: 默认全开

- **WHEN** 用户首次安装并未进入设置
- **THEN** 所有内置能力 SHALL 处于开启状态，界面上 SHALL NOT 出现任何常驻开关入口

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

#### Scenario: 预留空槽非空拒收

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

### Requirement: EXT-V2-4 启用态归属

启用态 SHALL 由 `settings.extensions.<id>.enabled` 承载（`AppConfig.extensions`）。读取优先级 SHALL 为：`settings.extensions.<id>.enabled` > 包目录内旧 `.disabled` 标记 > 默认启用。旧 `.disabled` 标记 SHALL 只读兼容、不被清除。`patch_config` 写 `extensions.<id>.enabled` SHALL 成功（该键须在补丁写边界白名单内可见）。

#### Scenario: settings 优先于旧标记

- **WHEN** 某包目录含 `.disabled` 标记但 `settings.extensions.<id>.enabled` 为 `true`
- **THEN** 该包 SHALL 视为启用，标记文件 SHALL 保留不被删除

#### Scenario: 补丁写启用态

- **WHEN** 通过 `patch_config` 写 `{"extensions": {"<id>": {"enabled": false}}}`
- **THEN** 写入 SHALL 成功且不报未知配置键，该包贡献 SHALL 随即移除

### Requirement: EXT-V2-5 零代码执行与 minAppVersion 拒绝路径

扩展包贡献 SHALL 仅为 JSON 声明，宿主 SHALL NOT 执行包内任何内容。`minAppVersion` 高于宿主应用版本时，该包的全部贡献 SHALL 被跳过并聚合为一条告警，SHALL NOT 崩溃、SHALL NOT 影响其他包。等于或低于宿主版本时 SHALL 正常生效。

#### Scenario: 版本过高跳过并告警

- **WHEN** 某包 `minAppVersion` 高于当前宿主版本
- **THEN** 该包贡献 SHALL 全部跳过，设置页 SHALL 出现一条可读告警，其他包 SHALL 正常生效

#### Scenario: 零代码执行

- **WHEN** 审查贡献消费路径
- **THEN** 宿主 SHALL 只读取 JSON 声明并投影，SHALL NOT 执行包内脚本、命令或任何内容

### Requirement: EXT-V2-6 卸载确认与备份

卸载扩展包与 AI 同 id 重新生成 SHALL 先备份、后删除：备份为目标包整目录复制到 `snapshots/extensions/<id>-<时间戳>/`（含 `manifest.json` 与 `SKILL.md`），备份成功后才执行删除；备份失败 SHALL 中止操作且旧包保持原状。设置页「卸载」SHALL 先展示确认卡，列出将删除的包名与贡献类别，用户确认后才执行。AI 同提示词重新生成同 id 包 SHALL 复用同一备份路径，不再「先删后写」。备份可从 `snapshots/extensions/<id>-<时间戳>/` 复制回 `extensions/<id>/` 恢复。

#### Scenario: 卸载前备份可恢复

- **WHEN** 用户在设置页点击某包的「卸载」并在确认卡上确认
- **THEN** `snapshots/extensions/<id>-<时间戳>/` SHALL 存在且含 `manifest.json` 与 `SKILL.md`，随后包目录才被删除；从备份复制回 `extensions/<id>/` 后该包 SHALL 重新列出且贡献恢复

#### Scenario: 备份失败中止

- **WHEN** 备份目标无法写入（如磁盘错误）
- **THEN** 卸载 SHALL 中止、旧包 SHALL 保持原状，界面 SHALL 出现可读错误

#### Scenario: 取消卸载

- **WHEN** 用户在确认卡上取消
- **THEN** 包 SHALL 保持原状，不产生备份也不删除

### Requirement: EXT-V2-7 extensions/ 文件指纹 watcher

宿主 SHALL 对 `extensions/` 下每个包的 `manifest.json` 与 `SKILL.md` 建立 per-file `(mtime, len)` 指纹并轮询；任一文件指纹变化时 SHALL 发 `extensions-changed` 事件，前端重载扩展与数据面。目录级 mtime SHALL NOT 作为判据（原地编辑不改变目录 mtime）。无指纹变化时 SHALL NOT 发事件。

#### Scenario: 原地编辑 SKILL 立即生效

- **WHEN** 用户在磁盘上原地编辑某启用包的 `SKILL.md` 且不重启应用
- **THEN** 宿主 SHALL 在轮询窗口内发 `extensions-changed`，设置页预览与注入上下文 SHALL 反映新内容

#### Scenario: 原地编辑 manifest 生效

- **WHEN** 用户在磁盘上原地编辑某包的 `manifest.json`（如改 `contributes`）
- **THEN** 列表与贡献投影 SHALL 在轮询窗口内随之更新，无需重启

#### Scenario: 无变化不刷屏

- **WHEN** 包内文件未发生任何变化
- **THEN** 宿主 SHALL NOT 发 `extensions-changed`

### Requirement: MIG-1 环境迁移包导出

应用 SHALL 提供「导出环境」能力，把用户环境打成单个迁移包 zip，落到 `exports/migration-<RFC3339>.zip`（`<config_base>/exports/`）。迁移包内容 SHALL 含：`user/settings.json`、`extensions/`（全部用户包，含 `manifest.json` / `SKILL.md` / `.disabled`，不含 `.verified-source` sidecar）、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、快速捕获收件箱（`~/documents/inbox/`，含 `archive/`）。包内 SHALL 附迁移包 `manifest.json`，声明迁移包 `schemaVersion`（首版 1）与导出时宿主版本。

导出 SHALL 复用扩展包 zip 纪律：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限；任一超限 SHALL 使导出整体失败并聚合一条告警，SHALL NOT 产生部分 zip 文件。

迁移包明确不含：用户文档（Markdown 本体）、生成物 / 导出物（`exports/` 等）、`state/state.json`、API key（ADR 0005）、`defaults/`。导入方 SHALL NOT 假设这些条目存在。

#### Scenario: 导出含全部用户环境条目

- **WHEN** 用户在设置页「高级」分区点击「导出环境」
- **THEN** `exports/migration-<RFC3339>.zip` SHALL 存在，包内含 `user/settings.json`、`extensions/`、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、`inbox/`（含 `archive/`）与迁移包 `manifest.json`

#### Scenario: 排除项不入包

- **WHEN** 检查迁移包内容
- **THEN** 包内 SHALL NOT 含用户文档、`state/state.json`、API key、`exports/` 自身、`defaults/`

#### Scenario: 超限整体失败

- **WHEN** 导出时条目数或体积超过 zip 上限
- **THEN** 导出 SHALL 整体失败并出现一条聚合告警，`exports/` 下 SHALL NOT 留下部分 zip

### Requirement: MIG-2 导入安全边界与版本策略

应用 SHALL 提供「导入环境」能力。前端 invoke SHALL 只传「迁移导入」种类，路径 SHALL 由 Rust 侧文件对话框产生（O5 边界）。解压 SHALL 复用扩展包 zip 纪律：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限；SHALL NOT 恢复任何可执行内容（零执行铁律）。

迁移包 `manifest.json` 的 `schemaVersion` 高于宿主支持时，该包 SHALL「跳过贡献但保留包」并聚合一条告警。`settings.json` 导入 SHALL 走既有 `save_config` 校验门（字段级白名单 + 快照 + 原子写），SHALL NOT 绕过。新版本导出 → 旧版本导入时，未知字段 SHALL 被校验门拒绝并聚合告警，其余字段 SHALL 正常落盘；旧 → 新 SHALL 由 defaults 深合并补齐新字段。

#### Scenario: 前端只传种类

- **WHEN** 用户触发「导入环境」
- **THEN** 前端 invoke SHALL 只传导入种类，路径由 Rust 侧对话框产生

#### Scenario: 零执行与非法条目

- **WHEN** 迁移包含符号链接条目或绝对路径 / `..` 条目
- **THEN** 该条目 SHALL 被拒并聚合告警，解压产物 SHALL NOT 含任何可执行脚本

#### Scenario: 版本过高跳过贡献但保留包

- **WHEN** 迁移包 `manifest.json` 的 `schemaVersion` 高于宿主支持
- **THEN** 该包贡献 SHALL 被跳过、包 SHALL 保留，并出现一条聚合告警

#### Scenario: settings 走校验门

- **WHEN** 迁移包含未知字段的 `settings.json`
- **THEN** 未知字段 SHALL 被 `save_config` 校验门拒绝并聚合告警，已知字段 SHALL 正常落盘

### Requirement: MIG-3 事务级全环境快照与回退

迁移导入 SHALL 在应用阶段开始前，对 `user/`、`extensions/`、`theme.toml`、`snippets/`、`templates/` 做一次事务级全环境快照，落到独立命名空间 `snapshots/migration-<RFC3339>/`；快照 SHALL 含 `manifest.json`（条目清单 + 字节数），并 SHALL 作为快照完整性提交点（最后写入）。快照阶段任一步失败 SHALL 删除该命名空间且迁移 SHALL NOT 开始（此时用户文件未被改动）。

应用阶段失败或用户触发恢复时，应用 SHALL 校验目标快照 `manifest.json` 完整后逆序逐文件回退（先 `extensions/`，再 `user/`，再 `theme.toml`/`snippets/`/`templates/`），每文件走原子写。回退前 SHALL 再拍一份 `reason=pre-restore` 迁移快照，使回退本身可再回滚。不完整快照 SHALL 被拒并报告。

迁移快照 SHALL NOT 合并既有单文件 `restore_config_snapshot` 与单面 `restore_surface_snapshot` 的语义；既有两套快照入口、命名空间与保留策略 SHALL 保持不变。迁移快照 SHALL NOT 被自动 prune。

#### Scenario: 导入前快照

- **WHEN** 用户确认导入且应用阶段即将开始
- **THEN** `snapshots/migration-<RFC3339>/` SHALL 存在且含 `manifest.json` 与上述覆盖范围

#### Scenario: 快照失败不开始

- **WHEN** 快照阶段任一步失败（如磁盘错误）
- **THEN** 该命名空间 SHALL 被删除，迁移 SHALL NOT 开始，用户文件 SHALL 保持原样

#### Scenario: 一键回退

- **WHEN** 应用阶段失败或用户从迁移快照触发恢复
- **THEN** `user/` 与 `extensions/` SHALL 逐字节回到快照值，回退前 SHALL 产生 `reason=pre-restore` 快照

#### Scenario: 不完整快照拒回退

- **WHEN** 目标快照缺 `manifest.json` 或与清单不符
- **THEN** 回退 SHALL 被拒并报告，用户环境 SHALL 保持原样

### Requirement: MIG-4 冲突 diff 确认与同名包替换

导入前应用 SHALL 扫描迁移包条目与当前环境，产出「新增 / 覆盖 / 跳过」diff 摘要，设置页 SHALL 展示该摘要并等用户确认后才落盘；用户取消时 SHALL NOT 产生任何写入。

同名扩展包默认 SHALL「导入版替换 + 旧版进备份」（备份到 `snapshots/extensions/<id>-<时间戳>/`，含 `manifest.json` 与 `SKILL.md`）；备份失败 SHALL 中止操作且旧包保持原状。

#### Scenario: 确认才落盘

- **WHEN** 设置页展示导入 diff 摘要
- **THEN** 摘要 SHALL 列出将新增 / 覆盖 / 跳过的条目；用户取消后环境 SHALL 逐字节不变；确认后才落盘

#### Scenario: 同名包替换备份

- **WHEN** 导入包与当前环境存在同名扩展包且用户确认
- **THEN** 旧包 SHALL 先备份到 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败时旧包 SHALL 保持原状且导入中止

### Requirement: MIG-5 设置页入口与可逆

设置页「高级」分区 SHALL 新增「导出环境」「导入环境」两个动作。迁移快照 SHALL 与既有配置快照分列（按 `migration-` 前缀识别），并提供一键恢复入口。导入 / 回退完成后 SHALL 触发既有 `config-changed` / `surfaces-changed` / `extensions-changed` 事件，前端 SHALL 在 1 秒内重载。

#### Scenario: 高级分区入口

- **WHEN** 用户打开设置页「数据与备份」分类的「高级」分区
- **THEN** SHALL 出现「导出环境」「导入环境」两个动作；导出成功 SHALL 给出可读提示

#### Scenario: 迁移快照一键恢复

- **WHEN** 用户从迁移快照列表选择一份并确认恢复
- **THEN** 环境 SHALL 回到该快照值，前端 SHALL 在 1 秒内收到对应事件并重载

#### Scenario: 取消不写入

- **WHEN** 用户在导入确认卡上取消
- **THEN** 环境 SHALL 保持原状，不产生备份也不落盘

### Requirement: SP-1 批量换装底座（多面导出包 / 跨面 diff / 原子应用 / 整套回滚）

应用 SHALL 提供批量换装底座，把当前全部已登记数据面（`SURFACES` 表）的用户覆盖导出为单个 profile 包 zip，落到 `exports/profile-<RFC3339>.zip`（`<config_base>/exports/`）。包内 SHALL 附 `manifest.json`（`schemaVersion`（首版 1）+ 宿主版本 + 面清单）。导出 SHALL 复用扩展包 zip 纪律：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限；任一超限 SHALL 使导出整体失败并聚合一条告警，SHALL NOT 产生部分 zip 文件。

导入前应用 SHALL 扫描包内面覆盖与当前环境，逐面产出「新增 / 覆盖 / 跳过」diff 摘要，设置页 SHALL 展示该摘要并等用户确认后才落盘；用户取消时 SHALL NOT 产生任何写入。应用 SHALL 原子化：先对全部数据面拍联合快照（SP-1 整套回滚），再逐面写；任一面写失败 SHALL 整套回滚到联合快照，SHALL NOT 出现多文件半写。

应用 SHALL 在应用阶段开始前对全部数据面用户覆盖拍联合快照，落到独立命名空间 `snapshots/profile-<RFC3339>/`（含 `manifest.json` 完整性清单，最后写入作提交点）。应用阶段失败或用户触发恢复时，应用 SHALL 校验目标快照 `manifest.json` 完整后逆序逐文件 `atomic_write` 回退；回退前 SHALL 再拍一份 `reason=pre-restore` 联合快照。不完整快照 SHALL 被拒并报告。联合快照 SHALL NOT 被自动 prune。

#### Scenario: 导出含全部数据面用户覆盖

- **WHEN** 用户在设置页触发「导出 profile 包」
- **THEN** `exports/profile-<RFC3339>.zip` SHALL 存在，包内含全部已登记面的用户覆盖与 `manifest.json`；SHALL NOT 含 `user/settings.json`（非面部分）/ `extensions/` / `snippets/` / `templates/` / `theme.toml` / `state/state.json` / API key

#### Scenario: 超限整体失败

- **WHEN** 导出时条目数或体积超过 zip 上限
- **THEN** 导出 SHALL 整体失败并出现一条聚合告警，`exports/` 下 SHALL NOT 留下部分 zip

#### Scenario: 跨面 diff 确认才落盘

- **WHEN** 设置页展示导入 diff 摘要
- **THEN** 摘要 SHALL 逐面列出将新增 / 覆盖 / 跳过的项；用户取消后环境 SHALL 逐字节不变；确认后才落盘

#### Scenario: 原子应用失败整套回滚

- **WHEN** 应用中途某一面写失败
- **THEN** 全部数据面用户覆盖 SHALL 回到应用前状态（联合快照回退），SHALL NOT 出现多文件半写

#### Scenario: 整套回退

- **WHEN** 应用阶段失败或用户从联合快照触发恢复
- **THEN** 全部数据面用户覆盖 SHALL 逐字节回到快照值，回退前 SHALL 产生 `reason=pre-restore` 快照

### Requirement: SP-2 presentation profile（命名第一阶段）

应用 SHALL 引入 `activeProfileId` 选择层。默认面 SHALL 保持不变；profile SHALL 只存按稳定 id 的局部覆盖层（`{id, label, overrides: {<面 id>: <局部覆盖项>}}`），SHALL NOT 是替换文件集。`activeProfileId` SHALL 存于 `user/settings.json`（缺省 `default`，表示无 profile，默认面原样生效）。切换 profile 时应用 SHALL 把该 profile 的局部覆盖层按各面既有 `merge` 策略并入对应面的有效集合；未覆盖的面 SHALL 保持不变。`activeProfileId` SHALL 持久化，重启后保持。

导入 profile 包 SHALL 先 diff 再原子应用、应用前联合快照（复用 SP-1）：把 `profiles/<id>.json` 落入 `profiles/`，并在用户确认后把 `activeProfileId` 切到导入的 profile。这是「命名方案」第一步（只覆盖已文件化的面），SHALL NOT 涉及产品更名（bundle id / 签名 / 数据目录迁移另立设计）。

#### Scenario: 切换 profile 生效局部覆盖

- **WHEN** 用户把 `activeProfileId` 切到某 profile
- **THEN** 该 profile `overrides` 覆盖的面对应项 SHALL 生效，未覆盖的面 SHALL 保持不变

#### Scenario: 切回默认

- **WHEN** 用户把 `activeProfileId` 切回 `default`
- **THEN** 全部面 SHALL 回到默认有效集合

#### Scenario: 导入 profile 先 diff 再应用

- **WHEN** 用户导入一个 profile 包并确认
- **THEN** `profiles/<id>.json` SHALL 存在，`activeProfileId` SHALL 切到该 profile；取消后环境 SHALL 不变；导入失败 SHALL 可整套回退

#### Scenario: 持久化

- **WHEN** 用户切换 profile 后重启应用
- **THEN** `activeProfileId` SHALL 保持切换后的值，对应面覆盖 SHALL 仍生效

### Requirement: TP-1 主题包（kind=theme）与内置主题收编

扩展包 `kind` 闭集 SHALL 由 `{config, registry, skill}` 扩为 `{config, registry, skill, theme}`。`kind=theme` 的包 SHALL 复用 `contributes.theme`，一包一套 token，作为可激活的整套主题基底。主题包 `contributes.theme` 的每个 token SHALL 经 `normalize_token_key` + `is_valid_token_value` 校验（颜色 / `radius` / `shadow` 按名分派），非法项 SHALL 被拒并聚合一条告警，包本身 SHALL 仍列出。主题包 SHALL 声明 `theme:write` scope，缺 scope 的贡献 SHALL 被拒并告警。

内置默认主题 SHALL 收编为 builtin 主题包 `builtin-theme`（`kind=theme`，`contributes.theme` = 现有默认 token 集），`verified_source=builtin`，作为基底与兜底。包 id SHALL 沿用 `[a-z0-9-]+` 与 `builtin-` 占用检查。

#### Scenario: kind=theme 包可导入并列出

- **WHEN** 用户导入一个 `kind: "theme"`、含合法 `contributes.theme` 的包
- **THEN** 该包 SHALL 正常列出且可激活，其 token 作为一整套基底参与生效集合

#### Scenario: 非法 token 被拒但包仍列出

- **WHEN** 某 `kind=theme` 包的 `contributes.theme` 含未声明键或非法值（如 `accent = "url(http://evil)"`）
- **THEN** 该 token SHALL 被拒并出现一条聚合告警，其余合法 token 与该包 SHALL 正常列出

#### Scenario: 内置主题作为兜底

- **WHEN** 系统无任何激活主题包
- **THEN** 生效 token SHALL 为 `builtin-theme` 的整套默认 token，设置页主题列表 SHALL 显示内置主题

### Requirement: TP-2 activeThemeId 选择层与省略即派生

系统 SHALL 引入 `activeThemeId`（`user/settings.json` 顶层，缺省 `None` = 内置基底）。生效 token 的合并顺序 SHALL 为：**内置基底主题 → 当前激活主题包（整套）→ `theme.toml`**（后者覆盖前者）。未激活的主题包 SHALL NOT 参与生效集合。`activeThemeId` 指向的包必须已启用，否则 SHALL 回落内置基底并聚合一条告警；未知 id SHALL 同样回落 + 告警，不阻塞启动。

主题包 SHALL 只需声明关键 token（`--app-bg` / `--app-text` / `--app-accent` 等），其余 token SHALL 按 `docs/design/system/spec.md` 的语义关系派生；派生缺失关键 token 时 SHALL 回落内置基底对应值并聚合告警。派生结果 SHALL 仍被 `theme.toml` 覆盖。

`activeThemeId` 若为 `skip_serializing_if = "Option::is_none"` 的顶层字段，SHALL 同步登记进 `nested_defaults()`，使 `patch_config` 不误判为未知键。

#### Scenario: 切换激活包生效整套基底

- **WHEN** 用户把 `activeThemeId` 切到某主题包
- **THEN** 该包整套 token SHALL 生效（覆盖内置基底），未激活包 token SHALL 不出现，前端 1 秒内重建 token 表

#### Scenario: 省略即派生

- **WHEN** 某激活主题包只声明 `--app-bg` / `--app-text` / `--app-accent`
- **THEN** 其余 token SHALL 按 spec 语义关系派生补齐，视觉与包声明一致

#### Scenario: 未知 id 回落

- **WHEN** `activeThemeId` 指向未知或未启用的包
- **THEN** 生效 token SHALL 回落内置基底，出现一条可读告警，应用 SHALL NOT 崩溃或阻塞启动

#### Scenario: 补丁写 activeThemeId

- **WHEN** 通过 `patch_config` 写 `{"activeThemeId": "<id>"}`
- **THEN** 写入 SHALL 成功且不报未知配置键，重启后 `activeThemeId` 保持

### Requirement: TP-3 主题 token 对比度与合法性机检

导入 / AI 生成 / 激活切换时，系统 SHALL 对「激活包 + `theme.toml`」的最终 token 集合跑机检：

1. **单色值**：token 值必须是单一颜色字面量（`#rgb` / `#rrggbb` / `rgb()` / `rgba()` / `hsl()` / `hsla()` / 具名色），复用 `is_valid_color`。
2. **禁函数式值**：SHALL 拒绝 `url(` / `expression(` / `var(` 等可注入 CSS 的值。
3. **前景 / 背景对比**：语义色对下限 SHALL 引 `docs/design/system/spec.md` §7.8（正文 4.5 / 大字 3 / 增强 7 三档），不在此复制数值。

不达标处置 SHALL 为：该 token 回退默认值并聚合一条告警，SHALL NOT 整包拒绝。`radius` / `shadow` SHALL 消费既有 `is_valid_token_value` 的名分派校验。

#### Scenario: 非法值回退并告警

- **WHEN** 某 token 值为 `url(http://evil)` 或未声明的函数式值
- **THEN** 该 token SHALL 被拒并聚合告警，其余合法 token SHALL 正常生效

#### Scenario: 对比不达标回退默认

- **WHEN** 某语义色对的 WCAG 对比度低于 §7.8 下限
- **THEN** 该 token SHALL 回退默认值并聚合一条告警，整套主题 SHALL 仍可用

### Requirement: TP-4 P1-8 冲突合并规则

主题 / 片段重复 SHALL NOT 再「先到先得静默」。manifest SHALL 支持可选 `priority`（整数，缺省 0）；同 key 冲突时 `priority` 高者胜，**包 id 顺序 SHALL NOT 隐式决定胜负**。manifest SHALL 支持显式 `conflicts` 声明（同 id / 同 key 的已知冲突列表）；未声明 `priority` 且无显式冲突声明时，SHALL 回落内置基底并聚合一条告警。被覆盖 / 被丢弃的项 SHALL 走既有 `warnings` 通道聚合，SHALL NOT 静默丢弃。片段同 id 重复 SHALL 沿用 id 去重并聚合告警。

#### Scenario: priority 裁决

- **WHEN** 两个主题包声明同 key 不同 `priority`
- **THEN** `priority` 高者 SHALL 生效，包列表顺序变化 SHALL NOT 改变胜负结果

#### Scenario: 无声明冲突回落

- **WHEN** 两个主题包声明同 key、同 `priority` 且无显式 `conflicts`
- **THEN** 该 key SHALL 回落内置基底并出现一条聚合告警，SHALL NOT 静默先到先得

#### Scenario: 冲突可观测

- **WHEN** 任一冲突发生
- **THEN** 被覆盖 / 被丢弃的项 SHALL 在告警中可读列出，无冲突时 SHALL NOT 产生告警

### Requirement: TP-5 设置页主题管理入口

设置页「外观」分区 SHALL 新增主题列表（内置 / 已安装 / 导入）+ 一键切换（写 `activeThemeId`）+ 从文件导入。切换 SHALL 触发 `config-changed` / `extensions-changed`，前端 1 秒内重载。导入时前端 invoke SHALL 只传导入种类，路径 SHALL 由 Rust 侧对话框产生（O5 边界）；导入后主题包 SHALL 落 `extensions/<id>/` 并可激活。同 id 冲突 SHALL 遵循 TP-4。系统 SHALL NOT 提供主题市场、常驻 UI 或边栏零弹窗。

#### Scenario: 一键切换

- **WHEN** 用户在设置页「外观」选择某主题包
- **THEN** `activeThemeId` SHALL 切到该包，对应 token 生效，前端 1 秒内重载；切回内置基底后默认 token 恢复

#### Scenario: 从文件导入

- **WHEN** 用户触发「从文件导入」并选定一个主题包文件
- **THEN** 前端 invoke 只传导入种类、路径由 Rust 侧产生；导入后包出现在主题列表且可激活；非法包被拒并聚合告警

### Requirement: TP-6 与 theme.toml 的关系（基底 + 覆盖）

`theme.toml` SHALL 保持**最高优先级覆盖层**，维持现状语义（白名单 token + AI 可直写 + 扫描即生效）。主题包与 `theme.toml` 是「基底 + 覆盖」关系：主题包提供成套基底，`theme.toml` 只覆盖 token 值。系统 SHALL NOT 迁移或废弃 `theme.toml`，SHALL NOT 双写（`theme.toml` 不承载主题包文件、不复制激活包内容）。`theme`（明暗模式）字段语义 SHALL 保持不变。

#### Scenario: theme.toml 覆盖激活包

- **WHEN** 激活某主题包且 `theme.toml` 含同名 token
- **THEN** `theme.toml` 的值 SHALL 覆盖激活包值，`theme.toml` 文件本身 SHALL 不被改写

#### Scenario: 无双写

- **WHEN** 检查 `theme.toml` 与激活主题包
- **THEN** `theme.toml` SHALL 只含 token 值覆盖，SHALL NOT 含主题包文件副本；`theme` 字段行为 SHALL 与现状一致

### Requirement: CT-1 竞品主题格式解析与语义映射

系统 SHALL 提供竞品主题导入器，把三种竞品主题格式解析为标月主题包（`kind=theme`）：

- **Obsidian**：CSS 变量片段（`--background-primary` / `--background-secondary` / `--background-modifier-border` / `--text-normal` / `--text-muted` / `--text-faint` / `--interactive-accent` 等）。
- **Typora**：CSS 主题（`#write` / `:root` / `.theme` 选择器的变量与颜色声明，如 `--bg-color` / `--text-color` / `--code-background`）。
- **VSCode**：JSON 主题（`colors` 的 `editor.background` / `editor.foreground` / `sideBar.background` / `focusBorder` 等，与 `tokenColors` 的 `settings.foreground` / `settings.background`）。

每种格式 SHALL 维护一张**语义映射表**（宿主常量，非用户可配置面），把竞品颜色角色映射到 13 个已声明 `--app-*` token 的子集。映射 SHALL 按语义固定，SHALL NOT 按出现顺序或包 id 顺序决定。

任何无法映射到已声明 token 的竞品项 SHALL 被丢弃并聚合一条告警（含来源格式与原始键名），SHALL NOT 猜测映射、SHALL NOT 静默丢弃。映射后的 token 值 SHALL 过既有 `normalize_token_key` + `is_valid_token_value`（颜色 / `radius` / `shadow` 按名分派）；不能归一为单一颜色字面量的值（`var(--x)` / `url(...)` / 渐变等）SHALL 被丢弃并告警。映射结果为空（一个 token 都未映射上）SHALL 拒绝导入并给出可读错误，SHALL NOT 落盘。

解析产物 SHALL 与既有主题包同构：`kind=theme`、`contributes.theme`（`--app-*` token 子集）、`source: "user"`。`radius` / `shadow` SHALL NOT 参与竞品映射（竞品格式无对应语义角色），沿用内置基底默认，且不产生丢弃告警。

#### Scenario: Obsidian 变量映射

- **WHEN** 导入一个含 `--background-primary` / `--text-normal` / `--interactive-accent` 的 Obsidian CSS 片段
- **THEN** 这些变量 SHALL 按语义映射到对应 `--app-*` token，产出 `kind=theme` 的 `contributes.theme`

#### Scenario: 无法映射项丢弃并告警

- **WHEN** 竞品主题含无法映射到任何已声明 token 的颜色角色
- **THEN** 该项 SHALL 被丢弃并出现一条聚合告警（含来源格式与原始键名），其余可映射 token SHALL 正常产出

#### Scenario: 形状非法值丢弃

- **WHEN** 某竞品颜色值为 `var(--x)` / `url(...)` / 渐变等不能归一为单一颜色字面量的写法
- **THEN** 该 token SHALL 被丢弃并聚合告警，其余合法 token SHALL 正常产出

#### Scenario: 映射结果为空拒绝

- **WHEN** 竞品主题没有任何可映射到已声明 token 的颜色角色
- **THEN** 导入 SHALL 被拒绝并给出可读错误，`extensions/` SHALL 不产生新包

### Requirement: CT-2 导入前映射 diff 预览与确认落盘

导入前系统 SHALL 先执行**只读**预览（`preview_competitor_theme_import_at`），产出映射 diff，包含三分类：

- `mapped`：竞品项 → 标月 token + 值；
- `discarded`：无法映射 / 形状非法被丢弃的项（含可读原因）；
- `conflict`：目标 `extensions/<id>/` 已存在（将按 MIG-4 替换 + 旧版备份）。

设置页 SHALL 展示该 diff 并等用户确认后才落盘；用户取消时环境 SHALL 逐字节不变（不产生备份、不落盘）。确认后系统 SHALL 复用 `import_extension_package_at` 的暂存 + 原子 rename + 写前备份纪律落盘。

同名包 SHALL 按 MIG-4 处置：旧版先进 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败 SHALL 中止操作且旧包保持原状。

#### Scenario: 预览只读

- **WHEN** 用户对某竞品主题触发导入
- **THEN** 系统 SHALL 先返回 `mapped` / `discarded` / `conflict` diff，环境 SHALL 逐字节不变

#### Scenario: 取消不写入

- **WHEN** 用户在确认卡上取消
- **THEN** 环境 SHALL 保持原状，不产生备份也不落盘

#### Scenario: 确认后落盘并可激活

- **WHEN** 用户确认导入
- **THEN** 主题包 SHALL 落 `extensions/<id>/`（`kind=theme`），出现在设置页主题列表且可激活

#### Scenario: 同名包替换备份

- **WHEN** 导入的竞品主题 id 与当前环境已有包同名且用户确认
- **THEN** 旧版 SHALL 先备份到 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败时旧包 SHALL 保持原状且导入中止

### Requirement: CT-3 零执行与资源边界

竞品主题导入 SHALL NOT 执行竞品包内任何代码 / 脚本 / 外链资源。解析 SHALL 只读文本（CSS / JSON），产物 SHALL 只写标月 token 字面量。

zip 源 SHALL 走既有 `extract_zip`：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限（`MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES`）；任一超限 SHALL 使导入整体失败并聚合一条告警，SHALL NOT 产生部分文件。文件夹源 SHALL 走 `copy_dir`（拒绝符号链接）。

不支持的格式 / 缺关键文件 / 解析失败 SHALL 被拒绝并给出可读错误，SHALL NOT 落盘。

#### Scenario: 非法 zip 条目整体拒绝

- **WHEN** 竞品主题 zip 含绝对路径、`..` 穿越或符号链接条目
- **THEN** 导入 SHALL 整体被拒绝并聚合告警，SHALL NOT 产生部分文件

#### Scenario: 超限整体失败

- **WHEN** 竞品主题 zip 超过条目数 / 单文件 / 总字节上限
- **THEN** 导入 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分文件

#### Scenario: 产物不含可执行内容

- **WHEN** 检查导入产出的主题包
- **THEN** 包 SHALL 只含标月 token 字面量，SHALL NOT 含竞品 CSS / 脚本 / 外链资源

### Requirement: CT-4 IPC 边界与导入后激活

竞品主题导入的 IPC SHALL 遵守 O5 边界：前端 invoke SHALL 只传导入种类（`obsidian` / `typora` / `vscode`），路径 SHALL 由 Rust 侧文件对话框产生（`pick_competitor_theme_source`）。渲染进程 SHALL NOT 能传路径或指定任意文件。预览与导入 SHALL 为两个独立命令（`preview_competitor_theme_import` / `import_competitor_theme`），与 `preview_migration_import` / `import_migration_package` 同构。

导入成功后主题包 SHALL 出现在设置页主题列表，可被既有 `set_active_theme` 一键激活；导入本身 SHALL NOT 自动激活（激活是独立用户动作）。激活后 token SHALL 走既有三层合并（内置基底 → 激活包 → `theme.toml`）与既有 T3 对比度 / 合法性机检——本 change SHALL NOT 重复实现机检。

#### Scenario: 前端只传种类

- **WHEN** 用户触发「导入竞品主题」
- **THEN** 前端 invoke SHALL 只传导入种类，路径 SHALL 由 Rust 侧对话框产生；未知种类 SHALL 被拒并给出可读错误

#### Scenario: 导入后一键激活

- **WHEN** 导入成功后用户在设置页选择该主题并激活
- **THEN** `activeThemeId` SHALL 切到该包、对应 token 生效、前端 1 秒内重载；导入本身 SHALL NOT 改 `activeThemeId`

#### Scenario: 机检继承

- **WHEN** 导入主题被激活且某语义色对对比度低于 `docs/design/system/spec.md` §7.8 下限
- **THEN** 该 token SHALL 回退默认并聚合一条告警，整套主题 SHALL 仍可用（由既有 T3 机检处置）

### Requirement: CP-1 effect 包（kind=effect）与效果原语

扩展包 `kind` 闭集 SHALL 由 `{config, registry, skill, theme}` 扩为 `{config, registry, skill, theme, effect, asset, content}`。`kind=effect` 的包 SHALL 通过 `contributes.effects` 声明**宿主定义的效果原语 + 参数**数组，每项形状为 `{id, primitive, params}`。`primitive` SHALL 属于宿主原语闭集（初始 `glow` / `decoration` / `motion`）；`params` 的键与值域 SHALL 由该原语决定（如 `motion` 的 `frequency` 上限、`intensity` 枚举、颜色值走 `is_valid_color`）。

效果包 SHALL NOT 接受任意 CSS：`css` / `style` / `selector` / `html` 字段出现即拒收该项并聚合告警；所有值 SHALL 过 `has_forbidden_prefix`（拒 `url(` / `expression(` / `var(`）。`motion` 原语 SHALL 强制 `disableable: true` 且 `frequency` 不超过宿主常量上限（上限以 Rust 常量为单一真相源，不在此复制数值；`docs/design/system/spec.md` 明确不做动效规范，不引用其条款）；越界该项 SHALL 被拒并告警。效果包 SHALL 声明 `effect:apply` scope，缺 scope 的贡献 SHALL 被拒并告警。

#### Scenario: kind=effect 包可导入并列出

- **WHEN** 用户导入一个 `kind: "effect"`、含合法 `contributes.effects` 的包
- **THEN** 该包 SHALL 正常列出，其效果原语可由宿主按原语表解释生效

#### Scenario: 任意 CSS 被拒

- **WHEN** 某效果项含 `css: "body{color:red}"` 或值以 `url(` 开头
- **THEN** 该项 SHALL 被拒并聚合一条告警，其余合法项与该包 SHALL 正常列出

#### Scenario: 动效频率越界被拒

- **WHEN** 某 `motion` 效果项的 `frequency` 超过宿主上限或未声明 `disableable: true`
- **THEN** 该项 SHALL 被拒并聚合一条告警，其余合法项 SHALL 正常生效

### Requirement: CP-2 asset 包（kind=asset）与素材边界

`kind=asset` 的包 SHALL 通过 `contributes.assets` 声明本地素材清单数组，每项形状为 `{id, path, kind}`；`kind` SHALL 属于闭集 `image` / `font` / `audio` / `texture`。素材文件 SHALL 随包落 `extensions/<id>/assets/`。安装时 SHALL 校验条目数上限、单文件尺寸上限、总尺寸上限与扩展名白名单；任一越界 SHALL **整体拒绝**该包并聚合告警，SHALL NOT 产生半装包。

素材 SHALL NOT 含外链（不接受 `url` / `http` / `//` 字段）与脚本（`.js` / `.mjs` / `.wasm` / `.html` 扩展名拒收）。素材包 SHALL 声明 `asset:read` scope，缺 scope 的贡献 SHALL 被拒并告警。

#### Scenario: kind=asset 包可导入并列出

- **WHEN** 用户导入一个 `kind: "asset"`、素材清单与文件齐全的包
- **THEN** 该包 SHALL 正常列出，素材可由宿主按 `kind` 读取

#### Scenario: 越界整体拒绝

- **WHEN** 某素材包超过条目数 / 单文件 / 总尺寸任一上限，或含 `.js` / `.html` 素材
- **THEN** 该包 SHALL 被整体拒绝并聚合一条告警，SHALL NOT 产生半装包或残留目录

#### Scenario: 外链字段被拒

- **WHEN** 某素材项含 `url: "https://..."` 或 `path` 以 `//` 开头
- **THEN** 该项 SHALL 被拒并聚合告警，其余合法素材与该包 SHALL 正常列出

### Requirement: CP-3 content 包（kind=content）与净化展示

`kind=content` 的包 SHALL 通过 `contributes.content` 声明纯数据数组，每项形状为 `{id, type, payload}`；`type` SHALL 属于闭集 `riddle`（灯谜）/ `allusion`（典故卡）/ `poem`（诗词）/ `line`（台词）/ `couplet`（对联）。`payload` SHALL 为结构化字段（如 `riddle` = `{question, answer, hint?}`）。

宿主展示 content SHALL 走既有阅读管线（marked → DOMPurify）：SHALL NOT 渲染任意 HTML、SHALL NOT 执行脚本、SHALL NOT 加载外链（`img` / `a` 的 src / href 缺失即忽略并聚合告警）。内容包 SHALL 声明 `content:read` scope，缺 scope 的贡献 SHALL 被拒并告警。

**灯谜题库 SHALL 是 content**；**答题计分 SHALL 是宿主行为**——计分逻辑 SHALL 留在宿主 `festival` 模块，SHALL NOT 进入 content 包。

#### Scenario: kind=content 包可导入并列出

- **WHEN** 用户导入一个 `kind: "content"`、含合法 `contributes.content` 的包
- **THEN** 该包 SHALL 正常列出，其 content 项可由宿主净化展示

#### Scenario: 净化展示拒绝 HTML 与外链

- **WHEN** 某 content 项的 `payload` 含 `<script>` 或 `<img src="https://...">`
- **THEN** 展示 SHALL 经 DOMPurify 白名单过滤，脚本 SHALL NOT 执行，外链 SHALL NOT 加载，并聚合一条告警

#### Scenario: 灯谜计分是宿主行为

- **WHEN** 宿主读 `riddle` 类型 content 出题并判分
- **THEN** 计分逻辑 SHALL 在宿主内，content 包 SHALL 只承载题目数据（`question` / `answer` / `hint`）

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

### Requirement: CP-5 主题策略（节日日程）与农历解析

节日日程 SHALL 是独立的**主题策略**模型（日期驱动主题切换），SHALL NOT 作为四层模型之外的第五层。策略规则由数据面 `festival-calendar` 承载（面形状与校验见 data-surfaces 域 DS-20）；宿主 SHALL 按本机本地日期计算「今日命中规则 → 目标 `themeId` + 可选 `activity`」，日期变化（跨日）时 SHALL 重算。

农历 `(month, day)` SHALL 由宿主代码或宿主内置的**版本化日历表**（`resources/lunar-calendar.json`，含 `version` 字段）解析；宿主 SHALL NOT 引入第三方农历运行时。表缺失或版本过旧时，农历规则 SHALL 跳过并聚合告警，公历规则 SHALL 仍生效，SHALL NOT 阻塞启动。

#### Scenario: 公历节日规则命中

- **WHEN** 今日为某公历节日规则的 `(month, day)`
- **THEN** 宿主 SHALL 计算该规则为命中，其 `themeId` 参与主题切换裁决

#### Scenario: 农历规则命中与表缺失回落

- **WHEN** 今日对应某农历节日规则的农历 `(month, day)`
- **THEN** 宿主 SHALL 按版本化日历表解析并命中该规则；当日历表缺失或版本过旧时，农历规则 SHALL 被跳过并聚合一条告警，公历规则 SHALL 仍生效，应用 SHALL NOT 崩溃或阻塞启动

### Requirement: CP-6 节日主题切换裁决

宿主 SHALL 在启动与跨日时计算「今日节日 → themeId」，并与 `festivalThemeEnabled`、`festivalManualThemeId` 按**手动覆盖 > 节日自动 > 用户当前 `activeThemeId`** 裁决。`festivalThemeEnabled` 为 `false` 时节日自动切换 SHALL 停用以用户当前 `activeThemeId` 为准。手动覆盖存在时节日自动 SHALL NOT 覆盖它。

#### Scenario: 自动切换到节日主题

- **WHEN** `festivalThemeEnabled` 非 `false`、无手动覆盖，且今日命中某节日规则
- **THEN** 生效主题 SHALL 切到该规则的 `themeId`，前端 1 秒内重建 token 表

#### Scenario: 手动覆盖优先

- **WHEN** `festivalManualThemeId` 指向某主题包且今日命中节日规则
- **THEN** 生效主题 SHALL 保持手动覆盖的包，节日自动 SHALL NOT 覆盖

#### Scenario: 开关关闭

- **WHEN** `festivalThemeEnabled` 为 `false`
- **THEN** 节日自动切换 SHALL 停用，生效主题 SHALL 为用户当前 `activeThemeId`

### Requirement: X-4 灯宠消费端（asset / content 投影）

宿主 SHALL 在扩展快照（`ExtensionsSnapshot`）中投影灯宠消费端：灯宠皮肤 / 光晕素材（来自 `kind=asset` 包的 `contributes.assets`）与灯宠台词 / 典故 / 诗词 / 灯谜（来自 `kind=content` 包的 `contributes.content`）。灯宠消费端 SHALL 沿用既有 asset 层门（本地、限尺寸、无外链、无脚本）与 content 层净化展示（不渲染任意 HTML / 不执行脚本 / 不加载外链）。

灯宠状态→素材 id 与状态→台词池的映射 SHALL 是宿主行为，SHALL NOT 由 asset / content 包承载。素材 / 台词池缺失时 SHALL 回落内置默认并聚合告警。灯宠消费端 SHALL NOT 新增 `kind`、SHALL NOT 改 manifest schema。

#### Scenario: 灯宠素材投影

- **WHEN** 宿主扫描扩展包
- **THEN** `ExtensionsSnapshot` SHALL 投影灯宠素材（asset 包中标记为灯宠用途的素材项），供灯宠按状态选择

#### Scenario: 灯宠台词投影

- **WHEN** 宿主扫描扩展包
- **THEN** `ExtensionsSnapshot` SHALL 投影灯宠台词 / 典故 / 诗词 / 灯谜（content 包的对应 type），供灯宠按状态取用

#### Scenario: 灯宠素材缺失回落

- **WHEN** 当前状态对应的灯宠素材 id 在已安装 asset 包中不存在
- **THEN** 灯宠 SHALL 回落内置默认素材并聚合一条告警，SHALL NOT 崩溃或空白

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

