## ADDED Requirements

### Requirement: 面板内双击稳定

属性面板内的双击 SHALL NOT 改变文档模式或撤掉属性面板。面板宿主 SHALL 在捕获阶段拦截非输入控件的 `dblclick` 默认行为与选区逃逸；多选 / 标签 / 单选胶囊与值区均在守卫范围内。源码 SHALL 只在源码模式或显式源码入口出现。

#### Scenario: 双击多选 chip 仍停留面板

- **WHEN** 用户在 B 模式双击多选值区的某个胶囊
- **THEN** 属性面板 SHALL 保持渲染，文档 SHALL 仍处于编辑模式，frontmatter 源码块 SHALL 不可见

#### Scenario: 双击普通值区仍停留面板

- **WHEN** 用户在 B 模式双击文本 / 数字字段的值区
- **THEN** 属性面板 SHALL 保持渲染，文档 SHALL 仍处于编辑模式

#### Scenario: 源码模式仍可显示源码

- **WHEN** 用户切换到源码模式
- **THEN** frontmatter 以原始 YAML 文本呈现，面板不渲染

### Requirement: 单选双通道录入

单选字段的值区 SHALL 支持两条录入通道：直接键入并提交（Enter / 失焦），以及点击右侧 ▾ 打开选项菜单选择已有值。键入值 SHALL 写回字符串，SHALL NOT 受选项聚合限制。选项菜单 SHALL 可打开，SHALL NOT 出现「点击值区菜单不出现」的情况。

#### Scenario: 直接键入新值

- **WHEN** 用户在单选值区键入 `新选项` 并按 Enter
- **THEN** 该字段 SHALL 写回字符串 `新选项`，值胶囊按名哈希着色显示 `新选项`

#### Scenario: 菜单仍可打开并选择

- **WHEN** 用户点击单选值区右侧 ▾
- **THEN** 选项菜单 SHALL 出现，列出现有选项与底部新增行；点击某选项 SHALL 写回该值

#### Scenario: 失焦提交

- **WHEN** 用户在单选值区键入 `草稿` 后点击面板外
- **THEN** 该字段 SHALL 写回 `草稿`，一次提交只发生一次

### Requirement: 字段类型注册表（13 项）

字段类型注册表 SHALL 含 12 类 + 列表共 13 项，SHALL NOT 含「复选框」。选择区、类型菜单、设置页模板类型下拉 SHALL 全部由注册表派生，SHALL NOT 保留第二份清单。旧路径级覆盖中的 `checkbox` 读取时 SHALL 归一为 `boolean`；旧 `propTemplates` / `propAliasMap` 值 `checkbox` SHALL 归一为 `boolean`；Rust 白名单 SHALL 仅为向后兼容加载保留 `checkbox`；UI 注册表 SHALL NOT 暴露 `checkbox`。既有 `true` / `false` 值 SHALL 继续按开关展示，SHALL NOT 写回 YAML。

#### Scenario: 注册表项数

- **WHEN** 读取 `PROP_FIELD_TYPES`
- **THEN** 项数 SHALL 为 13，`checkbox` SHALL 不在清单内

#### Scenario: 旧 checkbox 覆盖归一

- **WHEN** 某文档的路径级类型覆盖含 `checkbox`
- **THEN** 读取时该字段类型 SHALL 归一为 `boolean`，按开关展示，抛错次数 SHALL 为 0

#### Scenario: 旧布尔值仍按开关展示

- **WHEN** frontmatter 含 `flag: true` 且类型覆盖为 `checkbox`
- **THEN** 面板 SHALL 显示开关（`◉` / `○`），SHALL NOT 显示方形复选框

#### Scenario: 旧模板 / 别名 checkbox 配置加载

- **WHEN** 旧 `propTemplates` / `propAliasMap` 配置含 `checkbox` 值
- **THEN** 配置 SHALL 正常加载，字段类型 SHALL 渲染为布尔开关，校验错误数 SHALL 为 0

### Requirement: 文件字段单击录入

文件和媒体字段的值区 SHALL 以单击打开系统文件选择框（空白值区或整行单击），SHALL NOT 需要双击。值区 SHALL NOT 渲染「添加文件」按钮。已有文件 chip 单击 SHALL 打开文件，× SHALL 移除该 chip。

#### Scenario: 单击空白值区打开选择框

- **WHEN** 用户单击文件字段的空白值区
- **THEN** 系统文件选择框 SHALL 打开（e2e 以 mock 桥断言调用），SHALL NOT 触发双击才打开

#### Scenario: 无添加文件按钮

- **WHEN** 用户查看文件字段的值区
- **THEN** SHALL NOT 渲染 `.dpb-file-add` 按钮

#### Scenario: 已有 chip 的打开与移除

- **WHEN** 用户单击某个文件 chip 本体
- **THEN** 该文件 SHALL 被打开；点击 chip 的 × SHALL 从值列表移除该路径

### Requirement: 值输入满格

列表、电话、电子邮件、网址字段在编辑态的输入框宽度 SHALL 等于值列宽（`100%`），SHALL NOT 被 `max-width` 截断。数字、日期、日期时间、布尔编辑器 SHALL 保留内在宽度。

#### Scenario: 四类输入框占满值列

- **WHEN** 用户分别编辑列表 / 电话 / 电子邮件 / 网址字段
- **THEN** 各输入框计算宽度 SHALL 等于其值列宽（容差 ≤1px）

#### Scenario: 数字保留内在宽度

- **WHEN** 用户编辑数字字段
- **THEN** 输入框宽度 SHALL 为内在宽度，不占满值列

### Requirement: 胶囊滑出关闭按钮

标签与多选胶囊的关闭按钮默认宽度 SHALL 为 0（不预留占位），胶囊宽度 SHALL 只含文字与既有内距。指针移入胶囊或胶囊获得焦点时关闭按钮 SHALL 展开到可点宽度并把胶囊撑开。标签胶囊 SHALL 保留标签形图标。

#### Scenario: 默认不预留关闭按钮宽度

- **WHEN** 用户查看标签 / 多选胶囊（指针不在其上）
- **THEN** 关闭按钮计算宽度 SHALL 为 0，胶囊宽度 SHALL 小于悬停态

#### Scenario: 悬停展开关闭按钮

- **WHEN** 用户把指针移入某个标签胶囊
- **THEN** 该胶囊的关闭按钮宽度 SHALL 展开到 14px，胶囊总宽 SHALL 增大

#### Scenario: 保留标签图标

- **WHEN** 用户查看标签胶囊
- **THEN** 文字前 SHALL 存在标签形图标

