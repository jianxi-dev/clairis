## MODIFIED Requirements

### Requirement: P-3 字段类型系统与智能编辑

字段 SHALL 支持十二类用户可选类型：文本、数字、日期、日期时间、标签、单选、多选、开关、网址、文件和媒体、电话、电子邮件；并保留「列表（`[[` 文档链接）」作为兼容类型（合计 13 个可选项）。类型选择器 SHALL 为字段名前的无边框纯图标（全类型图标经 `src/ui/icons.ts` 注册表渲染，24×24、描边 1.7px），点击弹出图标+文字菜单直选；**修改字段类型菜单 SHALL NOT 列出「单选」**（与新增字段选择区口径一致），其余十二类 + 列表共 12 项；既有单选字段 SHALL 继续按单选语义显示与编辑。值编辑器 SHALL 按类型智能渲染：文本框（超 40 字符自动切多行文本域）、数字框、日期选择、日期时间选择、标签胶囊、单选双通道、多选菜单、布尔开关、网址/电话/电子邮件文本框、文件选择器、`[[` 文档链接菜单。**单选 SHALL 支持直接键入并提交（Enter / 失焦）与 ▾ 选项菜单双通道**，SHALL NOT 出现菜单打不开；键入值写回字符串。**复选框类型 SHALL NOT 出现在注册表、选择区、类型菜单与模板类型下拉中**；旧 `checkbox` 覆盖、旧 `propTemplates` / `propAliasMap` 模板 / 别名配置读取时 SHALL 归一为 `boolean`，Rust 白名单仅为向后兼容加载保留 `checkbox`。多选与列表的值区输入框 SHALL 只在编辑态渲染，非编辑态 SHALL NOT 渲染常驻输入框；列表保留 `[[` 文档链接语义。**复选、列表、标签三类 chip 编辑器 SHALL 在点击值区进入编辑态后才渲染输入框；Enter 确认后 SHALL 提交该项并保留输入框聚焦、继续弹出已有项菜单，供连续录入；Esc / 失焦 / 点击外部 SHALL 退出编辑态并隐藏输入框**。**日期与日期时间字段在编辑态的值区 SHALL 渲染为可编辑文本控件**：点击值区 SHALL 打开自绘面板；值区 SHALL 接受直接键入与粘贴；控件 SHALL 与面板同处既有 `DatetimeEditor`，SHALL NOT 新建第二个选择器，SHALL NOT 使用原生 `date` / `time` 控件。**日期时间字段 SHALL 提供单一面板选择器**（一个 popover 内同时完成日期与时间选择）：面板 SHALL 含月历网格（选日期）与紧邻日历右侧的时分滚轮列（选时间）；提交时 SHALL 把日期与时间组合为 `YYYY-MM-DDTHH:mm`，SHALL NOT 使用分离的「日期控件 + 时间控件」双控件，SHALL NOT 使用文本步进框 + 上下箭头的旧式时分控件。日期字段保持仅日期（不扩时间）。**日期字段单击日历日格 SHALL 立即写回所选 `YYYY-MM-DD` 并关闭面板**（「今天」同路径），该次选择 SHALL 只写回一次，SHALL NOT 因随后的失焦或外部点击重复提交；**日期时间字段的日格与时分操作 SHALL 只改草稿、SHALL NOT 提前提交**。**双击值区 SHALL 打开面板并把焦点移到时分输入（日期时间）或日历日格（日期），SHALL NOT 触发保存**。面板 SHALL 键盘可达（Tab 在月历与时分控件间移动、Enter 提交、Esc 取消）；日期时间面板内操作 SHALL NOT 触发提前提交，SHALL 沿用既有值编辑器 onBlur 提交链路（面板关闭或失焦时提交）；日期字段的日格单击是显式例外。写回前 SHALL 按类型做 YAML 合法性校验（数字为数值字面量、布尔为 `true/false`、日期为 `YYYY-MM-DD`、日期时间为 `YYYY-MM-DDTHH:mm`），非法输入 SHALL 还原原值并提示；**日期与日期时间的空输入 SHALL 视为合法空值并写回空值**（SHALL NOT 补「今天」、SHALL NOT 渲染 `—`）；**日期输入 SHALL 接受 `YYYY-MM-DD` 与 `YYYY/MM/DD` 并归一化为 `YYYY-MM-DD`；日期时间输入 SHALL 接受 `T` 或空格分隔、可选秒、以及以 `/` 分隔的日期部分，并归一化为 `YYYY-MM-DDTHH:mm`（秒为 `00` 时省略，秒非 `00` 时保留 `:ss`）**；**Enter / 失焦 SHALL 保存，Esc SHALL 回退原值，一次提交 SHALL 只发生一次**。**空值字段的值节点 SHALL NOT 渲染占位横线（如 `—`）或任何假值文案**，空态只以空白表示。**布尔字段的值内 SHALL NOT 出现「开/关」文字**：显示态与编辑态值内仅保留状态图形（true `◉` / false `○`），状态文案 SHALL 移至 `title` 提示（`已开启` / `已关闭`），编辑态 SHALL 保留 `role="switch"` 与 `aria-checked`/`aria-label` 状态语义。**空值字段与纯字符串字段的类型 SHALL 默认为 `text`**（空串、以及非日期/日期时间的纯字符串都不再回落未知类型；`unknown` 只保留给无法推断的非字符串值）；列表类型字段遇到非数组值时 SHALL 按单元素序列化展示与写回，SHALL NOT 抛错或崩溃。**日期字段 SHALL 改用与日期时间相同的自绘面板**（仅日期、无时分，提交 `YYYY-MM-DD`），SHALL NOT 使用原生 `date` 控件。**日期时间字段的展示格式 SHALL 为 `YYYY-MM-DD HH:mm`**（秒非 `00` 时才附 `:ss`，SHALL NOT 显示毫秒或时区后缀，YAML 原值不改写）。**面板内按 Tab 键 SHALL 在面板控件间移动焦点，SHALL NOT 把 Tab 写入正文**。**值区占位符 SHALL 显示格式（日期 `YYYY-MM-DD`、日期时间 `YYYY-MM-DD HH:mm`），SHALL NOT 使用「选择日期」「选择日期时间」这类动词短语；空字段打开面板时 SHALL 以当前日期与当前时刻预置草稿（时分 SHALL NOT 固定为 00:00）；面板 footer SHALL 含「清除」按钮，点击 SHALL 写回空值并关闭面板**。**日期与日期时间面板底部 SHALL NOT 渲染提示文字**（无 `.dpb-dt-hint`）。**标签字段 SHALL 复用既有标签彩色胶囊与建议输入（P-5），值存储为字符串数组。开关字段 SHALL 沿用既有 ◉/○ 开关。网址、电话、电子邮件字段 SHALL 以文本控件录入并在写回前校验（网址为 http/https URL、电子邮件为邮箱格式、电话为宽松电话字符）；显示态 SHALL 提供可点击或可复制动作。文件和媒体字段 SHALL 以单击打开系统文件选择框的方式录入，值区 SHALL NOT 渲染「添加文件」按钮，值存储为字符串数组（相对库路径或 URL）；本 change SHALL NOT 自动复制附件或生成缩略图。列表字段 SHALL 保留 `[[文档链接` 语义，SHALL NOT 与文件和媒体合并。单选与多选的值胶囊 SHALL 按值名称稳定哈希着色（与标签同一 10 色板），同名同色；选项菜单行 SHALL 使用同一色索引。**

