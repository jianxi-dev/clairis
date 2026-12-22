# design — plugin-invocation

## Context

- **manifest 现状**：`extension_packages.rs` v3 已接受（`MAX_EXTENSION_SCHEMA_VERSION=3`，:53），`commands`/`skills` 为预留空槽（v≥3 非空拒收，:366-379），`derive_execution()` 恒 `declarative`（:137-139）；`<3` 包携带未知字段清空+告警（:1349-1370）；`>MAX` 包「跳过贡献保留包」（:3088+）。导入路径与 validate 路径同样拒收。146 个内联单测覆盖。
- **命令目录现状**：`commands.default.json` 102 条（id/label/icon/scope），仅 Rust `include_str!` 消费（`command_catalog_ids` 白名单 + 键位 command 校验）；不是数据面（SURFACES 11 面无 commands），前端不读。TS 侧两套注册表：`src/lib/commands/registry.ts`（CommandDef，1 条 `insert-snippet`）与 `src/editors/orchestration/commands.ts`（轮盘 Map）。
- **⌘P 现状**：`QuickOpen.tsx` 三组（页签/最近 10 条/6 条硬编码命令，hint 写死）；`buildQuickItems` 仅 label 子串；无 when/keywords/目录接入；唤起走 keybindings 面 `quick-open`。
- **贡献点现状**：`contributes.menus/toolbar` 经目录白名单校验（未登记拒绝+告警）；斜杠菜单 `slash.ts` 硬编码 + 用户片段（显式不入共享注册表）；选区胶囊硬编码闭包；菜单执行硬编码 switch。
- **技能现状**：`kind=skill` 仅注入 prompt 背景（8000 字上限、门控 `inject_decision`、设置页注入清单）；右侧边栏无技能目录。
- **设置插件区现状**：导入即启用、无贡献清单面板（仅卸载确认卡四类汇总）、无试用、无安装后入口摘要。
- **规格漂移**：`extensions/spec.md:66`「v3 SHALL 拒绝」过时；ai-agent AI-1 计数 16 vs 代码 17（不在本 change 修复）；navigation「设置左导航 10 区」vs 代码 12 区（同前）。
- **约束**：ADR 0013（配方需真实样本）、plugin-sandbox 零生产化、扩展零执行纪律、`DATA_SURFACE_*` 命中（extensions.rs / 菜单项 / 快捷键）、1 task=1 ticket、五域 delta（commands/extensions/navigation/ai-entry/application-shell）。

## Goals / Non-Goals

**Goals:**

- 插件可声明命令与技能（schema v4），宿主统一校验、聚合、投影与撤销。
- ⌘P 成为唯一全局调用入口：文件 + 内置命令 + 插件命令/技能/片段/模板统一索引。
- 上下文贡献点（斜杠/选区）就近出现、上下文不满足即禁用并解释。
- Agent 技能目录化（`/` 选择），调用可见插件名/权限/确认卡，改文档只出建议。
- 设置插件中心给出「已启用贡献 + 怎么调用 + 试用」。

**Non-Goals:**

- `recipe`/`sandbox` 执行型、插件市场/自动更新、多 OS 窗口、左栏插件图标。
- 改 SKILL 注入门语义（8000 字上限、门控、注入清单保留）。
- 改 Agent 循环架构（17 工具面不变，技能目录只是入口层）。
- 合并轮盘 `orchestration/commands.ts`（保留为编辑器域执行后端）。
- 修复 ai-agent AI-1 计数漂移与 navigation 设置区计数漂移（另记）。

## Decisions

**D1 schema 升 v4，不改 v3 语义**（对账 #2）。`MAX_EXTENSION_SCHEMA_VERSION` 3→4；`schema_version >= 4` 时 `commands`/`skills` 正式解析；v3 的空槽校验分支按 `== 3` 收窄（v3 语义不变、v1–v3 包零改动）；`<4` 包携带 commands/skills 仍走未知字段清空+告警路径；`manifest_json_schema` enum 扩 [1,2,3,4]。理由：设计稿明确「需正式升版」；升版让「空槽」与「开放」两种语义无歧义并存，旧包前向兼容零迁移。

**D2 插件命令描述符**（对账 #2）。`commands[]` 项：`{id, title, description?, icon?, keywords?, category?, contexts, execution, permissions?, confirmation?, surfaces}`；`id` 强制 `plugin:<plugin-id>:<command-id>`（Rust 校验前缀归属，防跨包冒认）；`contexts ∈ {document, selection, editor, workspace, browser, always}`（受控枚举）；`surfaces ⊆ {palette, menu, toolbar, slash, selection, agent}`；`confirmation` 可选文本（出现则在调用前弹确认卡）。skills 槽：`{name, description?, triggers?[]}` 引用包内 SKILL.md（缺失 SKILL.md 的 skill 条目拒收）。理由：与 §5.4 字段清单逐项对齐；id 命名空间防冲突优于全局唯一约束。

