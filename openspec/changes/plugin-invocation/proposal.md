# 插件统一调用契约：manifest v4 开放 commands/skills / 统一 InvocationRegistry / ⌘P 全局命令面板 / 设置插件贡献清单与试用 / 上下文贡献点 / Agent 技能目录

## Why

总方案 §5.4 定案「统一调用契约 + `⌘P` 全局命令面板 + 上下文贡献点 + 右侧 Agent 技能调用 + 设置→插件中心」五层分工，且「先补底座，再谈入口」。现状插件能力**装得上、找不到**：manifest v3 的 `commands`/`skills` 是预留空槽（非空拒收）、`derive_execution` 恒 `declarative`；命令目录 102 条仅 Rust 白名单消费、前端从不枚举；⌘P 只有 6 条硬编码命令；斜杠 / 胶囊 / 菜单执行全部硬编码；`kind=skill` 只注入 prompt 背景、无目录无选择；设置页无贡献清单、无试用、无安装后入口摘要。且 `extensions` 主规格第 66 行仍写「v3 SHALL 拒绝」，与代码（已接受 v3）漂移。规格票 [#3093](https://github.com/jianxi-dev/clairis/issues/3093)（输入对账 13 条已确认：全按默认）。

## What Changes

- **manifest schema v4**：升 `MAX_EXTENSION_SCHEMA_VERSION` 3→4，开放 `commands`/`skills` 两槽（v1–v3 包全兼容，v3 空槽语义不变）；插件命令描述符 `{id, title, description?, icon?, keywords?, category?, contexts, execution, permissions, confirmation?, surfaces}`，id 命名空间 `plugin:<plugin-id>:<command-id>`。
- **execution 两型**：`host`（引用宿主命令/面板）与 `skill`（零执行技能模板，Agent 经既有工具面执行）；`recipe`/`sandbox` 后置不做（未知 execution 值拒收）。
- **统一 InvocationRegistry**：`src/lib/commands/registry.ts` 升级为唯一注册表（描述符补 description/keywords/surfaces/contexts/pluginId/source），聚合内置目录 + 已启用插件命令/技能；禁用/卸载即时移除全部入口与键位；同 id 按 `priority` 裁决并聚合告警；轮盘旧注册表保留为编辑器域执行后端。
- **⌘P 全局命令面板**：QuickOpen 升级统一索引（文件三视图保留 + 命令/技能/片段/模板分组）、插件徽标、快捷键从键位面派生、`contexts` when 求值（不满足禁用+原因）、keywords/中文别名搜索、`>` 只搜命令、空态最近+常用、统一 dispatch。
- **键位与固定**：键位面接受已启用插件命令 id，不默认占键，禁用/卸载后失效并告警。
- **上下文贡献点**：新增 contributes `slash`（编辑器斜杠菜单插件分组，不迁移内置命令）与 `selection`（选区胶囊动作）两类贡献 + 对应权限 scope 与加载期投影；`menus`/`toolbar` 既有校验保留。
- **Agent 技能目录**：右侧边栏输入框 `/` 技能选择（独立于编辑器斜杠）；展示插件名/权限/步骤与确认卡；改文档只出 Pending Suggestion；SKILL 注入门不变。
- **设置→插件中心**：贡献清单面板 + 调用示例 + 「试用」按钮 + 安装/生成后一次性入口摘要卡。
- **左栏不动**：不新增插件图标、不做「插件中心」入口。
- **规格漂移修正**：extensions 规格「v3 SHALL 拒绝」条目随本 delta 取代。

## Capabilities

### New Capabilities

（无——全部能力归入既有域：命令面板与统一注册表入 `commands`，插件命令/技能契约入 `extensions`，面板入口与设置插件中心入 `navigation`，技能目录入 `ai-entry`，浮层豁免与几何入 `application-shell`。）

### Modified Capabilities

- `commands`：CMD-1 命令目录单一来源 MODIFIED（目录扩 description/keywords/surfaces 字段、校验接受已启用插件命令 id）；CMD-2 声明式命令执行 MODIFIED（统一 InvocationRegistry：描述符扩展、聚合、冲突裁决、卸载即移除）；ADDED ⌘P 全局命令面板（统一索引分组/when/徽标/键位派生/`>` 过滤/统一 dispatch）。
- `extensions`：EXT-V2-1 manifest MODIFIED（schema v4 开放 commands/skills，v1–v3 兼容）；EXT-V2-2 贡献声明与权限 scope MODIFIED（新增 commands/skills/slash/selection 贡献与 scope）；EXT-V2-3 加载期投影 MODIFIED（投影目标扩命令面板/斜杠/选区）；CP-4 manifest schema MODIFIED（json schema v4 与 execution 校验）；ADDED 插件命令与技能调用契约（execution host/skill 两型、调用确认、Pending Suggestion 边界）。
- `navigation`：B-3 统一文件面板 MODIFIED（升级为统一命令面板，文件三视图保留）；扩展管理 MODIFIED（贡献清单/试用/入口摘要）；快捷键家族与总览 MODIFIED（插件命令键位规则：不默认占用、卸载失效）。
- `ai-entry`：右侧 Agent 边栏会话模型 MODIFIED（输入框 `/` 技能目录）；ADDED 插件技能调用（展示插件名/权限/确认卡、Pending Suggestion 边界）。
- `application-shell`：G-13 MODIFIED（命令面板瞬态浮层豁免口径同步统一面板）；菜单与浮窗圆角阴影语法 MODIFIED（面板浮层几何与分组样式引用既有 token）。

## Impact

- **Rust**：`extension_packages.rs`（v4 schema/解析/校验/acceptance/derive_execution）、`surfaces.rs`（目录校验扩展）、`resources/commands.default.json`（目录条目扩字段）、`commands/ai_agent_cmd.rs`（技能目录与调用上下文）。
- **前端**：`src/lib/commands/registry.ts` + `builtins.ts`、`src/components/QuickOpen.tsx` + `src/lib/quickOpen.ts`、`src/lib/shortcuts.ts` + `src/lib/keybindings/appDispatch.ts`、`src/editors/slash.ts` + `user-extensions.ts`、`src/editors/orchestration/capsule-toolbar.ts`、`src/components/ai/AgentSidebar.tsx`、`src/components/SettingsView.tsx`、`src/types/index.ts`。
- **规格**：`openspec/specs/{commands,extensions,navigation,ai-entry,application-shell}` 五域 delta（归档时 sync）。
- **数据面**：命中 `DATA_SURFACE_*` 信号（extensions.rs / 菜单项 / 快捷键）——design.md 六栏表 + 三时点机检。
- **兼容性**：v1–v3 旧包零改动可用；未声明 commands/skills 的包在 ⌘P/贡献点零出现；禁用/卸载即时撤销全部入口（expand-contract 无破坏）。
