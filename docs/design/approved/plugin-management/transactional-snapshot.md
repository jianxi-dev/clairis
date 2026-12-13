---
title: "插件管理与迁移 — 事务级全环境快照设计（迁移级）"
type: design
status: accepted
last_updated: 2026-12-13
source_of_truth: supporting
---

# 插件管理与迁移 — 事务级全环境快照设计（迁移级）

> 归属 change：`plugin-baseline`（优先级 0 基线修正，任务 1.4 / D3）。
> 定位：**只设计、不实现**。实现归迁移批（优先级 2，M1–M5），本文件是那条实现票的输入。
> 上游依据：`openspec/changes/plugin-baseline/design.md` D3、`docs/design/plugin-management-and-migration-plan-handover.md` §2.4、§3「深度自定义=数据面两步走」、§4 优先级 2（M3 改为事务级快照）；主方案 M3。
> 现状行号基于本仓实测（2026-12-13），开工前复核。

## 一、目标

迁移导入（把另一套环境 / 主题包 / 扩展包整体导入当前环境）会**同时改动多处用户数据**：`user/` 下的设置与各面覆盖、`extensions/` 下的扩展包、`theme.toml`、`snippets/`、`templates/`。现状的快照机制只能覆盖其中**一个文件**或**一个面**，一旦迁移中途失败，用户环境会停在「一半是新的一半是旧的」的半写状态，无法一键回到导入前。

本设计定义一个**迁移级全环境事务快照**：

- 迁移导入**开始前**，对「整个用户环境」做一次**事务级快照**（独立命名空间，非单文件/单面）。
- 迁移**任一步失败**，可**一键回退**到该快照，环境回到导入前的完整状态，**不产生部分写入**。
- 它与现有两种快照（单文件 `restore_config_snapshot`、单面 `restore_surface_snapshot`）**语义不合并**，是更高的「全环境事务」层。

目标只定义快照的覆盖范围、事务语义、命名空间、失败回退与既有快照的关系；不定义迁移导入/导出本身（那是优先级 2 的实现）。

## 二、现状（实测，行号可能漂移，开工前复核）

现状有**两套彼此独立**的快照，都达不到「全环境事务」：

| 快照 | 入口 | 实际覆盖 | 位置 |
|---|---|---|---|
| 配置快照（单文件） | `restore_config_snapshot`（`src-tauri/src/config.rs:1457`）→ `restore_snapshot`（`src-tauri/src/config.rs:1072`） | **只** `user/settings.json` 一个文件 | 写前把 `user/settings.json` 复制进 `snapshots/settings-*.json`（`snapshot_user`，`src-tauri/src/config.rs:1028`），保留最新 10 份（`SNAPSHOT_LIMIT`，`src-tauri/src/config.rs:398`） |
| 面级快照（单面） | `restore_surface_snapshot`（`src-tauri/src/config.rs:1464`） | **只** 单个面 `user/<id>.html` 覆盖文件 | 写前把该面覆盖复制进 `snapshots/surfaces/<id>/`（`snapshot_surface`，`src-tauri/src/surfaces.rs:470`），保留最新 10 份（`SURFACE_SNAPSHOT_LIMIT`，`src-tauri/src/surfaces.rs:515`） |

关键事实：

