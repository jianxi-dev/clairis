# delta — navigation（plugin-invocation）

> 变更性质：MODIFIED `B-3 统一文件面板（Cmd+P 上下文浏览器）`（升级为统一命令面板，文件语义保留）；MODIFIED `扩展管理`（贡献清单/试用/入口摘要）；MODIFIED `快捷键家族与总览`（插件命令键位规则）。依据：总方案 §5.4，`docs/requirements/plugin-invocation/{requirements,input-package}.md`，`design.md` D6 / D9 / D5。

## MODIFIED Requirements

### Requirement: B-3 统一文件面板（Cmd+P 上下文浏览器）

应用 SHALL 提供 `Cmd+P` 统一命令面板作为唯一的文件导航 + 全局调用入口。面板 SHALL 依据打开时的上下文呈现不同视图（空查询 = 当前上下文视图，输入搜索词 = 全局搜索视图，带选中文本 = 局部相关视图，触发规则见 B-6）。空查询时的默认上下文视图 SHALL 分为三组：「继续」（当前任务现场文档：引用/分屏/跳转过的，≤5 条）、「待处理」（状态风险文档：未保存/读到一半/失效的，≤5 条）、「全部」（工作目录所有文件按 mtime 倒序，行为见 file-management 域 C-5）。条目交互 SHALL 支持：Enter 打开、Space Peek、Cmd+Enter 旁开、Tab 固定、hover 显示路径详情。R 阶段搜索范围 SHALL 为文件名 + frontmatter title + H1 + 父目录，不搜索正文全文。

面板 SHALL 在文件视图之外新增统一索引分组：「命令」（内置 + 已启用插件命令，带来源徽标 / 插件名 / 描述副标题 / 从键位面派生的快捷键提示）、「技能」（已启用插件技能）、「片段」（含插件贡献片段）、「模板」；命令条目 SHALL 按 `contexts` 求值可用性，不满足时 SHALL 禁用并以副标题显示原因；搜索 SHALL 覆盖文件匹配范围与命令 / 技能 / 片段的 label / title / description / keywords / 插件名（中文别名经 keywords）；`>` 前缀 SHALL 只搜命令 / 技能类条目；命令执行 SHALL 统一经统一注册表 `executeCommand`（不再使用组件内硬编码回调）；空查询空态 SHALL 同时显示文件三视图与命令分组的常用项。原有文件条目交互（Enter/Peek/旁开/固定/hover 路径）SHALL 保持不变。

#### Scenario: 空查询呈现默认上下文分组

- **WHEN** 用户按 `Cmd+P` 且无查询词、无选中文本
- **THEN** 面板 SHALL 显示「继续」（≤5 条）、「待处理」（≤5 条）、「全部」三组默认上下文视图

#### Scenario: 条目交互

- **WHEN** 面板内某文件条目获得焦点
- **THEN** Enter SHALL 打开该条目；Space SHALL 预览（Peek）；Cmd+Enter SHALL 在旁栏打开；Tab SHALL 固定该条目；hover SHALL 显示其路径详情

#### Scenario: 搜索范围限定

- **WHEN** 用户在面板中输入搜索词
- **THEN** 文件匹配范围 SHALL 限于文件名、frontmatter title、H1 与父目录，不搜索文档正文全文；命令 / 技能 / 片段 SHALL 按其文本字段匹配

#### Scenario: 统一索引分组

- **WHEN** 某启用插件声明命令与技能后，用户按 `⌘P` 输入该插件名
- **THEN** 面板 SHALL 在「命令」「技能」分组列出匹配条目，各条目 SHALL 带插件名徽标；无插件时 SHALL NOT 出现空插件分组

#### Scenario: 文件与命令共存不混排

- **WHEN** 搜索词同时命中文件与命令
- **THEN** 文件条目 SHALL 保持在文件分组，命令条目 SHALL 保持在命令分组，SHALL NOT 混入同一分组

### Requirement: 扩展管理

扩展 SHALL 为文件夹形态（manifest.json + SKILL.md）可打包传播；导入 SHALL 支持拖入文件夹/.zip 或点击选择并即启用（无安装步骤）；管理列表 SHALL 含名称/来源徽章（内置|AI 生成|用户导入）/启用开关/打开文件夹/卸载；SHALL 支持导出/分享自定义扩展打包；AI 生成 SHALL 为输入一句话→生成中→新扩展卡（默认启用）+ SKILL.md 预览。扩展目录扫描与列表命令 SHALL 消费既有扩展点基建，不重复实现。

启用开关 SHALL 读写 `settings.extensions.<id>.enabled`；停用某包 SHALL 立即移除其全部已声明贡献（菜单项/工具条项/主题 token/片段/斜杠/选区/命令/技能），重新启用 SHALL 恢复。旧包（缺 v2 字段）SHALL 仍列出且默认启用，其 `.disabled` 标记 SHALL 只读兼容。列表 SHALL 额外显示包的 `kind` 与声明的权限 scope 集合；加载期被拒的贡献与版本过高的包 SHALL 在扩展区显示聚合告警。

插件详情 SHALL 提供「已启用贡献」清单：按包实际声明逐类列出（命令 / 技能 / 菜单 / 工具条 / 主题 / 片段 / 效果 / 素材 / 内容 / 斜杠 / 选区），每条 SHALL 附调用示例（⌘P 搜索词 / 菜单路径 / 斜杠输入 / 选区触发）；有可执行 `host` 命令的条目 SHALL 提供「试用」按钮（预填 ⌘P 查询或直接执行；`skill` 型 SHALL 打开右侧 Agent 边栏技能回合）。导入 / AI 生成成功后 SHALL 一次性显示「入口摘要」卡（新增入口清单 + 试用入口），用户关闭后 SHALL NOT 重复弹出。卸载确认卡的贡献类别汇总 SHALL 覆盖全部贡献类型。

