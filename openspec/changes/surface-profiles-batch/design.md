# 设计 — surface-profiles-batch

## 决策

- **D1 批量换装底座（多面导出包 / 跨面 diff / 原子应用 / 整套回滚）**：现状只有按面的 AI 读写（`patch_data_surface` 等）与面级快照（`snapshot_surface` / `restore_surface_snapshot`），没有跨面事务。本 change 补四件：
  - **多面导出包**：把当前全部已登记数据面（`SURFACES` 表）的用户覆盖（`user/<id>.json`，含 `html-toolbar` 沿用 `user/settings.json` 的既有兼容）导出为一个 profile 包 zip，落到 `exports/profile-<RFC3339>.zip`，包内附 `manifest.json`（`schemaVersion` + 宿主版本 + 面清单）。复用迁移批 M1 的 `zip_dir` / `add_dir_entries` 纪律（拒绝对路径 / `..` / symlink、条目 / 体积上限），超限整体失败并聚合告警，不产生部分文件。
  - **跨面 diff**：导入前扫描包内面覆盖与当前环境，逐面产出「新增 / 覆盖 / 跳过」摘要（面 id + 项数 + 差异类型），设置页展示并等用户确认后才落盘；取消则不产生任何写入。
  - **原子应用**：全部面覆盖一次性应用——先对全部数据面拍联合快照（D4），再逐面写；任一面写失败即整套回滚到联合快照，不做多文件半写。
  - **整套回滚**：应用前对全部数据面拍联合快照，落到独立命名空间 `snapshots/profile-<RFC3339>/`（含 `manifest.json` 完整性清单）；应用失败或用户触发恢复时逆序逐文件 `atomic_write` 回退，回退前再拍 `reason=pre-restore` 快照。
  - 复用迁移批 M3 的事务级快照设计（`docs/design/approved/plugin-management/transactional-snapshot.md`），**不合并**既有单文件 / 单面快照语义。
