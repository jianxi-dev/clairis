# doc-property-panel Specification

## Purpose
TBD - created by archiving change doc-property-and-search-panel. Update Purpose after archive.
## Requirements
### Requirement: P-1 面板落位与三模式

含 frontmatter 的文档中，文档属性块 SHALL 作为**正文流首块**渲染：位于正文标题之前、随文档内容滚动，SHALL NOT 固定在滚动容器之外。编辑态 SHALL 以「替换 frontmatter 源码块的块级 widget」承载（高度须计入编辑器坐标映射）；编辑态无 frontmatter 的文档 MAY 维持内容区上方的固定宿主（添加首个字段后转为嵌入形态）；预览态无 frontmatter 的文档 SHALL 把属性块作为预览内容流首块渲染，SHALL NOT 使用流式容器之外的固定宿主；**含 frontmatter 的文档在编辑态 SHALL NOT 使用固定宿主**（展开与折叠均嵌入正文流）。预览态（含或不含 frontmatter）SHALL 渲染在预览内容流顶部、作为预览内容流首块；源码模式 SHALL NOT 渲染。预览态面板 SHALL 只读（禁用字段值编辑、改名、类型菜单、增删字段等编辑交互），但 SHALL 允许折叠 / 展开切换（折叠只改展示，SHALL NOT 修改文档内容）；编辑态与预览态默认展开、可折叠；预览态折叠控件 SHALL 常显、可点击；面板显隐切换 SHALL NOT 修改文档内容（隐藏 ≠ 删除）。三模式切换 SHALL 使用 CSS display 切换，SHALL NOT 重建面板状态（不 remount）。属性块宽度 SHALL 对齐正文测量宽（`--type-measure`），且与正文段落同列轴心；属性块下方 SHALL 与正文首块保持约一个正文行高的间距（编辑嵌入态与预览态一致），SHALL NOT 与标题紧贴；**该间距 SHALL 由属性块自身的布局间距（margin）提供，SHALL NOT 依赖正文空行**（空行可被编辑删除而失效）。**面板可见且处于编辑态时，正文 SHALL 隐藏 frontmatter 源码块**：面板展开态与折叠态均 SHALL 由「替换 frontmatter 源码块的块级 widget」承载——展开态为完整属性卡片，折叠态为同一位置呈现的**折叠标题行**（倒三角 + 标题；字段区隐藏，随正文流滚动），SHALL NOT 在正文另行渲染「文档属性 · N 个字段」摘要标签（SHALL NOT 以按钮或虚线标签形式出现）；`⌘⇧Y` 隐藏面板后 SHALL NOT 在正文渲染 frontmatter 源码块，SHALL NOT 渲染「已隐藏，按 ⌘⇧Y 恢复」提示条——隐藏态 = 属性区与源码均不渲染，YAML 仅源码模式可见；恢复入口 SHALL 为页签信息窗字段显隐切换（见 P-11）。隐藏装饰 SHALL NOT 吞掉光标或选区，SHALL NOT 影响 undo 栈；源码态（YAML 必须完整可编辑）SHALL NOT 启用隐藏。

#### Scenario: 预览态只读

- **WHEN** 用户在预览态查看含 frontmatter 的文档
- **THEN** 属性面板完整展示字段与标签，所有编辑入口（值编辑、改名、类型菜单、行操作、增删字段）SHALL 不可用

#### Scenario: 源码态不渲染且数据不丢

- **WHEN** 用户切换到源码模式
- **THEN** 面板不渲染，frontmatter 以原始 YAML 文本呈现，切回编辑/预览后面板数据与选中状态恢复一致

#### Scenario: 面板可见时编辑态隐藏前言块

- **WHEN** 编辑态面板展开，文档含 frontmatter
- **THEN** 正文顶部不再出现 `--- ... ---` 源码块（被 decoration 隐藏）；光标移入正文首段后落位正确，Ctrl+Z 撤销前面板编辑不串位

#### Scenario: 折叠态摘要与隐藏态恢复

> 场景标题沿用旧名以保持条款可追溯；自本 change 起折叠态改为正文流内折叠标题行，正文不再渲染摘要标签。

- **WHEN** 用户折叠面板
- **THEN** 正文流内（原 frontmatter 位置）呈现折叠标题行（倒三角 + 标题），字段区 SHALL NOT 渲染任何字段行；SHALL NOT 出现「文档属性 · N 个字段」虚线标签或按钮；展开倒三角回到完整卡片

- **WHEN** 用户按 `⌘⇧Y` 隐藏面板
- **THEN** 正文 SHALL NOT 渲染 frontmatter 源码块，SHALL NOT 渲染「已隐藏，按 ⌘⇧Y 恢复」提示条；任何形式的属性块 SHALL NOT 渲染，恢复入口 SHALL 为页签信息窗字段显隐切换

#### Scenario: 嵌入正文流首块

- **WHEN** 编辑态或预览态打开含 frontmatter 的文档
- **THEN** 属性块位于正文标题之前、作为内容第一个块呈现；源码态不出现该块

#### Scenario: 块随文档滚动

- **WHEN** 用户向下滚动正文
- **THEN** 属性块随内容一起移出视口，SHALL NOT 悬浮固定在内容区上方

#### Scenario: 块宽度对齐正文测量宽

- **WHEN** 属性块以 A 一行条或 B 精排双列任一形态呈现
- **THEN** 块宽度与正文段落测量宽一致（取 `--type-measure`），窄窗下不横向溢出

#### Scenario: 折叠条嵌入正文流

- **WHEN** 编辑态面板折叠，文档含 frontmatter
- **THEN** 折叠标题行位于正文流首块位置并随正文滚动，SHALL NOT 悬浮固定在滚动容器之外

#### Scenario: 属性块与标题间距

- **WHEN** 编辑态（展开卡片或折叠标题行）或预览态属性块下方紧跟正文标题
- **THEN** 两者之间 SHALL 保持约一个正文行高的间距，且该间距来自属性块的布局间距——删除正文中的任何空行 SHALL NOT 使间距消失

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

