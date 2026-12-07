## MODIFIED Requirements

### Requirement: DS-10 关爱缩放面（care-scale）

系统 SHALL 提供数据面 `care-scale`：默认集合为四档（小 0.9 / 中 1.0 / 大 1.2 / 超大 1.5，标签 小/中/大/超大），项形状为 `{id, label, scale}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`scale` SHALL 在 [0.8, 1.5]，步长 0.05（非步长值先归整到最近步长再校验，与 `reader-presets` 的 `width` 语义一致）；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。配置键 `paneScale` SHALL 只存选中的 id（既有存储值本就是 id，零迁移）。消费端 SHALL 从面解析选中项并把 `--pane-scale-factor` 写到 `<html>`（缺省/非法 → 1），#1606 的 zoom 白名单块 SHALL 改用 `zoom: var(--pane-scale-factor, 1)` 且仅在 factor ≠ 1 时施加；白名单容器清单 SHALL 保持不变。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认四档可应用

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 恰为 4 项（小 0.9 / 中 1.0 / 大 1.2 / 超大 1.5），默认选中 medium，界面与改动前逐像素一致

#### Scenario: 选中新档超大

- **WHEN** 用户在设置中选中「超大」档
- **THEN** `paneScale` SHALL 存为 `xlarge`，`<html>` 的 `--pane-scale-factor` SHALL 为 1.5，白名单容器的计算 `zoom` SHALL 为 1.5

#### Scenario: 非步长值归整后校验

- **WHEN** 用户覆盖把某档 `scale` 写成 1.27
- **THEN** 归整后 `scale` SHALL 为 1.25 并生效；写成 1.28 时 SHALL 为 1.30

#### Scenario: 越界过滤与告警

- **WHEN** 用户覆盖含 `scale = 1.6` 或 `scale = 0.7`
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法档 SHALL 正常生效

#### Scenario: 消费端 CSS 变量

- **WHEN** 选中项 `scale` 为 1.3
- **THEN** `<html>` 的 `--pane-scale-factor` SHALL 为 1.3，`data-pane-scale-active` SHALL 为 `true`，白名单容器的计算 `zoom` SHALL 为 1.3
- **AND WHEN** 选中项为 medium（1.0）或非法
- **THEN** `--pane-scale-factor` SHALL 为 1，`data-pane-scale-active` SHALL NOT 为 `true`

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `care-scale` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落四档默认，且可用 `restore_surface_snapshot` 回到重置前的覆盖