- **D2 presentation profile（命名第一阶段）**：引入 `activeProfileId` 选择层。默认面不变——profile 只存按稳定 id 的**局部覆盖层**（不是替换文件集）：每个 profile 是 `{id, label, overrides: {<面 id>: <局部覆盖项>}}`，切换 profile 时把该 profile 的局部覆盖层并入对应面的有效集合（按各面既有 `merge` 策略合并）。`activeProfileId` 存 `user/settings.json`（既有配置键，零迁移）；`default` 表示无 profile（默认面原样生效）。这是「命名方案」第一步（只覆盖已文件化的面），不是产品更名。导入 profile 先 diff 再原子应用、应用前联合快照（D1）。
- **D3 profile 包格式与存储**：profile 包 = 单个 zip，落到 `exports/profile-<RFC3339>.zip`（`<config_base>/exports/`，与迁移包同目录约定，前缀 `profile-` 区分）。包内固定为 `profiles/<id>.json`（每个 profile 一个文件，含 `id` / `label` / `overrides`）+ `manifest.json`（`schemaVersion: 1` + 宿主版本 + profile id 清单）。**排除**：`user/settings.json`（含 `activeProfileId` 与其它非面配置，由用户环境自带）、`extensions/`、`snippets/`、`templates/`、`theme.toml`、`state/state.json`、API key。复用 `extract_zip` 导入纪律（拒绝对路径 / `..` / symlink、零执行）。
- **D4 联合快照命名空间与保留**：联合快照前缀 `profile-`，与 `settings-`（`config.rs`）、`surfaces/`（`surfaces.rs`）、`migration-`（迁移批）不冲突；目录名只接受 `profile-` 前缀 + 安全字符（复用 `is_safe_snapshot_name` 式白名单）。联合快照**不设固定保留份数**（与迁移快照同），由用户显式删除。快照范围 = 全部已登记数据面的用户覆盖文件（含 `html-toolbar` 的 `user/settings.json`）+ `activeProfileId`。
- **D5 underline-styles 数据面**：新增 `SurfaceSpec { id: "underline-styles", default_file: "underline-styles.json", shape: SurfaceShape::UnderlineStyle, merge: ById, ... }`。项形状 `{id, label, style, color}`：`style` ∈ 既有受控值域（`solid` / `dashed` / `dotted` / `wavy` / `double` / `hollow-dot` / `filled-dot` / `sketch-pencil` / `sketch-marker`，与 `capsule-toolbar.ts` 的 `UNDERLINE_STYLES` + `boldItalic.ts` 的 `UNDERLINE_CUSTOM_STYLES` 对账），`color` 为 `#hex`（3–8 位，与 `cell-text.ts` 的下划线样式属性正则同域）。默认集合 = 既有 8 种线型各一条预设（无自定义色，`color` 缺省空串 → `currentColor`）。语义标记走稳定 Markdown 语法 `<u style="text-decoration-style:<style>;text-decoration-color:<color>">` + CM6 decoration（`boldItalic.ts` / `cell-text.ts` 既有管线），snippets 只能插静态模板（不引入动态逻辑）。校验器 `validate_underline_style` 拒绝未知 `style` / 非法 `color` / 缺 `id` / 缺 `label`，聚合告警。
- **D6 形状闭集九 → 十与枚举同步**：`SurfaceShape` 枚举新增 `UnderlineStyle`（`as_str` = `"underline-style"`）；`embedded_json` / `user_override_path` / `parse_default_json` / `embedded_defaults` / `load_embedded_surface` 的 match 同步；`validate_underline_style` 手写；前端 `SUPPORTED_SURFACES` 扩为十（`dataSurfacesParity.test.ts` 对账锁定）；DS-4 规格的形状闭集由 9 元素扩为 10 元素；AI schema（`list_data_surfaces` / `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot`）对该面可用。
- **D7 设置页最小项**：在 `src/components/SettingsView.tsx` 现有分类下加两处最小 UI：① profile 选择器（列出 `default` + 已导入 profile，选中即切换 `activeProfileId` 并触发 `config-changed` / `surfaces-changed`）；② underline-styles 预设入口（列出预设，点选把 `style` + `color` 应用到当前选区下划线，走既有 `underlinePatchText` 管线）。**不做**设置页浮窗完整重排（9 分类）——延后到主题批（优先级 4）之后，理由见下节「延后裁定」。
- **D8 延后裁定：设置页浮窗完整重排**：交接 §5 明确「优先级 3 同窗做设置页浮窗完整重排」但「不提前做——新分类「插件」「数据文件」要对接真实能力，profile/主题批也会新增设置项，提前重排会做两遍」。本 change 只做 D7 的最小 UI 项，完整重排（按已评审的 `03-settings-page-optimization.md`：独立浮窗 + 9 分类）**延后到主题批（优先级 4）之后**，与主题批新增设置项同窗做一次。依赖：主题批（优先级 4）落地后，设置页新增项（主题列表 / profile / underline-styles）一次性归位到 9 分类。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D5,D6 | — | underline-styles 面与形状闭集十元素写入 `openspec/specs/data-surfaces/spec.md`；批量换装与 presentation profile 写入 `openspec/specs/extensions/spec.md`，与代码行为逐条对账 |
| 存储 | `src-tauri/src/surfaces.rs` | `SURFACES` | `underline-styles` 面登记 + 默认文件 `resources/underline-styles.default.json`；用户覆盖落 `user/underline-styles.json` |
| 校验 | `src-tauri/src/surfaces.rs` | `validate_underline_style` | 未知 `style` / 非法 `color` / 缺 `id` / 缺 `label` 被过滤并聚合告警，有效集合不因单个非法项整体失败 |
| 桥接 | `src-tauri/src/ai_agent.rs` | `patch_data_surface` | AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` 对 `underline-styles` 可用；前端 `SUPPORTED_SURFACES` 扩为十并由对账测试锁定 |
| 消费 | `src/editors/orchestration/capsule-toolbar.ts` | `UNDERLINE_STYLES` | 下划线二级面板读 `underline-styles` 面预设渲染选项，点选走既有 `underlinePatchText` 管线；设置页 profile 选择器切换 `activeProfileId` |
| 回滚 | `src-tauri/src/config.rs` | `restore_snapshot` | 应用 profile 前拍 `snapshots/profile-<RFC3339>/` 联合快照（含 `manifest.json`），失败可整套回退；回退前再拍 `reason=pre-restore` |

> 六栏说明：本 change 触及设置页（profile 选择器 / underline-styles 预设入口）、数据面注册表（新增 `underline-styles` 面）、profile 包 / 联合快照落点，命中数据面信号（`src/components/SettingsView.tsx`、`src-tauri/src/config.rs`、`src-tauri/src/surfaces.rs` 均在 `DATA_SURFACE_PATHS` 内；`可配置` / `数据文件` / `预设` 关键词命中）。新增 `SurfaceSpec` 数据面 `underline-styles`；profile 包落 `exports/profile-<ts>.zip`，联合快照落 `snapshots/profile-<ts>/`，消费落设置页与下划线面板。

## 非目标

- 设置页浮窗完整重排（9 分类）——延后到主题批（优先级 4）之后（D8）。
- 命名方案第二步（全局 UI 文案多套化 / i18n key 化）——基建级工程单独立项。
- 产品更名（bundle id / 签名 / 数据目录迁移）——另立设计。
- 主题包体系（优先级 4）、竞品主题导入器（优先级 5）。
- 多 profile 全 userData 隔离（Orca 式）——单用户场景收益低，不做。

## 风险与回退

- **D1 zip 超限** → 导出整体失败并聚合告警，不产生部分文件；用户可清理后重试。
- **D1 原子应用失败** → 整套回滚到联合快照，每文件 `atomic_write`，不出现半截 JSON；跨文件不保证原子（文件系统无此能力），但保证有锚点可回退。
- **D2 profile 切换** → 切换前拍联合快照；切换失败回滚，`activeProfileId` 不变。
- **D3 校验不过的 profile 包** → 跳过贡献但保留包并聚合告警，不静默丢弃。
- **D5 underline-styles 非法预设** → 过滤并聚合告警，其余合法预设正常生效。
- **D6 枚举漏同步** → `dataSurfacesParity.test.ts` 与 DS-4 对账测试失败即拦截。
