## ADDED Requirements

### Requirement: DS-15 SurfaceSpec 元数据与行为对账

应用 SHALL 在面登记表中为每个面声明五个元数据字段：`merge`、`unknownPolicy`、`reload`、`defaultSource`、`snapshot`。这些字段 SHALL 只描述既有行为，SHALL NOT 替代按 `shape` 分派的合并实现；`load_surface` SHALL 继续按 `shape` 分派到既有 `merge_*` 函数。仓库 SHALL 提供对账测试，逐面断言 `merge` 元数据值与实际合并分派一致。`defaultSource` 取值域 SHALL 为 `embedded | file | dir | package`，缺省 SHALL 为 `embedded`；现有已登记面 SHALL 维持 `embedded`。

#### Scenario: 元数据与合并行为一致

- **WHEN** 对账测试遍历全部已登记面并比较 `merge` 元数据与 `load_surface` 的实际分派
- **THEN** 每一面的两者 SHALL 一致（如 `Menu → by-group`、`Icon → object-merge`、`Toolbar/NewDoc → items-replace`、其余 `→ by-id`），任一面不一致 SHALL 导致测试失败

#### Scenario: 元数据不驱动分派

- **WHEN** 把某面的 `merge` 元数据改为一个与其 `shape` 不符的值
- **THEN** `load_surface` SHALL 仍按 `shape` 分派合并，该面有效集合与改动前逐项相等，SHALL NOT 因元数据改变而改变合并结果

### Requirement: DS-16 dir 形态加载（逐项失败跳过 + 聚合告警）

应用 SHALL 支持 `defaultSource=dir` 的数据面加载。`dir` 适配层 SHALL 复用既有 `scan_snippets` 与 `scan_templates` 扫描器，SHALL NOT 重写其逐项读取与失败处理逻辑。单个文件的读取或解析失败 SHALL 被跳过，SHALL NOT 使整面加载失败；本面全部失败 SHALL 聚合为一条告警。一个 `dir` 型面接入 SHALL 只需新增校验器与消费者，SHALL NOT 要求新增专用扫描管线。

#### Scenario: 坏文件跳过并聚合告警

- **WHEN** 一个 `dir` 面目录含 3 个文件且其中 1 个非法
- **THEN** 有效集合 SHALL 含 2 个合法项，并 SHALL 产生 1 条聚合告警，应用 SHALL NOT 崩溃

#### Scenario: dir 面接入成本

- **WHEN** 以测试夹具注册一个仅含 `SurfaceSpec` 与消费者读取的 `dir` 面
- **THEN** 该面 SHALL 经既有扫描器产出有效集合，测试 SHALL 通过，且不修改 `scan_snippets` / `scan_templates` 的实现

### Requirement: DS-17 package 形态加载（启用态与贡献不变）

应用 SHALL 支持 `defaultSource=package` 的数据面加载。`package` 适配层 SHALL 复用既有 `list_extension_packages_at` 与 `enabled_contributions`，SHALL NOT 重写扩展包管线。扩展包的启用态（`settings.extensions.<id>.enabled`）、`minAppVersion` 过滤与贡献投影语义 SHALL 保持不变：停用某包后，该包对 `package` 面的贡献 SHALL 立即移除。

#### Scenario: 停用即移除贡献

- **WHEN** 停用一个此前启用且贡献 2 个项的扩展包
- **THEN** `package` 面有效集合 SHALL 减少该包的 2 个项，其余项 SHALL 与停用前逐项相等

#### Scenario: 启用态与贡献语义不变

- **WHEN** 同一包在启用与停用之间切换
- **THEN** `menus` 面的扩展贡献投影 SHALL 与既有 DS-5 行为一致，`package` 面 SHALL 只反映当前启用包的贡献

### Requirement: DS-18 schemaVersion 与迁移回滚（未知更高版本 → 快照/默认 + 告警）

面默认文件与用户覆盖文件 SHALL 支持可选顶层整数 `schemaVersion`，缺省 SHALL 为 1。加载时若 `schemaVersion` 高于当前支持版本，应用 SHALL 先调用 `snapshot_surface` 拍快照，再回滚到最近一份快照；无快照时 SHALL 回落内嵌默认，并 SHALL 聚合一条含 `schemaVersion` 的告警。应用 SHALL NOT 因未知更高版本崩溃或半加载。迁移 SHALL 保持通用；本条款不要求实现具体版本变换。

#### Scenario: 未知更高版本回滚快照

- **WHEN** 面文件声明 `schemaVersion=2` 且存在至少 1 份快照
- **THEN** 有效集合 SHALL 回到最近 1 份快照内容，并 SHALL 产生 1 条含 `schemaVersion` 的告警，进程 SHALL NOT 崩溃

#### Scenario: 无快照回落默认

- **WHEN** 面文件声明 `schemaVersion=2` 且不存在任何快照
- **THEN** 有效集合 SHALL 回落内嵌默认（项数与默认文件一致），并 SHALL 产生 1 条告警
