# 插件管理与迁移功能方案（含管理规范）

> 状态：设计方案草案（待用户确认后走 OpenSpec change；实现前按仓库纪律先跑对抗评审）
> 日期：2026-12-13
> 事实基线：`docs/research/technical/plugin-system-design-review.md`（2026-11-30 评审）、`docs/research/technical/orca-plugin-management-analysis.md`（本文同期一手调研）、`docs/research/technical/plugin-management-benchmark.md`、`docs/design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md`、`docs/research/technical/data-fileization-omarchy-inventory.md`
> 前提：agent 方案已定稿（`docs/research/competitors/orca-agent能力迁移分析.md`，2026-12-13，经 Codex 独立评审）。本方案只管「插件/主题资产怎么管、怎么迁」，不覆盖 agent 能力议题。

## 一、目标与定位

回应三个诉求：

1. **多样主题**：主题从「13 个颜色 token 的白名单覆盖」升级为「主题包」生态——内置主题、用户主题、AI 生成主题、竞品导入并存。
2. **扩展插件**：扩展包体系（已落地 manifest v2 + 四类贡献 + 导入导出）按 2026-11-30 评审的 P0/P1 清单补齐「诚实与可信」，再谈扩展面增长。
3. **迁移功能**：补上当前体系唯一缺失的用户级能力——**环境打包导出 / 导入恢复**（换机器、备份、恢复），底座复用既有快照与 zip 机制。

**总定位不变**（继承 11-30 评审结论）：标月的「插件」是零执行、声明式的扩展包 + 数据面投影。不为「兼容 Obsidian 插件」引入代码执行（评审 P2-12）；资源投在「能力对齐」而非「包兼容」（评审 P2-13）。Orca 的完整 VSCode 级体系（worker 进程、capability 门控、git 市场）建立在「插件可执行任意代码」的前提上，标月零执行前提不同，**只抄其「安全而不重」的机制，不抄其重型分发**。

## 二、Orca 对标增量（六条采纳、三条不采纳）

### 2.1 采纳

| # | Orca 机制 | 标月落点 |
|---|---|---|
| O1 | 主题 = 受控 token JSON：只接受单色值、禁 `var()/calc()`、省略 token 从已设 token 派生、前景/背景对比度机检不过则回退内置色（`plugin-theme-registries.ts:15-47`） | 主题包格式（§三 T1–T3）。与本仓「视觉数值只在 spec.md 定义一次」同构 |
| O2 | execution 四级档自动推导最小档（`plugin-execution-profile.ts:38-52`） | manifest 增加 `execution` 声明档，**由 contributes 内容自动推导**（§四 E1）。标月现阶段只有两级：纯声明（全部现有 contributes）与未来代码档（不做，P2） |
| O3 | 预留空槽扩展点：声明未来扩展点名但强制空数组（`plugin-contribution-points.ts:86-122`） | manifest 预留 `skills`/`commands` 空槽：字段可出现但必须为空数组，非空拒收 + 告警（§四 E2）。锁住命名空间，避免未来扩展点改字段名 |
| O4 | 竞品配置导入器（Warp/Ghostty/Kitty 主题一键导入，预览 diff → 确认落设置） | 竞品主题导入：Obsidian / Typora / VSCode 主题 → 标月主题包（§三 T4）。获客价值最高的一条 |
| O5 | 导入安全边界：渲染进程只能传 `{kind}` 不能传路径，主进程自己发现文件（`import-source-validation.ts:1-14`） | 所有导入 IPC 遵守：前端 invoke 只传「导入种类」，路径由 Rust 侧对话框/扫描产生（§五 M2）。迁移功能直接继承 |
| O6 | 迁移前自动备份 profile state（`profile-state-pre-migration-backup.ts`） | 迁移导入前强制快照（§五 M3），复用既有 `snapshots/` 机制 |

### 2.2 不采纳（与评审「不值得抄」一致）

