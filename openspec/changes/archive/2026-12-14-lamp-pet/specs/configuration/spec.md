## ADDED Requirements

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
