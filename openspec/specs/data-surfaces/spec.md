# data-surfaces Specification

## Purpose
TBD - created by archiving change data-surface-contract-v1. Update Purpose after archive.
## Requirements
### Requirement: DS-1 数据面默认源与有效集合

每个已登记数据面 SHALL 有唯一默认来源：仓库内 JSON 默认文件（构建内嵌，首次运行物化到 defaults 层）。面的有效集合 SHALL 为「默认 ← 用户覆盖」合并结果；用户覆盖中的未知 id SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。默认文件缺失或损坏时 SHALL 回落内嵌默认并 SHALL 能重建物化文件。本变更登记面为 `html-toolbar`（横向工具条按钮集合与顺序）、`menus`（六处菜单）、`icons`（UI 图标集合）、`capsules`（胶囊选区工具条）；各面默认集合内容与既有内置项一致。

#### Scenario: 默认文件物化

- **WHEN** 应用首次启动（defaults 层无该面文件）
- **THEN** `defaults/surfaces/<id>.json` SHALL 被写入，内容与内嵌默认逐值一致

#### Scenario: 覆盖合并与未知 id 过滤

- **WHEN** 用户覆盖含未知 id（如菜单面覆盖 `["new-file","nope","share"]`）
- **THEN** 有效集合 SHALL 过滤 `nope` 并产生一条含 `nope` 的聚合告警，默认剩余项不自动补回

#### Scenario: 空覆盖回落默认

- **WHEN** 用户覆盖为空或不合法
- **THEN** 有效集合 SHALL 等于默认集合，SHALL NOT 出现空菜单/空工具条

#### Scenario: 默认文件损坏回落内嵌

- **WHEN** 物化的默认文件被改坏（非法 JSON）
- **THEN** 有效集合 SHALL 回落内嵌默认，物化文件 SHALL 可重建

### Requirement: DS-2 面级加载与变更事件

应用 SHALL 提供 `load_surfaces` 命令，返回全部已登记面的有效集合与告警。已登记面的数据文件被外部修改后，应用 SHALL 在 1 秒内发出 `surfaces-changed(id)` 事件；该事件的消费端 SHALL 只重载对应面，SHALL NOT 触发全量配置重放（pane 布局、编辑器状态等 SHALL NOT 被触碰）。

#### Scenario: 外部修改即时生效

- **WHEN** 应用运行中外部进程修改已登记面文件
- **THEN** 前端 SHALL 在 1 秒内收到 `surfaces-changed`，对应面消费端 SHALL 呈现新有效集合

#### Scenario: 全量重放不被触发

- **WHEN** `surfaces-changed` 事件到达
- **THEN** pane 布局与编辑器 undo/选区状态 SHALL 保持不变（只重载对应面）

### Requirement: DS-3 面注册表驱动加载

Rust 端 SHALL 以一张面登记表（面 = `{id, 默认文件名, 项形状, 校验器}`）驱动全部已登记面的加载、物化与合并；新增面 SHALL 只追加登记项与默认文件，SHALL NOT 修改 `SurfaceId` 枚举或 `surfaces()` / `default_file_name()` / `user_override()` 三处 match。前端 loader 的已知面清单 SHALL 由同一份登记数据派生，并通过对账测试与 Rust 表锁定。

本变更登记面为 `html-toolbar`（既有）、`menus`、`icons`、`capsules`（新增）。

#### Scenario: 新增面不改样板

- **WHEN** 面登记表追加一个新面（默认文件 + 形状 + 校验器）
- **THEN** `load_all` SHALL 返回该面的有效集合与告警，SHALL NOT 需要修改枚举或三处 match

#### Scenario: 前后端面清单对账

- **WHEN** 前端 loader 的已知面清单与 Rust 面登记表比较
- **THEN** 两面 id 集合 SHALL 逐值一致（对账测试断言）

### Requirement: DS-4 面项形状校验

