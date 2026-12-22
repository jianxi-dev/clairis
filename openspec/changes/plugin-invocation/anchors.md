# 验收锚点 — plugin-invocation

> 无原型 change（无 `baseline/*.png`）；锚点来源为定稿方案条款（§5.4 / §8.2 / §8.3 / §十五）、`docs/requirements/plugin-invocation/input-package.md` 一手 `file:line` 观察与 `design.md` 决策 D1–D10。全部 `exact` / `state-machine`，无 `perceptual` 锚点。断言含具体 token。R-1…R-5，对应 `tasks.md` 任务组（票 1.1–1.5 / 2.1–2.5）。

## R-1 manifest v4 契约与合成目录

schema 升版、commands/skills 解析校验、合成目录白名单扩展。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | schema 版本闭集扩为 1–4 | `MAX_EXTENSION_SCHEMA_VERSION` = 4；`manifest_json_schema` schemaVersion enum = [1,2,3,4]；v3 空槽非空仍拒收（错误含「预留空槽」），v3 空数组正常列出 | 策略 §5.4;决策 D1 |
| A-1.2 | exact | v4 commands 描述符校验 | 合法条目 `{id:"plugin:demo:open-panel", title, contexts:["always"], execution:"host", surfaces:["palette"]}` 通过；id 前缀非本包 id 拒收 1 条；`execution:"recipe"` 拒收 1 条；`contexts:"bogus"` 拒收 1 条 | 策略 §5.4;决策 D2/D3 |
| A-1.3 | exact | v4 skills 条目引用 SKILL.md | 声明 skill 条目且包内有 SKILL.md → 接受；无 SKILL.md → 该条目拒收 1 条且包仍列出 | 策略 §5.4;决策 D2 |
| A-1.4 | exact | 旧包兼容回归 | v1 包携带 execution/skills/commands → 清空 + 告警 1 条；v3 空槽包行为不变；v4 包在 v3 宿主 → 跳过贡献保留包 | 策略 §5.4;决策 D1 |
| A-1.5 | state-machine | 合成目录 = 内置 ∪ 已启用插件命令 | `menu_action_allowed`：内置 id 放行 1 条、本包声明 `"plugin:demo:open-panel"` 放行 1 条；他包声明 id 拒绝 1 条、未登记 id 拒绝 1 条；包停用后其命令放行数 = 0 | 策略 §5.4;决策 D5 |
| A-1.6 | exact | 贡献 scope 门控 | slash/selection/commands 贡献缺 `slash:add`/`selection:add`/`commands:declare` → 各拒收 1 条聚合告警；声明后生效 | 策略 §5.4;决策 D7 |

## R-2 统一 InvocationRegistry 与 ⌘P 统一面板

注册表聚合、面板分组、when 求值、统一执行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 注册表聚合与来源标记 | `listCommands()` 含内置目录条目与已启用插件命令；插件条目 `source`="plugin" 且 `pluginId` 非空；⌘P「命令」分组条目带插件名徽标 | 策略 §5.4;决策 D4/D6 |
| A-2.2 | state-machine | 停用/卸载即时移除 | 停用后 `listCommands()` 不含其命令、⌘P 无该条目、斜杠/胶囊无其条目（残留节点数 = 0）；重新启用恢复 | 策略 §5.4;决策 D4 |
| A-2.3 | exact | 冲突按 priority 裁决 | 两包同 id 不同 priority：高者生效、低者聚合告警 1 条且不出现在面板；同 priority 拒后到者 | 策略 §5.4;决策 D4 |
| A-2.4 | exact | when 求值禁用+原因 | `contexts` 含 "selection" 且无选中文本 → 面板条目禁用且副标题非空；选中文本后可用 | 策略 §5.4;决策 D6 |
| A-2.5 | exact | `>` 只搜命令 | 输入 ">片段" 结果不含文件/页签条目；不含 ">" 时文件与命令分组共存不混排 | 策略 §5.4;决策 D6 |
| A-2.6 | exact | 键位提示从键位面派生 | 重映射某命令后 ⌘P 提示显示新键位；组件内硬编码 hint 字符串出现次数 = 0 | 策略 §5.4;决策 D6 |
| A-2.7 | exact | 统一执行入口 | ⌘P 命令执行经 `executeCommand`（既有 6 条硬编码命令行为不变）；未登记 id 返回 false 且文档不变 | 策略 §5.4;决策 D4/D6 |
| A-2.8 | exact | host 命令确认卡 | 带 `confirmation` 的 host 命令触发先弹确认卡（含命令名+插件名+确认文本）；取消后执行次数 = 0；确认后执行 1 次 | 策略 §5.4;决策 D2 |

