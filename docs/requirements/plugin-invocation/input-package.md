# 需求输入包 — plugin-invocation

## 来源可追溯

- 定稿设计文档：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`（最终方案 v3 + v4–v7 修订，Codex 三轮终审通过）。本 change 对应 §8.2 第二波第 5 项；依据 §5.4（插件生态调用入口与发现：五层分工、统一调用契约、⌘P 主入口、上下文贡献点、Agent 技能调用、设置插件中心、安装后可发现性、分期与依赖 P0/P1/P2/P3）、§十五（v6 插件生态调用入口规划——用户原话记录）。
- 前序 change：`command-catalog-v1`（命令目录唯一 id 契约、`menu_action_allowed` 白名单、键位 command 校验、TS `registry.ts` 与首条声明式命令 `insert-snippet`）、`ui-command-registry`（轮盘注册表 `orchestration/commands.ts`）、`data-surface-contract-v1` / `pluginization` 系列（manifest v2/v3、七类 kind、四类 contributes、零执行边界、ADR 0013 配方与沙箱后置裁定）、`agent-citations-suggestions`（右侧 Agent 边栏会话模型、上下文 chips、Pending Suggestion）。
- 规格票：GitHub issue [#3093](https://github.com/jianxi-dev/clairis/issues/3093)（需求定义面与对账锚点；`## 输入对账（13 条）` 评论已确认：全按默认）。
- 基线：`origin/main` `83b55828`（`docs(delivery): 补录 browser-agent-actions-6b 需求台账行（refs #3063） (#3085)`）。
- 策略原文关键短句（供对账引用）：「**不在左栏为每个插件/功能增加常驻图标**，左栏保持数据源与文档导航」「调用走『统一调用契约 + 全局命令面板 `⌘P` + 上下文贡献点 + 右侧 Agent 技能调用 + 设置→插件中心』」「下一版 manifest schema（现行为 1/2/3，需正式升版）开放预留的 `commands` / `skills`；每个插件命令含：稳定 id（建议命名空间 `plugin:<plugin-id>:<command-id>`）、`title/description/icon/keywords/category`、`contexts`（受控枚举）、`execution`、`permissions`、`confirmation`、`surfaces`」「`⌘P` 全局命令面板（主入口）：把现有 QuickOpen 升级为统一索引：页签/最近文件/全部内置命令/插件命令/技能/片段/模板（可选主题切换）；按分组展示，空态显示最近与常用；结果带插件徽标、快捷键、上下文可用性；上下文不满足时禁用并说明原因；可搜插件名/别名/中文关键词；可选 `>` 前缀只搜命令」「用户可固定常用/分配快捷键（走 keybinding 数据面，不默认占用）」「右侧 Agent 边栏 / `⌘K`：插件技能进入 Agent 技能目录：输入框 `/` 可选技能，或自然语言触发；Agent 调用插件动作时展示插件名、所需权限、步骤与确认卡；改文档只生成 Pending Suggestion」「设置 → 插件（发现与管理）：插件详情列出『已启用贡献』…+ 调用示例 + 『试用』按钮；安装/更新结果卡一次性列出新增入口与试用入口」「禁用/卸载立即移除其所有入口和快捷键绑定；同 id/冲突按既有 `priority` 规则并聚合告警；未登记 action 过滤；绝不执行未声明内容」「不新增左栏插件图标」「P3 后置：`recipe` 声明式动作与 `sandbox` 代码动作/独立插件视图；绝不因为入口规划而提前放开代码执行」。

## 空白显式化

- **无阻断性 `open-question`**：13 条对账全部有默认处置并经用户确认（2026-12-22「确认：全按默认」）；设计分歧在 `design.md` D1–D10 给出裁决。
- **明确不做**：`recipe`/`sandbox` 执行型；左栏插件图标与「插件中心」入口；多 OS 窗口；插件网络市场/自动更新分发；改 SKILL 注入门语义；改 Agent 循环架构；`plugin-sandbox` 域生产化；改主规格（只写 delta）。
- **不阻断的空白**：
  - 插件命令在 ⌘P 中的排序权重（分组内 label 排序起步，最近/常用计数后续按使用数据迭代）——不阻断实现。
  - 插件命令 id 冲突的 priority 取值来源沿用包级 `priority` 字段既有语义（TP-4 已定裁决规则），不新增配置面。
  - 真机确认项：⌘P 面板在 WKWebView 的焦点/键盘导航、插件斜杠条目插入行为、试用按钮触发路径——由 e2e 作防退化守卫 + 真机清单逐项手点（不阻断规划）。
  - 两处既有规格漂移**不在本 change 修复**、仅记录：ai-agent spec AI-1「16 工具」vs 代码 17（browser_action 已由 6b 交付）；navigation「设置左导航 10 区」vs 代码 12 区（files/lamp）——各自待对应域 change 修正。

## 一手证据（基线 `origin/main` `83b55828` 实测）

