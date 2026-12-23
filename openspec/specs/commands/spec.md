# commands Specification

## Purpose
TBD - created by archiving change command-catalog-v1. Update Purpose after archive.
## Requirements
### Requirement: CMD-1 命令目录单一来源

命令目录 SHALL 是 `src-tauri/src/resources/commands.default.json`，其中每个 `id` 全局唯一，每个条目 SHALL 支持 `description` / `keywords` / `surfaces` 可选字段（缺省视为空，供 ⌘P 面板展示与搜索）。宿主 SHALL 维护「合成命令目录」= 内置目录 ∪ 已启用插件包声明的命令 id（`plugin:<plugin-id>:<command-id>` 命名空间）；默认菜单（`menus.default.json`）的每个非 `preset:` action SHALL 存在于内置目录中；插件包 `contributes.menus/toolbar` 的 action SHALL 存在于「本包声明的命令 id ∪ 内置目录」中，引用他包命令 id 或未声明 id SHALL 被拒绝并聚合告警；`menu_action_allowed` SHALL 以合成目录为白名单，未登记 action SHALL 被拒绝，`preset:` 前缀 SHALL 继续放行；插件包禁用 / 卸载后其命令 id SHALL 立即退出合成目录。

#### Scenario: 默认菜单不漏项

- **WHEN** 启动应用并加载六组默认菜单
- **THEN** 每个菜单项 SHALL 正常渲染，项数与默认文件一致（无因白名单改源被过滤的项）

#### Scenario: 未登记 action 被拒

- **WHEN** 用户覆盖把某菜单项的 `action` 改成未登记的 `unknown-action`
- **THEN** 该项 SHALL 被过滤并聚合告警，其余菜单项不残留异常

#### Scenario: 插件贡献引用本包命令放行

- **WHEN** 某启用包声明命令 `plugin:demo:open-panel` 并贡献菜单项 action 指向它
- **THEN** 该菜单项 SHALL 通过校验并生效

#### Scenario: 插件贡献引用他包命令被拒

- **WHEN** 某启用包贡献菜单项 action 指向另一包声明的命令 id
- **THEN** 该项 SHALL 被拒并聚合告警，其余贡献不受影响

#### Scenario: 停用即退出合成目录

- **WHEN** 用户停用某含命令声明的插件包
- **THEN** 该包命令 id SHALL 立即退出合成目录，引用它的键位项 SHALL 失效并在键位面显示告警

### Requirement: CMD-2 声明式命令执行

TS 侧 SHALL 存在唯一统一注册表（升级 `src/lib/commands/registry.ts`）：`CommandDef { id, label, icon?, scope, description?, keywords?, contexts, surfaces, pluginId?, source: "builtin"|"plugin", run? }`；`listCommands(filter?)` SHALL 枚举「内置目录条目 + 已启用插件命令」，插件命令经快照投影注入、禁用 / 卸载后立即消失；同 id 冲突 SHALL 按包 `priority` 裁决（高者生效）并对落选者聚合告警，UI SHALL NOT 重复出现同 id 条目。`executeCommand(id, ctx)` SHALL 为统一执行入口：`host` 型插件命令路由到宿主既有执行（含 App 级命令）；未登记 id SHALL 返回 `false` 且不产生编辑；`skill` 型 SHALL NOT 经注册表执行（技能走 Agent 技能目录入口）。编辑器域既有轮盘注册表（`orchestration/commands.ts`）SHALL 保留为执行后端，统一注册表对 `editor` 域命令 SHALL 可路由到它；`insert-snippet` SHALL 继续作为 `editor` 命令接入文字工具条，选中文本后点击 SHALL 把选区替换为 `<blockquote>` 片段。

#### Scenario: 插入片段

- **WHEN** dev server 打开编辑器、选中一段文字并点击工具条的「插入片段」
- **THEN** 选区 SHALL 被替换为 `<blockquote><p>片段：…</p></blockquote>`，取消选择后工具条消失，正文无重复残留

#### Scenario: 未知命令不改文档

