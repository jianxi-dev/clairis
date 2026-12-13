## MODIFIED Requirements

### Requirement: DS-4 面项形状校验

每个面 SHALL 声明自己的项形状；面加载时校验器 SHALL 拒绝非法项（缺字段、类型错、未知 action/id），非法项 SHALL 被过滤并聚合为一条告警，有效集合 SHALL NOT 因单个非法项而整体失败。

九种形状（与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举一一对应）：`toolbar`（`id`/`label`/`icon`/`group`）、`menu-item`（`id`/`group`/`label`/`icon`/`action`/`enabled`/`order`）、`icon`（概念键/`label`/`d?`/`s?`/`dash?`/`parts?`）、`capsule`（`id`/`label`/`icon`/`order`/`row`）、`reader-preset`（`id`/`label`/`fontSize`/`width`/`skin`）、`care-scale`（`id`/`label`/`scale`）、`pane-mode`（`id`/`label`/`hotzonePx`/`revealMs`/`hintLinePx`）、`keybinding`（`id`/`keys`/`command`/`family`/`label`/`remappable`/`context?`/`kind?`）、`new-doc`（`filenamePattern`/`templateId`/`initialContent`）。形状是闭集；新增形状 SHALL 同步更新 `SurfaceShape` 枚举、校验器、合并逻辑、AI schema、前端消费与测试。

#### Scenario: 非法菜单项被过滤

- **WHEN** 菜单面用户覆盖含一个缺 `action` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法项 SHALL 正常生效

#### Scenario: 图标面 path 组校验

- **WHEN** 图标面用户覆盖某概念键的定义缺 `d`/`s`/`parts` 全部 path 字段
- **THEN** 该定义 SHALL 被拒绝（回落默认 path），并产生一条聚合告警

#### Scenario: 形状闭集与枚举对账

- **WHEN** 比对规格声明的形状集合与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举
- **THEN** 两者 SHALL 恰为同一 9 元素闭集（toolbar / menu-item / icon / capsule / reader-preset / care-scale / pane-mode / keybinding / new-doc），多一个或少一个元素即失败