字段 SHALL 支持十二类用户可选类型：文本、数字、日期、日期时间、标签、单选、多选、开关、网址、文件和媒体、电话、电子邮件；并保留「列表（`[[` 文档链接）」作为兼容类型（合计 13 个可选项）。类型选择器 SHALL 为字段名前的无边框纯图标（全类型图标经 `src/ui/icons.ts` 注册表渲染，24×24、描边 1.7px），点击弹出图标+文字菜单直选；**新增字段选择区与修改字段类型菜单 SHALL 均列出「单选」**，且「单选」项 SHALL 排在「开关」之前；菜单项数 SHALL 为 13（十二类 + 列表）；既有单选字段 SHALL 继续按单选语义显示与编辑。值编辑器 SHALL 按类型智能渲染：文本框（超 40 字符自动切多行文本域）、数字框、日期选择、日期时间选择、标签胶囊、单选双通道、多选菜单、布尔开关、网址/电话/电子邮件文本框、文件选择器、`[[` 文档链接菜单。**单选 SHALL 支持直接键入并提交（Enter / 失焦）与 ▾ 选项菜单双通道**，SHALL NOT 出现菜单打不开；键入值写回字符串。**复选框类型 SHALL NOT 出现在注册表、选择区、类型菜单与模板类型下拉中**；旧 `checkbox` 覆盖、旧 `propTemplates` / `propAliasMap` 模板 / 别名配置读取时 SHALL 归一为 `boolean`，Rust 白名单仅为向后兼容加载保留 `checkbox`。多选与列表的值区输入框 SHALL 只在编辑态渲染，非编辑态 SHALL NOT 渲染常驻输入框；列表保留 `[[` 文档链接语义。**复选、列表、标签三类 chip 编辑器 SHALL 在点击值区进入编辑态后才渲染输入框；Enter 确认后 SHALL 提交该项并保留输入框聚焦、继续弹出已有项菜单，供连续录入；Esc / 失焦 / 点击外部 SHALL 退出编辑态并隐藏输入框**。**日期与日期时间字段在编辑态的值区 SHALL 渲染为可编辑文本控件**：点击值区 SHALL 打开自绘面板；值区 SHALL 接受直接键入与粘贴；控件 SHALL 与面板同处既有 `DatetimeEditor`，SHALL NOT 新建第二个选择器，SHALL NOT 使用原生 `date` / `time` 控件。**日期时间字段 SHALL 提供单一面板选择器**（一个 popover 内同时完成日期与时间选择）：面板 SHALL 含月历网格（选日期）与紧邻日历右侧的时分滚轮列（选时间）；提交时 SHALL 把日期与时间组合为 `YYYY-MM-DDTHH:mm`，SHALL NOT 使用分离的「日期控件 + 时间控件」双控件，SHALL NOT 使用文本步进框 + 上下箭头的旧式时分控件。日期字段保持仅日期（不扩时间）。**日期字段单击日历日格 SHALL 立即写回所选 `YYYY-MM-DD` 并关闭面板**（「今天」同路径），该次选择 SHALL 只写回一次，SHALL NOT 因随后的失焦或外部点击重复提交；**日期时间字段的日格与时分操作 SHALL 只改草稿、SHALL NOT 提前提交**。**双击值区 SHALL 打开面板并把焦点移到时分输入（日期时间）或日历日格（日期），SHALL NOT 触发保存**。面板 SHALL 键盘可达（Tab 在月历与时分控件间移动、Enter 提交、Esc 取消）；日期时间面板内操作 SHALL NOT 触发提前提交，SHALL 沿用既有值编辑器 onBlur 提交链路（面板关闭或失焦时提交）；日期字段的日格单击是显式例外。写回前 SHALL 按类型做 YAML 合法性校验（数字为数值字面量、布尔为 `true/false`、日期为 `YYYY-MM-DD`、日期时间为 `YYYY-MM-DDTHH:mm`），非法输入 SHALL 还原原值并提示；**日期与日期时间的空输入 SHALL 视为合法空值并写回空值**（SHALL NOT 补「今天」、SHALL NOT 渲染 `—`）；**日期输入 SHALL 接受 `YYYY-MM-DD` 与 `YYYY/MM/DD` 并归一化为 `YYYY-MM-DD`；日期时间输入 SHALL 接受 `T` 或空格分隔、可选秒、以及以 `/` 分隔的日期部分，并归一化为 `YYYY-MM-DDTHH:mm`（秒为 `00` 时省略，秒非 `00` 时保留 `:ss`）**；**Enter / 失焦 SHALL 保存，Esc SHALL 回退原值，一次提交 SHALL 只发生一次**。**空值字段的值节点 SHALL NOT 渲染占位横线（如 `—`）或任何假值文案**，空态只以空白表示。**布尔字段的值内 SHALL NOT 出现「开/关」文字**：显示态与编辑态值内仅保留状态图形（true `◉` / false `○`），状态文案 SHALL 移至 `title` 提示（`已开启` / `已关闭`），编辑态 SHALL 保留 `role="switch"` 与 `aria-checked`/`aria-label` 状态语义。**空值字段与纯字符串字段的类型 SHALL 默认为 `text`**（空串、以及非日期/日期时间的纯字符串都不再回落未知类型；`unknown` 只保留给无法推断的非字符串值）；列表类型字段遇到非数组值时 SHALL 按单元素序列化展示与写回，SHALL NOT 抛错或崩溃。**日期字段 SHALL 改用与日期时间相同的自绘面板**（仅日期、无时分，提交 `YYYY-MM-DD`），SHALL NOT 使用原生 `date` 控件。**日期时间字段的展示格式 SHALL 为 `YYYY-MM-DD HH:mm`**（秒非 `00` 时才附 `:ss`，SHALL NOT 显示毫秒或时区后缀，YAML 原值不改写）。**面板内按 Tab 键 SHALL 在面板控件间移动焦点，SHALL NOT 把 Tab 写入正文**。**值区占位符 SHALL 显示格式（日期 `YYYY-MM-DD`、日期时间 `YYYY-MM-DD HH:mm`），SHALL NOT 使用「选择日期」「选择日期时间」这类动词短语；空字段打开面板时 SHALL 以当前日期与当前时刻预置草稿（时分 SHALL NOT 固定为 00:00）；面板 footer SHALL 含「清除」按钮，点击 SHALL 写回空值并关闭面板**。**日期与日期时间面板底部 SHALL NOT 渲染提示文字**（无 `.dpb-dt-hint`）。**标签字段 SHALL 复用既有标签彩色胶囊与建议输入（P-5），值存储为字符串数组。开关字段 SHALL 沿用既有 ◉/○ 开关。网址、电话、电子邮件字段 SHALL 以文本控件录入并在写回前校验（网址为 http/https URL、电子邮件为邮箱格式、电话为宽松电话字符）；显示态 SHALL 提供可点击或可复制动作。文件和媒体字段 SHALL 以单击打开系统文件选择框的方式录入，值区 SHALL NOT 渲染「添加文件」按钮，值存储为字符串数组（相对库路径或 URL）；本 change SHALL NOT 自动复制附件或生成缩略图。列表字段 SHALL 保留 `[[文档链接` 语义，SHALL NOT 与文件和媒体合并。单选与多选的值胶囊 SHALL 按值名称稳定哈希着色（与标签同一 10 色板），同名同色；选项菜单行 SHALL 使用同一色索引。**

#### Scenario: 类型切换后编辑器随变

- **WHEN** 用户把某字段类型从文本切换为日期
- **THEN** 值编辑器变为日期选择器，切「源码」可核对该键写回为 YAML 日期字面量

#### Scenario: 修改类型菜单隐藏单选

> 场景标题沿用旧名以保持条款可追溯；自本 change 起恢复「单选」入口并排在「开关」之前。

- **WHEN** 用户点击某字段行的类型图标打开修改类型菜单
- **THEN** 菜单 SHALL 出现「单选」项 1 个，且其顺序 SHALL 排在「开关」之前；菜单项数为 13（十二类 + 列表）

#### Scenario: 新增字段选择区含单选且位于开关前

- **WHEN** 用户点击「添加字段」打开字段类型选择区
- **THEN** 选择区 SHALL 出现「单选」项 1 个，且其顺序 SHALL 排在「开关」之前；选择区项数为 13

#### Scenario: 既有单选字段仍可用

- **WHEN** 文档已存在单选字段，用户打开其类型菜单
- **THEN** 该字段 SHALL 继续按单选语义展示与编辑；类型菜单当前项 SHALL 为「单选」（存量字段类型不回改）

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

### Requirement: P-4 字段行操作与选择模式

