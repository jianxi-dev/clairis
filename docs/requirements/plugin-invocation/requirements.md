# requirements.md — plugin-invocation

> 需求定义面见 spec issue [#3093](https://github.com/jianxi-dev/clairis/issues/3093)。四要素映射，供 OpenSpec proposal 输入；对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第 5 项（依据 §5.4 / §十五 v6）。

## What（做什么）

1. **manifest schema v4**：升 `MAX_EXTENSION_SCHEMA_VERSION` 3→4，正式开放 `commands`/`skills` 两槽（v1–v3 包全兼容，v3 空槽语义与校验不变，`<3` 未知字段清空告警不变）；每条插件命令 `{id, title, description?, icon?, keywords?, category?, contexts, execution, permissions, confirmation?, surfaces}`，id 命名空间 `plugin:<plugin-id>:<command-id>`；skills 条目引用包内 SKILL.md 技能（名称/描述/触发词）；`manifest_json_schema` 同步 v4；`derive_execution` 扩展 `host` / `skill` 两型校验。
2. **execution 两型**：`host` 引用宿主既有命令 id（目录内）或打开宿主面板；`skill` 为零执行提示模板，由 Agent 经既有 17 工具面执行并产出建议。`recipe`（ADR 0013）/`sandbox`（plugin-sandbox 原型）后置不做；schema 不为其预留非空语义（未知 execution 值拒收）。
3. **统一 InvocationRegistry**：`src/lib/commands/registry.ts` 升级为唯一注册表——`CommandDef` 补 `description/keywords/surfaces/contexts/pluginId/source(builtin|plugin)`；聚合「内置命令（`commands.default.json` 102 条投影）+ 已启用插件命令/技能」；插件禁用/卸载即时移除其全部入口与快捷键绑定；同 id 冲突按包级 `priority` 裁决并聚合告警（沿用 TP-4 规则）；轮盘 `orchestration/commands.ts` 保留为编辑器域执行后端（`registry.ts` 可路由到它）。
4. **⌘P 全局命令面板**（MODIFIED navigation B-3）：QuickOpen 升级统一索引——文件三视图保留；新增「命令 / 技能 / 片段 / 模板」分组；命令源接统一注册表；结果带插件徽标 / 快捷键提示（从 keybindings 面派生，不再硬编码）/ 上下文可用性（`contexts` when 求值，不满足时禁用+原因副标题）；搜索覆盖 label/keywords/插件名/中文别名；`>` 前缀只搜命令；空态显示最近文件与常用命令；命令执行走统一 dispatch（不再组件内硬编码回调）。
5. **键位与固定**：键位面 `validate_keybinding_item` 接受已启用插件命令 id（禁用/卸载后键位失效并告警）；不默认占用任何键位；用户固定/分配走既有 keybinding 数据面。
6. **上下文贡献点**：`contributes.menus/toolbar` 既有校验与白名单语义保留（未登记 action 过滤）；新增 contributes `slash`（编辑器斜杠菜单插件分组，新增 entries，不迁移内置命令）与 `selection`（选区胶囊动作，零执行产建议/调用技能）；各新类型对应权限 scope（如 `slash:add`、`selection:add`）与加载期投影（启用投影、停用移除）。
7. **Agent 技能目录**：右侧边栏输入框 `/` 打开技能选择（独立分组，非编辑器斜杠）；条目 = 已启用插件的技能（名称/描述/触发词/插件名）；选择后进入带技能上下文的回合（展示插件名/权限/步骤与确认卡）；改文档只产生 Pending Suggestion（既有事务语义）；SKILL 注入门（8000 字上限、kind/skill:inject 门控）不变。
8. **设置→插件贡献清单与试用**：ExtensionsSection 插件详情增「已启用贡献」清单（命令/菜单/工具栏/技能/主题/片段/内容/斜杠/选区）+ 调用示例 + 「试用」按钮（有可执行 host 命令时预填 ⌘P 查询或直接触发）；导入/AI 生成成功后一次性「入口摘要」卡（列新增入口与试用入口，可关闭不再弹）。
9. **左栏约束与验证**：不新增左栏插件图标、不做「插件中心」入口；design.md 数据面六栏表（本 change 命中 DATA_SURFACE 信号）+ 三时点机检；Rust 单测（manifest v4 解析/拒收/投影、目录扩展校验）+ vitest（registry/quickOpen/settings/slash/capsule）+ Playwright e2e（面板四态、贡献点出现/消失、技能调用、试用/摘要）+ conformance 锚点双形态 + 真机确认清单。

## Why（为什么）

§5.4 定案「统一调用契约 + `⌘P` 全局命令面板（主入口）+ 上下文贡献点 + 右侧 Agent 技能调用 + 设置→插件中心」五层分工，并明确「先补底座，再谈入口」。现状插件能力**装得上、找不到**：`commands/skills` 是预留空槽（非空拒收）、`derive_execution` 恒 `declarative`；命令目录 102 条仅 Rust 白名单消费、前端不枚举；⌘P 只有 6 条硬编码命令；斜杠/胶囊/菜单执行全部硬编码；技能只注入 prompt 背景、无目录无选择；设置页无贡献清单无试用无入口摘要。且 `extensions` 规格与代码已漂移（:66 仍写 v3 拒绝）。本 change 补齐插件统一调用契约与可发现性，是插件生态（配方/沙箱等后续）的底座前置。

## Scope（范围）

- **Rust**：`src-tauri/src/extension_packages.rs`（v4 schema 与 commands/skills 解析校验、acceptance 投影、`derive_execution` 扩型、技能条目）、`src-tauri/src/surfaces.rs`（目录校验接受插件命令 id、`menu_action_allowed` 语义扩展）、`src-tauri/src/resources/commands.default.json`（目录条目扩 description/keywords/surfaces 字段）、`src-tauri/src/commands/ai_agent_cmd.rs`（技能目录查询、插件调用上下文与确认参数）。
- **前端**：`src/lib/commands/registry.ts` + `builtins.ts`（统一注册表）、`src/components/QuickOpen.tsx` + `src/lib/quickOpen.ts`（统一面板）、`src/lib/shortcuts.ts` + `src/lib/keybindings/appDispatch.ts`（插件键位）、`src/editors/slash.ts` + `src/editors/user-extensions.ts`（插件斜杠分组）、`src/editors/orchestration/capsule-toolbar.ts`（选区贡献）、`src/components/ai/AgentSidebar.tsx`（`/` 技能目录）、`src/components/SettingsView.tsx`（贡献清单/试用/入口摘要）、`src/types/index.ts`（描述符类型）。
- **规格 delta**：`commands` / `extensions` / `navigation` / `ai-entry` / `application-shell` 五份（ADDED+MODIFIED，见 spec issue Scope）。
- **设计系统**：`docs/design/system/decisions.md` 追加两行台账（`⌘P 全局命令面板`、`插件贡献清单`，append-only）。
- **验证**：Rust 单测 + vitest + Playwright e2e + conformance + 数据面机检 + 真机确认清单。

## Non-goals（明确不做）

- **不做 `recipe` 声明式动作配方**（ADR 0013：需真实样本，优先级 12）与 **`sandbox` 代码动作/独立插件视图**（原型不生产化，优先级 13）；schema 对未知 execution 值拒收。
- **不新增左栏插件图标**，不做左栏「插件中心」入口（左栏保持数据源与文档导航单一职责）。
- **不做多 OS 窗口 / 可拖出浮窗**（沿用右侧边栏唯一持久宿主）。
- **不做插件网络市场 / 自动更新分发**（安装仍走本地导入 + AI 生成）。
- **不改 SKILL 注入门语义**（8000 字上限、门控、设置页注入清单保留）。
- **不改 Agent 循环架构**（17 工具面结构不变；技能目录只是入口层）。
- **不合并轮盘 `orchestration/commands.ts`**（保留为编辑器域执行后端，统一注册表路由兼容）。
- **不改** `openspec/specs/` 主规格（只写本 change delta，归档时 sync）；不修复 ai-agent AI-1 计数漂移与 navigation 设置区计数漂移（另记待处理）。