- **WHEN** 调用 `executeCommand` 传入目录外的 id
- **THEN** 返回 `false`，文档内容严格等于调用前

#### Scenario: 注册表聚合内置与插件

- **WHEN** 某启用插件声明命令并以快照投影注入
- **THEN** `listCommands()` SHALL 同时枚举内置目录条目与该插件命令，插件条目 `source` SHALL 为 `plugin` 且带 `pluginId`

#### Scenario: 卸载即从注册表移除

- **WHEN** 用户卸载某含命令声明的插件包
- **THEN** `listCommands()` SHALL 不再枚举其命令，⌘P 面板与各贡献点 SHALL 同步消失，无残留节点

#### Scenario: 同 id 冲突按 priority 裁决

- **WHEN** 两个启用包声明同一命令 id 且 priority 不同
- **THEN** 高 priority 者生效，低者 SHALL 被聚合告警且 SHAL NOT 出现在面板与贡献点；同 priority 时 SHALL 拒后到者并告警

### Requirement: CMD-3 AI 面发现与注入

`list_data_surfaces` 工具 SHALL 返回已登记的 7 个面，每项含 `{id, path, shape, merge, writable, schemaVersion, example}`；`run_agent_turn` 组装的 system prompt SHALL 含 7 个面 id 与 `SKILL.local.md` 用户备注（标注不覆盖系统指令）。

#### Scenario: AI 无提示答出面清单

- **WHEN** 在 AI 面板问「你有哪些可改的数据面」
- **THEN** 回答 SHALL 包含 menus / html-toolbar / icons / capsules / reader-presets / care-scale / pane-modes 七个 id

#### Scenario: 本地备注不覆盖系统指令

- **WHEN** 配置目录存在 `SKILL.local.md` 且内容与系统指令冲突
- **THEN** 注入文本 SHALL 把它标为「用户备注，不覆盖系统指令」，系统指令仍在前

### Requirement: CMD-4 ⌘P 全局命令面板

应用 SHALL 把 `⌘P` QuickOpen 升级为统一命令面板：分组 SHALL 为「页签 / 最近文件 / 命令（内置+插件）/ 技能 / 片段 / 模板」（文件三视图语义保留，见 navigation B-3）；命令条目 SHALL 带来源徽标（内置 / 插件名）与快捷键提示（从 `keybindings` 面按 command id 派生，SHALL NOT 硬编码）；条目可用性 SHALL 按 `contexts` 求值，不满足时 SHALL 禁用并以副标题显示原因；搜索 SHALL 覆盖 label / title / description / keywords / 插件名（中文别名经 keywords）；`>` 前缀 SHALL 只搜命令；空查询空态 SHALL 显示最近文件与常用命令；命令执行 SHALL 统一经 `executeCommand`；`Esc` 关闭与既有键位（`quick-open`）不变。

#### Scenario: 面板列出插件命令

- **WHEN** 某启用插件声明 `execution: "host"` 的命令后打开 ⌘P
- **THEN** 面板 SHALL 在「命令」分组列出该条目，带插件名徽标与描述副标题

#### Scenario: 上下文不满足禁用并说明

- **WHEN** 某命令 `contexts` 含 `selection` 而当前无选中文本
- **THEN** 该条目 SHALL 呈禁用态且副标题显示原因（如「先选中文本」），执行 SHALL NOT 触发

#### Scenario: 键位提示从键位面派生

- **WHEN** 用户把某命令重映射为新键位后打开 ⌘P
- **THEN** 该命令条目的快捷键提示 SHALL 显示新键位，SHALL NOT 显示硬编码旧值

#### Scenario: `>` 只搜命令

- **WHEN** 用户在 ⌘P 输入 `> 片段`
- **THEN** 结果 SHALL 仅含命令 / 技能类条目，SHALL NOT 出现文件 / 页签条目

#### Scenario: 空态显示最近与常用

- **WHEN** 用户按 `⌘P` 且无查询词
- **THEN** 面板 SHALL 显示文件三视图与命令分组（常用内置命令），插件命令按声明出现