- git 市场 + lockfile + 内容哈希 + 团队策略 + kill-list 全套：插件面窄，zip 导入导出 + 本地目录够用（评审 P1-11 的「本地 registry 索引」是上限，不做市场）。
- 多 profile 全 userData 隔离：单用户场景收益低。
- 全量 host API 预设计：能力按需长出来（评审 P1-7 的包级 `data.json` 优先）。

## 三、主题体系升级（多样主题）

现状：`theme.toml` 单文件白名单覆盖 13 个 `--app-*` 颜色 token（data-fileization 盘点 #5）；扩展包 `contributes.theme` 已存在但受同样的颜色校验限制，且 `radius/shadow` 声明与校验器矛盾（评审 §3.3）。现状是「一个主题位」，不是「主题体系」。

| # | 设计 | 说明 |
|---|---|---|
| T1 | **主题包 = kind=theme 的扩展包** | 复用 `contributes.theme`，一包一套主题；内置主题（现有默认）也收编为 builtin 包（学 Orca「内置主题即插件」，对应评审「内置包硬编码」现状的轻量收编） |
| T2 | **省略即派生** | 主题只需声明关键 token（如背景/前景/强调），其余从已设 token 按 spec.md 语义关系派生；两三个 token 即可成套（学 Orca） |
| T3 | **对比度与合法性机检** | 导入/生成时校验：单色值、禁函数式值；前景/背景对不达标则该 token 回退默认并聚合告警（学 Orca ≥4.5:1 判据，具体阈值引 `docs/design/system/spec.md` 条款，不在此复制数值）。`radius/shadow` 校验矛盾随第一批 P0-4 修复，本批只消费不重复修 |
| T4 | **竞品主题导入器** | Obsidian（CSS 变量片段）/ Typora（CSS 主题）/ VSCode（JSON token）→ 解析为标月主题包，预览 diff → 确认落 `extensions/<id>/`。IPC 遵守 O5 边界（实现复用迁移批 M2 落地的导入边界设施，前置 = 迁移批） |
| T6 | **与 theme.toml 的关系** | 主题包提供成套基底；`theme.toml` 保持现状不变，继续作为**最高优先级覆盖层**（现有行为：白名单覆盖 + AI 可直写 + 扫描即生效，见盘点 #5）。二者是「基底 + 覆盖」关系，不迁移不废弃，不产生双写（theme.toml 仍只覆盖 token 值，不承载主题包文件） |
| T5 | **主题管理入口** | 设置页「外观」分区：主题列表（内置/已安装/导入）+ 一键切换 + 「从文件导入」。不做市场，不新增常驻 UI（信条：键盘优先、无边栏零弹窗）；主题包间同 id 冲突遵循 P1-8 冲突合并规则，不再沿用「先到先得静默」 |

## 四、插件管理面升级（承接 11-30 评审 P0/P1）

11-30 评审已给出完整 P0/P1 清单（§八），本方案**全部承接**并按 Orca 视角补两条结构项，形成统一批次：

| # | 项 | 来源 |
|---|---|---|
| P0-1 | 卸载确认 + 卸载前备份到 `snapshots/extensions/`；AI 同 id 重新生成走同一备份 | 评审 P0-1（D8 缺口，最急） |
| P0-2 | 宿主盖章 `verifiedSource`（导入=user、AI 生成=ai），`source` 降级为声明元数据；用户包报 `builtin` 拒收 | 评审 P0-2 |
| P0-3 | SKILL 注入门：`kind=skill` 或 `skill:inject` scope 门 + 长度上限 + 设置页可见注入清单 | 评审 P0-3 |
| P0-4 | manifest JSON Schema + `validate` 命令/脚本；修 `radius/shadow` 校验矛盾 | 评审 P0-4 |
| P0-5 | extensions/ 按 per-file `(mtime, len)` 指纹 watcher，`SKILL.md` 原地编辑即生效 | 评审 P0-5 |
| P0-6 | AI 工具面清单去漂移（8 vs 9），从 `SURFACES` 生成 | 评审 P0-6 |
| E1 | manifest 增加 `execution` 声明档（自动推导：现有四类 contributes = 纯声明档） | Orca O2 |
| E2 | manifest 预留空槽（`skills`/`commands`）：字段**可出现但必须为空数组，非空拒收 + 告警**（学 Orca：占位 + 拒绝非空，而非字段一出现即拒——否则锁不住命名空间）；旧 schemaVersion 包携带新字段（如 `execution`）按未知字段告警并忽略，向后兼容，manifest 升 v3 时才正式解析 | Orca O3 |
| P1-7~11 | 包级 `data.json`、冲突合并规则、版本前向兼容统一、作者工具链 `extensions init/validate/pack`、导入/更新/生成回滚 | 评审 P1 |