### Requirement: 预览态多选只读胶囊

预览态的多选值 SHALL 渲染为只读彩色胶囊（按值名稳定哈希着色），SHALL NOT 退化为逗号分隔纯文本。只读胶囊 SHALL NOT 带 ×、SHALL NOT 可拖动。空值 SHALL 仍空白。

#### Scenario: 预览态多选为胶囊

- **WHEN** 用户在预览态查看多选字段
- **THEN** 每个值 SHALL 渲染为 `.dpb-opt-chip.dpb-hash-color` 胶囊，颜色索引与编辑态一致

#### Scenario: 只读胶囊无关闭与拖动

- **WHEN** 用户在预览态查看多选胶囊
- **THEN** SHALL NOT 渲染 × 按钮，SHALL NOT 响应拖动排序

### Requirement: 字段区末尾落点

字段选择区的「拖入此处添加字段」虚线行 SHALL NOT 渲染。类型拖拽仍 SHALL 支持行间落点与字段区末尾落点；拖到末尾 SHALL 在字段列表末尾插入对应类型的空字段并进入字段名编辑态。

#### Scenario: 无落点虚线行

- **WHEN** 用户展开字段选择区
- **THEN** SHALL NOT 渲染 `.dpb-drop-slot` 行与「拖入此处添加字段」文案

#### Scenario: 末尾拖入仍新增字段

- **WHEN** 用户把「日期」项拖到字段区末尾释放
- **THEN** 字段列表末尾 SHALL 出现一个日期类型空字段并进入改名态

### Requirement: 字段类型提示唯一

同一字段类型控件 SHALL 只保留一层 `title` 提示：编辑态为「<类型名>（点击选择类型）」，只读态为「<类型名>」。外层容器 SHALL NOT 叠加第二层 `title`；全局提示层 SHALL NOT 对同一控件重复接管。

#### Scenario: 编辑态提示唯一

- **WHEN** 用户查看编辑态某字段行的类型图标
- **THEN** 只有可点击按钮带 `title`，外层 `.dpb-b-type` SHALL NOT 带 `title`

#### Scenario: 只读态提示唯一

- **WHEN** 用户查看只读态某字段行的类型图标
- **THEN** 提示 SHALL 为「<类型名>」，SHALL NOT 出现第二种文案

### Requirement: 数字与附件图标

数字字段的类型图标 SHALL 为语义直白的「123」字形（24×24 viewBox、描边 1.7、≤6 笔画）。文件和媒体字段的类型图标 SHALL 为回形针（`attachment`）概念，与普通文件图标可区分。两图标 SHALL 经 `src/ui/icons.ts` 注册表渲染。

#### Scenario: 数字图标可辨

- **WHEN** 用户查看数字字段的类型图标
- **THEN** 图标 SHALL 为「123」字形，与 `fieldSelect` / `fieldTags` 等并列可区分

#### Scenario: 附件图标可辨

- **WHEN** 用户查看文件和媒体字段的类型图标
- **THEN** 图标 SHALL 为回形针形，SHALL NOT 复用 `file` 图标

### Requirement: 标签字段自动键

通过字段选择区或拖入添加「标签」类型时，字段键 SHALL 自动使用 `tags`；`tags` 已被占用时 SHALL 顺延为 `tags-2`、`tags-3`…。添加后 SHALL 直接进入标签行，SHALL NOT 进入 `new-field` 改名态。

#### Scenario: 自动使用 tags

- **WHEN** 用户单击选择区的「标签」项
- **THEN** 新字段键 SHALL 为 `tags`，字段名为 `tags`，不进入改名态

#### Scenario: 占用顺延

- **WHEN** 文档已存在 `tags` 字段，用户再次添加「标签」类型
- **THEN** 新字段键 SHALL 为 `tags-2`

### Requirement: 标题不同步与保留文件名

系统 SHALL NOT 自动向 frontmatter 写入 `title` 键。`title` 值为空时，页签名 SHALL 保留当前文件名，SHALL NOT 显示「未命名」。标题与页签名的同步 SHALL 覆盖四条路径：面板提交 `title`、新增标题字段、重命名页签、外部 frontmatter 变化。

#### Scenario: 新建不含 title

- **WHEN** 用户新建文档
- **THEN** frontmatter SHALL 不含 `title` 键

#### Scenario: 空 title 保留文件名

- **WHEN** 文档存在 `title: ""` 且文件名为 `笔记.md`
- **THEN** 页签名 SHALL 显示 `笔记.md`，SHALL NOT 显示「未命名」

#### Scenario: 四条路径同步

- **WHEN** 用户分别在面板提交 `title`、新增标题字段、重命名页签、外部改动 frontmatter 的 `title`
- **THEN** 四种路径后页签名与 `title` 值 SHALL 一致（面板显示主名，页签名保留扩展名）

### Requirement: 托管日期文件元信息唯一来源

托管日期的 `created` SHALL 只取文件 birthtime，`updated` SHALL 只取文件 mtime。birthtime 不可用时面板 SHALL NOT 渲染 `created`，首次保存 SHALL NOT 写 `created`；SHALL NOT 用修改时间冒充创建时间，SHALL NOT 使用打开时间，SHALL NOT 引入 git。

#### Scenario: birthtime 缺失不显示 created

- **WHEN** 文件 birthtime 不可用且 frontmatter 缺 `created`
- **THEN** footer SHALL NOT 渲染「创建」日期

#### Scenario: birthtime 缺失首存不写 created

- **WHEN** 文件 birthtime 不可用，用户修改正文并保存
- **THEN** frontmatter SHALL 只补 `updated`，SHALL NOT 写 `created`

#### Scenario: updated 用 mtime

- **WHEN** frontmatter 缺 `updated` 且文件 mtime 可读
- **THEN** footer 的「修改」日期 SHALL 等于文件 mtime 的 `YYYY-MM-DD`

## MODIFIED Requirements

### Requirement: P-2 显示样式两态与显隐配置

显示样式 SHALL 固定为 **T 精排双列（B）** 单态；A 一行条模式暂不启用。设置页 SHALL NOT 渲染「显示样式」区块，属性区标题栏 SHALL NOT 提供 L/T 切换图标。`docPropertyVariant` 与 `displayStyle` 存储字段 SHALL 保留、旧值 SHALL NOT 被迁移或改写，但 SHALL NOT 再驱动生效形态。预览 / 编辑模式 SHALL 分别可设默认「展开 / 折叠 / 隐藏」；新建文档的默认显隐 SHALL 为全局设置。`⌘⇧Y` SHALL 一键切换面板显隐。

