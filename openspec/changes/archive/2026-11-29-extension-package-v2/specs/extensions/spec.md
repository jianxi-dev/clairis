## ADDED Requirements

### Requirement: EXT-V2-1 manifest v2 字段与旧包兼容

扩展包 manifest SHALL 在既有 5 字段（`id`/`name`/`version`/`description`/`source`）之上支持 v2 字段：`schemaVersion`、`kind`、`contributes`、`permissions`、`minAppVersion`。`kind` SHALL 属于 `{config, registry, skill}`；旧包缺省 `schemaVersion` SHALL 视为 1、缺省 `kind` SHALL 视为 `skill`、缺省 `contributes`/`permissions` SHALL 视为空。`source` SHALL 保留原语义（`builtin|ai|user`）。旧 5 字段包的导入、列出与启用行为 SHALL 保持不变。

#### Scenario: 旧 5 字段包仍可用

- **WHEN** 用户导入一个只含 `id/name/version/description/source` 的包
- **THEN** 该包 SHALL 正常列出且默认启用，`kind` SHALL 显示为 `skill`，`contributes`/`permissions` SHALL 为空

#### Scenario: v2 包字段解析

- **WHEN** 用户导入一个含 `schemaVersion: 2`、`kind: "registry"`、非空 `contributes` 与 `permissions` 的包
- **THEN** 列表 SHALL 显示 `kind` 为 `registry` 与其声明的权限 scope 集合

### Requirement: EXT-V2-2 贡献声明、命令目录校验与权限 scope 白名单

`contributes` SHALL 仅允许四类声明：菜单项（`menus`）、工具条项（`toolbar`）、主题 token（`theme`）、片段（`snippets`），全部引用命令 id 或数据面 key。菜单项 `action` SHALL 存在于命令目录（`commands.default.json`）；主题 token SHALL 属于已声明 token 且值为合法颜色；片段 id SHALL 匹配 `[a-z0-9-]+`。每类贡献 SHALL 要求包声明对应权限 scope：`menus:add`、`toolbar:add`、`theme:write`、`snippets:add`；未声明对应 scope 的贡献项 SHALL 被拒并聚合为一条告警，包本身 SHALL 仍列出。

#### Scenario: 缺 scope 的贡献被拒

- **WHEN** 某包声明工具条贡献但未声明 `toolbar:add`
- **THEN** 该工具条贡献 SHALL 被拒并出现一条聚合告警，其余已声明 scope 的贡献 SHALL 正常生效

#### Scenario: 未知命令 id 被拒

- **WHEN** 某包菜单项的 `action` 不在命令目录中
- **THEN** 该项 SHALL 被拒并告警，其余贡献 SHALL 不受影响

### Requirement: EXT-V2-3 加载期投影与停用移除

启用包的 `contributes` SHALL 在加载期投影到有效集合：菜单项进入 `menus` 面有效集合、工具条项进入 `html-toolbar` 面有效集合、主题 token 进入主题 token 应用输入、片段进入片段集合。投影 SHALL NOT 写入用户面文件（`menus.default.json` / `icons.default.json` 等），SHALL NOT 修改默认文件。包停用后其贡献 SHALL 立即从有效集合移除；重新启用后恢复。

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某包的启用开关
- **THEN** 该包的菜单项、工具条项、主题 token 与片段 SHALL 同时从界面消失，默认项 SHALL 不残留

#### Scenario: 不写用户面文件

- **WHEN** 某启用包含贡献菜单项
- **THEN** `user/menus.json` 与 `menus.default.json` SHALL 逐字节不变，投影只在加载期合成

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
