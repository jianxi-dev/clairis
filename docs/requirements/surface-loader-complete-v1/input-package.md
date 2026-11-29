# 需求输入包 — surface-loader-complete-v1

> change = `surface-loader-complete-v1`（B6 / M7）。L-1 契约：来源可追溯 / 空白显式化 / 一手证据（真实 file:line）/ 冲突显式 / 验收锚点。

## 来源可追溯

- 实施计划：`docs/delivery/plans/malleability-delivery-plan.md` §3 M7、§4 序 6（`| 6 | surface-loader-complete-v1 | M7 元数据 + dir/package | dir 面只写校验器+消费者 | 4–6 天 |`）。
- 前置状态：§3 M7 现状行明记「通用 `SurfaceSpec` 仍只有 `id/default_file/shape`；面级 merge 语义与快照/恢复已随 D3/D5 交付，但计划要求的 `merge/unknownPolicy/reload/defaultSource/snapshot` 元数据、`schemaVersion` 迁移与 dir/package 加载形态未开始」；§4 状态对账记 B1–B5 已归档，下一步 B6。
- 模板：`openspec/changes/archive/2026-11-29-surface-migration-batch2-v1/`（proposal/design/tasks/anchors/conformance）与 `docs/requirements/surface-migration-batch2-v1/input-package.md`。
- 维护者输入：本票 G0 固定裁决 D1–D7（见 design.md）。

## 空白显式化

- **无 open-question**：D1–D7 已覆盖计划 M7 的全部做法与判据，逐条见 design.md「Decisions」。
- **明确不做**：新增生产 `dir` 型面（D7，避免与扩展点双真相）；重写 `scan_snippets` / `scan_templates` / 扩展包管线（D4/D5，复用现有实现保住 X-1 行为）；1→2 的迁移变换（D6，迁移保持通用，当前无需具体变换）；改现有 9 个面的默认源（D3，维持 `embedded`）；Obsidian 插件代码级运行时（另立 #1804，不在本 change）。
- **产品面裁决**：无产品面待裁决项；本 change 为能力补全，用户可见变化仅为迁移失败时的告警/回滚提示（4.1，`ui-surface`）。

## 一手证据（真实 file:line）

### 面登记与形状

- `SurfaceShape` 枚举：`src-tauri/src/surfaces.rs:41`。
- `SurfaceSpec { id, default_file, shape }`：`src-tauri/src/surfaces.rs:55`（当前仅三字段）。
- `SURFACES` 登记表：`src-tauri/src/surfaces.rs:62`，共 **9** 项（`html-toolbar`、`menus`、`icons`、`capsules`、`reader-presets`、`care-scale`、`pane-modes`、`keybindings`、`new-doc`）。
- 面元数据派生 `merge_strategy` / `SurfaceSpec::meta` / `surface_metas`：`src-tauri/src/surfaces.rs:131`、`:145`、`:179`。`merge_strategy` 按 shape 硬编码（`Toolbar|NewDoc → items-replace`、`Menu → by-group`、`Icon → object-merge`、其余 `→ by-id`）。
- 默认文件路径 `surface_file_path`：`src-tauri/src/surfaces.rs:286`；用户覆盖路径 `user_override_path`：`src-tauri/src/surfaces.rs:294`。

### 快照语义（现状只保 user override）

- `snapshot_surface`：`src-tauri/src/surfaces.rs:332`。函数体先取 `user_override_path(base, spec)`，文件不存在即 `return Ok(())`；存在则复制进 `snapshots/surfaces/<id>/`。**只复制用户覆盖，不拍默认文件、无迁移触发点**。
- `SURFACE_SNAPSHOT_LIMIT = 10`：`src-tauri/src/surfaces.rs:377`。

### 按 shape 分派的合并实现（6 个 merge_* 函数）

- `merge_list_surface`：`src-tauri/src/surfaces.rs:1339`
- `merge_object_list_surface`：`src-tauri/src/surfaces.rs:1410`
- `merge_keybindings_surface`：`src-tauri/src/surfaces.rs:1569`
- `merge_menu_surface`：`src-tauri/src/surfaces.rs:1679`
- `merge_map_surface`：`src-tauri/src/surfaces.rs:1790`
- `merge_new_doc_surface`：`src-tauri/src/surfaces.rs:1928`

