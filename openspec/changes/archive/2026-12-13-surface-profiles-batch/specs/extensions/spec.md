## ADDED Requirements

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
