# 验收锚点 — surface-loader-complete-v1

锚点来源：计划 `docs/delivery/plans/malleability-delivery-plan.md` §3 M7 与 §4 序 6；规格 delta `data-surfaces` DS-15..DS-18；一手证据见 `docs/requirements/surface-loader-complete-v1/input-package.md`。

## R-1 SurfaceSpec 元数据与行为对账

DS-15：五个声明式字段存在、`defaultSource` 缺省 embedded、元数据只描述行为且与合并分派对账。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 五字段在 9 个面全部声明且对账一致 | `SURFACES` 9 个面的 `SurfaceSpec` 各含 `merge`/`unknownPolicy`/`reload`/`defaultSource`/`snapshot` 非空；`defaultSource` 9 面均为 `embedded`；`validate_surface_meta` 断言 `Menu → "by-group"`、`Icon → "object-merge"` 逐面相等 | 计划 §3 M7 / DS-15 / `src-tauri/src/surfaces.rs:55` |
| A-1.2 | state-machine | 元数据不改变按 shape 分派 | 把 `menus` 的 `merge` 元数据改为 `"by-id"` 后，`load_surface` 仍按 shape 合并，输出 26 个默认菜单项不变，测试断言新值未生效 | DS-15 / `src-tauri/src/surfaces.rs:1998` |

## R-2 dir 形态加载

DS-16：dir 适配层复用 snippets/templates 扫描器，单文件失败跳过并聚合告警，接入只需 validator + 消费者。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 坏文件跳过并聚合为 1 条告警 | 夹具 dir 面含 3 个文件、其中 1 个非法时，`load_surface` 返回 2 个有效项 + 1 条聚合告警；应用不崩溃 | DS-16 / `src-tauri/src/extensions.rs:237` |
| A-2.2 | state-machine | dir 面接入只写 validator + 消费者 | 测试夹具新增 1 个 dir 面（仅 `SurfaceSpec` + 消费者读取）后，该面有效项为 3，且 `scan_snippets`/`scan_templates` 实现未改，`cargo test` 通过 | DS-16 / `src-tauri/src/extensions.rs:272` |

## R-3 package 形态加载

DS-17：package 适配层复用扩展包管线，启用态与贡献不变，停用即移除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 停用即移除该包贡献 | 停用 1 个贡献 2 个项的扩展包后，`package` 面有效集合减少 2 项，其余项与停用前逐项相等 | DS-17 / `src-tauri/src/extension_packages.rs:673` |
| A-3.2 | state-machine | 启用态与贡献语义不变 | 同一包在启用与停用间切换后，`menus` 贡献投影与 DS-5 既有行为一致，`package` 面项数 = 当前启用包贡献数 | DS-17 / `src-tauri/src/extension_packages.rs:499` |

## R-4 schemaVersion 与迁移回滚

DS-18：面文件可选 schemaVersion（缺省 1），未知更高版本先拍快照再回滚最近快照，无快照回落默认并告警，不崩溃。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 未知更高版本回滚最近快照 | 面文件 `schemaVersion=2` 且存在至少 1 份快照时，有效集合回到最近 1 份快照内容，输出 1 条含 `schemaVersion` 的告警，进程不崩溃 | DS-18 / `src-tauri/src/surfaces.rs:332` |
| A-4.2 | state-machine | 无快照回落内嵌默认 | 面文件 `schemaVersion=2` 且无任何快照时，有效集合回到内嵌默认（项数 = 默认项数），输出 1 条告警 | DS-18 / `src-tauri/src/resources/commands.default.json:2` |