编辑态每个字段行 SHALL 带**行手柄**：**点击行手柄选中**（可多选、全选），拖动排序；**拖动 SHALL NOT 改变选中集，SHALL NOT 使工具条出现（单击手柄才选中并显示工具条）**，选中临近多行后拖动 SHALL 整块移动（拖拽阈值 5px 区分点击，拖动显示落点指示线）。字段行 SHALL 为**单行胶囊**结构：类型图标 + 字段名 + 值同行排列，字段名输入框固定单行高度、SHALL NOT 随内容撑高；行尾控件 SHALL 为**叉号（关闭语义）**，点击移除该行字段（沿用单一事务写回、可撤销）；**锁定字段（创建/修改日期）SHALL NOT 渲染删除与改名入口，并 SHALL 显示锁图标**。**选中高亮 SHALL 覆盖整块（含值）**：选中行整行（含类型图标、字段名与值）以高亮样式呈现；**值文本节点 SHALL NOT 属于可选中单位**（SHALL NOT 单独选中、SHALL NOT 进入全选），仅随所在行高亮。**改名入口**：无选中项时，单击字段名 SHALL 进入就地改名（Enter / Space 亦可），Enter / 失焦提交、Esc 取消；**已选中任一字段后，点击其他字段行任意位置（含字段名）SHALL 切换该行选中**（选中/取消），SHALL NOT 进入改名或值编辑——此为既有行为，SHALL 保留。选中后 SHALL 出现图标操作条（胶囊外形，水平居中悬浮于属性区标题行，SHALL NOT 占据字段区的一行）：复制 / 剪切 / 粘贴（插入所选行下方，粘贴键名自动去重）/ 上移 / 下移 / 删除 / 取消。**选中集复制载荷 SHALL 仅含字段类型 + 字段名称 + 未来字段属性，SHALL NOT 含值**；粘贴 SHALL 在目标文档重建同定义字段（同类型、同名、同未来属性）、**值为空**。**操作条与行内操作图标 SHALL 统一经仓库图标注册表（`src/ui/icons` 的 `iconSvg`）渲染**，SHALL NOT 使用 Unicode 字形或组件内联一次性 SVG；新增图标概念 SHALL 先补 `docs/design/system/spec.md` §2.3 条款再注册（24×24 viewBox、笔画 1.7、尺寸档 14/18/24）。**「全选」按钮 SHALL 为二态**：**可选中单位 SHALL 限定为字段名称与标签两类节点，值文本节点 SHALL NOT 参与选中**；0 个选中时按钮文案为「全选」，≥1 个选中时按钮文案为「反选」，按钮文案 SHALL 与当前选中集合一致；**「反选」SHALL 为反转当前选择集**（已选的取消、未选的选上），全选 SHALL 选中全部字段名与标签（标题位可手动选中，不进入全选）。**选择模式**：存在选中项时，行内一切点击（值、选项、类型图标、删除键）SHALL 变为选中/取消切换且不进入编辑，行 hover SHALL 显示选中提示（L/T 两态统一）；单击行外空白 SHALL 清空选中。**行内 SHALL NOT 渲染字段类型文字**，类型只由图标表达；类型图标、字段名与值 SHALL 垂直居中对齐。**文本 / 多行 / 列表 / 标签值编辑器宽度 SHALL 填满本行**；**A 一行条空值字段的输入区 SHALL 保有点击友好的最小宽度（≥ 200px / 约 16 字符）**，日期 / 日期时间 / 数字 / 布尔编辑器 SHALL 保留内在宽度。**行末尾删除叉号默认 SHALL 不可见**，行悬停、行内焦点或行选中时 SHALL 可见，占位宽度 SHALL 保持不变。**选中操作条 SHALL 使用中性表面色**，SHALL NOT 与选中行同色。**「全选」按钮 SHALL 前置全选图标**。

#### Scenario: 多选复制粘贴去重

- **WHEN** 用户选中「分类」「作者」两行执行复制，再粘贴到末行
- **THEN** 新增两行键名与原行一致；若目标已有同名键，粘贴行键名自动追加序号去重；粘贴行的值 SHALL 为空（见「粘贴重建空值字段」）

#### Scenario: 字段名单行高度

- **WHEN** 用户选中一个字段名很长的字段
- **THEN** 字段名输入框计算高度 SHALL 保持单行，面板 SHALL NOT 被撑高

#### Scenario: 行尾叉号删除

- **WHEN** 用户点击某字段行尾的叉号
- **THEN** 该字段被移除并可一次撤销恢复；叉号 SHALL 为关闭语义图标（非垃圾桶）

#### Scenario: 锁定字段锁图标

- **WHEN** 用户查看创建/修改日期字段行
- **THEN** 该行 SHALL 显示锁图标，SHALL NOT 渲染删除/改名入口

#### Scenario: 全选后反选

- **WHEN** 面板有 3 个可选字段行（不含标题与标签），用户点击「全选」再一次
- **THEN** 第一次点击后 3 行全部选中，按钮文案为「全选」后切换为「反选」；第二次点击后选中数为 0，按钮文案在两次分别为「全选」与「反选」

#### Scenario: 全选排除标题与标签

- **WHEN** 文档含标题行与标签行，用户点击「全选」
- **THEN** 标题行 SHALL 保持未选中；**标签行 SHALL 被选中**（标签属可选中单位），仅字段行与标签行被选中

#### Scenario: 选择模式行内点击

- **WHEN** 面板存在选中项，用户点击另一字段行内任意位置（含值区、类型图标与字段名）
- **THEN** 该行被选中/取消选中，不触发值编辑、类型菜单或改名

#### Scenario: 整块移动

- **WHEN** 用户选中临近的三行并拖动其中任一行手柄
- **THEN** 三行作为整块移动到落点位置，行内相对顺序不变

#### Scenario: 工具条图标同源

- **WHEN** 编辑态选中若干字段行，操作条出现
- **THEN** 操作条 SHALL 为胶囊外形、水平居中悬浮于属性区标题行，SHALL NOT 占据字段区的一行；七个按钮图标均为 `iconSvg` 渲染的 SVG（与 MD 横向工具条同一来源），按钮内无 Unicode 字形文本

#### Scenario: 选中一个即显示反选

- **WHEN** 面板有多个可选字段，用户只选中其中 1 个字段名
- **THEN** 按钮文案 SHALL 显示「反选」，SHALL NOT 等待全部选满才切换

#### Scenario: 反选反转选择集

- **WHEN** 用户选中部分字段名与标签后点击「反选」
- **THEN** 已选的字段名与标签被取消、未选的被选上，选择集变为原集合的补集，按钮文案随选中数切换

#### Scenario: 标签参与选择

- **WHEN** 文档含标签行，用户点击标签行
- **THEN** 标签行被选中（高亮落在标签胶囊），反选时标签同样被反转

#### Scenario: 值不进入选中

> 场景标题沿用旧名以保持条款可追溯；自本 change 起值文本节点仍不属可选中单位，但选中高亮改为覆盖整行（含值）。

- **WHEN** 用户选中某字段
- **THEN** 选中高亮落在整行（含值）；值文本节点 SHALL NOT 被当作可选中单位（SHALL NOT 单独选中、SHALL NOT 进入全选），仅随所在行高亮

#### Scenario: 选中整块高亮含值

- **WHEN** 用户选中某字段行
- **THEN** 该行整块（类型图标 + 字段名 + 值）计算样式呈现选中高亮，值区 SHALL NOT 保持未选中底色

#### Scenario: 选中集复制不含值

- **WHEN** 用户选中若干字段执行复制
- **THEN** 剪贴板载荷只含字段类型、字段名称与未来字段属性，SHALL NOT 含任何值；载荷为结构化 JSON（版本化）

#### Scenario: 粘贴重建空值字段

- **WHEN** 用户在目标文档执行粘贴
- **THEN** 按载荷重建同类型、同名字段，未来字段属性一并重建，值 SHALL 为空

#### Scenario: 单击字段名进入改名

- **WHEN** 面板无选中项，用户单击某字段名
- **THEN** 该字段名进入就地改名输入态（Enter / 失焦提交、Esc 取消），SHALL NOT 先进入选中

#### Scenario: 已选中后点击其他字段切换选中

- **WHEN** 面板已选中任一字段，用户点击其他字段行任意位置（含字段名）
- **THEN** 该行被选中/取消选中，改名与值编辑 SHALL NOT 触发

#### Scenario: 行手柄点击选中

- **WHEN** 用户点击某字段行的行手柄（< 5px 抬手的点击）
- **THEN** 该行被选中/取消选中；拖动超过阈值仍走整块排序

#### Scenario: 拖动不改变选中集

- **WHEN** 用户拖动字段行手柄超过阈值进行排序
- **THEN** 选中集 SHALL 不变，工具条 SHALL NOT 出现；单击手柄才选中并显示工具条

#### Scenario: 行内无类型文字

- **WHEN** 用户查看任一字段行
- **THEN** 行内 SHALL NOT 渲染字段类型文字，类型只由图标表达

#### Scenario: 行内垂直居中

- **WHEN** 测量类型图标、字段名与值的包围盒
- **THEN** 三者的垂直中心差 SHALL ≤ 1px

#### Scenario: 满行编辑器

- **WHEN** 字段类型为文本 / 多行 / 列表 / 标签
- **THEN** 值编辑器宽度 SHALL 填满本行；日期 / 日期时间 / 数字 / 布尔编辑器 SHALL 保留内在宽度

#### Scenario: 删除叉号悬停显现

- **WHEN** 用户查看字段行并将指针移入该行（或行内获得焦点 / 行被选中）
- **THEN** 删除叉号 `opacity` SHALL 为 1；默认态 SHALL 为 0，占位宽度保持不变

#### Scenario: 工具条中性表面