#### Scenario: 类型切换后编辑器随变

- **WHEN** 用户把某字段类型从文本切换为日期
- **THEN** 值编辑器变为日期选择器，切「源码」可核对该键写回为 YAML 日期字面量

#### Scenario: 修改类型菜单隐藏单选

- **WHEN** 用户点击某字段行的类型图标打开修改类型菜单
- **THEN** 菜单 SHALL NOT 出现「单选」项；菜单项数为 12（十二类 + 列表，不含单选）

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

### Requirement: 文档属性默认折叠策略

当文档只有托管日期（`created` / `updated`）字段、或没有任何用户字段时，属性面板 SHALL **完全隐藏**（SHALL NOT 渲染折叠标题行，SHALL NOT 渲染任何面板节点）；当文档存在至少一个用户字段时 SHALL 默认展开。**完全隐藏态 SHALL 在鼠标滑入面板区域时显示面板**（hover 显示），移出后恢复隐藏；该显隐 SHALL NOT 修改文档内容。用户手动展开或折叠后，该手动选择 SHALL 被记住，模式切换（预览 ↔ 编辑）与面板宿主重挂载 SHALL NOT 覆盖它。**本条取代 #2360 的「折叠标题行」口径**：#2360 引入的「折叠态仍渲染折叠标题行（倒三角 + 标题）」自本 change 起 superseded，仅日期 / 无用户字段文档不再显示折叠标题行；P-1 的落位、只读、间距与 CSS 切换语义不变。

#### Scenario: 仅托管日期默认折叠

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠（只显示折叠标题行），SHALL NOT 展开字段区

#### Scenario: 仅托管日期完全隐藏

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏（不渲染折叠标题行、不渲染任何面板节点），SHALL NOT 展开字段区

#### Scenario: 仅托管日期 hover 显示

- **WHEN** 文档只有托管日期且面板完全隐藏，用户把鼠标滑入面板所在区域
- **THEN** 面板 SHALL 显示；鼠标移出后 SHALL 恢复完全隐藏

#### Scenario: 无字段默认折叠

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠

#### Scenario: 无字段完全隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏

#### Scenario: 有用户字段默认展开

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开

#### Scenario: 手动展开不被覆盖

- **WHEN** 面板默认完全隐藏，用户手动展开（hover 显示后点击展开），随后切换预览 / 编辑模式或触发面板重挂载
- **THEN** 面板 SHALL 保持展开，SHALL NOT 回到完全隐藏

## ADDED Requirements

