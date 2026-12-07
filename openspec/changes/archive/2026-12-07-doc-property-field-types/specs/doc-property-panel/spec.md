# doc-property-panel 能力增量规格

## MODIFIED Requirements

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

### Requirement: P-3 字段类型系统与智能编辑

字段 SHALL 支持十三类用户可选类型：文本、数字、日期、日期时间、标签、单选、多选、复选框、开关、网址、文件和媒体、电话、电子邮件；并保留「列表（`[[` 文档链接）」作为兼容类型（合计 14 个可选项）。类型选择器 SHALL 为字段名前的无边框纯图标（全类型图标经 `src/ui/icons.ts` 注册表渲染，24×24、描边 1.7px），点击弹出图标+文字菜单直选；菜单 SHALL 列出十三类 + 列表共 14 项。值编辑器 SHALL 按类型智能渲染：文本框（超 40 字符自动切多行文本域）、数字框、日期选择、日期时间选择、标签胶囊、单选菜单、多选菜单、方形复选框、布尔开关、网址/电话/电子邮件文本框、文件选择器、`[[` 文档链接菜单。**下拉与复选 SHALL 使用选项编辑器（SHALL NOT 回落为自由文本框，SHALL NOT 复用 `[[` 文档链接编辑器）：下拉点开列出现有选项（来源 = 已打开页签中同键出现过的值，SHALL NOT 新增配置或持久化键）并允许底部输入行新增选项，当前值高亮；复选为多选同构。复选与列表的值区输入框 SHALL 只在编辑态渲染，非编辑态 SHALL NOT 渲染常驻输入框；列表保留 `[[` 文档链接语义**。**复选、列表、标签三类 chip 编辑器 SHALL 在点击值区进入编辑态后才渲染输入框；Enter 确认后 SHALL 提交该项并保留输入框聚焦、继续弹出已有项菜单，供连续录入；Esc / 失焦 / 点击外部 SHALL 退出编辑态并隐藏输入框**。**日期与日期时间字段在编辑态的值区 SHALL 渲染为可编辑文本控件**：点击值区 SHALL 打开自绘面板；值区 SHALL 接受直接键入与粘贴；控件 SHALL 与面板同处既有 `DatetimeEditor`，SHALL NOT 新建第二个选择器，SHALL NOT 使用原生 `date` / `time` 控件。**日期时间字段 SHALL 提供单一面板选择器**（一个 popover 内同时完成日期与时间选择）：面板 SHALL 含月历网格（选日期）与紧邻日历右侧的时分滚轮列（选时间）；提交时 SHALL 把日期与时间组合为 `YYYY-MM-DDTHH:mm`，SHALL NOT 使用分离的「日期控件 + 时间控件」双控件，SHALL NOT 使用文本步进框 + 上下箭头的旧式时分控件。日期字段保持仅日期（不扩时间）。**日期字段单击日历日格 SHALL 立即写回所选 `YYYY-MM-DD` 并关闭面板**（「今天」同路径），该次选择 SHALL 只写回一次，SHALL NOT 因随后的失焦或外部点击重复提交；**日期时间字段的日格与时分操作 SHALL 只改草稿、SHALL NOT 提前提交**。**双击值区 SHALL 打开面板并把焦点移到时分输入（日期时间）或日历日格（日期），SHALL NOT 触发保存**。面板 SHALL 键盘可达（Tab 在月历与时分控件间移动、Enter 提交、Esc 取消）；日期时间面板内操作 SHALL NOT 触发提前提交，SHALL 沿用既有值编辑器 onBlur 提交链路（面板关闭或失焦时提交）；日期字段的日格单击是显式例外。写回前 SHALL 按类型做 YAML 合法性校验（数字为数值字面量、布尔为 `true/false`、日期为 `YYYY-MM-DD`、日期时间为 `YYYY-MM-DDTHH:mm`），非法输入 SHALL 还原原值并提示；**日期与日期时间的空输入 SHALL 视为合法空值并写回空值**（SHALL NOT 补「今天」、SHALL NOT 渲染 `—`）；**日期输入 SHALL 接受 `YYYY-MM-DD` 与 `YYYY/MM/DD` 并归一化为 `YYYY-MM-DD`；日期时间输入 SHALL 接受 `T` 或空格分隔、可选秒、以及以 `/` 分隔的日期部分，并归一化为 `YYYY-MM-DDTHH:mm`（秒为 `00` 时省略，秒非 `00` 时保留 `:ss`）**；**Enter / 失焦 SHALL 保存，Esc SHALL 回退原值，一次提交 SHALL 只发生一次**。**空值字段的值节点 SHALL NOT 渲染占位横线（如 `—`）或任何假值文案**，空态只以空白表示。**布尔字段的值内 SHALL NOT 出现「开/关」文字**：显示态与编辑态值内仅保留状态图形（true `◉` / false `○`），状态文案 SHALL 移至 `title` 提示（`已开启` / `已关闭`），编辑态 SHALL 保留 `role="switch"` 与 `aria-checked`/`aria-label` 状态语义。**空值字段与纯字符串字段的类型 SHALL 默认为 `text`**（空串、以及非日期/日期时间的纯字符串都不再回落未知类型；`unknown` 只保留给无法推断的非字符串值）；列表类型字段遇到非数组值时 SHALL 按单元素序列化展示与写回，SHALL NOT 抛错或崩溃。**日期字段 SHALL 改用与日期时间相同的自绘面板**（仅日期、无时分，提交 `YYYY-MM-DD`），SHALL NOT 使用原生 `date` 控件。**日期时间字段的展示格式 SHALL 为 `YYYY-MM-DD HH:mm`**（秒非 `00` 时才附 `:ss`，SHALL NOT 显示毫秒或时区后缀，YAML 原值不改写）。**面板内按 Tab 键 SHALL 在面板控件间移动焦点，SHALL NOT 把 Tab 写入正文**。**值区占位符 SHALL 显示格式（日期 `YYYY-MM-DD`、日期时间 `YYYY-MM-DD HH:mm`），SHALL NOT 使用「选择日期」「选择日期时间」这类动词短语；空字段打开面板时 SHALL 以当前日期与当前时刻预置草稿（时分 SHALL NOT 固定为 00:00）；面板 footer SHALL 含「清除」按钮，点击 SHALL 写回空值并关闭面板**。**日期与日期时间面板底部提示（`.dpb-dt-foot` 内的 `.dpb-dt-hint`）SHALL 默认隐藏（`opacity: 0`），指针进入 `.dpb-dt-hint` 文字自身区域（`:hover`）或该文字获得键盘焦点（`:focus-visible`）时 SHALL 显现；footer 行的其他区域悬停 SHALL NOT 触发；显隐 SHALL 只改透明度，SHALL NOT 改变 footer 与面板高度（无回流）**；两个选择器共用同一 footer，SHALL 一致生效；既有 Esc 取消 / Enter 保存 / 点击外部保存行为 SHALL 不变。 **标签字段 SHALL 复用既有标签彩色胶囊与建议输入（P-5），值存储为字符串数组。复选框字段 SHALL 以方形勾选框呈现（true 勾选 / false 空框），开关字段 SHALL 沿用既有 ◉/○ 开关；二者 YAML 存储同为布尔值。网址、电话、电子邮件字段 SHALL 以文本控件录入并在写回前校验（网址为 http/https URL、电子邮件为邮箱格式、电话为宽松电话字符）；显示态 SHALL 提供可点击或可复制动作。文件和媒体字段 SHALL 以单击打开系统文件选择框的方式录入，值存储为字符串数组（相对库路径或 URL）；本 change SHALL NOT 自动复制附件或生成缩略图。列表字段 SHALL 保留 `[[文档链接` 语义，SHALL NOT 与文件和媒体合并。单选与多选的值胶囊 SHALL 按值名称稳定哈希着色（与标签同一 10 色板），同名同色；选项菜单行 SHALL 使用同一色索引。**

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