- **WHEN** 编辑态选中若干字段行，操作条出现
- **THEN** 操作条背景 SHALL 为中性表面色，且 SHALL NOT 与选中行高亮色相同

#### Scenario: 全选前置图标

- **WHEN** 用户查看「全选」按钮
- **THEN** 按钮文案前 SHALL 存在全选图标

### Requirement: P-5 标签彩色胶囊与建议输入

标签 SHALL 以彩色胶囊渲染：颜色由「标签名稳定哈希 → 精选预置色板」自动分配（同名同色、增删其他标签不漂移），SHALL NOT 提供手工改色。胶囊 SHALL 带标签形描边图标。编辑态标签可改名、可增删；改名/新增输入 SHALL 弹出**已有标签建议菜单**：↑↓ 换选、⏎ 选用选中项（无匹配时 Enter 用输入值）、⌘/Ctrl+1~9 直选，**选中行快捷键显示 ⏎、其余行显示 ⌘1~9**；菜单内 ⌘1~9 SHALL 优先于全局同名键段。**标签值区 SHALL 在点击进入编辑态时渲染输入框并弹出已有标签建议菜单；非编辑态 SHALL NOT 渲染输入框。输入框聚焦后 SHALL 直接弹出全部已有标签（无需先输入），列表可滚动。Enter 选用或新建后 SHALL 提交该标签、清空输入框并保持聚焦继续录入。标签胶囊 SHALL 可拖动调整顺序，SHALL 带删除图标（×）。**

#### Scenario: 稳定哈希配色

- **WHEN** 用户删除标签列表中间的一个标签
- **THEN** 其余标签颜色全部不变（按标签名哈希，不按位置）

#### Scenario: 建议菜单键盘选用

- **WHEN** 用户在标签输入框输入关键字，建议菜单出现匹配项
- **THEN** ↑↓ 移动高亮（选中行行尾快捷键显示 ⏎，其余 ⌘N），⏎ 选用高亮项，⌘2 直选第 2 项；无匹配时 Enter 以输入值新建

#### Scenario: 聚焦即列全部标签并连续录入

- **WHEN** 用户点击标签值区进入编辑态且输入框获得焦点
- **THEN** SHALL 直接弹出全部已有标签（无需先输入），列表可滚动；Enter 选用或新建后 SHALL 提交该标签、清空输入框并保持聚焦继续录入

#### Scenario: 标签拖动排序

- **WHEN** 用户拖动标签胶囊调整顺序
- **THEN** 标签顺序 SHALL 按拖动结果更新；每个标签胶囊 SHALL 带删除图标（×）

### Requirement: P-6 字段名编辑与别称识别

字段名 SHALL 可就地改名（改的就是 YAML 键，冲突校验拦截重名）；显示 SHALL 为输入原样（输入中文显示中文、输入英文显示英文）。**别称表** SHALL 为**应用级可维护配置** `AppConfig.propAliasMap`（键名 → 类型映射）：解析 frontmatter 时命中即自动赋予对应类型，SHALL NOT 改写字段显示名、SHALL NOT 重命名用户 YAML 键；未命中的键回落到内置默认集合（由 `ALIAS`/`CANON_TYPE` 常量转来的 8 组预设）。`propAliasMap` SHALL 经 Rust `validate_config` 白名单校验（值为八类类型枚举、键名合法），SHALL 支持设置区管理与热应用。创建/修改日期（`created`/`updated`）SHALL 自动托管、只读、键名锁定，格式复用 `todayStamp()`；`updated` 仅在内容保存时刷新。**内置别称 SHALL 含以下映射**：`type → select`、`source_kind → select`、`captured_via → text`、`ingested_via → text`、`captured_at → datetime`、`ingested_at → datetime`、`read_date → date`、`rating → number`、`book_title → text`。**`title` 字段的显示与编辑 SHALL NOT 包含文档扩展名**（`.md` / `.markdown` / `.txt`）。

#### Scenario: 输入原样显示

- **WHEN** 用户把某字段改名为英文 `priority`
- **THEN** 面板显示 `priority`，源码中 YAML 键为 `priority`；不显示任何中文归一名

#### Scenario: 外部键类型识别

- **WHEN** 打开含 `createdate: 2026-11-14` 的外部文件
- **THEN** 该键自动识别为日期类型（图标为日历 SVG），显示名保持 `createdate` 原样

#### Scenario: 配置映射优先于内置默认

- **WHEN** 用户在设置中新增映射 `customdate → 日期` 后打开含 `customdate: 2026-11-17` 的外部文件
- **THEN** 该键自动识别为日期类型、显示名保持 `customdate` 原样；改配置后重新打开即生效（热应用）

#### Scenario: 映射恢复默认

- **WHEN** 用户点击映射区「恢复默认」
- **THEN** 自定义映射被清空，映射表现回内置 9 组（`createdate` 等重新可识别）

#### Scenario: 自动托管日期只读

- **WHEN** 用户在编辑态查看创建/修改日期字段
- **THEN** 两字段不可编辑、不可改名、不可删除；保存正文后修改日期自动刷新

#### Scenario: 内置别称识别

- **WHEN** 打开含 `read_date: 2026-11-18` 的外部文件
- **THEN** 该键自动识别为日期类型（日历图标），显示名保持 `read_date` 原样

#### Scenario: 标题不含扩展名

- **WHEN** 文档标题为 `笔记.md`，用户查看或编辑属性面板的标题字段
- **THEN** 显示与编辑态 SHALL 只呈现主名 `笔记`，SHALL NOT 含 `.md` / `.markdown` / `.txt`

### Requirement: P-7 新建默认与属性模板

新建文档 SHALL 默认仅含 标题（占位「未命名」，与页签联动）+ 自动托管的创建/修改日期；分类/作者/状态/来源等 SHALL 按需添加。**属性模板** SHALL 为应用级配置（名称 + 字段集，内置通用/会议记录/需求等，设置中可管理）；设置中编辑模板 SHALL 提供**字段列表 UI**（每行：键名 + 类型选择器[八类直选] + 可选预设值），SHALL NOT 只有裸文本 `键名:类型` 语法。**内置模板 SHALL 可编辑**：用户改动保存为对同名内置定义的覆盖层（`AppConfig.propTemplates` 同名条目），SHALL 提供「恢复默认」入口移除覆盖层并回落内置定义。入口 = 新建时选模板 + 面板「模板」按钮；**套用 SHALL 携带模板定义的字段类型**（新文档套用后字段类型 SHALL 等于模板定义，不得被别称识别静默改写为其它类型），**只合并文档缺失的键、不覆盖已有值**，单事务完成、可撤销，文档 SHALL NOT 写入模板标记。**别称推断类型 SHALL NOT 覆盖模板已定义的字段类型**：模板命中键的类型优先于 `propAliasMap` 推断结果（修复 #1034）。

#### Scenario: 模板合并缺失键

- **WHEN** 文档已有 `title` 与 `status: 已定稿`，套用含 `category`、`status: 草稿` 的模板
- **THEN** 仅新增 `category`，已有 `status: 已定稿` 保持不变，整次套用可一次撤销

#### Scenario: 模板字段携带类型

- **WHEN** 内置「通用」模板定义某字段为「日期」，新文档套用该模板
- **THEN** 该字段在面板中 SHALL 显示为日期类型（日历图标），SHALL NOT 因别称推断被改写为其它类型

#### Scenario: 设置中选字段类型

- **WHEN** 用户在设置中为某模板字段选择类型「日期」并保存
- **THEN** 新文档套用该模板后该字段在面板中显示为日期类型（日历图标）

#### Scenario: 内置模板编辑与恢复默认

- **WHEN** 用户编辑内置模板「通用」的字段类型并保存，随后点击其「恢复默认」
- **THEN** 保存后新文档套用按编辑结果生效；恢复后映射回内置原定义

### Requirement: P-8 外部未识别字段收编

打开外部来源文件时，**无法推断类型的非字符串值**（如 YAML 映射）SHALL 以「?（未识别）」类型显示、值原样保留不丢失；纯字符串已按 P-3 归为 `text`，SHALL NOT 落入「?」。用户点击「?」图标选择目标类型即**收编**（值按类型转换，转换失败 SHALL 保留原文并提示）。