批次裁定：**P0-1…P0-6 + E1/E2 为第一批**（不改架构，1–2 周）；P1 五条为第二批（1–2 月）；迁移功能 M1–M5 见 §五，与第一批并行可拆。

## 五、迁移功能专项（新增能力）

**范围**：用户环境的导出与恢复 = 数据文件化盘点 §四 中属于「用户层」的数据，排除密钥（ADR 0005）、运行时缓存、`state/state.json`（派生状态可重建）。

| # | 设计 | 说明 |
|---|---|---|
| M1 | **导出 = 单个迁移包 zip** | 内容：`user/settings.json`、`extensions/`（全部包，含 SKILL.md）、`snippets/`、`templates/`、`theme.toml`、`skills/SKILL.local.md`、快速捕获收件箱数据（盘点 #12，用户数据）。**明确不在范围**（导入方不得假设存在）：用户文档（盘点 #7，由用户自行携带）、生成物（盘点 #14）、`state/state.json`（可重建）、API key（ADR 0005）。生成 `exports/migration-<RFC3339>.zip`，包内附 `manifest.json` 声明迁移包 `schemaVersion` 与导出时宿主版本。复用扩展包导出的 zip 纪律（拒绝对路径/`..`/symlink、条目与体积上限）；超限时导出整体失败并聚合告警，不产生部分文件 |
| M2 | **导入安全边界与版本策略**（O5） | 前端 invoke 只传「迁移导入」种类；路径由 Rust 侧文件对话框产生；zip 内不恢复任何可执行内容（零执行铁律）；manifest/schemaVersion 校验不过的包「跳过贡献但保留包」并聚合告警（与评审 P1-9 前向兼容策略统一）。**settings.json 导入走既有 `save_config` 校验门**（字段级白名单 + 快照 + 原子写），不绕过；新版本导出 → 旧版本导入时，未知字段被校验门拒绝并聚合告警，其余字段正常落盘；旧 → 新则由 defaults 深合并补齐新字段 |
| M3 | **导入前强制快照**（O6） | 导入覆盖任何已有文件前，先对 `user/`、`extensions/`、`snapshots/` 现状做一次迁移级快照（复用 `restore_config_snapshot` 语义，独立命名空间），失败路径不产生部分写入 |
| M4 | **冲突与选择** | 导入时展示 diff 摘要（将新增/覆盖/跳过什么），用户确认后落盘；同名扩展包默认「导入版替换 + 旧版进备份」（评审 P1-11 的替换纪律） |
| M5 | **入口与可逆** | 设置页「高级」分区两个动作：「导出环境」「导入环境」；导入后任何问题可从 M3 快照一键恢复。不做自动同步、不做云端 |

**明确不做**：多机自动同步、云端备份（Orca Cloud 类）、密钥迁移（密钥在新机器由用户重新录入 keyring，迁移包不含）。

## 六、能力抽取清单确认（哪些功能抽为独立插件）

01 号方案（`pluginization-datafile-settings-rail/01-plugin-capability-extraction.md`）的三档清单经 11-30 评审与本轮 Orca 对照后**维持有效**，确认与修订如下：