每个面 SHALL 声明自己的项形状；面加载时校验器 SHALL 拒绝非法项（缺字段、类型错、未知 action/id），非法项 SHALL 被过滤并聚合为一条告警，有效集合 SHALL NOT 因单个非法项而整体失败。

十种形状（与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举一一对应）：`toolbar`（`id`/`label`/`icon`/`group`）、`menu-item`（`id`/`group`/`label`/`icon`/`action`/`enabled`/`order`）、`icon`（概念键/`label`/`d?`/`s?`/`dash?`/`parts?`）、`capsule`（`id`/`label`/`icon`/`order`/`row`）、`reader-preset`（`id`/`label`/`fontSize`/`width`/`skin`）、`care-scale`（`id`/`label`/`scale`）、`pane-mode`（`id`/`label`/`hotzonePx`/`revealMs`/`hintLinePx`）、`keybinding`（`id`/`keys`/`command`/`family`/`label`/`remappable`/`context?`/`kind?`）、`new-doc`（`filenamePattern`/`templateId`/`initialContent`）、`underline-style`（`id`/`label`/`style`/`color`）。形状是闭集；新增形状 SHALL 同步更新 `SurfaceShape` 枚举、校验器、合并逻辑、AI schema、前端消费与测试。

#### Scenario: 非法菜单项被过滤

- **WHEN** 菜单面用户覆盖含一个缺 `action` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法项 SHALL 正常生效

#### Scenario: 图标面 path 组校验

- **WHEN** 图标面用户覆盖某概念键的定义缺 `d`/`s`/`parts` 全部 path 字段
- **THEN** 该定义 SHALL 被拒绝（回落默认 path），并产生一条聚合告警

#### Scenario: 形状闭集与枚举对账

- **WHEN** 比对规格声明的形状集合与 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举
- **THEN** 两者 SHALL 恰为同一 10 元素闭集（toolbar / menu-item / icon / capsule / reader-preset / care-scale / pane-mode / keybinding / new-doc / underline-style），多一个或少一个元素即失败

### Requirement: DS-5 菜单面

菜单面 `menus` SHALL 覆盖六处消费端：格头 ⋯ 菜单、AI 窗格 ⋯ 菜单、导出子菜单、页签右键菜单、预览右键菜单、AI 浮窗（AI 对话预设菜单）。项 SHALL 可增删、排序、启停（`enabled`）、改名（`label`）。默认集合内容与既有六处内置项一致。

#### Scenario: 菜单改名生效

- **WHEN** 用户覆盖把格头菜单某项 `label` 从「源码模式」改为「查看源码」
- **THEN** 格头 ⋯ 菜单该项显示「查看源码」，SHALL NOT 出现「源码模式」

#### Scenario: 菜单排序与启停生效

- **WHEN** 用户覆盖调整页签右键菜单项顺序并停用某项
- **THEN** 页签右键菜单 SHALL 按新顺序渲染，被停用项 SHALL NOT 出现

#### Scenario: 六处消费端同源

- **WHEN** 菜单面被外部修改
- **THEN** 六处消费端 SHALL 在 1 秒内呈现新有效集合，SHALL NOT 需要分别配置

### Requirement: DS-6 图标面

图标面 `icons` SHALL 覆盖 `src/ui/icons.ts` 的 UI 图标集合（不含 `src/editors/icons.ts`）。用户覆盖 SHALL 可换路径（`d`/`s`/`parts`）、改名称（`label`）、新增概念键。`Icon` 组件按概念键查图标面：`label` 与 path 组来自面数据，缺失 SHALL 回落 `ICONS` 默认。

#### Scenario: 图标改名生效

- **WHEN** 用户覆盖把某概念键 `label` 改为新名称
- **THEN** 依赖该 label 的界面 SHALL 显示新名称

#### Scenario: 图标换路径生效

