# 任务 — surface-loader-complete-v1

> 切片原则：每票贯穿「面 → 元数据/适配 → 接线 → 守护」；票标题前缀 `[change=surface-loader-complete-v1/<任务号>]`；1 任务 = 1 票。
> 依赖：2.1、3.1、4.1 均依赖 1.1（需五字段元数据与派生）。DAG 无环：1.1 → {2.1, 3.1, 4.1}。
> 数据面：本 change 触及 `src-tauri/src/surfaces.rs` 与 `src-tauri/src/resources/*.default.json`，六栏表见 `design.md`「数据面」；票面第 8 字段声明各自认领的落点。

## 1. 元数据

- [ ] 1.1 SurfaceSpec 五字段元数据 + 派生 + 对账测试（no-ui-impact）
  - `src-tauri/src/surfaces.rs`：`SurfaceSpec` 增 `merge`、`unknownPolicy`、`reload`、`defaultSource`、`snapshot` 五个声明式字段（`&'static str` 或小枚举）；`SURFACES` 9 面逐项填值，`defaultSource` 全部为 `embedded`
  - 派生：`SurfaceSpec::meta` / `surface_metas` 透出五字段；不改变现有 `merge_strategy` 分派
  - 对账：新增 `validate_surface_meta`（或等价 `#[test]`）逐面断言 `merge` 表值等于 `load_surface` 实际分派（Menu→by-group、Icon→object-merge、Toolbar/NewDoc→items-replace、其余→by-id）
  - 守护：`cargo test` 面元数据对账全绿；`load_all` 输出与迁移前逐项相等
  - Blocked by: 无

## 2. dir 形态

- [ ] 2.1 dir 形态加载适配（复用 snippets/templates 扫描器；夹具证明只写 validator + 消费者）（no-ui-impact）
  - `src-tauri/src/surfaces.rs`：`defaultSource=dir` 的适配分支，调用既有 `scan_snippets`（`extensions.rs:237`）/ `scan_templates`（`extensions.rs:272`）并映射为有效集合；单文件失败跳过并聚合告警
  - 不重写 `scan_snippets` / `scan_templates`；不新增生产 dir 面
  - 夹具：`#[cfg(test)]` 注册一个 dir 面（仅 `SurfaceSpec` + 消费者读取），断言 3 文件中 1 个非法 → 2 项有效 + 1 条聚合告警
  - 守护：`cargo test` 夹具通过；`load_all` 对现有 9 面输出不变
  - Blocked by: 1.1

## 3. package 形态

- [ ] 3.1 package 形态加载适配（复用扩展包管线）（no-ui-impact）
  - `src-tauri/src/surfaces.rs`：`defaultSource=package` 的适配分支，调用既有 `list_extension_packages_at`（`extension_packages.rs:673`）/ `enabled_contributions`（`:499`）；启用态与贡献不变
  - 不重写扩展包管线；不改变 `settings.extensions` 语义
  - 守护：`cargo test` 真依赖用例覆盖启用/停用前后项数变化；`menus` 贡献投影与 DS-5 既有行为一致
  - Blocked by: 1.1

## 4. schemaVersion 与回滚

- [ ] 4.1 schemaVersion 迁移与快照回滚 + 告警（ui-surface）
  - `src-tauri/src/surfaces.rs`：面默认/用户文件顶层解析可选 `schemaVersion`（缺省 1）；未知更高版本先 `snapshot_surface` 拍快照，回滚最近快照，无快照回落内嵌默认，聚合一条含 `schemaVersion` 的告警，不崩溃
  - 迁移保持通用（当前无 1→2 变换）；不改 `commands.default.json` 的现有语义
  - 守护：`cargo test` 覆盖「有快照回滚」「无快照回落默认 + 告警」两条路径；`npm run tauri dev` 下迁移失败提示可观测、旧值无残留
  - Blocked by: 1.1

## 集成 checkpoint

票数 4 < 6，按 QG-6 免集成 checkpoint；四票完成后统一跑 `cargo test` 与 `load_all` 回归一次即可。