#### Scenario: 未识别键收编

- **WHEN** 外部文件含值为 YAML 映射、无法推断类型的键，用户点其「?」图标选择目标类型
- **THEN** 该字段转为所选类型并可编辑，原值不丢失；转换失败时 SHALL 保留原文并提示

### Requirement: P-9 frontmatter 写回与数据无损

面板编辑 SHALL 经解析→状态→序列化单事务写回文档前部的 `--- ... ---` 块（CM6 事务，可撤销，与正文编辑一致）；未在面板预置的自由键 SHALL NOT 丢失；无 frontmatter 的文档 SHALL NOT 渲染空态引导文案（不显示「暂无 frontmatter 属性」类的说明或内嵌添加按钮）；首次添加字段时自动创建 frontmatter 块。

#### Scenario: 自由键不丢

- **WHEN** 文档 frontmatter 含面板未预置的自由键 `custom-note: x`，用户编辑其他字段后保存
- **THEN** `custom-note: x` 在源码中保持不变

#### Scenario: 撤销面板编辑

- **WHEN** 用户修改字段值后按 Ctrl+Z
- **THEN** 源码回退到修改前状态，面板随源码重新解析

### Requirement: P-10 A/B 视觉锚点

面板视觉 SHALL 遵守设计系统：面板 SHALL 为**圆角卡片**内联在正文顶端，其宽度 SHALL 对齐正文测量宽度（`--type-measure` 口径），并随窗口宽度收缩；极端窄宽下字段 SHALL 换行而非横向溢出。卡片结构 SHALL 为：标题行（标题 + 标签胶囊 + 「+标签」）、操作行（添加字段 / 模板 / 全选）、字段胶囊区、锁定字段区。**面板固定为 B 精排双列；A 一行条暂不启用**（A 渲染代码保留但无入口）。字段行采用 P-4 的单行胶囊结构（类型图标 | 字段名 | 值 | 叉号）。**头部 SHALL NOT 渲染「+ 添加字段」按钮**；添加入口 SHALL 只保留「更多」菜单项（见「头区『更多』菜单」）。**模板 / 全选入口 SHALL 保持在「更多」菜单内**；折叠控件 SHALL NOT 位于右侧工具条；**形态切换按钮 SHALL NOT 渲染**。**footer**：SHALL NOT 渲染「N 个字段」计数，仅保留右对齐的托管日期；托管日期 SHALL 在 footer 内容盒内垂直居中（盒中心差 ≤1px）。**B 精排双列标签列 SHALL 固定为 8 个汉字宽（取 `--dpb-label-width`），名称左对齐、值列左对齐且各行左缘统一；任一名称超过 8 字时 SHALL 显示全名（SHALL NOT 省略），该列按面板内最长实际名称统一加宽，所有值列随之后移**；列间 SHALL NOT 渲染竖向分隔线。**字段名与值字号 SHALL 随正文字号**（⌘+/- 同步变化），**字段值字重 SHALL 为常规（非粗体）**，**面板标题字号 SHALL 固定、不跟随正文字号**。字段值两行截断（超两行隐藏）；**值被截断时 SHALL 以 `title` 属性暴露完整文本**；B 预览态每行渲染静态类型图标并保持列位对齐；底部统计（「N 个字段」）SHALL NOT 渲染。**footer 垂直内距 SHALL 取 design-system §3 间距刻度**；**footer 行高 SHALL 收至 `--dpb-footer-height`**。

#### Scenario: 面板宽度跟随正文

- **WHEN** 用户在 1280 / 900 / 640 / 300 四档视口查看面板
- **THEN** 卡片宽度 SHALL 等于 `--type-measure`（容差 ≤2px），且页面横向溢出宽度 SHALL 为 0

#### Scenario: 窄宽换行不溢出

- **WHEN** 窗口宽度收缩到 300px
- **THEN** 面板内字段 SHALL 换行排列，SHALL NOT 出现横向滚动或裁切

#### Scenario: 按钮顺序

- **WHEN** 用户查看标题右侧按钮区
- **THEN** 按钮顺序 SHALL 为「添加字段 → 模板 → 全选」，添加字段按钮索引 SHALL 为 0；SHALL NOT 渲染形态切换按钮

#### Scenario: 头部无添加字段按钮

- **WHEN** 用户查看标题右侧按钮区
- **THEN** SHALL NOT 渲染「+ 添加字段」按钮；添加入口 SHALL 仅位于「更多」菜单内；SHALL NOT 渲染形态切换按钮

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

### Requirement: frontmatter 解析容错与外部文档适配

frontmatter 解析 SHALL 先尝试整块 YAML 解析；**整块解析失败时 SHALL 逐条顶层键兜底解析**，单条解析失败 SHALL 保留原文按文本展示，SHALL NOT 丢弃其他字段。不可解析块的编辑 SHALL 只改写目标键的连续行块，其余字节 SHALL 保持原样。**「声明列表但值为字符串」的输入**（如 `tags: "#"`）SHALL 按单元素列表展示，SHALL NOT 抛错或导致窗格崩溃。

#### Scenario: 整块失败逐条兜底

- **WHEN** frontmatter 含模板占位（如 `{{date}}`）导致整块 YAML 解析失败
- **THEN** 面板 SHALL 逐条顶层键兜底解析并显示各字段，SHALL NOT 显示「0 个字段」或整块丢失

#### Scenario: 单条失败保留原文

- **WHEN** 某顶层键的值不可解析
- **THEN** 该键 SHALL 保留原文按文本类型展示，其余键 SHALL 正常解析

#### Scenario: 行级写回不丢字节

- **WHEN** 文档整块不可解析，用户编辑其中一个键的值
- **THEN** SHALL 只改写该键的连续行块，其余字节（含注释、缩进、模板占位）SHALL 逐字节保持原样

#### Scenario: 字符串列表值不崩

- **WHEN** 文档含 `tags: "#"`
- **THEN** 面板 SHALL 按单元素列表展示该字段，抛错次数 SHALL 为 0

### Requirement: 控件悬停显隐与折叠淡出

标签删除叉号、L/T 形态切换按钮 SHALL 默认不可见（`opacity: 0`），所在行 / 胶囊 / 工具条悬停（`:hover`）或获得焦点（`:focus-within` / `:focus-visible`）时 SHALL 可见；键盘 Tab 聚焦到该控件 SHALL 直接可见。**编辑态折叠倒三角 SHALL 默认不可见（`opacity: 0`），标题行悬停（`:hover`）或面板获得焦点（`:focus-within`）时 SHALL 可见；折叠态 SHALL 保持可见。预览态折叠倒三角 SHALL 常显（`opacity: 1`），不依赖悬停。**行拖拽手柄与行尾删除叉号 SHALL 维持既有悬停显隐（占位宽度不变）。面板折叠态 SHALL 完全透明（`opacity: 0`），悬停或聚焦时恢复 1；显隐 SHALL 只改透明度，SHALL NOT 改变布局高度（不回流）。

#### Scenario: 标签叉号悬停显现

- **WHEN** 用户悬停某个标签胶囊
- **THEN** 该标签的删除叉号 `opacity` SHALL 为 1；未悬停时为 0；Tab 聚焦到叉号时同样为 1

#### Scenario: 工具条按钮悬停显现

- **WHEN** 用户悬停属性面板工具条
- **THEN** L/T 形态切换按钮 `opacity` SHALL 为 1；未悬停时为 0；键盘聚焦到该按钮时可见

#### Scenario: 预览态折叠三角常显

- **WHEN** 用户在预览态查看 A 或 B 形态的属性卡片
- **THEN** 折叠倒三角 SHALL 可见（`opacity: 1`），SHALL NOT 依赖悬停

#### Scenario: 折叠态全透明

- **WHEN** 面板处于折叠态且指针不在面板内
- **THEN** 面板计算 `opacity` SHALL 为 0；悬停或聚焦时为 1；折叠切换 SHALL NOT 因透明度规则改变布局高度

### Requirement: P-11 页签信息窗字段显隐入口