- **WHEN** 用户覆盖替换某概念键的 `s` 路径
- **THEN** 该概念键渲染 SHALL 使用新路径

#### Scenario: 新增概念键

- **WHEN** 用户覆盖新增一个概念键并定义 path 与 label
- **THEN** 该概念键 SHALL 可被菜单项 `icon` 字段引用并正常渲染

### Requirement: DS-7 胶囊面

胶囊面 `capsules` SHALL 覆盖胶囊选区工具条的按钮集。项 SHALL 可增删、排序、改名（`label`）。默认集合 SHALL 覆盖 v2 两层按钮集（上层：复制 / 粘贴 / AI / 转换 / 行内代码 / 链接 / 对齐；下层：剪切 / 格式刷 / 粗体 / 斜体 / 下划线 / 删除线 / 颜色），每项 SHALL 带 `order` 与所属层（`row`）；`selectionToolbar` 默认 SHALL 为 `capsule`。

#### Scenario: 胶囊按钮集可配置

- **WHEN** 用户覆盖把胶囊面改为只留三个按钮
- **THEN** 选区工具条 SHALL 只渲染这三个按钮，顺序与面数据一致

#### Scenario: 胶囊改名生效

- **WHEN** 用户覆盖把某胶囊项 `label` 改名
- **THEN** 该按钮的 `title` 与 `aria-label` SHALL 显示新名称

#### Scenario: 默认胶囊两层

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** `selectionToolbar` SHALL 为 `capsule`，胶囊 SHALL 渲染 v2 两层默认按钮集

### Requirement: DS-8 面级热应用到新面

已登记面（含 `menus` / `icons` / `capsules`）的数据文件被外部修改后，应用 SHALL 在 1 秒内发出 `surfaces-changed(id)` 事件；该事件的消费端 SHALL 只重载对应面，SHALL NOT 触发全量配置重放。

#### Scenario: 新面外部修改即时生效

- **WHEN** 应用运行中外部进程修改 `user/menus.json`
- **THEN** 前端 SHALL 在 1 秒内收到 `surfaces-changed("menus")`，菜单消费端 SHALL 呈现新有效集合

#### Scenario: 新面事件不触发全量重放

- **WHEN** `surfaces-changed("icons")` 事件到达
- **THEN** pane 布局与编辑器 undo/选区状态 SHALL 保持不变

### Requirement: DS-9 阅读预设面

系统 SHALL 提供数据面 `reader-presets`：默认集合为三套预设（紧凑 / 标准 / 宽屏），项形状为 `{id, label, fontSize, width, skin}`。有效集合 SHALL 为「默认 ← 用户覆盖」合并结果（list 型整体替换）；`fontSize` SHALL 在 8–96、`width` SHALL 在 480–1400（步长 20）、`skin` SHALL ∈ {paper, indigo, moss, clay}；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。设置页 SHALL 提供「阅读预设」入口，点选 SHALL 将三项配置一并应用并持久化。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认三套预设可应用

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 恰为 3 项（紧凑 15/960/paper、标准 17/1080/paper、宽屏 19/1280/paper），设置页按钮文案与顺序一致

#### Scenario: 点选预设应用三项配置

- **WHEN** 用户在设置页点击「宽屏」
- **THEN** `readerFontSize` SHALL 变为 19、`readerWidth` SHALL 变为 1280、`readerSkin` SHALL 变为 paper，且三项 SHALL 被持久化到 `user/settings.json`

#### Scenario: 预设改名与越界过滤

- **WHEN** 用户覆盖把「宽屏」`label` 改为「超宽」并把另一项 `fontSize` 写成 120
- **THEN** 按钮文案 SHALL 显示「超宽」；`fontSize=120` 的预设 SHALL 被过滤，告警恰 1 条含该项 id，其余预设可用

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `reader-presets` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落三套默认，且可用 `restore_surface_snapshot` 回到重置前的覆盖