- **两套快照互不可见**：`config::snapshot_user` 只读 `user/settings.json`（`src-tauri/src/config.rs:1029`），拍不到 `user/menus.json` 等面覆盖；面级快照独立目录 `snapshots/surfaces/<id>/`（`src-tauri/src/surfaces.rs:448`）。交接 §2.4 已证：主方案 M3「复用既有快照语义」**不成立**。
- **面覆盖是 9 个独立文件**：`user_override_path`（`src-tauri/src/surfaces.rs:432`）按 `SurfaceShape` 返回 `user/<id>.json`；其中 `html-toolbar` 沿用 `user/settings.json` 的 `htmlToolbarItems` 字段（`src-tauri/src/surfaces.rs:434`），其余 8 面各自独立文件。
- **扩展包是目录树**：`<config_base>/extensions/<id>/` 下含 `manifest.json` + `SKILL.md` + 可选 `.disabled`（`src-tauri/src/extension_packages.rs:9-11`）；导入用「暂存目录 → rename」落位（`import_extension_package_at`，`src-tauri/src/extension_packages.rs:816`），卸载直接 `remove_dir_all`（`remove_extension_package_at`，`src-tauri/src/extension_packages.rs:1008`）。
- **扩展包启用状态在 `user/settings.json`**：`extensions.<id>.enabled`（`set_extension_package_enabled_at`，`src-tauri/src/extension_packages.rs:989`，经 `apply_patch_at` 写 user 层）。
- **用户扩展点扫描复用同一 config 目录**：`snippets/`、`templates/`、`theme.toml` 由 `scan_extensions(config_dir)`（`src-tauri/src/extensions.rs:366`）扫描，目录为 `<config_base>` 本身。
- **原子写纪律已存在**：`atomic_write`（`src-tauri/src/config.rs:439`）＝同目录临时文件 → `fsync` → `rename`，任一步失败删临时文件、目标文件字节不变。这是本设计复用但不合并的底座。
- **state 层可重建**：`state/state.json`（`src-tauri/src/config.rs:408`）只含派生状态（recentFiles / scrollPositions / embedScrollPositions / mediaPlaylists，`src-tauri/src/config.rs:1319`），由应用维护，**不需要**纳入快照。
- **API key 不在文件系统**：只存 OS keyring（`src-tauri/src/config.rs:1543-1574`，ADR 0005），**永不**纳入快照。

## 三、覆盖范围

迁移级快照覆盖「整个用户环境」中**迁移会改动**的部分：

| 纳入 | 路径 | 说明 |
|---|---|---|
| ✅ 用户设置层 | `user/`（含 `settings.json` + 各面 `user/<id>.json`） | 9 面覆盖 + 顶层设置；迁移会改这些 |
| ✅ 扩展包 | `extensions/`（含 `manifest.json` / `SKILL.md` / `.disabled`） | 迁移导入/卸载直接动这里 |
| ✅ 既有快照 | `snapshots/`（含 `settings-*.json` 与 `surfaces/<id>/`） | 回退本身要写快照，必须先保住旧快照不被覆盖 |
| ✅ 主题覆盖 | `theme.toml` | `scan_theme` 读 `<config_base>/theme.toml`（`src-tauri/src/extensions.rs:315`） |
| ✅ 片段 | `snippets/` | `scan_snippets`（`src-tauri/src/extensions.rs:237`） |
| ✅ 模板 | `templates/` | `scan_templates`（`src-tauri/src/extensions.rs:272`） |

**明确排除**：

| 排除 | 理由 |
|---|---|
| 用户文档（Markdown 文件本体） | 迁移不动用户文档内容 |
| 生成物 / 导出物（`exports/` 等） | 可重建，非用户环境真相 |
| `state/state.json` | 派生状态，可重建（`src-tauri/src/config.rs:1319`） |
| API key | 只存 OS keyring，不在文件系统（ADR 0005） |
| `defaults/`（物化默认层） | 随包只读 / 由 `refresh_stale_defaults` 重建（`src-tauri/src/surfaces.rs:1391`），非用户数据 |

## 四、事务语义

### 4.1 独立命名空间

快照写入**独立命名空间**，与既有两套快照物理隔离：

```
snapshots/migration-<RFC3339>/          # 例：snapshots/migration-2026-12-13T10-00-00-000000Z/
├── user/                               # user/ 全量副本（settings.json + 各面 <id>.json）
├── extensions/                         # extensions/ 全量副本（含 SKILL.md / .disabled）
├── theme.toml                          # 存在才复制
├── snippets/                           # 存在才复制
├── templates/                          # 存在才复制
└── manifest.json                       # 本次快照元数据（见 4.4）
```

- 命名空间前缀 `migration-` 与既有 `settings-`（`src-tauri/src/config.rs:397`）、`surfaces/`（`src-tauri/src/surfaces.rs:448`）不冲突。
- 时间戳格式沿用仓库既有约定 `%Y-%m-%dT%H-%M-%S-%6fZ`（`src-tauri/src/config.rs:1013`、`src-tauri/src/surfaces.rs:460`），字典序即时间序，可枚举可回滚。
- 目录名只接受 `migration-` 前缀 + 安全字符，复用 `is_safe_snapshot_name` 的同款字符白名单思路（`src-tauri/src/config.rs:1019`）做路径穿越防护。

