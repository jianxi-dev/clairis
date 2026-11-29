## Why

`SurfaceSpec` 目前只有 `id/default_file/shape` 三字段（`src-tauri/src/surfaces.rs:55`），无法声明合并策略、未知项策略、热重载、默认来源与快照语义；面级 `merge` 与快照/恢复已随 D3/D5 落地，但元数据未显式、`schemaVersion` 迁移与 `dir`/`package` 加载形态未开始（计划 §3 M7 现状行）。结果是：新增一个 `dir` 型数据面必须手写一条专用管线，违反「一个 dir 型面接入只写 validator + 消费者」的判据；面文件没有版本字段，迁移失败无回滚路径。

## What Changes

- `SurfaceSpec` 增五个声明式字段：`merge`、`unknownPolicy`、`reload`、`defaultSource`、`snapshot`；它们描述既有行为，不替代按 shape 分派的合并实现，新增对账测试锁定表值与实际行为一致。
- 快照触发扩展为「schema 迁移前先拍」；回滚取最近快照，无快照回落内嵌默认并聚合一条告警。
- `defaultSource` 枚举 `embedded | file | dir | package`，默认 `embedded`；现有 9 个面维持 `embedded`。
- 加载器支持 `dir` 形态：通用适配层**复用** `scan_snippets` / `scan_templates`，单文件失败跳过并聚合告警，不重写扫描器。
- 加载器支持 `package` 形态：通用适配层**复用** `list_extension_packages_at` / `enabled_contributions`，启用态与贡献不变。
- 面默认/用户文件支持可选顶层 `schemaVersion`（缺省 1）；未知更高版本回滚快照（或默认）+ 一条告警，不崩溃。
- **不新增生产 `dir` 面**：以测试夹具（仅测试注册）+ 消费者测试证明「只写 validator + 消费者」；不改现有 9 面的默认源。

## Capabilities

### New Capabilities

（无。本 change 扩展既有 `data-surfaces` 能力。）

### Modified Capabilities

- `data-surfaces`: 新增 DS-15（SurfaceSpec 元数据与行为对账）、DS-16（dir 形态加载）、DS-17（package 形态加载）、DS-18（schemaVersion 与迁移回滚）。

## Impact

- Rust：`src-tauri/src/surfaces.rs`（`SurfaceSpec` 五字段、派生与对账测试、dir/package 适配、schemaVersion 校验与迁移回滚）；`src-tauri/src/resources/*.default.json`（可选 `schemaVersion`，现有文件不变）；复用 `src-tauri/src/extensions.rs` 与 `src-tauri/src/extension_packages.rs`（不改其实现）。
- 规格：`openspec/specs/data-surfaces/spec.md` 仅以 change delta 追加 DS-15..DS-18，不改主规格其它条款。
- 数据面：本 change 触及 `src-tauri/src/surfaces.rs` 与 `src-tauri/src/resources/*.default.json`，命中数据面信号；落点六栏表见 `design.md`「数据面」。
- 兼容：现有 9 个面默认源、合并行为、快照格式不变；`commands.default.json` 的 `schemaVersion:1` 语义不变；默认用户无需迁移。
- 验收：`cargo test`（元数据对账、dir/package 夹具、schemaVersion 回滚）；UI 可见面只有迁移失败告警/回滚（4.1，`ui-surface`，需真机/浏览器确认）。