### Requirement: DS-10 关爱缩放面（care-scale）

系统 SHALL 提供数据面 `care-scale`：默认集合为四档（小 0.9 / 中 1.0 / 大 1.2 / 超大 1.4，标签 小/中/大/超大），项形状为 `{id, label, scale}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`scale` SHALL 在 [0.8, 1.5]，步长 0.05（非步长值先归整到最近步长再校验，与 `reader-presets` 的 `width` 语义一致）；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。配置键 `paneScale` SHALL 只存选中的 id（既有存储值本就是 id，零迁移）。消费端 SHALL 从面解析选中项并把 `--pane-scale-factor` 写到 `<html>`（缺省/非法 → 1），#1606 的 zoom 白名单块 SHALL 改用 `zoom: var(--pane-scale-factor, 1)` 且仅在 factor ≠ 1 时施加；白名单容器清单 SHALL 保持不变。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认四档可应用

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 恰为 4 项（小 0.9 / 中 1.0 / 大 1.2 / 超大 1.4），默认选中 medium，界面与改动前逐像素一致

#### Scenario: 选中新档超大

- **WHEN** 用户在设置中选中「超大」档
- **THEN** `paneScale` SHALL 存为 `xlarge`，`<html>` 的 `--pane-scale-factor` SHALL 为 1.4，白名单容器的计算 `zoom` SHALL 为 1.4

#### Scenario: 非步长值归整后校验

- **WHEN** 用户覆盖把某档 `scale` 写成 1.27
- **THEN** 归整后 `scale` SHALL 为 1.25 并生效；写成 1.28 时 SHALL 为 1.30

#### Scenario: 越界过滤与告警

- **WHEN** 用户覆盖含 `scale = 1.6` 或 `scale = 0.7`
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法档 SHALL 正常生效

#### Scenario: 消费端 CSS 变量

- **WHEN** 选中项 `scale` 为 1.3
- **THEN** `<html>` 的 `--pane-scale-factor` SHALL 为 1.3，`data-pane-scale-active` SHALL 为 `true`，白名单容器的计算 `zoom` SHALL 为 1.3
- **AND WHEN** 选中项为 medium（1.0）或非法
- **THEN** `--pane-scale-factor` SHALL 为 1，`data-pane-scale-active` SHALL NOT 为 `true`

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `care-scale` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落四档默认，且可用 `restore_surface_snapshot` 回到重置前的覆盖

### Requirement: DS-11 窗格模式面（pane-modes）

系统 SHALL 提供数据面 `pane-modes`：默认集合为三档，项形状为 `{id, label, hotzonePx, revealMs, hintLinePx}`，默认 simple `{16, 0, 0}` / standard `{16, 0, 0}` / hardcore `{0, 3000, 1}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`hotzonePx` SHALL 在 [12, 24]；`revealMs` SHALL 在 [1000, 10000]，0 表示不自动显现且 SHALL 仅对非 hardcore 行允许；`hintLinePx` SHALL 在 [0, 2]；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。配置键 `paneMode` SHALL 只存选中的 id（既有存储值本就是 id，零迁移）。消费端 SHALL 把热区高度与提示线厚度改为 CSS 变量 `--pane-hotzone-px` / `--pane-hint-px`（由既有 `.status-hotzone` / 顶部 peek / 提示线规则消费），hardcore 临时显现计时器 SHALL 读选中项的 `revealMs`。`readingMode` 优先级、`Cmd+Shift+U` 语义与瞬态浮层排除 SHALL 不变。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认三档与今天一致

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 恰为 3 项（simple/standard/hardcore 参数如上），默认选中 standard，chrome 显隐行为与改动前一致

#### Scenario: 参数边界校验

- **WHEN** 用户覆盖含 `hotzonePx = 8`、`revealMs = 500` 或 `hintLinePx = 3`
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法档 SHALL 正常生效

#### Scenario: hardcore 行 revealMs=0 被拒

