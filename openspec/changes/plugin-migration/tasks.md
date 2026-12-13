# 任务 — plugin-migration

> 1 任务 = 1 票；票标题前缀 `[change=plugin-migration/任务号]`。
> 5 个顶层任务对应主方案 §五 M1–M5；每任务 1–3 个可验收子项。
> 触及设置页「高级」入口与迁移包 / 迁移快照落点，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 导出迁移包（M1）
- [ ] 1 导出迁移包（M1）

  - 1.1 迁移包导出 `export_migration_package`：把 `user/settings.json`、`extensions/`（不含 `.verified-source`）、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、`~/documents/inbox/`（含 `archive/`）打成 `exports/migration-<RFC3339>.zip`，包内附迁移包 `manifest.json`（`schemaVersion: 1` + 宿主版本）。复用 `zip_dir` / `add_dir_entries` 纪律；条目 / 体积超限整体失败并聚合告警，不产生部分文件。
  - 模块：`src-tauri/src/extension_packages.rs`（或新增 `migration.rs`，实现时核实挂载点）
  - AC：导出后 `exports/migration-<RFC3339>.zip` 存在，包内含上述条目与 `manifest.json`；不含用户文档 / `state/state.json` / API key / `exports/` 自身；超限时导出失败、无部分 zip 残留、出现聚合告警。
  - **数据面**: 存储

  - 1.2 导出入口与收件箱路径：新增 `pick_migration_source`（`kind` 只传「迁移导出」）与导出命令；收件箱按 `inbox_base_dir()`（`~/documents/inbox/`）纳入，`archive/` 子目录一并导出。
  - 模块：`src-tauri/src/extension_packages.rs`、`src-tauri/src/commands/capture.rs`
  - AC：导出包内 `inbox/` 含当日与 `archive/` 条目；`inbox_base_dir()` 不可注入时提供显式 base 覆盖（实现时核实，避免污染真实收件箱）。
  - **数据面**: 桥接

## 2. 导入安全边界与版本策略（M2）
- [ ] 2 导入安全边界与版本策略（M2）

  - 2.1 导入解压与零执行边界：新增迁移导入命令，前端 invoke 只传「迁移导入」种类，路径由 Rust 侧对话框产生（O5）；解压复用 `extract_zip`（拒绝对路径 / `..` / symlink、条目 / 体积上限），不恢复任何可执行内容。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：zip 内符号链接条目被拒并告警；绝对路径 / `..` 条目被拒并告警；解压产物不含任何可执行脚本；前端只传种类不传路径。
  - **数据面**: 桥接

  - 2.2 manifest 与版本策略：迁移包 `manifest.json` 的 `schemaVersion` 高于宿主支持时「跳过贡献但保留包」并聚合告警；`settings.json` 导入走 `save_config` 校验门（`validate_config` + `snapshot_user` + `atomic_write`），不绕过。新→旧：未知字段被校验门拒绝并聚合告警，其余字段正常落盘；旧→新：defaults 深合并补齐新字段。
  - 模块：`src-tauri/src/config.rs`、`src-tauri/src/extension_packages.rs`
  - AC：`schemaVersion: 2` 包被跳过贡献但保留包并出现告警；含未知字段的 `settings.json` 导入后未知字段被拒、已知字段落盘；旧包（缺新字段）导入后由 defaults 补齐。
  - **数据面**: 校验

## 3. 事务级全环境快照（M3）
- [ ] 3 事务级全环境快照（M3）

  - 3.1 迁移快照创建：导入应用阶段前，对 `user/`、`extensions/`、`theme.toml`、`snippets/`、`templates/` 全量复制进 `snapshots/migration-<RFC3339>/`，`manifest.json`（条目清单 + 字节数）最后写入作提交点；快照阶段失败即删命名空间、迁移不开始。复用 `atomic_write` 与 `is_safe_snapshot_name` 式路径安全。
  - 模块：`src-tauri/src/config.rs`
  - AC：导入前 `snapshots/migration-<RFC3339>/` 存在且含 `manifest.json`；快照失败时命名空间被删除、用户文件未被改动。
  - **数据面**: 回滚

  - 3.2 一键回退：应用阶段失败或用户触发恢复时，校验目标快照 `manifest.json` 完整后逆序逐文件 `atomic_write` 回退（先 `extensions/` → 再 `user/` → 再 `theme.toml`/`snippets/`/`templates/`）；回退前再拍一份 `reason=pre-restore` 迁移快照，使回退本身可再回滚。
  - 模块：`src-tauri/src/config.rs`
  - AC：回退后 `user/`、`extensions/` 与快照逐字节一致；回退前产生 `reason=pre-restore` 快照；不完整快照被拒并报告。
  - **数据面**: 回滚

## 4. 冲突 diff 与同名包替换（M4）
- [ ] 4 冲突 diff 与同名包替换（M4）

  - 4.1 冲突 diff 摘要与确认：导入前扫描包内条目与当前环境，产出「新增 / 覆盖 / 跳过」摘要，设置页展示并等用户确认后才落盘；取消则不产生任何写入。
  - 模块：`src-tauri/src/extension_packages.rs`、`src/components/SettingsView.tsx`
  - AC：确认卡列出将新增 / 覆盖 / 跳过的条目；取消后环境逐字节不变；确认后才落盘。
  - **数据面**: 消费

  - 4.2 同名包替换与备份：同名扩展包默认「导入版替换 + 旧版进 `snapshots/extensions/<id>-<时间戳>/`」，复用 `backup_extension_package_at` 路径与「备份失败即中止」纪律。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：替换后 `snapshots/extensions/<id>-<时间戳>/` 存在且含旧包 `manifest.json` 与 `SKILL.md`；备份失败时旧包保持原状、导入中止。
  - **数据面**: 回滚

## 5. 设置页入口与可逆（M5）
- [ ] 5 设置页入口与可逆（M5）

  - 5.1 「高级」分区入口：设置页「高级」分区新增「导出环境」「导入环境」两个动作 + 确认卡；迁移快照与既有 `settings-*.json` 快照分列（按 `migration-` 前缀识别），一键恢复走 M3 回退。
  - 模块：`src/components/SettingsView.tsx`
  - AC：设置页「高级」分区出现「导出环境」「导入环境」；导出成功给出可读提示；导入确认卡取消时环境不变；迁移快照列出且可一键恢复，恢复后配置 / 扩展回到快照值。
  - **数据面**: 消费

  - 5.2 热应用与冒烟：回退 / 导入完成后触发既有 `config-changed` / `surfaces-changed` / `extensions-changed` 事件，前端重载；补 e2e 冒烟（导出 → 导入 → 回退）。
  - 模块：`src-tauri/src/config.rs`、`src/App.tsx`、`e2e/`
  - AC：导入 / 回退后 1 秒内前端收到对应事件并重载；e2e 冒烟覆盖导出 → 导入 → 回退三步且断言环境一致。
  - **数据面**: 无