#### Scenario: 日期面板底部提示悬停显现

- **WHEN** 用户打开日期或日期时间选择器，指针未进入底部 footer
- **THEN** 底部提示「Esc 取消 · Enter 保存 · 点击外部保存」SHALL 不可见（计算 `opacity` 为 0）；指针进入 footer 任意位置或 footer 内元素获焦时 SHALL 可见；footer 高度保持不变，Esc / Enter / 点击外部保存行为不变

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

### Requirement: P-10 A/B 视觉锚点

面板视觉 SHALL 遵守设计系统：面板 SHALL 为**圆角卡片**内联在正文顶端，其宽度 SHALL 对齐正文测量宽度（`--type-measure` 口径），并随窗口宽度收缩；极端窄宽下字段 SHALL 换行而非横向溢出。卡片结构 SHALL 为：标题行（标题 + 标签胶囊 + 「+标签」）、操作行（添加字段 / 模板 / 全选 / 形态切换）、字段胶囊区、锁定字段区。A 一行条 / B 精排双列两态共享同一字段顺序与操作引擎；字段行采用 P-4 的单行胶囊结构（类型图标 | 字段名 | 值 | 叉号），A 胶囊列间距取设计系统 token（行手柄悬停显示于胶囊左外侧，不占布局）。**A 一行条字段胶囊 SHALL 为紧凑高度（垂直内距使胶囊高度 ≈ 文字行高 + 4px，取 `--dpb-chip-height`），SHALL NOT 继承正文行高形成大片留白**。**右侧按钮顺序两态一致**：A 与 B SHALL 均为「添加字段 → 模板 → 全选 → 形态切换」；折叠控件 SHALL NOT 位于右侧工具条，添加字段按钮索引 SHALL 为 0；**原「A 模式新建字段按钮位于末位」条款 SHALL 废止**。**footer 两态一致**：A 与 B 的底部 footer 在本 change 起 SHALL NOT 渲染「N 个字段」计数，仅保留右对齐的托管日期；**原「计数在左、托管日期在右」及「A footer 日期在左、计数在右」条款均 SHALL 废止**。**B 精排双列标签列 SHALL 固定为 8 个汉字宽（取 `--dpb-label-width`），名称左对齐、值列左对齐且各行左缘统一；任一名称超过 8 字时 SHALL 显示全名（SHALL NOT 省略），该列按面板内最长实际名称统一加宽，所有值列随之后移**；列间 SHALL NOT 渲染竖向分隔线。A 一行条胶囊遵循同一优先级：字段名在 cap 内完整显示、超出才省略号，值让位换行。**字段名与值字号 SHALL 随正文字号**（⌘+/- 同步变化），**字段值字重 SHALL 为常规（非粗体）**，**面板标题字号 SHALL 固定、不跟随正文字号**。**形态切换图标 SHALL 为字形语义**：A = L 形（左侧竖笔 + 底横向右伸出），B = T 形（顶横左右伸出 + 居中竖笔）。字段值两行截断（超两行隐藏）；**值被截断（两行截断或胶囊宽度截断）时 SHALL 以 `title` 属性暴露完整文本，A/B 两态一致**；B 预览态每行渲染静态类型图标并保持列位对齐；底部统计（「N 个字段」）SHALL NOT 渲染。**footer 垂直内距 SHALL 取 design-system §3 间距刻度**；**footer 行高 SHALL 收至 `--dpb-footer-height`（约为上一版一半），SHALL NOT 因计数移除改变布局高度**；**预览态 SHALL NOT 渲染字段计数**；托管日期仍右对齐、垂直居中。