- **WHEN** 用户覆盖把 hardcore 行 `revealMs` 写成 0
- **THEN** 该项 SHALL 被过滤并告警（0 仅允许非 hardcore 行）

#### Scenario: 消费端变量与计时器

- **WHEN** 选中项 `hotzonePx` 为 20、`hintLinePx` 为 2、`revealMs` 为 5000
- **THEN** `.status-hotzone` 与顶部 peek 的计算高度 SHALL 为 20px，提示线计算厚度 SHALL 为 2px，hardcore 临时显现 SHALL 在 5000ms 后收起

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `pane-modes` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落三档默认，且可用 `restore_surface_snapshot` 回到重置前的覆盖

### Requirement: DS-12 键位面

应用 SHALL 登记 `keybindings` 数据面，作为全部快捷键显示与派发的唯一真相源。面项 SHALL 含 `id`、`keys`（`global` 必填、`local` 可选）、`command`、`family`、`label`、`remappable`，局部键 SHALL 带 `context`，`kind` SHALL 区分 `chord`（默认）与 `hold`；`command` SHALL 引用 `commands` 目录中已登记的 id。默认集合 SHALL 与现行 62 条快捷键一致，且 SHALL 全部可重映射。

加载时 SHALL 校验：`command` 存在、同作用域同上下文无重复 chord、任一 chord 不使用 `⌘+⌥+⇧` 三修饰键；非法项 SHALL 被过滤并聚合为一条告警。应用 SHALL 先构建完整绑定表、全量校验后原子替换，并回读比对；任一项失败 SHALL 保留上一份可用绑定，SHALL NOT 出现部分生效。快捷键总览、设置页核心条目与菜单 tooltip SHALL 读取同一份有效集合。

#### Scenario: 改文件重映射并重启保持

- **WHEN** 用户把 `global-doc-property-toggle` 的 global 键从 `⌘⇧Y` 改为 `⌘⇧J` 并重启应用
- **THEN** `⌘⇧J` SHALL 切换属性面板显隐，`⌘⇧Y` SHALL 不再触发该动作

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

### Requirement: DS-15 SurfaceSpec 元数据与行为对账

应用 SHALL 在面登记表中为每个面声明五个元数据字段：`merge`、`unknownPolicy`、`reload`、`defaultSource`、`snapshot`。这些字段 SHALL 只描述既有行为，SHALL NOT 替代按 `shape` 分派的合并实现；`load_surface` SHALL 继续按 `shape` 分派到既有 `merge_*` 函数。仓库 SHALL 提供对账测试，逐面断言 `merge` 元数据值与实际合并分派一致。`defaultSource` 取值域 SHALL 为 `embedded | file | dir | package`，缺省 SHALL 为 `embedded`；现有已登记面 SHALL 维持 `embedded`。

#### Scenario: 元数据与合并行为一致

- **WHEN** 对账测试遍历全部已登记面并比较 `merge` 元数据与 `load_surface` 的实际分派
- **THEN** 每一面的两者 SHALL 一致（如 `Menu → by-group`、`Icon → object-merge`、`Toolbar/NewDoc → items-replace`、其余 `→ by-id`），任一面不一致 SHALL 导致测试失败

#### Scenario: 元数据不驱动分派

- **WHEN** 把某面的 `merge` 元数据改为一个与其 `shape` 不符的值
- **THEN** `load_surface` SHALL 仍按 `shape` 分派合并，该面有效集合与改动前逐项相等，SHALL NOT 因元数据改变而改变合并结果

### Requirement: DS-16 dir 形态加载（逐项失败跳过 + 聚合告警）

应用 SHALL 支持 `defaultSource=dir` 的数据面加载。`dir` 适配层 SHALL 复用既有 `scan_snippets` 与 `scan_templates` 扫描器，SHALL NOT 重写其逐项读取与失败处理逻辑。单个文件的读取或解析失败 SHALL 被跳过，SHALL NOT 使整面加载失败；本面全部失败 SHALL 聚合为一条告警。一个 `dir` 型面接入 SHALL 只需新增校验器与消费者，SHALL NOT 要求新增专用扫描管线。