- **manifest 预留空槽**：`src-tauri/src/extension_packages.rs:53` `MAX_EXTENSION_SCHEMA_VERSION=3`；`:357-365` schemaVersion 白名单 `1|2|3`；`:366-379` v≥3 时 `skills`/`commands` 非空拒收（「是预留空槽，必须为空数组」）；导入路径 `resolve_import_source`（:1628-1681）同样拒收；`<3` 携带未知字段清空+告警（:1349-1370）；`derive_execution()` :137-139 恒 `"declarative"`。`manifest_json_schema()` :584-608 kind enum 七类。
- **规格漂移**：`openspec/specs/extensions/spec.md:66`「`schemaVersion: 3` 仍 SHALL 被拒绝，直到正式升版」——代码已接受 v3，该句过时。
- **命令目录**：`src-tauri/src/resources/commands.default.json` 102 条（38 global / 15 editor / 49 pane；字段仅 id/label/icon/scope）；`surfaces.rs:700` `include_str!`；`:702-717` `command_catalog_ids()`；`:746-751` `menu_action_allowed`（`preset:` 前缀放行）；`:1240` 键位 command ∈ 目录校验；**不是数据面**（`SURFACES` 表 11 面无 commands；前端 `SUPPORTED_SURFACES` 亦无）。
- **两套 TS 注册表**：`src/lib/commands/registry.ts`（`CommandDef{id,label,icon,scope,when,run}`，仅 `builtins.ts` 注册 1 条 `insert-snippet`，消费者仅 `horizontal-toolbar.ts:278-308`）；`src/editors/orchestration/commands.ts`（轮盘 `registerCommand/executeCommand`，消费者 `floating-toolbar.ts`、`roulette-view.ts`）。
- **⌘P QuickOpen**：`src/components/QuickOpen.tsx:38-42` 三组（页签/最近/命令）；`:106-152` 硬编码 6 命令（cmd:grid/settings/browser/browser-clear-data/browser-settings/history，hint 写死）；`src/lib/quickOpen.ts:47-90` `buildQuickItems` 仅 label 子串过滤；无 when、无 keywords、无目录接入；⌘P 唤起 `App.tsx:970-975`（keybindings 面 `global-quick-open`）。
- **宿主贡献点现状**：菜单 `menus.default.json`（数据面）→ `PaneTreeView.tsx:755-803` `runMenu` 硬编码 switch；HTML 横条 `html-toolbar.default.json` → `horizontal-toolbar.ts`（注册表优先+闭包回落）；选区胶囊 `capsules.default.json` → `capsule-toolbar.ts` 硬编码闭包；斜杠菜单 `src/editors/slash.ts:16-18` 显式注释不入共享注册表；用户片段 `src/editors/user-extensions.ts` 映射进斜杠。
- **Agent 技能面**：`kind=skill` 仅注入 prompt 背景——`extension_packages.rs:704-718` `inject_decision`（启用+非内置+kind==skill 或 `skill:inject`）；`:702` `MAX_SKILL_CONTEXT_CHARS=8000`；`:3567-3585` `enabled_skill_context_at` 汇总；`ai_agent_cmd.rs:205-211` 拼入 system context；设置页注入清单 `skill_injection_summary`（:746-764）。右侧边栏（`AgentSidebar.tsx`）grep `skill/技能` 零命中——**无技能目录、无 `/` 选技能**。工具面 17 个（`ai_agent.rs:344` `tool_schemas()`）。
- **设置插件区**：`src/components/SettingsView.tsx:419-947` `ExtensionsSection`；导入即启用（:494 仅文字通知）；`CONTRIBUTION_LABELS`（:191-196）四类、`contributionSummary` 仅用于卸载确认卡（:809）；无「试用」、无贡献清单面板、无安装后入口摘要；启用态 `user/settings.json` `extensions.<id>.enabled`（`config.rs:241-250`）；卸载先备份 `snapshots/extensions/<id>-<ts>/`。
- **导航/外壳规格**：`navigation` B-3（⌘P=统一文件面板三视图）、扩展管理（L410）、快捷键家族（L496）；`application-shell` G-13（paneMode 豁免「命令面板」浮层）、菜单与浮窗圆角阴影语法。

## 冲突显式

- **⌘P 职责**：navigation B-3 定义 ⌘P=统一文件面板 vs 设计稿 ⌘P=全局命令面板主入口——按设计稿「把现有 QuickOpen 升级为统一索引」处理为 **B-3 MODIFIED**（文件三视图保留 + 命令/技能/片段分组新增），非冲突。
- **extensions 规格漂移**：spec :66「v3 SHALL 拒绝」vs 代码已接受 v3——本 change 走 EXT-V2-1/CP-4 MODIFIED 顺带修正（升 v4 后旧语义自然被新条目取代）。
- **两套 TS 注册表**：`registry.ts` vs `orchestration/commands.ts`——按对账 #4：前者升级为唯一注册表，后者保留为轮盘/格式命令的编辑器域执行后端（兼容保留，不强行合并）。
- **斜杠菜单边界**：`slash.ts:16-18` 注释声明内置命令不入共享注册表（避免重复面板行与遮蔽）——插件斜杠条目为**新分组**追加，不迁移内置命令，边界保留。
- **ai-agent spec AI-1 计数漂移（16 vs 17）**：不在本 change 修复（工具面结构不变），记录待对应域 change 修正。

## 验收锚点

- 机读锚点落 `openspec/changes/plugin-invocation/anchors.md`（R-1…R-9，与 requirements What 九项一一对应），`cw-conformance.sh generate` 生成 `conformance.json` 后 `lock` 锁哈希；断言类型按条目取 `exact` / `state-machine` / `perceptual`。