页签信息窗 SHALL 在路径行下方新增字段显隐行：文案为「隐藏字段」或「显示字段」（随当前态切换）+「N 个字段」+ 快捷键说明 `⌘⇧Y`。点击 SHALL 切换属性面板显隐（复用 `docPropertyPanel.hidden`，SHALL NOT 新增持久化键）。`N` SHALL 与属性面板 footer 的字段计数同源（同一解析结果），SHALL NOT 单独维护计数。显隐行 SHALL 在按钮前置状态图标：面板可见（按钮「隐藏字段」）SHALL 使用 `eyeOff`，面板隐藏（按钮「显示字段」）SHALL 使用 `eye`；两图标 SHALL 经 `src/ui/icons.ts` 注册表渲染并成对存在（可逆动作成对），SHALL NOT 内联一次性 SVG。**该行 SHALL 仅在该信息窗所属页签为当前活动页签、且该页签为 markdown 文档时渲染**（活动页签 ∧ markdown）；非活动页签或非 markdown 文档 SHALL NOT 渲染该行（避免改变当前文档的显隐，也避免对非 markdown 文档暴露字段入口）。隐藏态下 SHALL NOT 在文档顶部渲染恢复提示条（见 P-1）。

#### Scenario: 隐藏后从信息窗恢复

- **WHEN** 用户按 `⌘⇧Y` 隐藏属性面板后打开当前页签信息窗
- **THEN** 字段显隐行文案为「显示字段」，点击 SHALL 恢复属性面板显示；正文 SHALL NOT 出现恢复提示条

#### Scenario: 计数同源

- **WHEN** 用户查看页签信息窗的字段显隐行
- **THEN** 「N 个字段」的 N SHALL 与属性面板 footer 计数同源（同一解析结果），SHALL NOT 单独维护计数

#### Scenario: 非活动页签不渲染

- **WHEN** 用户打开非当前活动页签的信息窗
- **THEN** 该信息窗 SHALL NOT 渲染字段显隐行

#### Scenario: 非 markdown 文档不渲染

- **WHEN** 用户打开一个非 markdown 文档（如纯文本 / 图片 / 视频）的页签信息窗，且该页签为当前活动页签
- **THEN** 该信息窗 SHALL NOT 渲染字段显隐行

#### Scenario: 快捷键说明存在

- **WHEN** 用户查看字段显隐行
- **THEN** 该行 SHALL 含快捷键说明 `⌘⇧Y`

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

### Requirement: 字段胶囊视觉统一
字段类型与字段值胶囊 SHALL 使用同一圆角档（以日期面板「今天」按钮为基准）。带关闭按钮的值胶囊 SHALL 复用标签胶囊的关闭钮结构、悬停显隐与占位策略。胶囊内文字 SHALL 与字段行字号一致，附件胶囊内容 SHALL 居中对齐。

#### Scenario: 类型与值胶囊同圆角
- **WHEN** 用户在 B 模式查看同一字段行的类型图标胶囊与值胶囊
- **THEN** 两类胶囊的圆角 SHALL 相同

#### Scenario: 关闭钮统一
- **WHEN** 用户悬停任意带关闭按钮的值胶囊
- **THEN** 关闭按钮 SHALL 以标签胶囊同样的方式显现，且未悬停时不占据独立宽度

#### Scenario: 胶囊字号一致
- **WHEN** 用户测量任一胶囊内文字与字段行文字的字号
- **THEN** 两者字号 SHALL 一致，附件胶囊内容 SHALL 居中

### Requirement: 日期时间面板 v4
日期与日期时间面板的时分滚轮高度 SHALL 在关爱缩放变化下保持与当前中档一致。时分滚轮与方向键 SHALL 支持循环（23↔00、59↔00），滚动过程中 SHALL NOT 出现空白带。时间轮列与「今天」按钮间距 SHALL 为当前值的加倍。

#### Scenario: 关爱缩放不改变滚轮高度
- **WHEN** 用户在关爱模式小 / 中 / 大档间切换后打开日期时间面板
- **THEN** 时分滚轮高度 SHALL 保持一致，SHALL NOT 随缩放变长或缩短

#### Scenario: 滚轮循环无空白
- **WHEN** 用户从 59 继续滚动到 00，或从 00 反向滚动到 59
- **THEN** 时分滚轮 SHALL 连续衔接，不出现空白停留

#### Scenario: 时间列间距加倍
- **WHEN** 用户测量时间轮列与「今天」按钮的间距
- **THEN** 间距 SHALL 为当前值的两倍

### Requirement: 日期输入字号一致
日期与日期时间字段的输入态字号、行高与内距 SHALL 与显示态一致，聚焦或录入时 SHALL NOT 出现文字变小。

#### Scenario: 输入态字号一致
- **WHEN** 用户把日期 / 日期时间值区点击进入录入态
- **THEN** 输入框内文字字号 SHALL 与显示态一致

### Requirement: 数字字段图标可辨识
数字字段的类型图标 SHALL 为可辨识的 123 字形，并 SHALL 经图标注册表与默认图标集同步。

#### Scenario: 数字图标
- **WHEN** 用户查看数字字段的类型图标
- **THEN** 图标 SHALL 呈现 123 字形

### Requirement: 列表文档链接显示态
列表字段的文档链接在编辑显示态与预览态 SHALL 只渲染文档名，SHALL NOT 渲染 `[[ ]]`。编辑输入仍 SHALL 支持 `[[` 文档链接菜单，YAML 存储 SHALL 保留 `[[文档名]]`。

#### Scenario: 编辑显示态无括号
- **WHEN** 用户查看列表字段的文档链接值
- **THEN** 胶囊 SHALL 只显示文档名，SHALL NOT 显示 `[[ ]]`

#### Scenario: 预览态无括号
- **WHEN** 用户在预览态查看同一列表字段
- **THEN** 胶囊 SHALL 只显示文档名，SHALL NOT 显示 `[[ ]]`

#### Scenario: 存储保留语法
- **WHEN** 用户保存包含文档链接的列表字段
- **THEN** frontmatter SHALL 仍保留 `[[文档名]]`

### Requirement: 多选点击稳定
点击多选 chip SHALL NOT 改变文档模式或撤掉属性面板；面板宿主 SHALL 在 pointerdown / click / dblclick 层拦截非输入控件的默认行为与选区逃逸。

#### Scenario: 单击多选不切源码
- **WHEN** 用户在编辑态单击多选 chip
- **THEN** 面板 SHALL 保持属性面板形态，SHALL NOT 显示源码

#### Scenario: 双击多选不切源码
- **WHEN** 用户在编辑态双击多选 chip
- **THEN** 面板 SHALL 保持属性面板形态，SHALL NOT 显示源码

### Requirement: 字段类型覆盖持久化
字段类型覆盖 SHALL 使用稳定键保存，文档打开 / 保存 / 重命名后 SHALL 保持。标签、多选、电话等字段类型 SHALL NOT 被还原为列表。

#### Scenario: 重开文档类型保持
- **WHEN** 用户把某字段设为标签 / 多选 / 电话后关闭并重新打开文档
- **THEN** 该字段类型 SHALL 保持

#### Scenario: 保存后类型保持
- **WHEN** 用户保存文档后继续编辑
- **THEN** 该字段类型 SHALL 保持

### Requirement: 单选新增入口收敛
新增字段选择区 SHALL NOT 提供「单选」入口。既有单选字段 SHALL 继续按原语义展示与编辑。

#### Scenario: 选择区无单选
- **WHEN** 用户展开新增字段选择区
- **THEN** SHALL NOT 出现「单选」选项

#### Scenario: 存量单选字段可用
- **WHEN** 文档已存在单选字段
- **THEN** 该字段 SHALL 继续按单选语义展示与编辑

### Requirement: 托管日期样式（斜体 + C/M 下角标）

footer 的托管日期值 SHALL 以斜体渲染；日期文本后 SHALL 带下角标 `C`（创建）/ `M`（修改），角标 SHALL 缩小一档并 SHALL 以斜体渲染；SHALL NOT 显示「创建」「修改」汉字；**托管日期字号 SHALL 与「文档属性」标题一致**（B 变体取标题同档，不再用 footer 11px 档）。托管日期仍 SHALL 只读、带锁图标、不纳入关爱缩放。

