## Why

标月当前缺失用户级「环境打包导出 / 导入恢复」能力：换机器、备份、恢复时，用户只能手工搬运零散文件（`user/settings.json`、各面 `user/<id>.json`、`extensions/<id>/`、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`），任何一步漏搬或搬错都会让环境「一半新一半旧」，且没有回退锚点。

主方案 `docs/design/plugin-management-and-migration-plan.md` §五（M1–M5）与交接文件 `docs/design/plugin-management-and-migration-plan-handover.md` §2.4、§4 优先级 2 已定稿迁移批；其中交接 §2.4 明确阻断项：**既有 `restore_config_snapshot` 只快照 `user/settings.json` 一个文件**（`src-tauri/src/config.rs:1072` → `restore_snapshot`，`snapshot_user` 只读 `user_path`），主方案 M3「复用既有快照语义」不成立，迁移级快照必须新做**事务级全环境快照**。优先级 0 已交付事务级快照设计（`docs/design/approved/plugin-management/transactional-snapshot.md`，change `plugin-baseline` D3），本 change 按其设计实现。

迁移批与优先级 1 管理面诚实无代码耦合，可独立推进；优先级 5 的竞品主题导入器（T4）复用本批 M2 落地的导入安全边界。

## What Changes

- **M1 导出 = 单个迁移包 zip**：把「用户环境」打成 `exports/migration-<RFC3339>.zip`，内容含 `user/settings.json`、`extensions/`（全部包，含 `SKILL.md`）、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、快速捕获收件箱数据（`~/documents/inbox/`，盘点 #12 用户数据）。包内附 `manifest.json` 声明迁移包 `schemaVersion` 与导出时宿主版本。复用扩展包导出既有 zip 纪律（拒绝对路径 / `..` / symlink，条目数 / 单文件 / 总字节上限，见 `src-tauri/src/extension_packages.rs` 的 `extract_zip` / `zip_dir`）；超限时导出整体失败并聚合告警，不产生部分文件。**明确排除**：用户文档（盘点 #7）、生成物（盘点 #14）、`state/state.json`（可重建）、API key（ADR 0005，只存 keyring）。
- **M2 导入安全边界与版本策略**：前端 invoke 只传「迁移导入」种类，路径由 Rust 侧文件对话框产生（沿用 O5 边界，与 `pick_extension_source` 同构）；zip 内不恢复任何可执行内容（零执行铁律）；`manifest.json` 的 `schemaVersion` / 宿主版本校验不过的包「跳过贡献但保留包」并聚合告警（与 P1-9 前向兼容策略统一）；`settings.json` 导入走既有 `save_config` 校验门（字段级白名单 + 快照 + 原子写），不绕过。新→旧导入时未知字段被校验门拒绝并聚合告警，其余字段正常落盘；旧→新由 defaults 深合并补齐新字段。
- **M3 事务级全环境快照**：导入覆盖任何已有文件前，先对 `user/`、`extensions/`、`snapshots/` 现状做一次迁移级事务快照，落到独立命名空间 `snapshots/migration-<RFC3339>/`（含 `manifest.json` 完整性清单）；快照阶段失败即删除命名空间、迁移不开始；应用阶段失败可一键全量回退，不产生部分写入。按 `docs/design/approved/plugin-management/transactional-snapshot.md` 设计实现，**不合并**既有单文件 / 单面快照语义。
- **M4 冲突与选择**：导入时展示 diff 摘要（将新增 / 覆盖 / 跳过什么），用户确认后落盘；同名扩展包默认「导入版替换 + 旧版进备份」（复用 `backup_extension_package_at` 的 `snapshots/extensions/` 备份纪律）。
- **M5 入口与可逆**：设置页「高级」分区（`src/components/SettingsView.tsx` 现有「高级」分区，`data` 分类下）新增两个动作「导出环境」「导入环境」；导入后任何问题可从 M3 快照一键恢复。不做自动同步、不做云端。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `extensions`：新增「环境迁移」能力——迁移包导出（M1）、导入安全边界与版本策略（M2）、事务级全环境快照与一键回退（M3）、冲突 diff 确认与同名包替换备份（M4）、设置页入口（M5）。迁移包复用既有扩展包 zip 纪律与 `extensions/` 目录约定，不引入新的包形态。

## Impact

- 规格：`openspec/specs/extensions/spec.md`（新增迁移 requirement，含导出 / 导入 / 快照 / 冲突 / 入口 Scenario）。
- 代码：`src-tauri/src/config.rs`（迁移级快照命名空间、回退；复用 `atomic_write`）、`src-tauri/src/extension_packages.rs`（迁移包导出 / 导入复用 `extract_zip` / `zip_dir` / `safe_join` / `copy_dir` 纪律）、`src-tauri/src/commands/capture.rs`（收件箱数据纳入导出，`inbox_base_dir` 路径）、`src/components/SettingsView.tsx`（「高级」分区两个动作 + 确认卡 + 快照列表）。
- 数据面：触及设置页「高级」入口、迁移包 / 迁移快照落点，按 `docs/agents/data-surface.md` 六栏表登记（见 design.md「## 数据面」）。
- 无破坏性 schema 变更（旧配置 / 旧包行为保持不变）；无新增外部依赖（复用 `zip` crate）；无数据库迁移。用户可见改动：设置页「高级」分区新增「导出环境」「导入环境」两个动作与确认卡、快照恢复入口。
