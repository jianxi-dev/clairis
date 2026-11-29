## Context

数据面底座已就绪：`SURFACES`（9 面，`src-tauri/src/surfaces.rs:62`）、按 shape 分派的 `load_surface`（`:1998`）、面级快照（`:332`，保留 10 份）与热应用。计划 §3 M7 的缺口是「元数据未显式 + `dir`/`package` 加载形态缺失 + `schemaVersion` 迁移回滚缺失」。本 change 只补这三处，不改既有 9 面的默认源与合并行为。

约束：元数据不得成为第二真相（合并仍按 shape 分派）；不重写 `scan_snippets`/`scan_templates`/扩展包管线；不新增生产 `dir` 面；不改其它主规格条款。

## Goals / Non-Goals

**Goals:**

- `SurfaceSpec` 增 `merge/unknownPolicy/reload/defaultSource/snapshot` 五个声明式字段，并有对账测试锁定「表值 == 实际行为」。
- 加载器支持 `dir` 与 `package` 两种形态，复用既有扫描器/扩展包管线，坏文件跳过并聚合告警。
- `schemaVersion` 迁移前拍快照，未知更高版本回滚最近快照（或内嵌默认）+ 一条告警，不崩溃。
- 不新增生产 `dir` 面即可证明「一个 dir 型面接入只写 validator + 消费者」。

**Non-Goals:**

- 不新增生产 `dir` 面；不改现有 9 个面的 `defaultSource=embedded`。
- 不重写 `scan_snippets` / `scan_templates` / 扩展包管线（保住 X-1 行为）。
- 不实现 1→2 的具体迁移变换（迁移保持通用）。
- 不做 Obsidian 插件代码级运行时（#1804）。

## Decisions

### D1 SurfaceSpec 五字段为声明层，不替代合并实现

`SurfaceSpec` 增加五个字段（`&'static str` 或小枚举）：`merge`、`unknownPolicy`、`reload`、`defaultSource`、`snapshot`。它们**描述**既有行为：`merge` 与 `SurfaceShape::merge_strategy`（`surfaces.rs:131`）对齐；`defaultSource` 默认 `embedded`；`snapshot` 描述「写前/迁移前拍、保留 10 份」。loader 仍按 `spec.shape` 分派到 6 个 `merge_*` 函数（`:1339`..`:1928`），元数据不参与分派。新增 `validate_surface_meta` 对账测试：逐面断言 `merge` 值等于实际分派（如 `Menu → "by-group"`、`Icon → "object-merge"`），防止元数据漂移。

替代：让元数据驱动分派——否决，会与 6 个 `merge_*` 实现形成双真相且要求一次性重写合并逻辑。

### D2 快照触发扩到「schema 迁移前」，回滚取最近快照

现有 `snapshot_surface`（`surfaces.rs:332`）只在 AI 写前调用，且只复制 user override（文件不存在即返回）。本 change 在 `schemaVersion` 迁移前先调用同一 `snapshot_surface`；迁移失败时回滚到 `list_surface_snapshots` 最近的 1 份；无快照则回落内嵌默认（`embedded_defaults_json`）+ 一条告警。快照只保 user override 的既有语义**不变**（不扩大到默认文件）。

替代：另建一套迁移快照目录——否决，复用现有 10 份上限与格式可减少状态面。

### D3 defaultSource 默认 embedded，dir/package 显式声明

枚举 `embedded | file | dir | package`，缺省 `embedded`。现有 9 面（`SURFACES`，`surfaces.rs:62`）全部维持 `embedded`，行为不变。`dir`/`package` 形态的面在登记时显式声明；本 change 只以测试夹具登记，不新增生产面。

### D4 dir 形态复用 snippets/templates 扫描器

`dir` 适配层调用既有 `scan_snippets`（`extensions.rs:237`）/ `scan_templates`（`extensions.rs:272`）：逐项读取、单文件失败 `continue` 并写入聚合 warning，**不重写**扫描器。适配层只负责把扫描结果映射为该面的有效集合；异常聚合规则与 X-1 一致。

### D5 package 形态复用扩展包管线

`package` 适配层调用既有 `list_extension_packages_at`（`extension_packages.rs:673`）/ `enabled_contributions`（`:499`）：启用态（`settings.extensions.<id>.enabled`）、`minAppVersion` 过滤与贡献投影保持不变；适配层只把已启用包的贡献映射为该面项。

### D6 schemaVersion 可选默认 1，未知更高版本回滚不崩溃

面默认/用户文件可在顶层声明整数 `schemaVersion`（缺省 = 1）。仅 `commands.default.json:2` 现有该字段；其余面文件不变。加载时若 `schemaVersion` 高于当前支持版本：先拍快照，再回滚最近快照（无则内嵌默认），聚合一条含 `schemaVersion` 的告警，进程不崩溃。迁移保持通用，当前**不需要** 1→2 的具体变换。

### D7 不新增生产 dir 面，以夹具证明

「一个 dir 型面接入只写 validator + 消费者」以测试夹具证明：在 `#[cfg(test)]` 内注册一个 `dir` 面（仅 `SurfaceSpec` + 消费者读取），不改生产 `SURFACES`，断言夹具面有效集合正确且 `cargo test` 通过。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D2/D3/D4/D5/D6/D7 | — | DS-15..DS-18 与 design D1..D7 先于实现；现有 9 面默认源不变 |
| 存储 | src-tauri/src/surfaces.rs | SurfaceSpec | 五字段随登记表存储；schemaVersion 于面文件顶层可选（缺省 1） |
| 校验 | src-tauri/src/surfaces.rs | validate_surface_meta | 元数据与 shape 实际分派对账；未知更高 schemaVersion 不崩溃、转入回滚 |
| 桥接 | src-tauri/src/surfaces.rs | load_surface | dir/package 经适配层并入有效集合，单文件失败跳过并聚合告警 |
| 消费 | src/lib/dataSurfaces/store.ts | getSurfaceItems | dir/package 有效集合与既有 9 面同路径消费，启用态与贡献不变 |
| 回滚 | snapshots/surfaces/ | snapshot_surface | 迁移前拍快照；失败回最近快照，无快照回落内嵌默认并告警 |

## Risks / Trade-offs

- **元数据漂移**：五字段若与 shape 分派不一致会产生误读。缓解：`validate_surface_meta` 对账测试逐面锁定。
- **dir/package 行为分叉**：适配层若复写扫描逻辑会与扩展点双真相。缓解：只调用既有函数，D4/D5 明确不改实现。
- **迁移回滚边界**：快照只保 user override，默认文件损坏时回落内嵌默认而非快照。缓解：D2/D6 明确「无快照 → 内嵌默认 + 告警」，并有用例覆盖。
- **UI 可见面窄**：仅迁移失败告警/回滚反馈属 `ui-surface`（4.1），需 `npm run tauri dev` 真机确认，不能用 build/test 绿灯替代。

## Migration Plan

1. 1.1 增五字段 + 派生 + `validate_surface_meta` 对账测试（无行为变化）。
2. 2.1/3.1 增 `dir`/`package` 适配层，复用既有扫描器/扩展包管线；测试夹具证明接入成本。
3. 4.1 增 `schemaVersion` 解析 + 迁移前快照 + 回滚 + 告警；用例覆盖有/无快照两条路径。
4. 回归：现有 9 面 `load_all` 输出与迁移前逐项相等；`cargo test` 全绿。

## Open Questions

（无。D1–D7 已覆盖计划 M7 的全部裁决点。）
