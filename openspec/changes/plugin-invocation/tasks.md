# tasks — plugin-invocation

> 拆票原则：垂直切片（每票贯穿 schema→API→UI→test，做完用户能在页面上看到东西）；Parent = spec issue [#3093](https://github.com/jianxi-dev/clairis/issues/3093)；对账 13 条已确认全按默认。数据面六栏表见 design.md「## 数据面」。

## 1. 调用契约底座与 ⌘P 统一面板

- [ ] 1.1 `[change=plugin-invocation/1.1]` manifest v4 命令契约 + 内置目录投影 + ⌘P 命令分组（内置命令进面板）
  - 用户可见结果：⌘P 面板出现「命令」分组并列出内置目录命令（带描述副标题与快捷键提示），`>` 前缀只搜命令生效；旧包（v1–v3）行为不变
  - 实现：`extension_packages.rs` 升 `MAX_EXTENSION_SCHEMA_VERSION=4`（v3 空槽语义不变、`<4` 未知字段清空告警不变、`>4` 跳过贡献保留包）、`manifest_json_schema` enum 扩 [1,2,3,4]、`commands.default.json` 条目扩 `description/keywords/surfaces`；`ExtensionsSnapshot` 投影内置命令清单到前端；`quickOpen.ts` 命令分组与 `>` 过滤、`QuickOpen.tsx` 渲染分组（快捷键提示改从键位面派生，删除硬编码 hint）
  - e2e：`e2e/command-palette.spec.ts`（⌘P 打开→命令分组≥1 项→`>` 过滤→Esc 关闭无残留）；Rust 单测（v3 拒收回归 + v4 schema 接受 + 旧包兼容）
  - 视觉锚点：design-system:§菜单与浮窗圆角（浮层级 token）
- [ ] 1.2 `[change=plugin-invocation/1.2]` 统一 InvocationRegistry + 面板 when 求值 / 插件徽标 / 统一执行
  - 用户可见结果：⌘P 命令条目带来源徽标（内置/插件名）、上下文不满足时禁用并显示原因副标题、命令执行统一走 `executeCommand`（既有 6 条硬编码命令改走注册表，行为不变）
  - 实现：`registry.ts` 升级（`CommandDef` 扩 `description/keywords/contexts/surfaces/pluginId/source`、`listCommands(filter)`、冲突按 `priority` 裁决聚合告警、`executeCommand` 路由 `orchestration/commands.ts` 兼容层）；`quickOpen.ts` 多字段匹配（label/description/keywords）、when 求值函数（contexts → 场景/选区/页签类型）；空态显示常用命令
  - e2e：面板 when 禁用态 + 徽标 + 统一执行（执行既有命令结果不变）；vitest registry 单测（聚合/冲突/卸载即移除）
  - 视觉锚点：design-system:§菜单与浮窗圆角
- [ ] 1.3 `[change=plugin-invocation/1.3]` v4 插件命令槽：声明→投影→⌘P 出现→确认卡执行
  - 用户可见结果：导入含 commands 声明的 v4 演示包后，⌘P 列出其命令（插件名徽标）；host 命令带 `confirmation` 时执行前弹确认卡（取消不执行）；停用/卸载后命令即时消失
  - 实现：`extension_packages.rs` commands 槽解析（id 命名空间 `plugin:<pkg>:`、contexts/surfaces/execution 校验、`commands:declare` scope）、`derive_execution` 三档、acceptance 投影进快照；`registry.ts` 聚合插件命令；确认卡（复用 `data-ai-confirm-card` 形态或轻量确认浮层，Esc 先关确认卡）
  - e2e：装 demo v4 包→⌘P 出现命令→确认执行→停用→消失（四态）；Rust 单测（命名空间/跨包引用拒/非法 execution 拒/v4 在 v3 校验器降级）
- [ ] 1.4 `[change=plugin-invocation/1.4]` 键位面接受插件命令：不默认占键 + 失效告警 + 总览分组
  - 用户可见结果：键位设置可为插件命令分配快捷键（无默认键位行）；停用插件后该键位显示失效告警且不再触发；`?` 总览按内置家族 + 插件命令分组列出
  - 实现：`surfaces.rs` `validate_keybinding_item` 接受合成目录、失效告警；`shortcuts.ts`/键位面 UI 插件段；`appDispatch` 路由插件 host 命令
  - e2e：分配→触发→停用→失效告警→恢复；Rust 单测（键位校验扩展）
- [ ] 1.5 `[change=plugin-invocation/1.5]` ⌘P 汇验票：面板全链四态 + 状态覆盖 + 真机清单 + QG-6 checkpoint #1
  - 用户可见结果：面板全链（打开空态/搜索命中文件与命令/禁用态/执行后关闭无残留）四态 e2e 全绿；真机确认清单（WKWebView 焦点/键盘导航/浮层几何）
  - 实现：扩展 `e2e/command-palette.spec.ts` 四态 + `.artifacts/<票号>/state-coverage.json` ≥4 态/票 + `.artifacts/plugin-invocation/real-device-checklist.md`（标「需真机确认」）；≤4 票合并后跑 QG-6 checkpoint #1（构建 + 浏览器打开一次验证已交付项）
  - 验证：e2e 全绿 + `npx vitest run src/__tests__/lib/commands.test.ts src/__tests__/lib/quickOpen.test.ts` 通过

## 2. 上下文贡献点与 Agent 技能

- [ ] 2.1 `[change=plugin-invocation/2.1]` 斜杠贡献点：contributes slash → 编辑器斜杠「插件」分组
  - 用户可见结果：导入含 slash 贡献的 v4 包后，编辑器斜杠菜单出现「插件」分组条目（带插件名）；停用后分组条目消失；内置命令分组不变
  - 实现：`contributes_issues/accept_parts` 增 `slash` 校验段（`slash:add` scope、execution 两型、非法拒+聚合告警）、加载期投影；`slash.ts` 插件分组渲染（`slash.ts:16-18` 边界注释更新为「内置不迁移，插件经投影追加」）；`host` 型条目执行走统一注册表、`skill` 型进入 Agent 回合（与 2.2 联动，本票先落 host 路径 + skill 占位提示）
  - e2e：装包→斜杠出现插件分组→执行 host 条目→停用→消失；Rust 单测（slash 校验/scope 门）
- [ ] 2.2 `[change=plugin-invocation/2.2]` Agent 技能目录：`/` 浮层 + 技能回合 + Pending Suggestion 边界
  - 用户可见结果：右侧边栏输入框 `/` 弹出技能目录（名称/描述/插件名徽标，Esc 关闭不清输入）；选择后回合标注插件名/权限；技能改文档只出 Pending Suggestion；无技能时 `/` 不弹浮层
  - 实现：skills 槽解析（引用 SKILL.md、缺失拒收）+ 投影；`AgentSidebar.tsx` 技能目录浮层与回合标注（`data-agent-skill-*`）；显式触发附加技能全文（8000 截断、不与注入叠加）
  - e2e：`/` 浮层四态（无技能/有技能/选择进入回合/Esc 关闭）；技能回合标注断言；vitest
  - 视觉锚点：ledger:右侧 Agent 边栏会话
- [ ] 2.3 `[change=plugin-invocation/2.3]` 选区贡献点：contributes selection → 选区胶囊动作
  - 用户可见结果：选中文本时胶囊出现插件贡献动作（带插件名，上下文满足才出现）；触发 `skill` 型进入 Agent 技能回合；停用后动作消失
  - 实现：`selection` 贡献校验（`selection:add` scope）与投影；`capsule-toolbar.ts` 插件动作区（when 求值统一）；skill 触发路由到 2.2 回合机制
  - e2e：选中→胶囊动作出现→触发→停用→消失；Rust 单测
- [ ] 2.4 `[change=plugin-invocation/2.4]` 设置插件中心：贡献清单 + 调用示例 + 试用 + 入口摘要
  - 用户可见结果：插件详情展开「已启用贡献」逐类清单（每条带调用示例）；host 命令「试用」预填 ⌘P 或直接执行、skill 试用打开右侧栏技能回合；导入/生成成功后一次性入口摘要卡（关闭后不重现）；卸载确认卡类别汇总覆盖全类型
  - 实现：`SettingsView.tsx` ExtensionsSection 贡献清单面板/试用按钮/摘要卡（`data-extension-contribution-*`）；`CONTRIBUTION_LABELS` 扩全类型；`decisions.md` 追加两行台账（`⌘P 全局命令面板`、`插件贡献清单`）
  - e2e：详情展开清单→试用→摘要卡出现→关闭→卸载确认卡列全类别；vitest
  - 视觉锚点：design-system:§菜单与浮窗圆角；ledger:插件贡献清单
- [ ] 2.5 `[change=plugin-invocation/2.5]` 汇验票：全链 e2e 四态 + 状态覆盖汇总 + 真机确认清单 + QG-6 集成 checkpoint #2
  - 用户可见结果：插件全链（装包→⌘P 命令/技能/斜杠/胶囊四入口出现→各入口调用→停用→全部消失无残留）四态 e2e 全绿；每张 ui 票 state-coverage ≥4 态；真机确认清单定稿
  - 实现：扩展 e2e 全链用例 + reload 后插件命令/技能保留且 `index/` 写入 = 0；汇总 state-coverage；QG-6 checkpoint #2（构建 + 浏览器打开一次验证 8 项交付）
  - 验证：`npx playwright test e2e/command-palette.spec.ts --config=playwright.tauri.config.ts` 全绿；`npx vitest run src/__tests__/lib/commands.test.ts` 通过

## 数据面

- 每票涉及面投影/校验的，按 design.md「## 数据面」六栏表口径实现；G1 出口跑 `./scripts/cw-data-surface.sh diff plugin-invocation`（机检三时点的第三道）。