#### Scenario: 坏文件跳过并聚合告警

- **WHEN** 一个 `dir` 面目录含 3 个文件且其中 1 个非法
- **THEN** 有效集合 SHALL 含 2 个合法项，并 SHALL 产生 1 条聚合告警，应用 SHALL NOT 崩溃

#### Scenario: dir 面接入成本

- **WHEN** 以测试夹具注册一个仅含 `SurfaceSpec` 与消费者读取的 `dir` 面
- **THEN** 该面 SHALL 经既有扫描器产出有效集合，测试 SHALL 通过，且不修改 `scan_snippets` / `scan_templates` 的实现

### Requirement: DS-17 package 形态加载（启用态与贡献不变）

应用 SHALL 支持 `defaultSource=package` 的数据面加载。`package` 适配层 SHALL 复用既有 `list_extension_packages_at` 与 `enabled_contributions`，SHALL NOT 重写扩展包管线。扩展包的启用态（`settings.extensions.<id>.enabled`）、`minAppVersion` 过滤与贡献投影语义 SHALL 保持不变：停用某包后，该包对 `package` 面的贡献 SHALL 立即移除。

#### Scenario: 停用即移除贡献

- **WHEN** 停用一个此前启用且贡献 2 个项的扩展包
- **THEN** `package` 面有效集合 SHALL 减少该包的 2 个项，其余项 SHALL 与停用前逐项相等

#### Scenario: 启用态与贡献语义不变

- **WHEN** 同一包在启用与停用之间切换
- **THEN** `menus` 面的扩展贡献投影 SHALL 与既有 DS-5 行为一致，`package` 面 SHALL 只反映当前启用包的贡献

### Requirement: DS-18 schemaVersion 与迁移回滚（未知更高版本 → 快照/默认 + 告警）

面默认文件与用户覆盖文件 SHALL 支持可选顶层整数 `schemaVersion`，缺省 SHALL 为 1。加载时若 `schemaVersion` 高于当前支持版本，应用 SHALL 先调用 `snapshot_surface` 拍快照，再回滚到最近一份快照；无快照时 SHALL 回落内嵌默认，并 SHALL 聚合一条含 `schemaVersion` 的告警。应用 SHALL NOT 因未知更高版本崩溃或半加载。迁移 SHALL 保持通用；本条款不要求实现具体版本变换。

#### Scenario: 未知更高版本回滚快照

- **WHEN** 面文件声明 `schemaVersion=2` 且存在至少 1 份快照
- **THEN** 有效集合 SHALL 回到最近 1 份快照内容，并 SHALL 产生 1 条含 `schemaVersion` 的告警，进程 SHALL NOT 崩溃

#### Scenario: 无快照回落默认

- **WHEN** 面文件声明 `schemaVersion=2` 且不存在任何快照
- **THEN** 有效集合 SHALL 回落内嵌默认（项数与默认文件一致），并 SHALL 产生 1 条告警

### Requirement: DS-19 underline-styles 面

系统 SHALL 提供数据面 `underline-styles`：默认集合为既有 8 种下划线线型各一条预设（`solid` / `dashed` / `dotted` / `wavy` / `hollow-dot` / `filled-dot` / `sketch-pencil` / `sketch-marker`，标签 实线 / 虚线 / 点线 / 波浪 / 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔；`color` 缺省空串），项形状为 `{id, label, style, color}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`style` SHALL 属于受控值域 `solid` / `dashed` / `dotted` / `wavy` / `double` / `hollow-dot` / `filled-dot` / `sketch-pencil` / `sketch-marker`（与 `capsule-toolbar.ts` 的 `UNDERLINE_STYLE_VALUES`、`boldItalic.ts` 的 `UNDERLINE_CUSTOM_STYLES` 对账；默认集不含 `double`，但允许用户自定义 `double` 预设）；`color` SHALL 为 `#hex`（3–8 位）或空串（空串表示 `currentColor`）；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。语义标记 SHALL 走稳定 Markdown 语法 `<u style="text-decoration-style:<style>;text-decoration-color:<color>">` + CM6 decoration（`boldItalic.ts` / `cell-text.ts` 既有管线）；snippets SHALL 只能插静态模板，SHALL NOT 引入动态逻辑。AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用。