### 4.2 先快照成功 → 再应用变更

迁移事务的顺序是**硬约束**：

1. **快照阶段**：把上表覆盖范围全量复制进 `snapshots/migration-<ts>/`。任一步失败 → 删除该命名空间，迁移**不开始**，环境保持原样（此时还没动过任何用户文件）。
2. **校验阶段**：快照完成后，校验快照完整性（`manifest.json` 记录的条目数 / 文件数与实际一致，关键 JSON 可解析）。校验不过 → 同样删除命名空间、迁移不开始。
3. **应用阶段**：执行迁移导入（改 `user/`、`extensions/` 等）。此阶段**不再**依赖快照保证原子性——快照是回退锚点，不是写入锁。
4. **失败回退**：应用阶段任一步失败 → 用快照**全量回退**（见 §五），再向用户报错。

> 为什么快照阶段失败可以直接丢弃：应用阶段尚未开始，用户文件未被改动，删除半成品命名空间即回到原点。

### 4.3 原子性边界

必须写清「原子」到哪一层：

- **单文件原子**：复用既有 `atomic_write`（`src-tauri/src/config.rs:439`），单个文件的写入是原子的（临时文件 → rename）。
- **快照整体原子**：快照阶段以「命名空间完整落地 + `manifest.json` 落盘」为提交点。`manifest.json` 是**最后一步**写入，作为「本快照完整」的标记；没有 `manifest.json` 的命名空间视为半成品，回退时忽略。
- **回退整体原子**：回退是「逐文件覆盖」的集合，**不保证**跨文件原子（文件系统没有跨文件事务）。回退的保证是：**每个文件**要么回到快照值、要么保持失败态（不会出现半截 JSON，因为每文件走 `atomic_write`）；回退顺序为「先扩展包目录树 → 再 user 层 → 再 theme/snippets/templates」，与快照顺序相反，降低中途失败时的可观测损害。
- **不产生部分写入**的含义：指**应用阶段失败后可整体回退**，不指应用阶段本身跨文件原子。应用阶段的写入顺序与失败处理由迁移实现（优先级 2）定义，本设计只保证「有锚点可回退」。

### 4.4 快照元数据（manifest.json）

每个迁移快照写一份 `manifest.json`，记录：

- `createdAt`（RFC3339）
- `reason`（如 `migration-import`）
- 覆盖条目清单（相对路径 + 字节数），供校验与回退核对
- 版本标记（便于未来快照格式演进）

`manifest.json` 同时是回退时的「完整性清单」：回退前比对实际文件与清单，缺失 / 不符 → 拒绝回退并报告（避免用不完整的快照覆盖用户环境）。

## 五、入口与回退

### 5.1 入口

- **自动**：迁移导入（优先级 2 实现）在应用阶段**之前**自动创建迁移快照，用户无需手动触发。
- **命名**：`snapshots/migration-<RFC3339>/`。
- **保留策略**：迁移快照**不设固定保留份数**（与 `settings-` 的 10 份不同），避免迁移回退锚点被自动 prune 掉；由用户显式删除，或后续单独设计清理策略（本设计不定义清理时机）。

### 5.2 一键回退流程

1. 用户选择某个迁移快照（按 `createdAt` / `reason` 识别）。
2. **回退前再拍一次当前全环境快照**（同命名空间规则，`reason=pre-restore`），让「回退」本身也可再回滚——沿用既有「恢复前先快照」纪律（`restore_snapshot`，`src-tauri/src/config.rs:1083`；`restore_surface_snapshot`，`src-tauri/src/config.rs:1504`）。
3. 校验目标快照 `manifest.json` 完整。
4. 按 §4.3 的逆序逐文件覆盖回快照值；每文件走 `atomic_write`。
5. 回退完成后触发既有 `config-changed` / `surfaces-changed` 事件（沿用现有热应用链路），前端重载。

### 5.3 回退的边界