#### Scenario: 斜体 + 下角标

- **WHEN** 用户查看 footer 的创建 / 修改日期
- **THEN** 日期值 SHALL 为斜体，日期后 SHALL 显示下角标 `C` / `M`，SHALL NOT 出现「创建」「修改」汉字

#### Scenario: 字号一致

- **WHEN** 用户测量 footer 托管日期文字与「添加字段」控件文字
- **THEN** 两者字号 SHALL 一致

#### Scenario: 角标缩小且斜体

- **WHEN** 用户查看 footer 托管日期的 C / M 角标
- **THEN** 角标字号 SHALL 小于日期值字号一档，且角标 SHALL 为斜体

#### Scenario: 字号与标题一致

- **WHEN** 用户测量 footer 托管日期文字与「文档属性」标题文字
- **THEN** 两者字号 SHALL 一致

### Requirement: 头区「更多」菜单

面板头区右侧 SHALL 提供「…」按钮；指针悬入该按钮 SHALL 展开二级菜单；菜单项 SHALL 按固定顺序显示：添加字段 → 从文件复制 → 从模版复制（原「模版」改名）；「从文件复制」SHALL 打开系统文件选择框，把所选文件的属性字段复制到当前文档，同名键 SHALL 覆盖值、新名键 SHALL 追加。

#### Scenario: 悬入展开与顺序

- **WHEN** 用户把指针悬入面板头区右侧「…」按钮
- **THEN** SHALL 展开二级菜单，项序为 添加字段 → 从文件复制 → 从模版复制

#### Scenario: 从文件复制合并写回

- **WHEN** 用户点「从文件复制」并选中一个含属性字段的文件
- **THEN** 当前文档 SHALL 新增该文件的新名键（追加），已有同名键的值 SHALL 被覆盖；键名冲突 SHALL 按 `uniqueKey` 顺延，SHALL NOT 静默丢弃

### Requirement: 全选行为

「全选」入口 SHALL 位于「更多」菜单内、排在「从模版复制」下方；全选 SHALL 只执行全选（SHALL NOT 提供反选）；全选选择集 SHALL 包含 `title`。

#### Scenario: 菜单位置

- **WHEN** 用户展开「更多」菜单
- **THEN** 「全选」项 SHALL 存在且位于「从模版复制」下方

#### Scenario: 只做全选且含 title

- **WHEN** 用户点击「全选」
- **THEN** 全部字段（含 `title`）SHALL 被选中，SHALL NOT 出现「反选」动作

### Requirement: 标题与关爱缩放范围

「文档属性」标题 SHALL 取「添加字段」按钮同色 token、SHALL NOT 加粗、字号 SHALL 保持各变体改造前现状（A 变体 17px / B 变体 12px）、SHALL NOT 随关爱缩放；操作控件（添加字段 / 模板 / 更多菜单 / 全选）与属性浮层菜单 SHALL 随关爱缩放档位缩放；托管日期 SHALL NOT 随关爱缩放。

#### Scenario: 标题不缩放

- **WHEN** 用户在关爱模式小 / 中 / 大档间切换后查看「文档属性」标题
- **THEN** 标题字号 SHALL 恒为各变体现状（A 17px / B 12px）、`font-weight` SHALL NOT 为粗体、色值 SHALL 与「添加字段」一致

#### Scenario: 操作控件随缩放

- **WHEN** 用户在关爱模式小 / 中 / 大档间切换后查看操作控件
- **THEN** 「添加字段」「模板」「更多菜单」「全选」控件与属性浮层菜单的计算尺寸 SHALL 随档位倍率变化

#### Scenario: 托管日期不缩放

- **WHEN** 关爱缩放因子 ≠ 1 时查看 footer 托管日期
- **THEN** 托管日期的渲染尺寸 SHALL 不变

### Requirement: 类型选择区标签与胶囊度量

添加字段选择区 SHALL NOT 显示「字段类型」文字（关闭按钮 SHALL 保留）；选择区胶囊 SHALL 上移收紧头部；选择区胶囊高度 SHALL 等于标签名胶囊（`.dpb-tag`）高度。

#### Scenario: 删「字段类型」四字

- **WHEN** 用户打开添加字段选择区
- **THEN** 选择区 SHALL NOT 出现「字段类型」字样，关闭按钮 SHALL 存在

#### Scenario: 胶囊同高

- **WHEN** 用户对比选择区胶囊与标签名胶囊
- **THEN** 两者高度 SHALL 相等

### Requirement: 字段名录入宽度与清除

字段名录入框 SHALL 默认 10 个汉字宽；**清空内容后宽度 SHALL NOT 缩窄**（保持 10 汉字宽）；编辑态 SHALL 在录入框内右侧提供一键清除（×），清除后 SHALL 保持焦点。

#### Scenario: 10 汉字默认宽

- **WHEN** 用户打开字段名录入框
- **THEN** 录入框默认宽度 SHALL 约等于 10 个汉字

#### Scenario: 8 汉字起宽与增长

- **WHEN** 用户打开字段名录入框
- **THEN** 录入框默认宽度 SHALL 约等于 8 个汉字；输入更长名时宽度 SHALL 增大且不超过既有最大宽

#### Scenario: 一键清除保持焦点

- **WHEN** 用户在编辑态点击清除（×）
- **THEN** 录入框内容 SHALL 清空，焦点 SHALL 仍在录入框

#### Scenario: 清空不缩窄

- **WHEN** 用户在录入框内点击清除（×）清空内容
- **THEN** 录入框宽度 SHALL 保持 10 个汉字宽，SHALL NOT 缩窄；焦点 SHALL 仍在录入框

#### Scenario: 清除钮在框内右侧

- **WHEN** 用户查看编辑态字段名录入框
- **THEN** 清除钮 SHALL 位于录入框内右侧，SHALL NOT 位于录入框外

### Requirement: 文本值换行与展示

文本值录入时 SHALL 在首次超宽即自动换行（SHALL NOT 要求先按回车才换行）；展示态 SHALL NOT 做两行截断（SHALL NOT 使用 `.dpb-clamp2`），默认 SHALL 全量显示。

#### Scenario: 首次超宽换行

- **WHEN** 用户在文本值录入框输入超宽内容
- **THEN** 内容 SHALL 自动换行，SHALL NOT 需要预先按回车

#### Scenario: 展示不截断

- **WHEN** 用户查看长文本值的展示态
- **THEN** 文本 SHALL 全量显示，SHALL NOT 被截断为两行

### Requirement: 网址值链接化

网址值 SHALL 渲染为可点链接；点击 SHALL 打开系统默认浏览器；仅 `http` / `https` 协议 SHALL 可点，其余 SHALL 按纯文本；点击值区空白 SHALL 进入编辑态。

#### Scenario: http/https 可点并打开浏览器

- **WHEN** 用户点击 `http` / `https` 网址值
- **THEN** 系统默认浏览器 SHALL 被调起打开该网址

#### Scenario: 非 http/https 不可点

- **WHEN** 网址值为非 `http` / `https` 协议
- **THEN** 该值 SHALL 按纯文本渲染，SHALL NOT 可点

#### Scenario: 点空白进入编辑

- **WHEN** 用户点击网址值区外的空白
- **THEN** SHALL 进入编辑态

### Requirement: title / tags 行删除

`title` 行与 `tags` 行 SHALL 显示删除按钮（×）；点击 SHALL 删除该行；删除后 SHALL NOT 自动重建；A / B 两变体的删除行为 SHALL 一致。

#### Scenario: title / tags 可删

- **WHEN** 用户点击 `title` 或 `tags` 行的删除（×）
- **THEN** 该行 SHALL 从面板删除，SHALL NOT 自动重建

#### Scenario: A/B 行为统一

- **WHEN** 用户分别在 A / B 变体下删除 `title` / `tags` 行
- **THEN** 两变体的删除行为 SHALL 一致

### Requirement: 三处悬浮提示移除

最左侧选中图标按钮、字段名、字段值三处元素 SHALL NOT 带 `title` 悬浮提示。

#### Scenario: 三处无 title