#### Scenario: 设置页无显示样式

- **WHEN** 用户打开设置页的「文档属性」区
- **THEN** SHALL NOT 渲染「显示样式」选项块

#### Scenario: 标题栏无 L/T 切换

- **WHEN** 用户查看属性区标题栏右侧按钮区
- **THEN** SHALL NOT 渲染 L/T 形态切换图标

#### Scenario: 面板固定 B

- **WHEN** 用户以任意旧配置（`docPropertyVariant: A` 或 `displayStyle: list`）启动应用
- **THEN** 属性面板 SHALL 以 B 精排双列渲染

#### Scenario: 样式切换

> 场景标题沿用旧名以保持条款可追溯；自本 change 起该入口已移除。

- **WHEN** 用户在设置中寻找「显示样式」切换项
- **THEN** SHALL NOT 渲染该切换项，面板始终以 B 精排双列渲染，字段内容与顺序不变

#### Scenario: AB 图标切换并持久化

> 场景标题沿用旧名以保持条款可追溯；自本 change 起该入口已移除。

- **WHEN** 用户在属性区标题栏寻找 L/T 切换图标
- **THEN** SHALL NOT 渲染切换图标；旧 `docPropertyVariant` 值仍保留但 SHALL NOT 驱动面板形态

#### Scenario: 窄窗自动胶囊

> 场景标题沿用旧名以保持条款可追溯；自本 change 起不再自动切换形态。

- **WHEN** 用户从未手动切换形态且窗口宽度小于 720px
- **THEN** 属性面板仍以 B 精排双列渲染，SHALL NOT 因窄窗自动切换为其他形态

#### Scenario: 手动切换优先于窄窗

> 场景标题沿用旧名以保持条款可追溯；自本 change 起手动切换入口已移除。

- **WHEN** 用户已有旧的手动形态偏好，随后窗口宽度变化（含跨过 720px）
- **THEN** 面板保持 B 精排双列，旧偏好 SHALL NOT 改变生效形态

#### Scenario: L/T 图标语义与存储兼容

> 场景标题沿用旧名以保持条款可追溯；自本 change 起 L/T 仅为历史存储语义。

- **WHEN** 用户查看属性区标题栏或设置区
- **THEN** SHALL NOT 出现 L/T 切换图标或「显示样式」选项；既有 `docPropertyVariant` 存储值 `A` / `B` 与 `displayStyle` `list` / `dual` SHALL NOT 被迁移或改写，但 SHALL NOT 再驱动生效形态

#### Scenario: 全局新建默认

- **WHEN** 用户把「新建默认显隐」设为隐藏后新建文档
- **THEN** 新文档的面板默认隐藏并显示恢复提示（⌘⇧Y 可恢复），此设置全局生效

### Requirement: P-3 字段类型系统与智能编辑

字段 SHALL 支持十二类用户可选类型：文本、数字、日期、日期时间、标签、单选、多选、开关、网址、文件和媒体、电话、电子邮件；并保留「列表（`[[` 文档链接）」作为兼容类型（合计 13 个可选项）。类型选择器 SHALL 为字段名前的无边框纯图标（全类型图标经 `src/ui/icons.ts` 注册表渲染，24×24、描边 1.7px），点击弹出图标+文字菜单直选；菜单 SHALL 列出十二类 + 列表共 13 项。值编辑器 SHALL 按类型智能渲染：文本框（超 40 字符自动切多行文本域）、数字框、日期选择、日期时间选择、标签胶囊、单选双通道、多选菜单、布尔开关、网址/电话/电子邮件文本框、文件选择器、`[[` 文档链接菜单。**单选 SHALL 支持直接键入并提交（Enter / 失焦）与 ▾ 选项菜单双通道**，SHALL NOT 出现菜单打不开；键入值写回字符串。**复选框类型 SHALL NOT 出现在注册表、选择区、类型菜单与模板类型下拉中**；旧 `checkbox` 覆盖、旧 `propTemplates` / `propAliasMap` 模板 / 别名配置读取时 SHALL 归一为 `boolean`，Rust 白名单仅为向后兼容加载保留 `checkbox`。多选与列表的值区输入框 SHALL 只在编辑态渲染，非编辑态 SHALL NOT 渲染常驻输入框；列表保留 `[[` 文档链接语义。**复选、列表、标签三类 chip 编辑器 SHALL 在点击值区进入编辑态后才渲染输入框；Enter 确认后 SHALL 提交该项并保留输入框聚焦、继续弹出已有项菜单，供连续录入；Esc / 失焦 / 点击外部 SHALL 退出编辑态并隐藏输入框**。**日期与日期时间字段在编辑态的值区 SHALL 渲染为可编辑文本控件**：点击值区 SHALL 打开自绘面板；值区 SHALL 接受直接键入与粘贴；控件 SHALL 与面板同处既有 `DatetimeEditor`，SHALL NOT 新建第二个选择器，SHALL NOT 使用原生 `date` / `time` 控件。**日期时间字段 SHALL 提供单一面板选择器**（一个 popover 内同时完成日期与时间选择）：面板 SHALL 含月历网格（选日期）与紧邻日历右侧的时分滚轮列（选时间）；提交时 SHALL 把日期与时间组合为 `YYYY-MM-DDTHH:mm`，SHALL NOT 使用分离的「日期控件 + 时间控件」双控件，SHALL NOT 使用文本步进框 + 上下箭头的旧式时分控件。日期字段保持仅日期（不扩时间）。**日期字段单击日历日格 SHALL 立即写回所选 `YYYY-MM-DD` 并关闭面板**（「今天」同路径），该次选择 SHALL 只写回一次，SHALL NOT 因随后的失焦或外部点击重复提交；**日期时间字段的日格与时分操作 SHALL 只改草稿、SHALL NOT 提前提交**。**双击值区 SHALL 打开面板并把焦点移到时分输入（日期时间）或日历日格（日期），SHALL NOT 触发保存**。面板 SHALL 键盘可达（Tab 在月历与时分控件间移动、Enter 提交、Esc 取消）；日期时间面板内操作 SHALL NOT 触发提前提交，SHALL 沿用既有值编辑器 onBlur 提交链路（面板关闭或失焦时提交）；日期字段的日格单击是显式例外。写回前 SHALL 按类型做 YAML 合法性校验（数字为数值字面量、布尔为 `true/false`、日期为 `YYYY-MM-DD`、日期时间为 `YYYY-MM-DDTHH:mm`），非法输入 SHALL 还原原值并提示；**日期与日期时间的空输入 SHALL 视为合法空值并写回空值**（SHALL NOT 补「今天」、SHALL NOT 渲染 `—`）；**日期输入 SHALL 接受 `YYYY-MM-DD` 与 `YYYY/MM/DD` 并归一化为 `YYYY-MM-DD`；日期时间输入 SHALL 接受 `T` 或空格分隔、可选秒、以及以 `/` 分隔的日期部分，并归一化为 `YYYY-MM-DDTHH:mm`（秒为 `00` 时省略，秒非 `00` 时保留 `:ss`）**；**Enter / 失焦 SHALL 保存，Esc SHALL 回退原值，一次提交 SHALL 只发生一次**。**空值字段的值节点 SHALL NOT 渲染占位横线（如 `—`）或任何假值文案**，空态只以空白表示。**布尔字段的值内 SHALL NOT 出现「开/关」文字**：显示态与编辑态值内仅保留状态图形（true `◉` / false `○`），状态文案 SHALL 移至 `title` 提示（`已开启` / `已关闭`），编辑态 SHALL 保留 `role="switch"` 与 `aria-checked`/`aria-label` 状态语义。**空值字段与纯字符串字段的类型 SHALL 默认为 `text`**（空串、以及非日期/日期时间的纯字符串都不再回落未知类型；`unknown` 只保留给无法推断的非字符串值）；列表类型字段遇到非数组值时 SHALL 按单元素序列化展示与写回，SHALL NOT 抛错或崩溃。**日期字段 SHALL 改用与日期时间相同的自绘面板**（仅日期、无时分，提交 `YYYY-MM-DD`），SHALL NOT 使用原生 `date` 控件。**日期时间字段的展示格式 SHALL 为 `YYYY-MM-DD HH:mm`**（秒非 `00` 时才附 `:ss`，SHALL NOT 显示毫秒或时区后缀，YAML 原值不改写）。**面板内按 Tab 键 SHALL 在面板控件间移动焦点，SHALL NOT 把 Tab 写入正文**。**值区占位符 SHALL 显示格式（日期 `YYYY-MM-DD`、日期时间 `YYYY-MM-DD HH:mm`），SHALL NOT 使用「选择日期」「选择日期时间」这类动词短语；空字段打开面板时 SHALL 以当前日期与当前时刻预置草稿（时分 SHALL NOT 固定为 00:00）；面板 footer SHALL 含「清除」按钮，点击 SHALL 写回空值并关闭面板**。**日期与日期时间面板底部 SHALL NOT 渲染提示文字**（无 `.dpb-dt-hint`）。**标签字段 SHALL 复用既有标签彩色胶囊与建议输入（P-5），值存储为字符串数组。开关字段 SHALL 沿用既有 ◉/○ 开关。网址、电话、电子邮件字段 SHALL 以文本控件录入并在写回前校验（网址为 http/https URL、电子邮件为邮箱格式、电话为宽松电话字符）；显示态 SHALL 提供可点击或可复制动作。文件和媒体字段 SHALL 以单击打开系统文件选择框的方式录入，值区 SHALL NOT 渲染「添加文件」按钮，值存储为字符串数组（相对库路径或 URL）；本 change SHALL NOT 自动复制附件或生成缩略图。列表字段 SHALL 保留 `[[文档链接` 语义，SHALL NOT 与文件和媒体合并。单选与多选的值胶囊 SHALL 按值名称稳定哈希着色（与标签同一 10 色板），同名同色；选项菜单行 SHALL 使用同一色索引。**

