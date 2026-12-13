## ADDED Requirements

### Requirement: MIG-1 环境迁移包导出

应用 SHALL 提供「导出环境」能力，把用户环境打成单个迁移包 zip，落到 `exports/migration-<RFC3339>.zip`（`<config_base>/exports/`）。迁移包内容 SHALL 含：`user/settings.json`、`extensions/`（全部用户包，含 `manifest.json` / `SKILL.md` / `.disabled`，不含 `.verified-source` sidecar）、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、快速捕获收件箱（`~/documents/inbox/`，含 `archive/`）。包内 SHALL 附迁移包 `manifest.json`，声明迁移包 `schemaVersion`（首版 1）与导出时宿主版本。

导出 SHALL 复用扩展包 zip 纪律：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限；任一超限 SHALL 使导出整体失败并聚合一条告警，SHALL NOT 产生部分 zip 文件。

迁移包明确不含：用户文档（Markdown 本体）、生成物 / 导出物（`exports/` 等）、`state/state.json`、API key（ADR 0005）、`defaults/`。导入方 SHALL NOT 假设这些条目存在。

#### Scenario: 导出含全部用户环境条目

- **WHEN** 用户在设置页「高级」分区点击「导出环境」
- **THEN** `exports/migration-<RFC3339>.zip` SHALL 存在，包内含 `user/settings.json`、`extensions/`、`snippets/`、`templates/`、`theme.toml`、`skills/biaoyue/SKILL.local.md`、`inbox/`（含 `archive/`）与迁移包 `manifest.json`

#### Scenario: 排除项不入包

- **WHEN** 检查迁移包内容
- **THEN** 包内 SHALL NOT 含用户文档、`state/state.json`、API key、`exports/` 自身、`defaults/`

#### Scenario: 超限整体失败

- **WHEN** 导出时条目数或体积超过 zip 上限
- **THEN** 导出 SHALL 整体失败并出现一条聚合告警，`exports/` 下 SHALL NOT 留下部分 zip

### Requirement: MIG-2 导入安全边界与版本策略

应用 SHALL 提供「导入环境」能力。前端 invoke SHALL 只传「迁移导入」种类，路径 SHALL 由 Rust 侧文件对话框产生（O5 边界）。解压 SHALL 复用扩展包 zip 纪律：拒绝对路径、`..` 穿越与符号链接条目，强制条目数 / 单文件 / 总字节上限；SHALL NOT 恢复任何可执行内容（零执行铁律）。

迁移包 `manifest.json` 的 `schemaVersion` 高于宿主支持时，该包 SHALL「跳过贡献但保留包」并聚合一条告警。`settings.json` 导入 SHALL 走既有 `save_config` 校验门（字段级白名单 + 快照 + 原子写），SHALL NOT 绕过。新版本导出 → 旧版本导入时，未知字段 SHALL 被校验门拒绝并聚合告警，其余字段 SHALL 正常落盘；旧 → 新 SHALL 由 defaults 深合并补齐新字段。

#### Scenario: 前端只传种类

- **WHEN** 用户触发「导入环境」
- **THEN** 前端 invoke SHALL 只传导入种类，路径由 Rust 侧对话框产生

#### Scenario: 零执行与非法条目

- **WHEN** 迁移包含符号链接条目或绝对路径 / `..` 条目
- **THEN** 该条目 SHALL 被拒并聚合告警，解压产物 SHALL NOT 含任何可执行脚本

#### Scenario: 版本过高跳过贡献但保留包

- **WHEN** 迁移包 `manifest.json` 的 `schemaVersion` 高于宿主支持
- **THEN** 该包贡献 SHALL 被跳过、包 SHALL 保留，并出现一条聚合告警

#### Scenario: settings 走校验门

- **WHEN** 迁移包含未知字段的 `settings.json`
- **THEN** 未知字段 SHALL 被 `save_config` 校验门拒绝并聚合告警，已知字段 SHALL 正常落盘

### Requirement: MIG-3 事务级全环境快照与回退

