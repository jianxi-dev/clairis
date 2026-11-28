## Why

B3 的前置是「全站动作有唯一 id 目录」。现状（本 worktree 实测）：

- `src-tauri/src/resources/menus.default.json` 有 **35** 个菜单项 / **33** 个唯一 action；`menu_action_allowed()`（`src-tauri/src/surfaces.rs:437`）的白名单**来自默认菜单自身**——新增动作要同时改默认菜单、每个消费端的 switch，且「目录」与「校验」是同一份数据，无法回答「系统有哪些命令」。
- `src/editors/orchestration/commands.ts` 只有 32 行、4 个函数，是格式化命令的全局 Map；不承载 label/icon/scope，也没有菜单/工具条引用它。
- `run_agent_turn`（`src-tauri/src/commands/ai_agent_cmd.rs`）只注入启用扩展的说明；AI 不知道 **7** 个数据面（`SURFACES`）存在，也不能自己答出「有哪些面、怎么改」。
- `list_data_surfaces` 不存在；`SKILL_MAP` 是 `config.rs` 的静态常量，只写入磁盘、不注入会话。

本 change 是计划 B3（`docs/delivery/plans/malleability-delivery-plan.md` §B3/M1/M2）：建立命令目录单一来源、一个声明式命令的端到端接线，以及 AI 的面发现与注入。

## What Changes

- **命令目录（M1）**：新增 `src-tauri/src/resources/commands.default.json`（id/label/icon/scope，id 唯一）；`menu_action_allowed` 改为读该目录（`preset:` 前缀仍放行）；默认菜单的每个非 preset action 必须存在于目录（Rust 测试锁定）。
- **TS 注册表（M1）**：新增 `src/lib/commands/registry.ts`，`CommandDef { id, label, icon, scope: global|editor|pane, run }`；执行时传入上下文（不捕获具体 `EditorView`，避免 #849 的全局表覆盖）；`insert-snippet` 为第一条声明式命令，接入选区工具条。
- **AI 面发现（M2）**：新增 `list_data_surfaces` 工具，返回 7 个面的 `{id,path,shape,merge,writable,schemaVersion,example}`；`run_agent_turn` 组装 system prompt 时注入面清单 + `SKILL.local.md` 用户备注（不覆盖系统指令）。

## Capabilities

### New Capabilities

- `commands`：命令目录单一来源、声明式命令执行、AI 面发现与注入。

### Modified Capabilities

- 无。主规格在 G4 合并后由 `openspec archive` 同步；本 change 只带 `specs/commands/spec.md` delta。

## Impact

- **新增**：`src-tauri/src/resources/commands.default.json`、`src/lib/commands/registry.ts`、`src/__tests__/lib/commands.test.ts`、`e2e/command-catalog.spec.ts`。
- **修改**：`src-tauri/src/surfaces.rs`（白名单 + 面元数据）、`src-tauri/src/ai_agent.rs`（工具 schema/dispatch）、`src-tauri/src/commands/ai_agent_cmd.rs`（system prompt）、`src/editors/orchestration/horizontal-toolbar.ts`（新命令走注册表）、`src-tauri/src/resources/html-toolbar.default.json`（插入片段项）。
- **无**新增依赖、无路由库、无数据迁移；菜单/工具条的既有格式命令保持本地闭包，不改行为。
- **风险**：菜单白名单改源可能漏 action → 用「默认菜单 action ⊆ 目录」测试 + 未知 action 拒绝用例兜底；工具条注册表与 #849 的覆盖问题 → 注册表只存声明、执行传上下文，不捕获 view。