- 回退只覆盖 §三 纳入范围；`state/state.json` 不覆盖（派生状态由应用重建）。
- 回退**不恢复** API key（keyring 不在快照内）。
- 回退不保证「应用阶段已产生的外部副作用」（如已写入 OS keyring 的 key、已发出的网络请求）——这些不在快照边界内，迁移实现（优先级 2）须在设计导入/导出时评估并显式声明。

## 六、与既有快照的关系

| 层 | 覆盖 | 命名空间 | 保留 | 语义 |
|---|---|---|---|---|
| `restore_config_snapshot`（`src-tauri/src/config.rs:1457`） | 单文件 `user/settings.json` | `snapshots/settings-*.json` | 最新 10 份 | **保持不变** |
| `restore_surface_snapshot`（`src-tauri/src/config.rs:1464`） | 单面 `user/<id>.json` | `snapshots/surfaces/<id>/` | 最新 10 份 | **保持不变** |
| 迁移级事务快照（本设计） | 全环境（§三） | `snapshots/migration-<RFC3339>/` | 显式管理 | 新增，更高层 |

- **不合并语义**：既有两套快照继续服务各自场景（配置回滚 / 单面回滚），本设计不改动它们的入口、命名空间与保留策略。
- **复用纪律**：复用 `atomic_write`（单文件原子）、`is_safe_snapshot_name` 式路径安全、`恢复前先快照` 的回退可逆纪律。
- **复用不复用实现**：迁移快照是独立实现（独立命名空间 + 目录树复制 + manifest），不直接调用 `snapshot_user` / `snapshot_surface`（它们只拍单个文件 / 单个面，拍不到全环境）。

## 七、数据面（预登记，本 change 只设计不实现）

按 `docs/agents/data-surface.md` §三 六栏契约预登记本设计引入的可配置面；**本 change 不落地任何一行**，实现票（优先级 2 迁移批）须逐行接线并跑 `./scripts/cw-data-surface.sh`。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | `openspec/changes/plugin-baseline/design.md` D3（实现时同步主规格） | — | 覆盖范围 / 命名空间 / 失败回退与 D3 逐条一致 |
| 存储 | `snapshots/migration-<RFC3339>/`（`<config_base>` 下） | `migration-` 前缀目录 | 目录名只含安全字符；无 `manifest.json` 视为半成品 |
| 校验 | 快照创建时 | `manifest.json` | 条目清单与实际文件一致；关键 JSON 可解析 |
| 桥接 | 迁移导入前置（优先级 2 实现） | 迁移入口调用快照 | 应用阶段开始前快照已完整落地 |
| 消费 | 一键回退（优先级 2 实现） | 逆序逐文件 `atomic_write` | 每文件要么回快照值要么保持原值，无半截 JSON |
| 回滚 | `snapshots/migration-<ts>/` | 迁移快照命名空间 | 回退前再拍 `reason=pre-restore` 快照，回退本身可再回滚 |

## 八、非目标

- **不实现迁移导入 / 导出**（优先级 2 实现，本文件只是其输入）。
- **不实现一键回退 UI**（优先级 2 实现；本设计只定义流程）。
- **不合并** `restore_config_snapshot` / `restore_surface_snapshot` 的语义或入口。
- **不纳入** 用户文档、生成物、`state/state.json`、API key（§三 已列）。
- **不定义** 迁移快照的自动清理时机（本设计只定义「不被自动 prune」）。
- **不定义** 跨文件事务（文件系统无此能力）；只保证「有锚点可整体回退 + 每文件原子」。
- 本票只交付本设计文档。

## 九、验收对齐（供实现票引用）

- 设计文档含「目标 / 现状 / 覆盖范围 / 事务语义 / 入口与回退 / 与既有快照关系 / 数据面 / 非目标」——本文件已具备。
- 与交接 §2.4、§3 一致：既有快照是单文件 / 单面语义，迁移级必须新做事务级全环境快照。
- 与 `openspec/changes/plugin-baseline/design.md` D3 一致：覆盖 `user/` + `extensions/` + 各面 `user/<id>.json` + `snapshots/`，独立命名空间、失败不产生部分写入。
- 纯文档交付，`no-ui-impact`，不改代码。