#### Scenario: 类型切换后编辑器随变

- **WHEN** 用户把某字段类型从文本切换为日期
- **THEN** 值编辑器变为日期选择器，切「源码」可核对该键写回为 YAML 日期字面量

#### Scenario: 日期时间为单一面板

- **WHEN** 用户在日期时间字段点击值区
- **THEN** SHALL 出现一个面板，同一面板内同时含月历网格与日历右侧的时分滚轮列；SHALL NOT 出现分离的日期控件与时间控件

#### Scenario: 面板组合提交

- **WHEN** 用户在面板内选定日期 2026-11-18 与时间 14:30 后提交
- **THEN** 该字段值 SHALL 等于 `2026-11-18T14:30`

#### Scenario: 面板键盘可达

- **WHEN** 面板打开后用户按 Tab 在月历与时分控件间移动，按 Enter 提交，按 Esc 取消
- **THEN** 焦点在月历与时分控件间移动；Enter 提交组合值；Esc 取消并回到原值

#### Scenario: 面板内操作不提前提交

- **WHEN** 用户在日期时间面板内点击月历日格或时分滚轮列（日期字段的日格单击是显式例外，见「日期日格单击即提交并关闭」）
- **THEN** 字段值 SHALL NOT 立即写回；面板关闭或失焦时 SHALL 提交

#### Scenario: 日期日格单击即提交并关闭

- **WHEN** 用户在日期字段面板单击日历日格 2026-11-18
- **THEN** 该字段 SHALL 立即写回 `2026-11-18` 并关闭面板，写回次数 SHALL 为 1（随后的失焦或外部点击 SHALL NOT 再次写回）

#### Scenario: 日期「今天」同路径

- **WHEN** 用户在日期字段面板点击「今天」
- **THEN** 该字段 SHALL 立即写回当天 `YYYY-MM-DD` 并关闭面板，写回次数 SHALL 为 1

#### Scenario: 日期字段直接键入

- **WHEN** 用户在日期字段值区键入 `2026/11/18` 并按 Enter
- **THEN** 该字段 SHALL 写回 `2026-11-18`，源码 YAML 中该键 SHALL 为 `2026-11-18`

#### Scenario: 日期时间直接键入

- **WHEN** 用户在日期时间字段值区键入 `2026-11-18 14:30`（或 `2026-11-18T14:30:00`）并按 Enter
- **THEN** 该字段 SHALL 写回 `2026-11-18T14:30`（秒为 `00` 时省略）

#### Scenario: 粘贴容错归一化

- **WHEN** 用户把 `2026/11/18 09:05` 粘贴进日期时间字段值区并提交
- **THEN** 该字段 SHALL 写回 `2026-11-18T09:05`；粘贴 `2026/11/18` 进日期字段 SHALL 写回 `2026-11-18`

#### Scenario: 双击值区定位输入

- **WHEN** 用户双击日期时间字段值区
- **THEN** 面板 SHALL 打开且焦点 SHALL 在小时输入；双击日期字段值区时焦点 SHALL 在日历日格；两次场景均 SHALL NOT 立即写回