迁移导入 SHALL 在应用阶段开始前，对 `user/`、`extensions/`、`theme.toml`、`snippets/`、`templates/` 做一次事务级全环境快照，落到独立命名空间 `snapshots/migration-<RFC3339>/`；快照 SHALL 含 `manifest.json`（条目清单 + 字节数），并 SHALL 作为快照完整性提交点（最后写入）。快照阶段任一步失败 SHALL 删除该命名空间且迁移 SHALL NOT 开始（此时用户文件未被改动）。

应用阶段失败或用户触发恢复时，应用 SHALL 校验目标快照 `manifest.json` 完整后逆序逐文件回退（先 `extensions/`，再 `user/`，再 `theme.toml`/`snippets/`/`templates/`），每文件走原子写。回退前 SHALL 再拍一份 `reason=pre-restore` 迁移快照，使回退本身可再回滚。不完整快照 SHALL 被拒并报告。

迁移快照 SHALL NOT 合并既有单文件 `restore_config_snapshot` 与单面 `restore_surface_snapshot` 的语义；既有两套快照入口、命名空间与保留策略 SHALL 保持不变。迁移快照 SHALL NOT 被自动 prune。

#### Scenario: 导入前快照

- **WHEN** 用户确认导入且应用阶段即将开始
- **THEN** `snapshots/migration-<RFC3339>/` SHALL 存在且含 `manifest.json` 与上述覆盖范围

#### Scenario: 快照失败不开始

- **WHEN** 快照阶段任一步失败（如磁盘错误）
- **THEN** 该命名空间 SHALL 被删除，迁移 SHALL NOT 开始，用户文件 SHALL 保持原样

#### Scenario: 一键回退

- **WHEN** 应用阶段失败或用户从迁移快照触发恢复
- **THEN** `user/` 与 `extensions/` SHALL 逐字节回到快照值，回退前 SHALL 产生 `reason=pre-restore` 快照

#### Scenario: 不完整快照拒回退

- **WHEN** 目标快照缺 `manifest.json` 或与清单不符
- **THEN** 回退 SHALL 被拒并报告，用户环境 SHALL 保持原样

### Requirement: MIG-4 冲突 diff 确认与同名包替换

导入前应用 SHALL 扫描迁移包条目与当前环境，产出「新增 / 覆盖 / 跳过」diff 摘要，设置页 SHALL 展示该摘要并等用户确认后才落盘；用户取消时 SHALL NOT 产生任何写入。

同名扩展包默认 SHALL「导入版替换 + 旧版进备份」（备份到 `snapshots/extensions/<id>-<时间戳>/`，含 `manifest.json` 与 `SKILL.md`）；备份失败 SHALL 中止操作且旧包保持原状。

#### Scenario: 确认才落盘

- **WHEN** 设置页展示导入 diff 摘要
- **THEN** 摘要 SHALL 列出将新增 / 覆盖 / 跳过的条目；用户取消后环境 SHALL 逐字节不变；确认后才落盘

#### Scenario: 同名包替换备份

- **WHEN** 导入包与当前环境存在同名扩展包且用户确认
- **THEN** 旧包 SHALL 先备份到 `snapshots/extensions/<id>-<时间戳>/`，随后导入版替换；备份失败时旧包 SHALL 保持原状且导入中止

### Requirement: MIG-5 设置页入口与可逆

设置页「高级」分区 SHALL 新增「导出环境」「导入环境」两个动作。迁移快照 SHALL 与既有配置快照分列（按 `migration-` 前缀识别），并提供一键恢复入口。导入 / 回退完成后 SHALL 触发既有 `config-changed` / `surfaces-changed` / `extensions-changed` 事件，前端 SHALL 在 1 秒内重载。

#### Scenario: 高级分区入口

- **WHEN** 用户打开设置页「数据与备份」分类的「高级」分区
- **THEN** SHALL 出现「导出环境」「导入环境」两个动作；导出成功 SHALL 给出可读提示

#### Scenario: 迁移快照一键恢复

- **WHEN** 用户从迁移快照列表选择一份并确认恢复
- **THEN** 环境 SHALL 回到该快照值，前端 SHALL 在 1 秒内收到对应事件并重载

#### Scenario: 取消不写入

- **WHEN** 用户在导入确认卡上取消
- **THEN** 环境 SHALL 保持原状，不产生备份也不落盘