## R-3 上下文贡献点（斜杠 / 选区）

contributes slash/selection 校验、投影与撤除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 斜杠插件分组出现与消失 | 装含 slash 贡献的 v4 包 → 编辑器斜杠菜单出现「插件」分组含其条目；停用后条目数 = 0；内置命令分组条目数不变 | 策略 §5.4;决策 D7 |
| A-3.2 | exact | 选区胶囊插件动作 | 选中文本 → 胶囊出现插件动作（带插件名）；无选中 → 不出现；停用后动作数 = 0 | 策略 §5.4;决策 D7 |
| A-3.3 | exact | 投影不写用户面文件 | 启用含贡献的包后 `user/menus.json` 与 `menus.default.json` 与装包前逐字节一致（diff 行数 = 0） | 策略 §5.4;决策 D7 |
| A-3.4 | exact | slash/selection execution 两型 | host 型斜杠条目执行走统一注册表（执行 1 次）；skill 型条目触发进入 Agent 回合；其它 execution 值在校验期拒收 | 策略 §5.4;决策 D7/D8 |

## R-4 Agent 技能目录与调用边界

`/` 浮层、技能回合标注、Pending Suggestion 边界、注入不叠加。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 技能目录浮层四态 | 无已启用技能 → 输入 `/` 浮层节点数 = 0；有技能 → 浮层列出（名称/描述/插件名徽标）；Esc 关闭且输入保留；选择后进入回合 | 策略 §5.4;决策 D8 |
| A-4.2 | exact | 技能回合标注 | 技能回合消息区含插件名、技能名与权限 scope 标注（`data-agent-skill-*` 节点 ≥ 1） | 策略 §5.4;决策 D8 |
| A-4.3 | state-machine | skill 型改文档只出建议 | 技能回合产出修改意图 → Pending Suggestion 卡出现且源文件内容逐字节不变；接受前写入次数 = 0 | 策略 §5.4;决策 D8 |
| A-4.4 | exact | 显式触发不叠加注入 | 已注入包的技能被显式选择后，当轮上下文中该技能全文出现次数 = 1（截断规则 8000 字符不变） | 策略 §5.4;决策 D8 |
| A-4.5 | exact | SKILL 注入门不变 | 门控语义回归：kind!=skill 且未声明 skill:inject → 不注入；超长截断告警 1 条；设置页注入清单仍在 | 策略 §5.4;决策 D8 |

## R-5 设置插件中心、键位与汇验

贡献清单、试用、入口摘要、插件键位、全链汇验。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 贡献清单与调用示例 | 展开插件详情 → 「已启用贡献」逐类列出实际声明类型；每条调用示例非空；未声明的类型不出现 | 策略 §5.4;决策 D9 |
| A-5.2 | exact | 试用按钮两型路由 | host 命令试用 → ⌘P 预填查询或直接执行 1 次；skill 试用 → 右侧栏打开且进入技能回合 | 策略 §5.4;决策 D9 |
| A-5.3 | state-machine | 入口摘要一次性 | 导入含贡献的包 → 摘要卡出现且列出新增入口；关闭后不再自动弹出；卸载确认卡类别汇总覆盖全部贡献类型 | 策略 §5.4;决策 D9 |
| A-5.4 | exact | 插件键位规则 | 导入 v4 包 → 键位面无默认键位行；分配快捷键后触发生效；停用后键位失效且键位面告警 1 条；`?` 总览按内置家族 + 插件命令分组列出 | 策略 §5.4;决策 D5 |
| A-5.5 | exact | 面板几何 token | ⌘P 面板计算样式圆角 = 12、阴影 = `--shadow-panel` 变量值、行圆角 = 6；临时 rgba 阴影出现次数 = 0 | design-system §圆角;决策 D6 |
| A-5.6 | state-machine | 全链四态与持久化 | 装包→四入口（⌘P/技能/斜杠/胶囊）出现→各调用→停用→全部消失残留 = 0；reload 后已启用插件命令/技能仍可枚举且 `index/` 写入数 = 0 | 策略 §8.3;决策 D4/D7/D8 |
| A-5.7 | exact | 汇验证据制品 | 每张 ui 票 `.artifacts/<票号>/state-coverage.json` 状态数 ≥ 4；真机确认清单文件数 ≥ 1 且非空并标「需真机确认」；集成 checkpoint 记录次数 ≥ 2 | 策略 §8.3;决策 D10 |