**D3 execution 两型**（对账 #3）。`execution: "host"`（引用宿主命令 id，必须 ∈ 合成目录）或 `"skill"`（零执行，Agent 侧执行）。未知值拒收（不在 schema 里为 recipe/sandbox 留非空语义——后置项到时再扩，避免「预留即承诺」）。理由：§5.4「绝不执行未声明内容」+ 零执行纪律；ADR 0013 边界。

**D4 统一注册表以 `registry.ts` 为基**（对账 #4）。`CommandDef` 扩 `{description?, keywords?, category?, contexts, surfaces, pluginId?, source: "builtin"|"plugin"}`；新增 `listCommands(filter?)` 全量枚举（内置 = `commands.default.json` 经 `list_extensions` 链路或新命令投影给前端 + 插件 = 已启用包 contributions）；插件命令执行路由：`host` → 既有 `executeCommand`/App dispatch；`skill` → 不在注册表执行（技能走 Agent 目录入口）。`orchestration/commands.ts` 保留，`registry.ts` 对 `editor` 域命令可路由到它（兼容层，不迁移调用方）。冲突裁决：同 id 以包 `priority` 高者生效，落选者聚合告警（沿用 TP-4），UI 不重复出现。禁用/卸载：重新投影合成集（`enabled_contributions` 链路），入口与键位即时消失。理由：两表语义不同（view-scoped vs global），强行合并风险大于收益；统一入口 + 兼容路由达成「唯一注册表面」。

**D5 目录校验扩展**（对账 #4/#6）。Rust 侧 `command_catalog_ids()` 保持内置白名单语义；新增「合成目录」概念 = 内置 + 已启用插件命令 id（用于 `menu_action_allowed` 与键位校验）：插件贡献的 menus/toolbar action 可引用**本包**声明的命令 id；引用他包或未声明 id 一律拒绝+告警（包间不互相引用，信任边界内聚）。键位 `validate_keybinding_item` 接受插件命令 id 且**不默认分配**；插件禁用后引用其命令的键位项失效并在键位面告警。理由：§5.4「未登记 action 过滤；绝不执行未声明内容」。

**D6 ⌘P 统一面板**（对账 #5）。`QuickOpen` 分组扩为：页签 / 最近文件 / 命令（内置+插件，带来源徽标与插件名）/ 技能 / 片段 / 模板；`buildQuickItems` 扩多字段匹配（label/title/keywords/插件名，中文别名经 keywords）；`>` 前缀只搜命令；命令项副标题 = description + 上下文不满足原因；快捷键提示从键位面派生（`getShortcuts` 反查 command id，删除组件内硬编码 hint）；when 求值统一函数（contexts → 当前场景/选区/页签类型，复用既有场景判断）；执行统一走 dispatch（`host` 命令 → `executeCommand`/App switch；文件/片段/模板项维持现有行为）。空态：最近文件 + 常用命令（内置高频项起步）。理由：B-3 MODIFIED 语义 =「升级为统一索引」；一次升级避免出现第二面板。

**D7 上下文贡献点**（对账 #7/#8）。`contributes` 新增 `slash`（`{id, title, icon?, keywords?, contexts, execution}`，投影进编辑器斜杠菜单「插件」分组——内置命令分组不动，`slash.ts` 边界注释更新为「内置不迁移，插件经投影追加」）与 `selection`（`{id, title, icon?, contexts, execution}`，投影进选区胶囊动作区，`execution=skill` 时触发 Agent 技能回合）；权限 scope：`slash:add` / `selection:add` / `commands:declare`（commands/skills 槽）；加载期投影走 `accept_parts`/`enabled_contributions` 扩展（启用投影、停用移除、非法项拒绝+聚合告警）。理由：就近调用 + 声明即入口；不新增常驻 chrome。

**D8 Agent 技能目录**（对账 #9/#10）。右侧边栏输入框 `/` 唤起技能选择浮层（独立于编辑器斜杠）：条目 = 已启用插件 skills（名称/描述/触发词/插件名徽标）；选中后组装带技能上下文的回合（turn 上下文标注「技能调用：<插件名>」，UI 显示插件名/权限/确认卡）；`skill` 型改文档请求一律走既有 `suggestion_create` → Pending Suggestion（零直写）；SKILL 注入门与 8000 字上限不变（目录选择只是显式触发，不绕门）。理由：§5.4「Agent 调用插件动作时展示插件名、所需权限、步骤与确认卡；改文档只生成 Pending Suggestion」。