#### Scenario: 清空即空值

- **WHEN** 用户清空日期或日期时间字段值区并提交
- **THEN** 该字段 SHALL 写回空值，SHALL NOT 自动填入今天，SHALL NOT 渲染 `—`；YAML 中该键 SHALL 为空字符串值

#### Scenario: 非法输入回退并提示

- **WHEN** 用户在日期或日期时间字段值区键入无法归一化的文本并提交
- **THEN** 该字段 SHALL 保留原值、SHALL NOT 写回，并 SHALL 显示格式错误提示；面板 SHALL 关闭

#### Scenario: 空值不显示占位符

- **WHEN** 一个文本字段值为空
- **THEN** 其值节点 SHALL 为空，SHALL NOT 出现 `—` 或占位横线

#### Scenario: 布尔值图形与提示分离

- **WHEN** 编辑态查看布尔字段（`flag: true`）
- **THEN** 值节点文本仅含状态图形 `◉`（不含「开」字），`title` 为「已开启」；切换为 false 后图形变 `○`、`title` 为「已关闭」，`aria-checked` 同步

#### Scenario: 列表字段 [[ 文档链接

- **WHEN** 用户在列表字段值区输入 `[[` 并从菜单选出文档
- **THEN** 该文档以 `[[文档名]]` 链接样式加入值列表，可移除；菜单行只显示文档名（不带 `[[` 前缀）

#### Scenario: 数字千分位

- **WHEN** 数字字段值为 1234567
- **THEN** 面板显示 `1,234,567`，而编辑器内与 YAML 源码保持原值 `1234567`

#### Scenario: 日期字段自绘面板

- **WHEN** 用户点击日期字段的值区
- **THEN** SHALL 出现与日期时间共用的自绘面板（仅日期、无时分），提交值 SHALL 为 `YYYY-MM-DD`；SHALL NOT 出现原生 `date` 控件

#### Scenario: 面板 Tab 不写入正文

- **WHEN** 光标在日期时间面板的时/分输入框内按 Tab
- **THEN** 焦点 SHALL 在面板控件间移动，正文 SHALL NOT 被写入缩进，文档首字符 SHALL 仍为 `-`

#### Scenario: 空值默认文本

- **WHEN** frontmatter 某键值为空且未命中别称
- **THEN** 该字段类型 SHALL 为 `text`，SHALL NOT 显示未知类型

#### Scenario: 纯字符串默认文本

- **WHEN** frontmatter 含 `priority: 高`（未命中别称、非日期字面量）
- **THEN** 该字段类型 SHALL 为 `text`，显示文本图标，SHALL NOT 显示「?」未知图标

#### Scenario: 非数组值按单元素列表

- **WHEN** frontmatter 含 `tags: "#"`
- **THEN** 该字段 SHALL 按单元素列表展示，抛错次数 SHALL 为 0

#### Scenario: 下拉选项菜单

- **WHEN** 用户点击下拉字段的值区
- **THEN** SHALL 列出现有选项（来源 = 已打开页签中同键出现过的值），当前值高亮，底部输入行可新增选项；SHALL NOT 回落为自由文本框或复用 `[[` 文档链接编辑器

#### Scenario: chip 按需输入接续

- **WHEN** 用户在复选 / 列表 / 标签值区点击进入编辑态并 Enter 确认一项
- **THEN** 该项 SHALL 提交，输入框 SHALL 保留聚焦并继续弹出已有项菜单供连续录入；Esc / 失焦 / 点击外部 SHALL 退出编辑态并隐藏输入框；非编辑态 SHALL NOT 渲染常驻输入框


#### Scenario: 日期面板底部提示悬停显现

> 场景标题沿用旧名以保持条款可追溯；自本 change 起提示已移除。

- **WHEN** 用户打开日期或日期时间选择器
- **THEN** 底部提示 SHALL NOT 渲染；footer 只保留操作按钮，Esc / Enter / 点击外部保存行为不变

### Requirement: P-10 A/B 视觉锚点

面板视觉 SHALL 遵守设计系统：面板 SHALL 为**圆角卡片**内联在正文顶端，其宽度 SHALL 对齐正文测量宽度（`--type-measure` 口径），并随窗口宽度收缩；极端窄宽下字段 SHALL 换行而非横向溢出。卡片结构 SHALL 为：标题行（标题 + 标签胶囊 + 「+标签」）、操作行（添加字段 / 模板 / 全选）、字段胶囊区、锁定字段区。**面板固定为 B 精排双列；A 一行条暂不启用**（A 渲染代码保留但无入口）。字段行采用 P-4 的单行胶囊结构（类型图标 | 字段名 | 值 | 叉号）。**右侧按钮顺序**：SHALL 为「添加字段 → 模板 → 全选」；折叠控件 SHALL NOT 位于右侧工具条，添加字段按钮索引 SHALL 为 0；**形态切换按钮 SHALL NOT 渲染**。**footer**：SHALL NOT 渲染「N 个字段」计数，仅保留右对齐的托管日期；托管日期 SHALL 在 footer 内容盒内垂直居中（盒中心差 ≤1px）。**B 精排双列标签列 SHALL 固定为 8 个汉字宽（取 `--dpb-label-width`），名称左对齐、值列左对齐且各行左缘统一；任一名称超过 8 字时 SHALL 显示全名（SHALL NOT 省略），该列按面板内最长实际名称统一加宽，所有值列随之后移**；列间 SHALL NOT 渲染竖向分隔线。**字段名与值字号 SHALL 随正文字号**（⌘+/- 同步变化），**字段值字重 SHALL 为常规（非粗体）**，**面板标题字号 SHALL 固定、不跟随正文字号**。字段值两行截断（超两行隐藏）；**值被截断时 SHALL 以 `title` 属性暴露完整文本**；B 预览态每行渲染静态类型图标并保持列位对齐；底部统计（「N 个字段」）SHALL NOT 渲染。**footer 垂直内距 SHALL 取 design-system §3 间距刻度**；**footer 行高 SHALL 收至 `--dpb-footer-height`**。

#### Scenario: 面板宽度跟随正文

- **WHEN** 用户在 1280 / 900 / 640 / 300 四档视口查看面板
- **THEN** 卡片宽度 SHALL 等于 `--type-measure`（容差 ≤2px），且页面横向溢出宽度 SHALL 为 0

#### Scenario: 窄宽换行不溢出

- **WHEN** 窗口宽度收缩到 300px
- **THEN** 面板内字段 SHALL 换行排列，SHALL NOT 出现横向滚动或裁切

