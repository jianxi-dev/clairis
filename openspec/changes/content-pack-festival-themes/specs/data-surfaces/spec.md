## ADDED Requirements

### Requirement: DS-20 festival-calendar 面

系统 SHALL 提供数据面 `festival-calendar`（形状 `festival-rule`）：默认集合为宿主内置的节日规则清单（含公历与农历节日），项形状为 `{id, label, calendar, month, day, themeId, activity?}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`calendar` SHALL 属于受控值域 `solar` / `lunar`；`themeId` SHALL 指向已安装主题包（未知 id 过滤并聚合告警）；`activity` SHALL 属于受控值域 `lantern` / `couplet` / `riddle`；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。

该面 SHALL 登记进 `SURFACES` 表（唯一真相源），前端 `SUPPORTED_SURFACES` 与 Rust 表由对账测试锁定；AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用，`patch_data_surface` 的 `patch` SHALL 为 `{"items":[{...}]}` 对象数组型（按 id 并入）。

#### Scenario: 默认规则可加载

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 含内置节日规则，宿主据此计算今日命中

#### Scenario: 新增自定义规则

- **WHEN** 用户覆盖新增 `{id: "my-fest", label: "我的节", calendar: "solar", month: 1, day: 1, themeId: "theme-a"}`
- **THEN** 该规则 SHALL 出现在有效集合，命中时参与主题切换裁决

#### Scenario: 非法规则被过滤

- **WHEN** 用户覆盖含 `calendar: "martian"` 或 `themeId` 指向未安装包或 `activity: "firework"` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法规则 SHALL 正常生效

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `festival-calendar` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落内置默认规则，且可用 `restore_surface_snapshot` 回到重置前的覆盖
