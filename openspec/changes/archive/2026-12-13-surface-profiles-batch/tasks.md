# 任务 — surface-profiles-batch

> 1 任务 = 1 票；票标题前缀 `[change=surface-profiles-batch/任务号]`。
> 4 个顶层任务对应优先级 3 的四块：批量换装底座 / presentation profile / underline-styles 数据面 / 设置页最小项。
> 触及设置页、数据面注册表、profile 包 / 联合快照落点，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 批量换装底座
- [x] 1 批量换装底座

  - 1.1 多面导出包 `export_profile_package`：把当前全部已登记数据面（`SURFACES`）的用户覆盖导出为 `exports/profile-<RFC3339>.zip`，包内附 `manifest.json`（`schemaVersion: 1` + 宿主版本 + 面清单）。复用 `zip_dir` / `add_dir_entries` 纪律；条目 / 体积超限整体失败并聚合告警，不产生部分文件。
  - 模块：`src-tauri/src/surfaces.rs`（或新增 `profiles.rs`，实现时核实挂载点）、`src-tauri/src/extension_packages.rs`
  - AC：导出后 `exports/profile-<RFC3339>.zip` 存在，包内含全部已登记面的用户覆盖与 `manifest.json`；不含 `user/settings.json`（非面部分）/ `extensions/` / `snippets/` / `templates/` / `theme.toml` / `state/state.json` / API key；超限时导出失败、无部分 zip 残留、出现聚合告警。
  - **数据面**: 存储

  - 1.2 跨面 diff 与原子应用：导入前扫描包内面覆盖与当前环境，逐面产出「新增 / 覆盖 / 跳过」摘要；用户确认后一次性应用全部面覆盖（先拍联合快照，再逐面写），任一面失败即整套回滚。
  - 模块：`src-tauri/src/surfaces.rs`、`src-tauri/src/config.rs`
  - AC：确认卡逐面列出将新增 / 覆盖 / 跳过的项；取消后环境逐字节不变；应用中途失败时全部面回到应用前状态（联合快照回退），无半写。
  - **数据面**: 校验

  - 1.3 整套回滚：应用前对全部数据面拍联合快照 `snapshots/profile-<RFC3339>/`（含 `manifest.json` 完整性清单）；应用失败或用户触发恢复时逆序逐文件 `atomic_write` 回退，回退前再拍 `reason=pre-restore` 快照。
  - 模块：`src-tauri/src/config.rs`
  - AC：回退后全部数据面用户覆盖与快照逐字节一致；回退前产生 `reason=pre-restore` 快照；不完整快照被拒并报告。
  - **数据面**: 回滚

## 2. presentation profile（命名第一阶段）
- [x] 2 presentation profile（命名第一阶段）

  - 2.1 `activeProfileId` 选择层与 profile 存储：`user/settings.json` 新增 `activeProfileId`（缺省 `default`）；profile 存 `profiles/<id>.json`（`{id, label, overrides: {<面 id>: <局部覆盖项>}}`）。切换 profile 时把其局部覆盖层按各面既有 `merge` 策略并入有效集合；`default` 表示无 profile（默认面原样生效）。
  - 模块：`src-tauri/src/surfaces.rs`、`src-tauri/src/config.rs`
  - AC：切换到某 profile 后，其 `overrides` 覆盖的面对应项生效、未覆盖的面不变；切回 `default` 后全部面回到默认；`activeProfileId` 持久化，重启后保持。
  - **数据面**: 存储

  - 2.2 profile 包导入（先 diff 再原子应用、应用前联合快照）：复用 1.2 / 1.3 的 diff 与联合快照；导入 profile 包把 `profiles/<id>.json` 落入 `profiles/`，并把 `activeProfileId` 切到导入的 profile（用户确认后）。
  - 模块：`src-tauri/src/surfaces.rs`、`src-tauri/src/extension_packages.rs`
  - AC：导入前展示 diff 摘要；确认后 `profiles/<id>.json` 存在且 `activeProfileId` 切到该 profile；取消后环境不变；导入失败可整套回退。
  - **数据面**: 桥接

## 3. underline-styles 数据面
- [x] 3 underline-styles 数据面

  - 3.1 面登记与校验器：`surfaces.rs` 新增 `SurfaceShape::UnderlineStyle`（`as_str` = `"underline-style"`）与 `SurfaceSpec { id: "underline-styles", default_file: "underline-styles.json", shape: UnderlineStyle, merge: ById, ... }`；新增 `resources/underline-styles.default.json`（默认 8 种线型各一条预设）；手写 `validate_underline_style`（`style` ∈ 既有受控值域、`color` 为 `#hex` 3–8 位、缺 `id` / `label` 拒绝）。同步 `embedded_json` / `user_override_path` / `parse_default_json` / `embedded_defaults` / `load_embedded_surface` 的 match。
  - 模块：`src-tauri/src/surfaces.rs`
  - AC：`list_data_surfaces` 返回十面含 `underline-styles`；默认集合 8 条预设可加载；未知 `style` / 非法 `color` 被过滤并聚合告警；`patch_data_surface {"items": null}` 恢复默认且可 `restore_surface_snapshot` 回滚。
  - **数据面**: 存储

  - 3.2 前端消费与枚举对账：`src/lib/dataSurfaces/loader.ts` 的 `SUPPORTED_SURFACES` 扩为十；`dataSurfacesParity.test.ts` 对账锁定；下划线二级面板（`capsule-toolbar.ts`）读 `underline-styles` 面预设渲染选项，点选走既有 `underlinePatchText` 管线；DS-4 规格形状闭集九 → 十。
  - 模块：`src/lib/dataSurfaces/loader.ts`、`src/lib/dataSurfaces/store.ts`、`src/editors/orchestration/capsule-toolbar.ts`、`src/__tests__/lib/dataSurfacesParity.test.ts`
  - AC：前端已知面清单与 Rust `SURFACES` 逐值一致（十元素）；下划线面板列出面预设，点选后选区 `<u style="…">` 生效；DS-4 对账测试通过。
  - **数据面**: 消费

  - 3.3 规格 delta：`openspec/specs/data-surfaces/spec.md` DS-4 形状闭集由 9 元素扩为 10 元素（新增 `underline-style`），新增 DS-19 underline-styles 面 requirement（默认 8 预设、校验、合并、AI 可用、恢复默认与回滚 Scenario）。
  - 模块：`openspec/specs/data-surfaces/spec.md`
  - AC：delta 含 ADDED DS-19 与 MODIFIED DS-4；`openspec validate surface-profiles-batch --strict` 绿。
  - **数据面**: 规格

## 4. 设置页最小项
- [x] 4 设置页最小项

  - 4.1 profile 选择器：设置页现有分类下新增 profile 选择器（列出 `default` + 已导入 profile），选中即切换 `activeProfileId` 并触发 `config-changed` / `surfaces-changed`；不做浮窗完整重排（D8 延后）。
  - 模块：`src/components/SettingsView.tsx`
  - AC：选择器列出全部 profile；选中后对应面生效、前端 1 秒内重载；切回 `default` 后默认面恢复。
  - **数据面**: 消费

  - 4.2 underline-styles 预设入口：设置页现有分类下新增 underline-styles 预设入口（列出面预设，点选把 `style` + `color` 应用到当前选区下划线）；不做浮窗完整重排（D8 延后）。
  - 模块：`src/components/SettingsView.tsx`
  - AC：入口列出面预设；点选后选区下划线线型 / 线色生效；无选区时给出可读提示。
  - **数据面**: 消费
