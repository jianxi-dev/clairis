## ADDED Requirements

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
