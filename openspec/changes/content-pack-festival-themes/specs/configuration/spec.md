## ADDED Requirements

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