#### Scenario: 面板宽度跟随正文

- **WHEN** 用户在 1280 / 900 / 640 / 300 四档视口查看面板
- **THEN** 卡片宽度 SHALL 等于 `--type-measure`（容差 ≤2px），且页面横向溢出宽度 SHALL 为 0

#### Scenario: 窄宽换行不溢出

- **WHEN** 窗口宽度收缩到 300px
- **THEN** 面板内字段 SHALL 换行排列，SHALL NOT 出现横向滚动或裁切

#### Scenario: 按钮顺序两态一致

- **WHEN** 用户分别在 B 模式与 A 模式查看标题右侧按钮区
- **THEN** 两态按钮顺序 SHALL 均为「添加字段 → 模板 → 全选 → 形态切换」，添加字段按钮索引 SHALL 为 0；折叠控件 SHALL NOT 位于右侧工具条

#### Scenario: 新建字段按钮位次

- **WHEN** 用户分别在 B 模式与 A 模式查看标题右侧按钮区
- **THEN** 两态新建字段按钮索引 SHALL 均为 0（原「A 模式末位」口径已废止）

#### Scenario: footer 顺序两态一致

- **WHEN** 用户分别在 A / B 两态查看面板底部 footer
- **THEN** footer SHALL 只显示右对齐的托管日期，SHALL NOT 渲染「N 个字段」计数；托管日期 SHALL 在 footer 内容盒内垂直居中

