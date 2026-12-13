# 设计 — plugin-migration

## 决策

- **D1 迁移包范围与落点**：迁移包 = 单个 zip，落到 `exports/migration-<RFC3339>.zip`（`<config_base>/exports/`，与扩展包导出同目录约定）。包内容固定为：`user/settings.json`、`extensions/`（全部用户包，含 `manifest.json` / `SKILL.md` / `.disabled`，不含 `.verified-source` sidecar）、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、快速捕获收件箱（`~/documents/inbox/`，含 `archive/`）。包内附 `manifest.json`（迁移包自己的，非扩展包 manifest）声明 `schemaVersion`（首版 1）与导出时宿主版本（`env!("CARGO_PKG_VERSION")`）。**排除**：用户文档、`exports/` 生成物、`state/state.json`、API key（ADR 0005）、`defaults/`。导出复用 `extension_packages.rs` 的 `zip_dir` / `add_dir_entries` 纪律（拒绝对路径 / `..` / symlink、条目数 / 单文件 / 总字节上限），超限时整体失败并聚合告警，不产生部分文件。
- **D2 导入安全边界（O5）**：前端 invoke 只传「迁移导入」种类，路径由 Rust 侧文件对话框产生（新增 `pick_migration_source`，与 `pick_extension_source` 同构，只传 `kind`）。zip 解压复用 `extract_zip`（拒绝绝对路径 / `..` / symlink、条目 / 体积上限），零执行铁律：不恢复任何可执行内容。`manifest.json` 的 `schemaVersion` 高于宿主支持或宿主版本门不过时，「跳过贡献但保留包」并聚合告警（与 P1-9 前向兼容统一）；`settings.json` 导入走既有 `save_config` 校验门（`validate_config` + `snapshot_user` + `atomic_write`），不绕过。
- **D3 事务级全环境快照（M3）**：按 `docs/design/approved/plugin-management/transactional-snapshot.md` 设计实现，独立命名空间 `snapshots/migration-<RFC3339>/`，含 `user/`、`extensions/`、`theme.toml`、`snippets/`、`templates/`、`manifest.json`（完整性清单，最后写入作提交点）。顺序硬约束：快照成功 → 校验完整性 → 应用变更；快照阶段失败即删命名空间、迁移不开始；应用阶段失败用快照全量回退（逆序逐文件 `atomic_write`）。回退前再拍一份 `reason=pre-restore` 快照，使回退本身可再回滚。**不合并**既有 `restore_config_snapshot`（单文件）/ `restore_surface_snapshot`（单面）语义。收件箱在 `~/documents/inbox/`，不在 `<config_base>` 内：本设计**不纳入**快照命名空间（与事务级快照设计 §三 一致，该设计未列收件箱）；迁移包导出含它，但快照回退不覆盖它——实现时若要把收件箱纳入回退，须先修订事务级快照设计并显式声明。
- **D4 冲突 diff 与同名包替换**：导入前扫描包内条目与当前环境，产出 diff 摘要（新增 / 覆盖 / 跳过），设置页展示并等用户确认后才落盘。同名扩展包默认「导入版替换 + 旧版进 `snapshots/extensions/<id>-<时间戳>/`」，复用 `backup_extension_package_at` 的备份路径与「备份失败即中止」纪律。
- **D5 设置页入口**：在 `src/components/SettingsView.tsx` 现有「高级」分区（`data` 分类，「配置快照」区块旁）新增「导出环境」「导入环境」两个动作 + 确认卡；迁移快照与既有 `settings-*.json` 快照分列（迁移快照按 `migration-` 前缀识别），一键恢复走 M3 回退。文案中文，遵循「键盘优先、不新增常驻 UI」。
- **D6 版本策略**：迁移包 `schemaVersion` 首版为 1，宿主支持 `{1}`；更高版本拒收并聚合告警。宿主版本记录在 `manifest.json`，仅作展示与诊断，不作为硬门（避免旧宿主因版本号拒收新包）；`minAppVersion` 式硬门留给扩展包 manifest 自身。新→旧导入：未知字段被 `validate_config` / `validate_patch_keys` 白名单拒绝并聚合告警，其余字段正常落盘；旧→新：`load_config_at` 的 defaults 深合并自动补齐新字段。
- **D7 收件箱路径**：收件箱在 `~/documents/inbox/`（`src-tauri/src/commands/capture.rs` 的 `inbox_base_dir`），不在 `<config_base>` 内。导出时按该路径纳入；导入时写回同路径（含 `archive/`）。**实现时核实**该路径在测试 / 沙箱下的可注入性（现有 `set_test_inbox_base` 仅 `#[cfg(test)]`），必要时为迁移导入导出提供显式 base 覆盖，避免污染用户真实收件箱。
- **D8 快照命名空间与保留**：迁移快照前缀 `migration-`，与 `settings-`（`config.rs:397`）、`surfaces/`（`surfaces.rs:448`）不冲突；目录名只接受 `migration-` 前缀 + 安全字符（复用 `is_safe_snapshot_name` 式白名单）。迁移快照**不设固定保留份数**（与 `settings-` 的 10 份不同），避免回退锚点被自动 prune；由用户显式删除，清理策略后续单独设计。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 | — | 迁移包范围 / 排除项 / 版本策略写入 `openspec/specs/extensions/spec.md`，与代码行为逐条对账 |
| 存储 | `src-tauri/src/extension_packages.rs` | `zip_dir` | 导出落到 `exports/migration-<RFC3339>.zip`；复用 `extract_zip` 纪律，超限整体失败不产生部分文件 |
| 校验 | `src-tauri/src/config.rs` | `validate_config` | 导入的 `settings.json` 走 `save_config` 校验门（字段白名单 + 快照 + 原子写），不绕过 |
| 桥接 | `src-tauri/src/extension_packages.rs` | `pick_migration_source` | 前端 invoke 只传导入种类，路径由 Rust 侧对话框产生（O5 边界） |
| 消费 | `src/components/SettingsView.tsx` | `高级` | 设置页「高级」分区新增「导出环境」「导入环境」与确认卡，迁移快照可一键恢复 |
| 回滚 | `src-tauri/src/config.rs` | `restore_snapshot` | 导入前拍 `snapshots/migration-<RFC3339>/` 事务快照，失败可全量回退；回退前再拍 `reason=pre-restore` |