#### Scenario: 按钮顺序

- **WHEN** 用户查看标题右侧按钮区
- **THEN** 按钮顺序 SHALL 为「添加字段 → 模板 → 全选」，添加字段按钮索引 SHALL 为 0；SHALL NOT 渲染形态切换按钮

#### Scenario: footer 顺序

- **WHEN** 用户查看面板底部 footer
- **THEN** footer SHALL 只显示右对齐的托管日期，SHALL NOT 渲染「N 个字段」计数

#### Scenario: 字号跟随正文

- **WHEN** 用户按 ⌘+ / ⌘- 调整正文字号
- **THEN** 字段名与值的计算字号 SHALL 随正文字号同步变化，面板标题字号 SHALL 保持固定

#### Scenario: B 预览态列位

- **WHEN** 用户在预览态查看 B 样式面板
- **THEN** 每行仍为胶囊结构（手柄/删除为占位），类型图标为静态不可点击，值列左缘对齐

#### Scenario: 截断值 title 全文

- **WHEN** 某字段值被两行截断或胶囊宽度截断
- **THEN** 该值节点的 `title` SHALL 等于完整显示文本

#### Scenario: B 标签列随内容自适应

- **WHEN** 文档含长字段名与短字段名
- **THEN** B 行标签列宽随内容变化（不再固定 92px），长名在 cap 内完整显示、值列让位；行内无竖向分隔线

#### Scenario: B 标签列 8 字宽与超长加宽

- **WHEN** 文档字段名均不超过 8 个汉字
- **THEN** B 标签列 SHALL 固定为 8 个汉字宽（取 `--dpb-label-width`），名称左对齐、值列左对齐且各行左缘统一

- **WHEN** 某字段名超过 8 个汉字
- **THEN** 该列 SHALL 显示全名（SHALL NOT 省略），并按面板内最长实际名称统一加宽，所有值列随之后移

#### Scenario: 值字重常规

- **WHEN** 用户查看字段值
- **THEN** 值的计算字重为常规（非粗体），字号与字段名一致并随正文字号同步

#### Scenario: 预览计数胶囊


#### Scenario: 按钮顺序两态一致

> 场景标题沿用旧名以保持条款可追溯；A 模式入口已停用，以下按唯一 B 形态验收。

- **WHEN** 用户查看属性面板操作条
- **THEN** 按钮顺序 SHALL 保持既有语义，不因 A 模式停用而改变

#### Scenario: 新建字段按钮位次

> 场景标题沿用旧名以保持条款可追溯。

- **WHEN** 用户查看操作条的新建字段入口
- **THEN** 入口位次 SHALL 保持既有语义

#### Scenario: footer 顺序两态一致

> 场景标题沿用旧名以保持条款可追溯；A 模式入口已停用，以下按唯一 B 形态验收。

- **WHEN** 用户查看面板 footer
- **THEN** footer 操作顺序 SHALL 保持既有语义

#### Scenario: 形态切换图标语义

> 场景标题沿用旧名以保持条款可追溯；形态切换入口已移除。

- **WHEN** 用户查看标题栏右侧按钮区
- **THEN** SHALL NOT 渲染 L/T 形态切换图标

- **WHEN** 用户在预览态查看 footer
- **THEN** 字段计数 SHALL NOT 渲染；托管日期仍右对齐并在 footer 内垂直居中

#### Scenario: footer 日期垂直居中

- **WHEN** 用户查看含 `created` / `updated` 的文档 footer
- **THEN** 托管日期 SHALL 在 footer 内容盒内垂直居中（与 footer 上下内缘的中心差 ≤1px），且 SHALL NOT 渲染「N 个字段」计数

### Requirement: 添加字段控件区

编辑态点「添加字段」SHALL 在属性卡片内、字段行之上展开**字段选择区**（与选中操作条同一横向带），SHALL NOT 使用锚定浮层菜单或面板左侧停靠。选择区 SHALL 为十二类 + 列表共 13 项，按「基础 / 选择 / 链接与联系 / 媒体」分组，每项复用类型注册表的图标与文案；窄窗 SHALL 换行排列，SHALL NOT 横向溢出。用户单击某项 SHALL 在字段末尾插入对应类型的空字段并进入字段名编辑态，选择区 SHALL 保持展开以支持连续添加；用户把某项拖入字段区的落点后，SHALL 在该位置插入对应类型的空字段并进入字段名编辑态，拖拽落点 SHALL 复用现有行排序的落点计算，拖拽开始 SHALL 收起选择区。**添加「标签」类型时字段键 SHALL 自动为 `tags`（占用则 `tags-2`…），SHALL NOT 进入 `new-field` 改名态。** 插入 SHALL 是一次可撤销的单一事务写回。选择区 SHALL 通过自身关闭按钮、Esc、或再次点击「添加字段」关闭；点击选择区外部 SHALL NOT 关闭；关闭与展开 SHALL NOT 修改文档内容。选择区在预览态 SHALL NOT 渲染。**字段选择区 SHALL NOT 渲染「拖入此处添加字段」虚线行**；行间与字段区末尾落点 SHALL 保留。**页签右键菜单 SHALL 提供「添加字段」命令**，点击后打开该页签文档的选择区并滚入视野、关闭菜单；分屏下 SHALL 只打开被右键页签对应文档的面板。

#### Scenario: 控件区展开

- **WHEN** 用户点击「添加字段」
- **THEN** 选择区 SHALL 出现在属性卡片内、字段行之上，含 13 项、分组排列、每项带类型图标与文案；SHALL NOT 出现锚定浮层

#### Scenario: 单击添加与连续添加

- **WHEN** 用户单击「日期」项
- **THEN** 字段末尾 SHALL 出现一个日期类型空字段并进入改名；选择区 SHALL 保持展开，可继续添加

#### Scenario: 拖入生成对应类型字段

- **WHEN** 用户把「日期」项拖到两个字段行之间释放
- **THEN** 落点处 SHALL 出现一个日期类型的空字段，类型图标为日历，字段名进入编辑态；选择区 SHALL 收起

#### Scenario: 插入可一次撤销

- **WHEN** 用户添加一个新字段后按 Ctrl+Z
- **THEN** 该字段 SHALL 消失，文档 frontmatter 恢复到插入前状态

#### Scenario: 关闭控件区不改文档

- **WHEN** 用户点击选择区关闭按钮、按 Esc、或再次点击「添加字段」
- **THEN** 选择区 SHALL 收起，文档内容 SHALL 保持不变；点击选择区外部 SHALL NOT 收起

#### Scenario: 预览态不渲染选择区