**D9 设置插件中心**（对账 #11）。ExtensionsSection 插件详情增「已启用贡献」清单（九类：commands/skills/menus/toolbar/theme/snippets/effects/assets/content + slash/selection——按包实际声明显示）+ 每条调用示例（⌘P 搜索词/菜单路径/斜杠输入）+「试用」按钮（`execution=host` 且上下文满足 → 预填 ⌘P 或直接执行；`skill` → 打开右侧边栏技能回合）；导入/AI 生成成功后一次性「入口摘要」卡（新增入口清单 + 试用入口，本地关闭即不再弹）。卸载确认卡的 `CONTRIBUTION_LABELS` 扩至全类型。理由：§5.4「安装后的可发现性」三条要求一一对应。

**D10 数据面与兼容**。不新增 SURFACE（`commands.default.json` 保持嵌入资源、不开放用户编辑面——插件贡献经 manifest，不经用户数据文件）；触及 `extensions.rs`/菜单/键位命中信号，design.md 六栏表 + 三时点机检。兼容：v4 包在旧版本按既有「高版本跳过贡献保留包」降级；回滚见六栏表回滚行。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§5 | — | §5 圆角/阴影 token 承载 ⌘P 面板浮层几何（面板 12/行 6/`--shadow-panel`）；openspec 五域 delta（commands/extensions/navigation/ai-entry/application-shell）为规格增量；design.md D1–D10 为裁决来源 |
| 存储 | `<extensions>/<id>/manifest.json`（包内，非用户数据面）；`commands.default.json`（嵌入资源，不升数据面）；启用态沿用 `user/settings.json` `extensions.<id>.enabled` | ExtensionManifest v4 | manifest.json 随包安装/卸载，不新增用户可编辑配置键；`commands.default.json` 仅扩内置条目字段（description/keywords/surfaces），不做用户数据面 |
| 校验 | `src-tauri/src/extension_packages.rs` | `manifest_issues` / `contributes_issues` / `accept_parts` / `derive_execution` | v4 新槽校验（id 命名空间/contexts/surfaces/execution 两型/permissions scope）、`slash`/`selection`/`commands`/`skills` 四类新 contributes 校验；非法项拒绝+聚合告警 |
| 桥接 | `extensions.rs`（`ExtensionsSnapshot`）+ `surfaces.rs`（合成目录） | snapshot 扩字段 `commands[]/skills[]/contributions{slash,selection}` | 前端经 `list_extensions` 获得已启用插件命令/技能/贡献投影；停用/卸载后快照即时不含该包条目 |
| 消费 | `registry.ts`、`QuickOpen.tsx`、`quickOpen.ts`、`slash.ts`、`capsule-toolbar.ts`、`AgentSidebar.tsx`、`SettingsView.tsx`、`shortcuts.ts`/`appDispatch.ts` | 统一注册表 / 统一面板 / 斜杠插件分组 / 胶囊动作 / 技能目录 / 贡献清单 | 面板与贡献点全部经统一注册表/快照投影取数，不留兜底常量；键位提示从键位面派生 |
| 回滚 | git revert 本 change 各票 commit | 无新增配置写入路径（启用态沿用 `extensions.<id>.enabled`；`commands.default.json` 为嵌入资源） | v4 包回退后按既有「高版本跳过贡献保留包」降级（不崩溃、不半装）；无缺省回落引入 |

（三道机检时点：G0 阶段二 `./scripts/cw-data-surface.sh new`、G0-POST `tickets`、G1 出口 `diff`。）

## Risks / Trade-offs

- **注册表面与执行后端分离**（D4 兼容层）：`registry.ts` 聚合 + `orchestration/commands.ts` 执行的双层可能让「命令在哪执行」变绕——以 `executeCommand` 单入口 + 路由测试锁行为；若后续证明绕，再合并两表（ expand 阶段留给实测数据）。
- **⌘P 信息密度**：统一索引后条目量大（102 内置 + 页签/最近 + 插件）——分组 + `>` 过滤 + keywords 匹配 + 空态常用四件套控噪；分组排序先按固定序，不用学习算法。
- **插件命令 id 命名空间校验**：Rust 侧强校验 `plugin:<pkg-id>:` 前缀——包改名（id 变更）会让旧命令引用失效：卸载/重装即刷新投影，键位失效有告警，可接受。
- **斜杠/胶囊投影的上下文求值**：编辑器域 when（语言/选区存在性）在前端求值，Rust 只做声明校验——两处口径以同一 contexts 枚举为准，测试锁「上下文不满足=禁用+原因」。
- **技能目录与注入门的重复表达**：技能既入 prompt 背景又可显式选择——显式选择仅在 turn 内附加该技能全文（截断规则同 8000 上限），不叠加注入，避免双份上下文。
- **v4 包的旧版本降级**：依赖既有 `>MAX` 机制（跳过贡献保留包）——补一条单测锁定 v4 包在 v3 校验器下的降级行为（不崩溃、提示升级）。