#### Scenario: 拖入即启用

- **WHEN** 用户把含 manifest.json 与 SKILL.md 的文件夹拖入设置·扩展区
- **THEN** 扩展 SHALL 出现在列表且默认启用，无安装步骤

#### Scenario: 卸载

- **WHEN** 用户对某 AI 生成扩展点击卸载
- **THEN** 该扩展 SHALL 从列表消失且其文件被移除

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某含菜单项/主题 token/片段贡献的包的启用开关
- **THEN** 该包的菜单项、主题 token 与片段 SHALL 同时从界面消失；重新启用后 SHALL 恢复

#### Scenario: 贡献清单与调用示例

- **WHEN** 用户展开某含命令 / 斜杠 / 菜单贡献的插件详情
- **THEN** 「已启用贡献」清单 SHALL 逐类列出全部已启用贡献，每条 SHALL 显示调用示例（如 ⌘P 搜索词或菜单路径）

#### Scenario: 试用按钮

- **WHEN** 用户点击某 `host` 型命令贡献的「试用」
- **THEN** SHALL 预填 ⌘P 查询或直接执行该命令；`skill` 型 SHALL 打开右侧 Agent 边栏并进入技能回合

#### Scenario: 安装后入口摘要

- **WHEN** 用户导入或 AI 生成一个含命令 / 斜杠贡献的包
- **THEN** SHALL 一次性显示入口摘要卡（列出新增入口与试用入口）；关闭后再次导入同类包 SHALL 正常显示、已关闭的摘要 SHALL NOT 自动重现

### Requirement: 快捷键家族与总览

应用 SHALL 落地完整快捷键家族：全局 ⌘P/⌘\ / ⌘⇧\ / ⌘K/⌘⇧A/⌘,/⌘⇧V/?/Esc 层级关闭（先清搜索→再关面板）；类型过滤 ⌥1–8=八类、⌥0=全部（阅读空间/网格/检索内）；模式 ⌘⇧M 循环；文件 ⌘O/⌘S/⌘N/⌘T/⌘W/⌘⇧P；工作区 ⌘↵/⌘⌥→/⌘⌥↓/⌘⇧↵/⌘⇧F；卡片直开按住 ⌘ 显示视口编号、⌘1–9 当前格/⌘⇧1–9 右分/⌘⌥1–9 下分。设计规则 SHALL 为单 ⌘ 高频/⌘⇧ 二级/⌘⌥ 分栏/⌥ 过滤/不用三修饰键；tooltip SHALL 显示键位。`?` SHALL 打开快捷键总览浮层。

上述默认键位组合 SHALL 保持不变。键位 SHALL 由 `keybindings` 数据面提供并全部可重映射，覆盖全局、类型过滤、模式、文件、工作区、导航、卡片直开、AI、媒体与局部上下文；默认配置 SHALL 与本节列出的组合逐条一致。重映射 SHALL 校验命令存在、同作用域同上下文键冲突、禁用三修饰键；应用 SHALL 原子替换，任一项失败 SHALL 整体回滚。tooltip、`?` 总览与设置页 SHALL 显示数据面当前有效键位，SHALL NOT 维护第二份键位常量。

键位 `command` 校验 SHALL 接受「内置命令目录 ∪ 已启用插件命令」；插件命令 SHALL NOT 默认占用任何键位，用户可经键位面为插件命令分配快捷键；插件禁用 / 卸载后引用其命令的键位项 SHALL 失效并在键位面显示告警，重新启用后 SHALL 恢复；快捷键总览 SHALL 按来源分组列出（内置家族 + 插件命令段），`⌘P` 面板的快捷键提示 SHALL 与总览同源。

#### Scenario: 类型过滤

- **WHEN** 用户在阅读空间按 ⌥4
- **THEN** 列表 SHALL 过滤为 PDF 类型；⌥0 SHALL 恢复全部

#### Scenario: 总览浮层

- **WHEN** 用户按 `?`
- **THEN** 快捷键总览浮层 SHALL 打开，Esc SHALL 关闭

#### Scenario: 重映射生效并保持

- **WHEN** 用户改文件把「沉浸」从 `⌘⇧F` 重映射为 `⌘⇧J` 并重启
- **THEN** `⌘⇧J` SHALL 进入沉浸阅读，`⌘⇧F` SHALL 不再触发沉浸

#### Scenario: 冲突键被拒

- **WHEN** 用户把两个全局项设为同一键位
- **THEN** 后写入项 SHALL 被拒并提示冲突对象，原绑定 SHALL 保持可用

#### Scenario: 全部照常可发现

- **WHEN** 用户打开快捷键总览
- **THEN** 62 条条目 SHALL 按家族完整列出，显示的键位 SHALL 与当前有效绑定一致

#### Scenario: 插件命令键位分配与失效

- **WHEN** 用户为某启用插件命令分配快捷键后停用该插件
- **THEN** 该键位 SHALL 不再触发（键位面显示失效告警）；重新启用插件后 SHALL 恢复触发

#### Scenario: 插件命令不默认占键

- **WHEN** 用户导入一个声明命令的 v4 插件包
- **THEN** 键位面 SHALL NOT 出现该命令的默认键位行；`⌘P` 面板中该命令快捷键提示 SHALL 为空或显示「未分配」