`load_surface` 按 `spec.shape` 分派到上述函数：`src-tauri/src/surfaces.rs:1998`；`load_all` 遍历 `SURFACES`：`src-tauri/src/surfaces.rs:2021`。

### 已有 dir 型扫描器与 package 管线（复用对象）

- `scan_snippets`（`<dir>/snippets/*.md`，单文件读取失败 `continue` + 聚合 warning）：`src-tauri/src/extensions.rs:237`。
- `scan_templates`（`<dir>/templates/*.md`，单文件失败跳过 + warning）：`src-tauri/src/extensions.rs:272`。
- `scan_extensions`（组合 snippets/templates/theme/contributions）：`src-tauri/src/extensions.rs:366`。
- `enabled_contributions`（启用态 + minAppVersion 过滤 + 聚合告警）：`src-tauri/src/extension_packages.rs:499`。
- `list_extension_packages_at`（内置 + 用户包，`settings.extensions` 启用态）：`src-tauri/src/extension_packages.rs:673`。

### schemaVersion 现状

- 仅 `commands.default.json` 有顶层 `schemaVersion`：`src-tauri/src/resources/commands.default.json:2`（`"schemaVersion": 1`）。
- 其余面默认文件（如 `menus.default.json` 首行 `{"id":"menus","items":[...]}`）与用户覆盖文件**均无** `schemaVersion`，也**无**迁移器。

### 规格基线

- `openspec/specs/data-surfaces/spec.md` 现有 DS-1..DS-14（`### Requirement: DS-14` 在 `:276`）。本 change 以 delta `## ADDED Requirements` 追加 DS-15..DS-18，**不改主规格**。

## 冲突显式

1. **元数据 vs 按 shape 硬编码合并**：计划要求 `SurfaceSpec` 增 `merge/unknownPolicy/reload/defaultSource/snapshot`，但现有合并按 6 个 `merge_*` 函数硬编码（`surfaces.rs:1339`..`:1928`）。若元数据成为第二真相，会与分派实现漂移。**裁决（D1）**：元数据只作声明与对账，loader 仍按 shape 分派；新增对账测试锁定表值与实际行为一致。
2. **快照只保 user override vs 迁移回滚**：`snapshot_surface`（`:332`）只复制用户覆盖，且仅在 AI 写前拍；计划要求「迁移失败回最后快照」。**裁决（D2）**：把触发扩到「schema 迁移前」，回滚取最近快照；无快照回落内嵌默认 + 一条告警，不改快照只保 user override 的既有语义。
3. **唯一默认源 vs defaultSource 枚举**：现状唯一默认源是内嵌 `resources/*.default.json` 加首次物化（`materialize`，`surfaces.rs:1165`）。**裁决（D3）**：`defaultSource` 默认 `embedded`；现有 9 面维持 `embedded`；`dir`/`package` 面显式声明。
4. **dir 形态 vs 已有专用扫描器**：`extensions.rs:237`/`:272` 已实现逐文件跳过与聚合告警，重写会形成双真相。**裁决（D4）**：适配层复用 `scan_snippets`/`scan_templates`，不重写；行为与 X-1 一致。
5. **package 形态 vs 扩展包管线**：`extension_packages.rs` 已有 manifest/启用态/贡献完整管线。**裁决（D5）**：复用 `list_extension_packages_at`/`enabled_contributions`，不改扩展语义。
6. **schemaVersion 缺失 vs 迁移要求**：面文件无版本字段、无迁移器（`commands.default.json:2` 是唯一例外）。**裁决（D6）**：面文件加可选顶层 `schemaVersion`（缺省 1）；未知更高版本回滚快照（或默认）+ 一条告警，不崩溃；迁移保持通用，当前无需 1→2 变换。
7. **「dir 面只写 validator + 消费者」vs 新增生产面风险**：新增生产 dir 面会与扩展点双真相。**裁决（D7）**：不新增生产 dir 面，用测试夹具（仅测试注册）+ 消费者测试证明该判据。

## 验收锚点

见 `openspec/changes/surface-loader-complete-v1/anchors.md`：`R-1`..`R-4`（对应 DS-15..DS-18），每需求 ≥2 锚点（`exact` / `state-machine`），`assert` 带具体值，`source` 引用计划 §3 M7 / DS id / 真实 file:line。`conformance.json` / `conformance.lock` 由 `cw-conformance.sh generate|lock|verify` 生成并校验。