- **WHEN** 用户检查最左侧选中图标按钮、字段名、字段值元素
- **THEN** 三者 SHALL 无 `title` 属性，悬停 SHALL NOT 出现原生提示

### Requirement: 面板光标穿透

点击属性面板右侧空白 / 边缘区域 SHALL NOT 让正文编辑器出现光标（SHALL NOT 把焦点转移到 `.cm-content`）；拦截 SHALL 使用精确选择器，SHALL NOT 使用 `[contenteditable]` / `body *` 等宽泛选择器。

#### Scenario: 点空白不触正文

- **WHEN** 用户点击属性面板右侧空白 / 边缘
- **THEN** 正文编辑器 SHALL NOT 出现光标，焦点 SHALL NOT 落在 `.cm-content`

#### Scenario: 拦截选择器不宽泛

- **WHEN** 审查光标穿透的拦截实现
- **THEN** 拦截选择器 SHALL NOT 包含 `[contenteditable]` / `body *` 等宽泛选择器

### Requirement: 文档属性默认折叠策略

当文档只有托管日期（`created` / `updated`）字段、或没有任何用户字段时，属性面板 SHALL **默认折叠并自动隐藏**（SHALL NOT 渲染折叠标题行，SHALL NOT 渲染任何面板节点，只留与面板同位的透明滑入哨兵）；当文档存在至少一个用户字段时 SHALL 默认展开且 SHALL NOT 自动隐藏。**自动隐藏态 SHALL 在鼠标滑入面板区域时显示面板**（显现时为折叠标题行 + 倒三角），移出后恢复隐藏；该显隐 SHALL NOT 修改文档内容。用户手动展开或折叠后，该手动选择 SHALL 被记住，模式切换（预览 ↔ 编辑）与面板宿主重挂载 SHALL NOT 覆盖它。**折叠 / 显隐状态 SHALL 按文档记忆**：手动选择以文档标识（docKey）隔离，切换文档 SHALL 按新文档的字段数重新判定，其他文档的手动选择 SHALL NOT 影响本文档（修复「在任意文档点过倒三角后新建文档不再默认折叠」）。新建（未命名）文档挂载后，光标 SHALL 默认落在属性面板下一行行首（frontmatter 闭合后的正文起点），仅新建场景设默认。**本条取代 #2360 的「折叠标题行」口径**：#2360 引入的「折叠态仍渲染折叠标题行（倒三角 + 标题）」自本 change 起 superseded，仅日期 / 无用户字段文档不再显示折叠标题行；P-1 的落位、只读、间距与 CSS 切换语义不变。

#### Scenario: 仅托管日期默认折叠

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠，SHALL NOT 展开字段区

#### Scenario: 仅托管日期自动隐藏与滑入滑出

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 自动隐藏（不渲染折叠标题行、不渲染任何面板节点），SHALL NOT 展开字段区；鼠标滑入面板所在区域时 SHALL 显示折叠标题行，移出后 SHALL 恢复隐藏

#### Scenario: 仅托管日期完全隐藏

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏（不渲染折叠标题行、不渲染任何面板节点），只留透明滑入哨兵，SHALL NOT 展开字段区

#### Scenario: 仅托管日期 hover 显示

- **WHEN** 文档只有托管日期且面板自动隐藏，用户把鼠标滑入面板所在区域
- **THEN** 面板 SHALL 显示折叠标题行 + 倒三角；鼠标移出后 SHALL 恢复自动隐藏

#### Scenario: 无字段默认折叠

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠、不展开字段区

#### Scenario: 无字段完全隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏（不渲染折叠标题行、不渲染任何面板节点）

#### Scenario: 无字段默认折叠并自动隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠并自动隐藏

#### Scenario: 有用户字段默认展开

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开且 SHALL NOT 自动隐藏

#### Scenario: 有用户字段默认展开且不隐藏

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开，SHALL NOT 自动隐藏

#### Scenario: 手动展开不被覆盖

- **WHEN** 面板默认自动隐藏，用户手动展开（滑入显示后点击展开），随后切换预览 / 编辑模式或触发面板重挂载
- **THEN** 面板 SHALL 保持展开，SHALL NOT 回到自动隐藏

#### Scenario: 折叠显隐按文档记忆

- **WHEN** 用户在文档 A（有用户字段）手动折叠面板，随后新建 / 切换到仅托管日期的文档 B
- **THEN** 文档 B SHALL 按其字段数默认折叠并自动隐藏，SHALL NOT 因文档 A 的手动选择而保持展开；文档 A 的手动选择 SHALL 仍被记住

#### Scenario: 新建文档光标默认位

- **WHEN** 用户新建未命名文档（仅托管创建 / 修改日期）
- **THEN** 光标 SHALL 默认落在属性面板下一行行首（frontmatter 闭合后的正文起点），SHALL NOT 停在 frontmatter 内

### Requirement: 双击标题行切换折叠

双击「文档属性」标题行 SHALL 切换面板折叠 / 展开。双击目标 SHALL 为标题行整行（含标题文字与行内空白区）；双击落在倒三角、「更多」菜单、添加字段等控件上 SHALL NOT 触发标题行切换（控件自身单击行为不变）。单击标题行空白区 SHALL NOT 触发折叠 / 展开（仅双击触发）。该切换 SHALL 复用既有折叠语义：手动切换写既有折叠标记，模式切换与面板宿主重挂载 SHALL NOT 覆盖；自动隐藏态（仅托管日期）下滑入显现后双击标题行 SHALL 能展开。

#### Scenario: 双击标题行折叠与展开

- **WHEN** 面板展开，用户双击「文档属性」标题行文字
- **THEN** 面板折叠；再次双击标题行 SHALL 展开

#### Scenario: 双击标题行空白区

- **WHEN** 面板展开，用户双击标题行内非控件的空白区
- **THEN** 面板折叠；再次双击 SHALL 展开

#### Scenario: 单击空白区不误触发

- **WHEN** 面板展开，用户单击标题行空白区
- **THEN** 面板 SHALL 保持展开，SHALL NOT 折叠

#### Scenario: 双击控件不触发标题行切换

- **WHEN** 用户双击倒三角或「更多」按钮
- **THEN** 仅控件自身行为生效（倒三角切换折叠 / 更多打开菜单），标题行切换 SHALL NOT 额外触发

### Requirement: footer 托管日期顺序

footer 的两个托管日期 SHALL 按「修改日期（`updated`，下角标 M）在前、创建日期（`created`，下角标 C）在后」的顺序从左到右展示。下角标标记 SHALL 随各自日期移动（M 跟随修改日期、C 跟随创建日期），标记样式与对齐 SHALL 保持不变。仅托管日期文档与含托管日期的文档 footer 均适用。

#### Scenario: 修改日期在前

- **WHEN** 文档含 `created` 与 `updated`，用户查看 footer
- **THEN** 从左到右 SHALL 依次为修改日期（M）、创建日期（C）

#### Scenario: 标记随日期移动

- **WHEN** footer 两日期顺序为修改在前、创建在后
- **THEN** 修改日期的下角标 SHALL 为 M，创建日期的下角标 SHALL 为 C，样式与对齐不变

### Requirement: 文档属性标题栏高度

文档属性面板 B 精排双列形态的标题栏（`.dpb-b-head`）高度 SHALL 为原实现约一半：取值 `--dpb-head-height`（`docs/design/system/spec.md` §7.2，18px，容差 ±2px）；标题栏内折叠三角与「更多」按钮热区 SHALL 高度 ≥ 18px 且可点击；标题「文档属性」SHALL 单行完整显示、SHALL NOT 被裁剪；A 一行条形态标题行 SHALL 维持既有高度不变。

#### Scenario: 标题栏高度减半

- **WHEN** 用户在编辑态或预览态打开 B 精排文档属性面板
- **THEN** `.dpb-b-head` 计算高度 SHALL 为 18px（容差 ±2px），较改前约 36px 减半；标题文字 `scrollHeight` SHALL ≤ `clientHeight`

#### Scenario: 标题栏控件仍可操作

- **WHEN** 用户点击标题栏折叠三角或「更多」按钮
- **THEN** 面板 SHALL 切换折叠/展开或弹出更多菜单，控件未被标题栏裁剪或不可点