- **A 档（已落地，维持）**：扩展包、SKILL_MAP、theme.toml、capabilities 开关、snippets/templates。无新增修订。
- **B 档（可插件化，确认 11 项 + 本轮裁定节奏）**：胶囊工具条、轮盘扇区（已文件化）、工具条按钮（已文件化）、菜单结构、图标注册表、键位绑定、导出配置、阅读预设、新文档默认、快速捕获浮层、搜索。**节奏裁定**：B 档不单独成 change，逐项跟随需要它的功能 change 落地（数据文件化盘点 §二 的既定纪律：「每批跟着需要它的功能 change 走，避免没有消费者的空目录」）；其中 B4 菜单/B3 工具条已有 `load_surfaces` 消费通路，B10 捕获/B11 搜索在搜索与捕获相关 change 触发时优先。
- **C 档（排除，维持）**：密钥、编辑器运行时状态、模式切换管线、执行用户代码、与数据文件化重复的配置落点。
- **本轮新增**：**主题从 A3 的「单文件覆盖」升格为「主题包体系」**（§三 T1–T6），是 B 档之外唯一升格项；理由是用户明确的「多样主题」诉求 + Orca 验证的受控 token 模式成熟。
- **对 01 方案的 supersession 声明**：本节「B 档不单独成 change，逐项跟随消费它的功能 change」裁定 supersede 01 方案 §5 中第二/三批独立 change 的路线；01 方案的三档清单本身仍有效，其余裁定不变。

## 七、管理规范（插件准入与纪律）

本节是规范，后续所有插件相关 change 的 ticket 评审、AI 生成插件、内置包新增都按此执行；实现落地时随第一批 change 升格进 OpenSpec 规格。

1. **零执行铁律**：任何插件形态（config/registry/skill/theme）不引入用户代码执行。代码级插件是 P2 战略项，做之前必须先有 ADR + 独立宿主进程设计（评审 P2-12）。
2. **密钥纪律**：插件与迁移包永不承载 API key 或任何密钥（ADR 0005）；keyring 是唯一密钥落点。
3. **命名与身份**：包 `id` 限 `[a-z0-9-]+`；`builtin-` 前缀为宿主保留，用户/AI 包使用即拒收（对应 O2 保留名思路的标月最小版）；`source` 只是声明，信任标签以宿主 `verifiedSource` 为准（P0-2）。
4. **manifest 纪律**：字段以 `extension_packages.rs` 的 `ExtensionManifest` 为单一真相源；JSON Schema 随代码生成（P0-4）；预留空槽字段非空拒收（E2）；未知 `kind` 拒收。
5. **贡献纪律**：contributes 只能引用既有命令/面（命令目录 = `src-tauri/src/resources/commands.default.json` 及其消费端白名单、数据面 `SurfaceSpec`——引用清单本体，不引用会漂移的条数）；`preset:` 动态放行通道收窄为「告警 + 仍受消费端白名单约束」，不得成为绕过命令目录校验的常规通路；新增「插件可新增行为」属于表达力升级，必须先过数据面六栏表 + 独立 change。
6. **生命周期纪律**：卸载、替换、AI 同 id 重生成前必有确认 + 备份（P0-1、M4）；任何写路径失败不产生部分写入；插件改动生效方式（即时/重启）必须在 manifest 校验告警里写明，不静默。
7. **注入纪律**：SKILL.md 注入面必须有 kind/scope 门 + 长度上限 + 用户可见清单（P0-3）；文案边界不是安全边界，任何注入面变化都按数据面六栏表登记。
8. **测试纪律**：插件管线的每个新行为（校验、回滚、导入、迁移）配单测；既有插件相关单测（`extension_packages.rs` / `extensions.rs` / `surfaces.rs`）不得净减少；迁移功能另配 e2e 冒烟。
9. **文档纪律**：设计稿与实现的偏差（如设计 `data/plugins/` vs 实现 `extensions/`、设计 `type` vs 实现 `kind`）随第一批 change 统一命名，文档归档勘误，不再新增漂移（评审 §四「代价与漏洞」）。
10. **主题纪律**：主题 token 值只在 `docs/design/system/spec.md` 定义一次；主题包只引用 token 名；对比度/合法性校验机检不过即回退（T3），不做人工审。