#### Scenario: 字号跟随正文

- **WHEN** 用户按 ⌘+ / ⌘- 调整正文字号
- **THEN** 字段名与值的计算字号 SHALL 随正文字号同步变化，面板标题字号 SHALL 保持固定

#### Scenario: 形态切换图标语义

- **WHEN** 用户查看形态切换图标
- **THEN** A（L）形态 SHALL 为 L 形（左侧竖笔 + 底横向右伸出），B（T）形态 SHALL 为 T 形（顶横左右伸出 + 居中竖笔）

#### Scenario: B 预览态列位

- **WHEN** 用户在预览态查看 B 样式面板
- **THEN** 每行仍为胶囊结构（手柄/删除为占位），类型图标为静态不可点击，值列左缘对齐

#### Scenario: 截断值 title 全文

- **WHEN** 某字段值被两行截断或胶囊宽度截断
- **THEN** A/B 两态该值节点的 `title` SHALL 等于完整显示文本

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

- **WHEN** 用户在预览态查看 footer 计数
- **THEN** 字段计数 SHALL NOT 渲染；托管日期仍右对齐并在 footer 内垂直居中

#### Scenario: footer 日期垂直居中

- **WHEN** 用户在 A 或 B 模式查看含 `created` / `updated` 的文档 footer
- **THEN** 托管日期 SHALL 在 footer 内容盒内垂直居中（与 footer 上下内缘的中心差 ≤1px），且 SHALL NOT 渲染「N 个字段」计数

### Requirement: 添加字段控件区

编辑态点「添加字段」SHALL 在属性卡片内、字段行之上展开**字段选择区**（与选中操作条同一横向带），SHALL NOT 使用锚定浮层菜单或面板左侧停靠。选择区 SHALL 为十三类 + 列表共 14 项，按「基础 / 选择 / 链接与联系 / 媒体」分组，每项复用类型注册表的图标与文案；窄窗 SHALL 换行排列，SHALL NOT 横向溢出。用户单击某项 SHALL 在字段末尾插入对应类型的空字段并进入字段名编辑态，选择区 SHALL 保持展开以支持连续添加；用户把某项拖入字段区的落点后，SHALL 在该位置插入对应类型的空字段并进入字段名编辑态，拖拽落点 SHALL 复用现有行排序的落点计算，拖拽开始 SHALL 收起选择区。插入 SHALL 是一次可撤销的单一事务写回。选择区 SHALL 通过自身关闭按钮、Esc、或再次点击「添加字段」关闭；点击选择区外部 SHALL NOT 关闭；关闭与展开 SHALL NOT 修改文档内容。选择区在预览态 SHALL NOT 渲染。**页签右键菜单 SHALL 提供「添加字段」命令**，点击后打开该页签文档的选择区并滚入视野、关闭菜单；分屏下 SHALL 只打开被右键页签对应文档的面板。

#### Scenario: 控件区展开

- **WHEN** 用户点击「添加字段」
- **THEN** 选择区 SHALL 出现在属性卡片内、字段行之上，含 14 项、分组排列、每项带类型图标与文案；SHALL NOT 出现锚定浮层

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

