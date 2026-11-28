# commands Specification

## Purpose
TBD - created by archiving change command-catalog-v1. Update Purpose after archive.
## Requirements
### Requirement: CMD-1 命令目录单一来源

命令目录 SHALL 是 `src-tauri/src/resources/commands.default.json`，其中每个 `id` 全局唯一；默认菜单（`menus.default.json`）的每个非 `preset:` action SHALL 存在于目录中；`menu_action_allowed` SHALL 以目录 id 集合为白名单，未登记 action SHALL 被拒绝，`preset:` 前缀 SHALL 继续放行。

#### Scenario: 默认菜单不漏项

- **WHEN** 启动应用并加载六组默认菜单
- **THEN** 每个菜单项 SHALL 正常渲染，项数与默认文件一致（无因白名单改源被过滤的项）

#### Scenario: 未登记 action 被拒

- **WHEN** 用户覆盖把某菜单项的 `action` 改成未登记的 `unknown-action`
- **THEN** 该项 SHALL 被过滤并聚合告警，其余菜单项不残留异常

### Requirement: CMD-2 声明式命令执行

TS 注册表 SHALL 以 `CommandDef { id, label, icon, scope, run }` 声明命令；`executeCommand(id, ctx)` 对未登记 id SHALL 返回 `false` 且不产生编辑；`insert-snippet` SHALL 作为 `editor` 命令接入文字工具条，选中文本后点击 SHALL 把选区替换为 `<blockquote>` 片段。

#### Scenario: 插入片段

- **WHEN** dev server 打开编辑器、选中一段文字并点击工具条的「插入片段」
- **THEN** 选区 SHALL 被替换为 `<blockquote><p>片段：…</p></blockquote>`，取消选择后工具条消失，正文无重复残留

#### Scenario: 未知命令不改文档

- **WHEN** 调用 `executeCommand` 传入目录外的 id
- **THEN** 返回 `false`，文档内容严格等于调用前

### Requirement: CMD-3 AI 面发现与注入

`list_data_surfaces` 工具 SHALL 返回已登记的 7 个面，每项含 `{id, path, shape, merge, writable, schemaVersion, example}`；`run_agent_turn` 组装的 system prompt SHALL 含 7 个面 id 与 `SKILL.local.md` 用户备注（标注不覆盖系统指令）。

#### Scenario: AI 无提示答出面清单

- **WHEN** 在 AI 面板问「你有哪些可改的数据面」
- **THEN** 回答 SHALL 包含 menus / html-toolbar / icons / capsules / reader-presets / care-scale / pane-modes 七个 id

#### Scenario: 本地备注不覆盖系统指令

- **WHEN** 配置目录存在 `SKILL.local.md` 且内容与系统指令冲突
- **THEN** 注入文本 SHALL 把它标为「用户备注，不覆盖系统指令」，系统指令仍在前

