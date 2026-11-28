# 任务 — command-catalog-v1

> 切片原则：每票贯穿「目录 → 接线 → 守护」，做完有可点可核验的交付物；票标题前缀 `[change=command-catalog-v1/<任务号>]`；1 任务 = 1 票。
> 依赖：1.2 依赖 1.1（要用目录 id）；2.2 依赖 2.1（要用面清单）；1.1 与 2.1 可并行。
> 票数 4 < 6，无需集成 checkpoint。

## 1. 命令目录（M1）

- [ ] 1.1 命令目录 + 菜单白名单
  - 新增 `src-tauri/src/resources/commands.default.json`（35 菜单项去重 + 12 工具条 + 胶囊 + `insert-snippet`；id 唯一）
  - `src-tauri/src/surfaces.rs`：`menu_action_allowed` 改读目录；`preset:` 前缀放行；默认菜单 action ⊆ 目录的测试
  - 守护：默认菜单项数与迁移前一致；未登记 action 被拒；目录 id 唯一
- [ ] 1.2 注册表 + 插入片段
  - 新增 `src/lib/commands/registry.ts`（`CommandDef`/`registerCommand`/`executeCommand`，执行传 ctx 不捕获 view）
  - `insert-snippet` 注册为 editor 命令（选中文本 → `<blockquote>` 片段）；`html-toolbar.default.json` 增项；`horizontal-toolbar.ts` 先走注册表再回落本地表
  - 守护：选中文本点击后变引用片段；未知 id 不改文档；12 个既有格式命令行为不变

## 2. AI 面发现（M2）

- [ ] 2.1 list_data_surfaces 工具
  - `surfaces.rs` 增 `surface_meta`（id/path/shape/merge/writable/schemaVersion/example，7 面）
  - `ai_agent.rs` 注册工具 schema + dispatch；返回 7 项、字段齐全
  - 守护：未知面 id 拒绝；example 非空；7 面 id 与 `SURFACES` 一致
- [ ] 2.2 prompt 注入
  - `ai_agent_cmd.rs` 增 `build_system_context`（SKILL_MAP + 面清单 + `SKILL.local.md` 标注不覆盖）
  - `run_agent_turn` 注入 system 消息；纯函数单测
  - 守护：注入含 7 个面 id；本地备注标注为背景；无备注时不报错