托管日期（`created` / `updated`）SHALL 经 `isManagedDateKey` 从可编辑字段列表排除，SHALL NOT 作为字段行渲染。两日期 SHALL 以**只读形式**展示，带锁图标、SHALL NOT 出现输入框、SHALL NOT 可点击编辑。**新增值区输入能力 SHALL NOT 作用于托管日期**：`created` / `updated` SHALL NOT 渲染文本输入、SHALL NOT 接受键入或粘贴、双击 SHALL NOT 打开日期面板。**A 一行条模式与 B 精排双列模式的 footer SHALL 一致：SHALL NOT 渲染「N 个字段」计数，只显示右对齐、垂直居中的托管日期**（日期存在才追加）。**锁图标尺寸 SHALL 小于其他面板图标一档**。日期 SHALL 使用更浅一档颜色。日期值 SHALL 优先取自 frontmatter。**frontmatter 缺失对应键时，面板 SHALL 以文件元信息回退展示**：`created` 取文件创建时间（不可用回落修改时间），`updated` 取文件修改时间；回退值 SHALL 只读、带同一锁图标，SHALL NOT 在打开文档时写回文件。**用户首次保存该文档时，缺失的 `created` / `updated` SHALL 与正文写入同一可撤销事务**：`created` 取创建时间（回落修改时间），`updated` 取保存时刻；已存在的键 SHALL NOT 被覆盖。日期与计数 SHALL 使用更浅一档颜色；footer 悬停或聚焦时 SHALL 恢复可读对比。

#### Scenario: A 模式 footer 左侧只读日期

- **WHEN** 用户在 A 一行条模式查看含 `created` / `updated` 的文档
- **THEN** 底部 footer SHALL 只显示右对齐、垂直居中的创建/修改日期，带锁图标，无可编辑输入框，且 SHALL NOT 渲染「N 个字段」计数

#### Scenario: B 模式备注行右侧只读日期

- **WHEN** 用户在 B 精排双列模式查看含 `created` / `updated` 的文档
- **THEN** footer SHALL 显示右对齐、垂直居中的两日期，带锁图标，无可编辑输入框，且 SHALL NOT 渲染计数

#### Scenario: 托管日期排除出字段行

- **WHEN** 文档含 `created` / `updated`
- **THEN** 两日期 SHALL NOT 作为字段行渲染

#### Scenario: 缺失日期不渲染空壳

- **WHEN** 文档 frontmatter 缺失 `created` / `updated`，用户打开该文档
- **THEN** footer SHALL 以文件创建时间（不可用回落修改时间）与修改时间只读展示两个日期，带锁图标；SHALL NOT 在打开时写回文件

#### Scenario: 首次保存写回缺失日期

- **WHEN** 文档缺失 `created` / `updated`，用户修改正文并保存
- **THEN** 两个键 SHALL 与正文在同一可撤销事务中写入：`created` 为创建时间（回落修改时间），`updated` 为保存时刻；已存在的键 SHALL NOT 被覆盖

#### Scenario: 锁图标更小且计数弱化

- **WHEN** 用户查看 footer 的锁图标
- **THEN** 锁图标渲染尺寸 SHALL 小于其他面板图标一档

#### Scenario: footer 两态一致且计数恒显示

- **WHEN** 用户在 A 一行条模式或 B 精排双列模式查看含 `created` / `updated` 的文档
- **THEN** 两态 footer SHALL 一致：SHALL NOT 渲染「N 个字段」计数，只显示右对齐、垂直居中的托管日期（本 change 起计数移除），带锁图标，无可编辑输入框

#### Scenario: 托管日期无输入与双击入口

- **WHEN** 用户在编辑态对 footer 的 `created` / `updated` 键入、粘贴或双击
- **THEN** SHALL NOT 出现文本输入框或日期面板，日期值 SHALL 保持不变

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

## ADDED Requirements

### Requirement: 值区整列可点（B 模式）

B 精排双列模式下，标签、列表、多选（以及采用 chip 值区的字段）的值编辑器 SHALL 填满值列（`1fr` 轨道）的整块可点区域；点击值列内任意空白 SHALL 进入录入态，SHALL NOT 仅限胶囊本体或输入框附近的小区域。A 一行条模式的 chip 值区 SHALL 同样吃掉胶囊内剩余宽度。非编辑态的整列点击热区 SHALL 保持行高，SHALL NOT 改变行高或列宽。预览态 SHALL NOT 进入编辑。

#### Scenario: B 模式空白点击进入录入

