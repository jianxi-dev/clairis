## Why

交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §2.2 与 §3 指出：优先级 3 的「Surface profile + 批量换装 + 命名第一阶段 + 下划线预设数据面」缺三块底座——现状只有按面的 AI 读写（`patch_data_surface` 等）与面级快照，没有多面导出包、跨面 diff、原子应用、整套回滚；用户「命名方案」诉求经评审裁定为 **presentation profile**（默认面不变，用户方案存按稳定 id 的局部覆盖层而非替换文件集，切换即生效，导入先 diff 再原子应用、应用前联合快照）；「下划线自定义」纠正为 `underline-styles` 数据面让用户加预设（线型/颜色 token 已存在，缺的是「预设」集合）。

优先级 2 已交付「事务级全环境快照 + 迁移 profile」（change `plugin-migration`，M1–M5）：迁移包导出 / 导入 / 冲突 diff / 事务级快照 / 一键回退已落地，可类比复用——profile 包 ≈ 迁移包的用户覆盖子集 + 跨面 diff + 原子应用。本 change 在其纪律之上补批量换装底座与 presentation profile，并新增 `underline-styles` 数据面。

设置页只做最小项：仅加入 profile 选择器与 underline-styles 预设入口；**设置页浮窗完整重排（9 分类）延后到主题批（优先级 4）之后**——新分类「插件」「数据文件」要对接真实能力，profile / 主题批也会新增设置项，提前重排会做两遍（交接 §5）。

## What Changes

- **批量换装底座**：新增「多面导出包」（把当前全部已登记数据面的用户覆盖导出为一个 profile 包）、「跨面 diff」（profile vs 当前环境，逐面列出将新增 / 覆盖 / 跳过什么）、「原子应用」（全部成功或全部回滚，不做多文件半写）、「整套回滚」（应用前对全部数据面拍联合快照，可整套回退）。复用迁移批 M1/M2/M3 的 zip 纪律、导入安全边界与事务级快照命名空间。
- **presentation profile（= 命名第一阶段）**：引入 `activeProfileId` 选择层——默认面不变，profile 只存按稳定 id 的局部覆盖层（不是替换文件集）；切换 profile 生效该覆盖；导入 profile 先 diff 再原子应用、应用前联合快照。这是「命名方案」第一步（只覆盖已文件化的面），不是产品更名。
- **underline-styles 数据面**：新增一个 `SurfaceSpec`（`underline-styles`），让用户加预设（线型 / 颜色在既有 token 基础上加「预设」集合）；语义标记走稳定 Markdown 语法（`<u style="…">`）+ CM6 decoration，snippets 只能插静态模板。需登记 `SurfaceSpec`、前端消费、对账测试（数据面九 → 十形状的枚举同步）。
- **设置页最小项**：仅在现有设置页加入 profile 选择器 + underline-styles 预设入口所需的最小 UI；不做「设置页浮窗完整重排（9 分类）」。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `data-surfaces`：新增 `underline-styles` 面（DS-4 形状闭集九 → 十；新增 DS-19）；新增批量换装底座（多面导出包 / 跨面 diff / 原子应用 / 整套回滚）与 presentation profile（`activeProfileId` 选择层、profile 包导入导出）。
- `extensions`：profile 包复用迁移批 M1/M2 的 zip 纪律与导入安全边界；批量换装原子应用复用 M3 事务级快照。

## Impact

- 规格：`openspec/specs/data-surfaces/spec.md`（DS-4 形状闭集扩为十、新增 DS-19 underline-styles 面；新增批量换装与 presentation profile requirement）；`openspec/specs/extensions/spec.md`（新增 profile 包导出 / 导入 / 原子应用 / 整套回滚 requirement）。
- 代码：`src-tauri/src/surfaces.rs`（新增 `underline-styles` 面登记 + 校验器 + 合并；批量换装导出 / diff / 原子应用 / 联合快照；`activeProfileId` 选择层）、`src-tauri/src/extension_packages.rs`（profile 包 zip 导出 / 导入复用 `extract_zip` / `zip_dir`）、`src-tauri/src/config.rs`（联合快照命名空间与整套回退）、`src/lib/dataSurfaces/loader.ts`（`SUPPORTED_SURFACES` 扩为十）、`src/lib/dataSurfaces/store.ts`（underline-styles 消费）、`src/editors/orchestration/capsule-toolbar.ts`（下划线面板读预设）、`src/components/SettingsView.tsx`（profile 选择器 + underline-styles 预设入口最小 UI）。
- 数据面：触及设置页、数据面注册表、profile 包 / 联合快照落点，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧配置 / 旧面行为保持不变）；无新增外部依赖（复用 `zip` crate）；无数据库迁移。用户可见改动：设置页新增 profile 选择器与 underline-styles 预设入口；批量换装可导出 / 导入 profile 包并整套回退。