## 八、分批路线

| 批次 | 内容 | 前置 |
|---|---|---|
| 第一批 | P0-1…P0-6 + E1/E2（管理面诚实与可信 + 结构预留） | 用户确认本方案 → `/opsx-propose` 建 change |
| 并行批 | M1–M5 迁移功能（与第一批无代码耦合，可并行拆票） | 同上 |
| 第二批 | T1–T6 主题包体系（含 T4 竞品导入器） | 第一批的 Schema/watcher/备份底座 + P1-8 冲突合并规则先行落地（避免主题包生态踩「先到先得静默」已知缺陷）+ 迁移批 M2 边界（T4 复用） |
| 第三批 | P1-7…P1-11（包级 data.json、冲突规则、前向兼容、作者工具链、回滚） | 第一批 |
| 持续 | B 档 11 项逐项跟随消费它的功能 change | 不独立立项 |

每批按仓库硬约束走 OpenSpec 闭环（G0–G4）；触及可配置面时按 `docs/agents/data-surface.md` 落六栏表并跑 `cw-data-surface.sh` 机检。

## 九、数据面（预登记）

本方案触及插件声明、权限、启停、迁移包等可配置面，按落点契约预登记（实现时在 change design.md 定稿）：

| 触发信号 | 字段 | 落点 | 默认值 | 消费者 | 可配置性 |
|---|---|---|---|---|---|
| manifest 结构升级 | `execution`、预留空槽字段 | `extensions/<id>/manifest.json` | 插件自带 | 加载管线（`extension_packages.rs`） | 插件声明，宿主校验 |
| 信任标签 | `verifiedSource` | 宿主计算（旁路标记，不写进 manifest） | 导入=user / AI=ai | 设置页徽章、`enabled_contributions` | 宿主定，用户不可改 |
| SKILL 注入门 | `skill:inject` scope / 长度上限 | manifest permissions + 宿主常量 | 默认注入关闭（kind≠skill） | `enabled_skill_context_at` | 用户可在设置页开关 |
| 迁移包 | `migration-<RFC3339>.zip` | `exports/` | — | 导入恢复流程 | 用户/AI 可触发 |
| 迁移级快照 | `snapshots/migration-<RFC3339>/` | `snapshots/` | — | M5 一键恢复 | 自动产生 |

## 十、评审记录

**2026-12-13 · Oracle 对抗评审**（Codex CLI 未登录，按 11-30 先例以 Oracle 替代）：判定「需修订」，无 P0 硬伤，条款引用核对忠实。意见与处置：

1. P1 规范写死会漂移的数字（命令 93 实为 92、单测 133 实为 139）→ §七.5/§七.8 改为引用清单本体与「不得净减少」判据；`preset:` 放行收窄一并写入 §七.5。
2. P1 M1 范围不闭合（收件箱 #12 未定，用户文档 #7/生成物 #14 未声明）→ M1 补齐纳入与排除声明。
3. P1 settings.json 导入路径与迁移包自身版本未定义 → M2 补「走 save_config 校验门」、迁移包附 schemaVersion + 宿主版本、新→旧/旧→新行为定义。
4. P1 主题链路冲突（theme.toml 优先级未定；T 批先于 P1-8 上线）→ 新增 T6「基底 + 覆盖」裁定；第二批前置补 P1-8。
5. P1 E2 表述与 Orca 机制矛盾 → 改为「字段可出现、须空数组、非空拒收」；旧包新字段按未知字段告警忽略。
6. P2 三条（zip 超限行为、T3 与 P0-4 重复登记、T4 前置）→ M1 补超限失败语义；T3 标注随第一批；第二批前置补 M2。
7. P2 §六需注明 supersession → 已加对 01 方案 §5 的 supersede 声明。

残余：未逐行核对 M3 所引 `restore_config_snapshot` 实现语义与 `exports/` 目录约定，实现 change 设计时对齐。