- **WHEN** 用户在预览态查看文档
- **THEN** 选择区 SHALL NOT 渲染

#### Scenario: 页签右键打开调色板

- **WHEN** 用户右键某页签并点击「添加字段」
- **THEN** 该页签文档的选择区 SHALL 打开并滚入视野、菜单 SHALL 关闭；Esc 或关闭按钮 SHALL 收起选择区

### Requirement: 托管日期只读展示

托管日期（`created` / `updated`）SHALL 经 `isManagedDateKey` 从可编辑字段列表排除，SHALL NOT 作为字段行渲染。两日期 SHALL 以**只读形式**展示，带锁图标、SHALL NOT 出现输入框、SHALL NOT 可点击编辑。**新增值区输入能力 SHALL NOT 作用于托管日期**：`created` / `updated` SHALL NOT 渲染文本输入、SHALL NOT 接受键入或粘贴、双击 SHALL NOT 打开日期面板。**footer SHALL NOT 渲染「N 个字段」计数，只显示右对齐、垂直居中的托管日期**（日期存在才追加）。**锁图标尺寸 SHALL 小于其他面板图标一档**。日期 SHALL 使用更浅一档颜色。日期值 SHALL 优先取自 frontmatter。**frontmatter 缺失对应键时，面板 SHALL 以文件元信息回退展示**：`created` 取文件 birthtime，`updated` 取文件 mtime；**birthtime 不可用时 SHALL NOT 渲染 `created`，SHALL NOT 用修改时间冒充创建时间，SHALL NOT 使用打开时间，SHALL NOT 引入 git**；回退值 SHALL 只读、带同一锁图标，SHALL NOT 在打开文档时写回文件。**用户首次保存该文档时，缺失的键 SHALL 与正文写入同一可撤销事务**：`created` 只在 birthtime 可得时写入，`updated` 取保存时刻；已存在的键 SHALL NOT 被覆盖。footer 悬停或聚焦时 SHALL 恢复可读对比。

#### Scenario: footer 右侧只读日期

- **WHEN** 用户查看含 `created` / `updated` 的文档
- **THEN** footer SHALL 显示右对齐、垂直居中的两日期，带锁图标，无可编辑输入框，且 SHALL NOT 渲染「N 个字段」计数

#### Scenario: 托管日期排除出字段行

- **WHEN** 文档含 `created` / `updated`
- **THEN** 两日期 SHALL NOT 作为字段行渲染

#### Scenario: 缺失日期不渲染空壳

- **WHEN** 文档 frontmatter 缺失 `created` / `updated`，用户打开该文档
- **THEN** footer SHALL 以文件 birthtime 与 mtime 只读展示可得日期，带锁图标；SHALL NOT 在打开时写回文件

#### Scenario: birthtime 缺失不显示 created

- **WHEN** 文件 birthtime 不可用且 frontmatter 缺 `created`
- **THEN** footer SHALL NOT 渲染「创建」日期

#### Scenario: 首次保存写回缺失日期

- **WHEN** 文档缺失 `created` / `updated`，用户修改正文并保存
- **THEN** 可得的键 SHALL 与正文在同一可撤销事务中写入：`created` 为 birthtime（不可得则不写），`updated` 为保存时刻；已存在的键 SHALL NOT 被覆盖

#### Scenario: 锁图标更小且计数弱化

- **WHEN** 用户查看 footer 的锁图标
- **THEN** 锁图标渲染尺寸 SHALL 小于其他面板图标一档

#### Scenario: 托管日期无输入与双击入口

- **WHEN** 用户在编辑态对 footer 的 `created` / `updated` 键入、粘贴或双击
- **THEN** SHALL NOT 出现文本输入框或日期面板，日期值 SHALL 保持不变

#### Scenario: A 模式 footer 左侧只读日期

> 场景标题沿用旧名以保持条款可追溯；A 模式入口已停用，统一按 B 形态验收。

- **WHEN** 用户以旧 A 配置启动应用
- **THEN** A 模式入口 SHALL NOT 渲染，托管日期在 B 形态 footer 右侧只读展示

#### Scenario: B 模式备注行右侧只读日期

> 场景标题沿用旧名以保持条款可追溯。

- **WHEN** 文档含 created / updated
- **THEN** 托管日期 SHALL 在 B 形态 footer 右侧只读展示，不进入字段行

#### Scenario: footer 两态一致且计数恒显示

> 场景标题沿用旧名以保持条款可追溯；A 模式入口已停用。

- **WHEN** 用户查看面板 footer
- **THEN** 托管日期 SHALL 只读展示，字段计数保持既有显隐规则

### Requirement: AB 形态切换入口与窄窗自适应

属性区 SHALL NOT 提供 AB 形态切换图标；面板固定为 B 精排双列。窄窗自适应条款 SHALL 废止（不再有形态切换）。`docPropertyVariant` 与 `displayStyle` 存储字段 SHALL 保留、旧值 SHALL NOT 迁移。

#### Scenario: 无切换入口

- **WHEN** 用户查看属性区标题栏右侧按钮区
- **THEN** SHALL NOT 渲染 AB / L/T 形态切换图标

#### Scenario: 固定 B

- **WHEN** 用户以任意旧配置启动应用
- **THEN** 面板 SHALL 以 B 形态渲染

#### Scenario: AB 图标位于标题栏右侧

> 场景标题沿用旧名以保持条款可追溯；本 change 已移除该入口。

- **WHEN** 用户查看属性区标题栏右侧按钮区
- **THEN** SHALL NOT 渲染 AB / L/T 形态切换图标

#### Scenario: 点击 AB 图标切换并持久化

> 场景标题沿用旧名以保持条款可追溯；本 change 已移除该入口。

- **WHEN** 用户寻找形态切换入口
- **THEN** 面板 SHALL 固定为 B；旧 `docPropertyVariant` 值保留但不驱动形态

#### Scenario: 窄窗自动胶囊且手动优先

> 场景标题沿用旧名以保持条款可追溯；本 change 已停用自动切换。

- **WHEN** 窗口宽度小于 720px 或存在旧手动偏好
- **THEN** 面板 SHALL 仍固定为 B 精排双列，不再自动切换形态

### Requirement: 值区整列可点（B 模式）

B 精排双列模式下，标签、列表、多选（以及采用 chip 值区的字段）的值编辑器 SHALL 填满值列（`1fr` 轨道）的整块可点区域；点击值列内任意空白 SHALL 进入录入态，SHALL NOT 仅限胶囊本体或输入框附近的小区域。**列表、电话、电子邮件、网址的输入框宽度 SHALL 等于值列宽**。非编辑态的整列点击热区 SHALL 保持行高，SHALL NOT 改变行高或列宽。预览态 SHALL NOT 进入编辑。

