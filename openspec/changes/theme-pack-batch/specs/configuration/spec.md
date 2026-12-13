## ADDED Requirements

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