- **WHEN** 用户在 B 模式的标签 / 列表 / 多选值列内、胶囊之外的空白处点击
- **THEN** SHALL 进入该值的录入态并渲染输入框

#### Scenario: A 模式胶囊内空白可点

- **WHEN** 用户在 A 模式某个 chip 类值胶囊内的空白处点击
- **THEN** SHALL 进入该值的录入态

#### Scenario: 热区不改变行高

- **WHEN** 值区点击热区扩展后测量字段行
- **THEN** 行高与列宽 SHALL 与扩展前一致（中心差 ≤1px）

#### Scenario: 预览态不响应

- **WHEN** 用户在预览态点击值列空白
- **THEN** SHALL NOT 进入录入态

### Requirement: 日期时间面板 v2

日期与日期时间面板 SHALL 满足：① 时分滚轮容器 SHALL 为竖胶囊形（全圆角），可见行数 SHALL 不少于 7 行，SHALL NOT 只在顶部显示少量行；② 时分滚轮与方向键 SHALL 支持循环（23→00、00→23；59→00、00→59）；③ 顶部左右切换控件 SHALL 与月历首/末日期列对齐；④ 面板内任意控件被点击后，按 Esc SHALL 取消并关闭面板（SHALL NOT 因焦点离开输入框而失效）；⑤ 底部提示 SHALL 保留全文「Esc 取消 · Enter 保存 · 点击外部保存」，仅「点击外部保存」文字自身区域 hover 或获焦时整条提示显现，其余区域 SHALL NOT 触发，移出即隐藏；⑥ 日期输入框 SHALL 至少 12ch 宽、日期时间输入框至少 18ch 宽，且宽度 SHALL 计入内边距与边框，SHALL NOT 裁切数字。

#### Scenario: 滚轮可见行数

- **WHEN** 用户打开日期时间面板
- **THEN** 小时与分钟滚轮 SHALL 各自至少同时可见 7 行，容器为竖胶囊形

#### Scenario: 时分循环

- **WHEN** 用户在 23 时继续向下滚动、或在 00 时继续向上滚动（分钟同理）
- **THEN** 值 SHALL 回绕到 00 / 23（分钟回绕到 00 / 59），不停止在端点

#### Scenario: 顶部箭头对齐日历列

- **WHEN** 用户查看面板顶部
- **THEN** 左 ‹ 与月历首个日期列左缘对齐、右 › 与末个日期列右缘对齐（容差 ≤2px）

#### Scenario: 点击面板后 Esc 关闭

- **WHEN** 用户点击面板内的日历日格 / 滚轮 / 今天 / 清除，随后按 Esc
- **THEN** 面板 SHALL 关闭并取消本次编辑；SHALL NOT 需要先点回输入框

#### Scenario: 提示仅短语触发

- **WHEN** 指针进入「点击外部保存」文字自身区域或该文字获焦
- **THEN** 整条提示「Esc 取消 · Enter 保存 · 点击外部保存」SHALL 显现；指针进入 footer 其他区域 SHALL NOT 触发；移出该文字区域 SHALL 隐藏

#### Scenario: 输入框不裁切

- **WHEN** 日期时间值区显示 `2026-12-26T18:30`
- **THEN** 输入框 SHALL 完整显示全部字符（含末尾分钟），SHALL NOT 出现裁切或重叠

### Requirement: 选项值稳定哈希配色

单选与多选的值胶囊 SHALL 按值名称稳定哈希着色，复用标签的 10 色板与 `tagColor` 算法：同名同色，增删其他选项 SHALL NOT 改变既有颜色；选项菜单行 SHALL 使用与值胶囊相同的色索引。SHALL NOT 提供手工改色。

#### Scenario: 稳定哈希配色

- **WHEN** 用户删除单选或多选列表中间的一个选项
- **THEN** 其余选项颜色 SHALL 全部不变

#### Scenario: 菜单与值同色

- **WHEN** 用户打开某个选项菜单并查看已有选项行
- **THEN** 每行色索引 SHALL 与该值胶囊一致

#### Scenario: 无手工改色

- **WHEN** 用户查看单选 / 多选的值胶囊或选项菜单
- **THEN** SHALL NOT 出现手工改色入口