#### Scenario: B 模式空白点击进入录入

- **WHEN** 用户在 B 模式的标签 / 列表 / 多选值列内、胶囊之外的空白处点击
- **THEN** SHALL 进入该值的录入态并渲染输入框

#### Scenario: 热区不改变行高

- **WHEN** 值区点击热区扩展后测量字段行
- **THEN** 行高与列宽 SHALL 与扩展前一致（中心差 ≤1px）

#### Scenario: 四类输入满格

- **WHEN** 用户编辑列表 / 电话 / 电子邮件 / 网址字段
- **THEN** 输入框计算宽度 SHALL 等于值列宽（容差 ≤1px）

#### Scenario: 预览态不响应

- **WHEN** 用户在预览态点击值列空白
- **THEN** SHALL NOT 进入录入态

#### Scenario: A 模式胶囊内空白可点

> 场景标题沿用旧名以保持条款可追溯；A 模式入口已停用。

- **WHEN** 用户以旧 A 配置启动应用
- **THEN** A 模式入口 SHALL NOT 渲染，B 模式值区空白仍可点击进入录入

### Requirement: 日期时间面板 v2

日期与日期时间面板 SHALL 满足：① 时分滚轮容器 SHALL 为竖胶囊形（全圆角），可见行数 SHALL 不少于 7 行；② 时分滚轮与方向键 SHALL 支持循环（23→00、00→23；59→00、00→59），**滚动过程中 SHALL NOT 出现空白带**；③ 顶部左右切换控件 SHALL 与月历首/末日期列对齐；④ 面板内任意控件被点击后，按 Esc SHALL 取消并关闭面板；⑤ **面板底部 SHALL NOT 渲染提示文字**（无 `.dpb-dt-hint`）；⑥ 日期输入框 SHALL 至少 12ch 宽、日期时间输入框至少 18ch 宽，且宽度 SHALL 计入内边距与边框，SHALL NOT 裁切数字；⑦ **面板宽度 SHALL 为内容宽**（去掉固定 300px）；⑧ **footer「清除」与「今天」SHALL 分别与月历首列左缘、末列右缘对齐**；⑨ **日历列与时分滚轮列的间距 SHALL 减半**；⑩ **滚轮高度 SHALL 下延到与 footer 按钮底对齐**。

#### Scenario: 滚轮可见行数

- **WHEN** 用户打开日期时间面板
- **THEN** 小时与分钟滚轮 SHALL 各自至少同时可见 7 行，容器为竖胶囊形

#### Scenario: 时分循环无空白

- **WHEN** 用户在 23 时继续向下滚动、或在 00 时继续向上滚动（分钟同理）
- **THEN** 值 SHALL 回绕到 00 / 23（分钟回绕到 00 / 59），滚动过程中 SHALL NOT 出现空白停留

#### Scenario: 顶部箭头对齐日历列

- **WHEN** 用户查看面板顶部
- **THEN** 左 ‹ 与月历首个日期列左缘对齐、右 › 与末个日期列右缘对齐（容差 ≤2px）

#### Scenario: 点击面板后 Esc 关闭

- **WHEN** 用户点击面板内的日历日格 / 滚轮 / 今天 / 清除，随后按 Esc
- **THEN** 面板 SHALL 关闭并取消本次编辑；SHALL NOT 需要先点回输入框

#### Scenario: 无底部提示

- **WHEN** 用户打开日期或日期时间面板
- **THEN** SHALL NOT 渲染底部提示文字

#### Scenario: 输入框不裁切

- **WHEN** 日期时间值区显示 `2026-12-26T18:30`
- **THEN** 输入框 SHALL 完整显示全部字符（含末尾分钟），SHALL NOT 出现裁切或重叠

#### Scenario: footer 按钮对齐首未列

- **WHEN** 用户查看面板 footer
- **THEN** 「清除」左缘 SHALL 与月历首列左缘对齐，「今天」右缘 SHALL 与月历末列右缘对齐（容差 ≤2px）

#### Scenario: 面板内容宽

- **WHEN** 用户打开日期面板
- **THEN** 面板宽度 SHALL 由内容决定：日期面板 = 月历列宽 + 左右内距；日期时间面板 = 月历列宽 + 减半间距 + 时分列宽 + 左右内距；SHALL NOT 为固定 300px

#### Scenario: 日历与滚轮间距减半

- **WHEN** 用户测量日历列与时分滚轮列的间距
- **THEN** 间距 SHALL 为原 `--dpb-cal-gap` 的一半

#### Scenario: 滚轮底与 footer 底齐

- **WHEN** 用户测量滚轮容器底缘与 footer 按钮底缘
- **THEN** 两者底缘差 SHALL ≤1px

#### Scenario: 时分循环

> 场景标题沿用旧名以保持条款可追溯；v3 继续保证连续循环。

- **WHEN** 用户从 59 继续滚动到 00，或从 00 反向滚动到 59
- **THEN** 时分滚轮 SHALL 连续衔接，不出现空白停留

#### Scenario: 提示仅短语触发

> 场景标题沿用旧名以保持条款可追溯；v3 已移除底部提示。

- **WHEN** 用户打开日期或日期时间选择器
- **THEN** SHALL NOT 渲染底部提示文字

### Requirement: 选项值稳定哈希配色

单选与多选的值胶囊 SHALL 按值名称稳定哈希着色，复用标签的 10 色板与 `tagColor` 算法：同名同色，增删其他选项 SHALL NOT 改变既有颜色；选项菜单行 SHALL 使用与值胶囊相同的色索引。**预览态多选 SHALL 渲染同款只读彩色胶囊。** SHALL NOT 提供手工改色。

#### Scenario: 稳定哈希配色

- **WHEN** 用户删除单选或多选列表中间的一个选项
- **THEN** 其余选项颜色 SHALL 全部不变

#### Scenario: 菜单与值同色

- **WHEN** 用户打开某个选项菜单并查看已有选项行
- **THEN** 每行色索引 SHALL 与该值胶囊一致

#### Scenario: 无手工改色

- **WHEN** 用户查看单选 / 多选的值胶囊或选项菜单
- **THEN** SHALL NOT 出现手工改色入口

#### Scenario: 预览态多选胶囊同色

- **WHEN** 用户在预览态查看多选值
- **THEN** 胶囊色索引 SHALL 与编辑态一致