#### Scenario: 默认八条预设可加载

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 含 8 条预设（既有 8 种线型），下划线二级面板按面数据渲染选项

#### Scenario: 新增自定义预设

- **WHEN** 用户覆盖新增 `{id: "my-style", label: "我的", style: "wavy", color: "#c2410c"}`
- **THEN** 该预设 SHALL 出现在下划线面板，点选后选区 `<u style="text-decoration-style:wavy;text-decoration-color:#c2410c">` 生效

#### Scenario: 非法预设被过滤

- **WHEN** 用户覆盖含 `style: "rainbow"` 或 `color: "red"` 或缺 `id` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法预设 SHALL 正常生效

#### Scenario: 点选预设应用线型与线色

- **WHEN** 用户在下划线面板点选某预设
- **THEN** 当前选区下划线的线型与线色 SHALL 按该预设的 `style` / `color` 生效，既有 `underlinePatchText` 管线行为不变

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `underline-styles` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落 8 条默认预设，且可用 `restore_surface_snapshot` 回到重置前的覆盖

### Requirement: DS-20 festival-calendar 面

系统 SHALL 提供数据面 `festival-calendar`（形状 `festival-rule`）：默认集合为宿主内置的节日规则清单（含公历与农历节日），项形状为 `{id, label, calendar, month, day, themeId, activity?}`。有效集合 SHALL 为「默认 ← 用户覆盖」按 id 并入结果；`calendar` SHALL 属于受控值域 `solar` / `lunar`；`themeId` SHALL 指向已安装主题包（未知 id 过滤并聚合告警）；`activity` SHALL 属于受控值域 `lantern` / `couplet` / `riddle`；不满足的项 SHALL 被过滤并聚合为一条告警；覆盖为空或全部非法 SHALL 回落默认。允许新增自定义 id（须自带完整字段）。

该面 SHALL 登记进 `SURFACES` 表（唯一真相源），前端 `SUPPORTED_SURFACES` 与 Rust 表由对账测试锁定；AI 的 `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` SHALL 对该面可用，`patch_data_surface` 的 `patch` SHALL 为 `{"items":[{...}]}` 对象数组型（按 id 并入）。

#### Scenario: 默认规则可加载

- **WHEN** 应用首次启动且无用户覆盖
- **THEN** 有效集合 SHALL 含内置节日规则，宿主据此计算今日命中

#### Scenario: 新增自定义规则

- **WHEN** 用户覆盖新增 `{id: "my-fest", label: "我的节", calendar: "solar", month: 1, day: 1, themeId: "theme-a"}`
- **THEN** 该规则 SHALL 出现在有效集合，命中时参与主题切换裁决

#### Scenario: 非法规则被过滤

- **WHEN** 用户覆盖含 `calendar: "martian"` 或 `themeId` 指向未安装包或 `activity: "firework"` 的项
- **THEN** 该项 SHALL 被过滤并产生一条聚合告警，其余合法规则 SHALL 正常生效

#### Scenario: 恢复默认与回滚

- **WHEN** 对 `festival-calendar` 调用 `patch_data_surface {"items": null}`
- **THEN** 用户覆盖 SHALL 被删除，有效集合回落内置默认规则，且可用 `restore_surface_snapshot` 回到重置前的覆盖

