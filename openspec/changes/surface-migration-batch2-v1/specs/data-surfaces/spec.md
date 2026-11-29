## ADDED Requirements

### Requirement: DS-12 键位面

应用 SHALL 登记 `keybindings` 数据面，作为全部快捷键显示与派发的唯一真相源。面项 SHALL 含 `id`、`keys`（`global` 必填、`local` 可选）、`command`、`family`、`label`、`remappable`，局部键 SHALL 带 `context`，`kind` SHALL 区分 `chord`（默认）与 `hold`；`command` SHALL 引用 `commands` 目录中已登记的 id。默认集合 SHALL 与现行 62 条快捷键一致，且 SHALL 全部可重映射。

加载时 SHALL 校验：`command` 存在、同作用域同上下文无重复 chord、任一 chord 不使用 `⌘+⌥+⇧` 三修饰键；非法项 SHALL 被过滤并聚合为一条告警。应用 SHALL 先构建完整绑定表、全量校验后原子替换，并回读比对；任一项失败 SHALL 保留上一份可用绑定，SHALL NOT 出现部分生效。快捷键总览、设置页核心条目与菜单 tooltip SHALL 读取同一份有效集合。

#### Scenario: 改文件重映射并重启保持

- **WHEN** 用户把 `global-doc-property-toggle` 的 global 键从 `⌘⇧Y` 改为 `⌘⇧U` 并重启应用
- **THEN** `⌘⇧U` SHALL 切换属性面板显隐，`⌘⇧Y` SHALL 不再触发该动作

#### Scenario: 冲突键被拒

- **WHEN** 用户把两个同作用域同上下文的项设为同一键位
- **THEN** 后写入项 SHALL 被过滤并给出告警，另一项与原绑定 SHALL 保持可用

#### Scenario: 半生效整体回滚

- **WHEN** 有效集合中有一条键位无法注册
- **THEN** 应用 SHALL 保留上一份可用绑定，全部按键行为 SHALL 与变更前一致

#### Scenario: 媒体键可重映射

- **WHEN** 用户把 `media-mute` 改为另一个字母
- **THEN** 播放器聚焦时新键 SHALL 静音，旧键 SHALL 不再静音

#### Scenario: 显示与派发同源

- **WHEN** 用户改某个键位项的 `label`
- **THEN** 快捷键总览与菜单 tooltip SHALL 显示新 `label`，无需改第二处

### Requirement: DS-13 新建默认面

应用 SHALL 登记 `new-doc` 数据面，作为新建文档默认值的可配置来源。面项 SHALL 含 `filenamePattern`、`templateId`、`initialContent`。未配置模板时，新建文档 SHALL 写入最小 frontmatter（`title`/`created`/`updated`），SHALL NOT 写入正文问候语；配置模板时 SHALL 以模板内容作为初始内容。默认标题 SHALL 由文件名模式决定，非法模式 SHALL 回落「未命名」并告警。

#### Scenario: 默认只写最小 frontmatter

- **WHEN** 用户按 `Cmd+N` 且未配置模板
- **THEN** 新文档初始内容 SHALL 只含 title/created/updated 三项 frontmatter，SHALL NOT 含正文文案

#### Scenario: 文件名模式生效

- **WHEN** `filenamePattern` 为 `笔记-{date}`
- **THEN** 新页签默认标题 SHALL 匹配该模式，而不是固定「未命名」

#### Scenario: 模板生效

- **WHEN** `templateId` 指向一个模板
- **THEN** 新文档初始内容 SHALL 为模板内容

### Requirement: DS-14 数据面反向棘轮

数据面消费端 SHALL NOT 声明重复的默认项常量。仓库 SHALL 提供 `check-surface-constants` 门禁，按显式文件名单扫描「数组/对象字面量含 id+label 或 id+icon」；命中即失败。存量 SHALL 进入基线，基线只减不增；门禁 SHALL 接入交付验证脚本。

#### Scenario: 注入违规必红

- **WHEN** 在扫描名单文件里新增一段含 id+label 的菜单数组
- **THEN** `check-surface-constants` SHALL 退 1 并列出命中位置

#### Scenario: 基线只减不增

- **WHEN** 删除一处基线项
- **THEN** 门禁 SHALL 通过；**WHEN** 新增一处未登记项，门禁 SHALL 失败
