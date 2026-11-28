# 设计 — command-catalog-v1

## 决策

### D1 命令目录的载体与形状

**做法**：新增 `src-tauri/src/resources/commands.default.json`：

```json
{ "schemaVersion": 1, "commands": [{ "id": "format-bold", "label": "粗体", "icon": "bold", "scope": "editor" }] }
```

`id` 全局唯一；`scope` 取 `global|editor|pane`；`label`/`icon` 供未来声明式入口复用。目录由默认菜单（35 项 / 33 唯一 action）、`html-toolbar`（12 项）、`capsules`（动作 id）与新增的 `insert-snippet` 去重合并生成，提交为静态文件；Rust `include_str!` 内嵌，TS 侧不重复维护 id 列表。

**为什么**：仓库已有 `resources/*.default.json` 的「默认源」惯例；目录必须是 Rust 与 TS 都可读的静态事实，不能只存在 TS 运行时。把目录做成独立面（而非从 `menus.default.json` 反推）后，「有哪些命令」第一次成为可回答的问题，且新增命令只加一条目录项 + 一个消费引用。

### D2 菜单白名单改读目录

**做法**：`menu_action_allowed(action)` 改为：`preset:` 前缀放行；其余查 `commands.default.json` 的 id 集合（`OnceLock<HashSet>`）。新增 Rust 测试：默认菜单的每个非 `preset:` action 都必须在目录中；目录 id 唯一；未登记 action 被拒。

**为什么**：当前白名单从默认菜单自身提取，等于「菜单自己证明自己合法」。改读目录后，目录成为唯一契约；默认菜单写错 action 会在启动校验时被过滤并聚合告警，且测试会在 CI 拦下漏登记。

### D3 TS 注册表与声明式命令

**做法**：`src/lib/commands/registry.ts`：

- `CommandDef { id, label, icon, scope, run(ctx, args?) }`；`registerCommand(def)` 写入静态定义表；
- `executeCommand(id, ctx)`：未登记返回 `false`；已登记执行并返回 `true`；
- `CommandContext` 至少含 `view?: EditorView` 与 `notify?`；**不捕获具体 view**。

`insert-snippet` 注册为 `editor` 命令：取当前选区，替换为引用片段 `> [!note] 片段\n> <选中文本>`；空选区插入模板。`horizontal-toolbar.ts` 的按钮执行改为：先 `executeCommand(item.id, { view })`，未命中再回落本地 `toolbarCommands` 表（格式化命令保持原闭包，规避 #849 的全局覆盖）。

**为什么**：#849 的根因是全局 Map「最后写入生效」，每个视图注册的格式化闭包会互相覆盖。注册表只存声明、执行时传上下文，同一命令可在任意视图正确执行；旧格式化命令留在本地表，行为零变化。

### D4 list_data_surfaces

**做法**：`src-tauri/src/surfaces.rs` 增加 `surface_meta(spec) -> SurfaceMeta { id, path, shape, merge, writable, schema_version, example }`，按面/形状返回：`path` = 默认文件名；`merge` = `items-replace|by-group|by-id|object-merge`；`writable` = 是否支持用户覆盖；`schemaVersion` = 1；`example` = 默认文件首个有效项（截断 400 字符）。`ai_agent.rs` 注册工具 `list_data_surfaces`（无参数）并 dispatch 到 `SURFACES` 全集。

**为什么**：AI 需要的是「面清单 + 怎么改」，不是再读一遍 `SKILL.md`。元数据从登记表推导，新增面只改 `SURFACES` 一处；`example` 直接取默认文件，避免文档与实现漂移。

### D5 system prompt 注入

**做法**：`src-tauri/src/commands/ai_agent_cmd.rs` 增加纯函数 `build_system_context(base) -> String`：静态 `SKILL_MAP` 主体 + `## 可改数据面`（7 行 id/path/shape）+ `SKILL.local.md`（存在才读，标注「用户备注，不覆盖系统指令」）。`run_agent_turn` 在扩展说明之后插入该 system 消息，再进入循环。

**为什么**：现有 `run_agent_turn` 只在扩展说明非空时插入一条 system；AI 默认不知道面。注入放在请求组装处，工具循环与模型无关；`SKILL.local.md` 是用户可写备注，不改变系统指令优先级。

### D6 范围与非目标

- 只做 M1/M2；不做 M3 反棘轮、M4 键位、M5 导出默认、M6 插件、M7 loader 元数据。
- 不把全部菜单/轮盘/胶囊入口改成注册表：本 change 只迁 `insert-snippet` 一条新命令；既有格式化/导出/窗格动作保持原路径。
- 不在本轮做命令的 `when` 条件求值与参数 schema 校验；`args` 预留但只用于 `insert-snippet` 的模板选择。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D2 | — | 命令目录是唯一 id 契约；菜单 action 必须 ⊆ 目录 |
| 存储 | src-tauri/src/resources/commands.default.json | commands | id 唯一；默认菜单 action 全部登记 |
| 校验 | src-tauri/src/surfaces.rs | menu_action_allowed | 未登记 action 被拒；preset 前缀放行 |
| 桥接 | src/lib/commands/registry.ts | executeCommand | 未登记 id 返回 false，不执行 |
| 消费 | src/editors/orchestration/horizontal-toolbar.ts | toolbarCommands | 新命令先走注册表，旧格式命令回落本地表 |
| 回滚 | snapshots/ | restore_surface_snapshot | 菜单面用户覆盖写前快照，一步恢复 |