> 六栏说明：本 change 触及设置页（「高级」入口 / 确认卡 / 快照列表）与迁移包 / 迁移快照落点，命中数据面信号（`src/components/SettingsView.tsx`、`src-tauri/src/config.rs`、`src-tauri/src/extension_packages.rs` 均在 `DATA_SURFACE_PATHS` 内）。不新增 `SurfaceSpec` 数据面；迁移包与迁移快照不写入 `user/settings.json`——它们是导出产物与独立命名空间，故存储落点为 `exports/`，回滚落点为 `snapshots/migration-<ts>/`，消费落点为设置页。

## 非目标

- 多机自动同步、云端备份（Orca Cloud 类）。
- 密钥迁移（密钥在新机器由用户重新录入 keyring，迁移包不含，ADR 0005）。
- 包级 `data.json`、冲突合并规则统一、作者工具链（P1，另立）。
- 主题包体系（优先级 4）、竞品主题导入器（优先级 5，复用本批 M2 边界）。
- 合并既有 `restore_config_snapshot` / `restore_surface_snapshot` 的语义或入口。

## 风险与回退

- **D1 zip 超限** → 导出整体失败并聚合告警，不产生部分文件；用户可清理环境后重试。
- **D2 校验不过的包** → 跳过贡献但保留包并聚合告警，不静默丢弃；用户可在设置页看到告警。
- **D3 快照阶段失败** → 删命名空间、迁移不开始，环境保持原样（尚未动任何用户文件）。
- **D3 应用阶段失败** → 用快照全量回退，每文件 `atomic_write`，不出现半截 JSON；跨文件不保证原子（文件系统无此能力），但保证有锚点可回退。
- **D4 同名包替换** → 旧版进 `snapshots/extensions/`，备份失败即中止且不删旧包。
- **D7 收件箱路径** → 若导入写回真实 `~/documents/inbox/` 有风险，实现时提供显式 base 覆盖并在设计修订中声明。
