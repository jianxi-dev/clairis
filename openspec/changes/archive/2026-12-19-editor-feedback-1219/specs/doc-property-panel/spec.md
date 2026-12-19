## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: 文档属性标题栏高度

文档属性面板 B 精排双列形态的标题栏（`.dpb-b-head`）高度 SHALL 为原实现约一半：取值 `--dpb-head-height`（`docs/design/system/spec.md` §7.2，18px，容差 ±2px）；标题栏内折叠三角与「更多」按钮热区 SHALL 高度 ≥ 18px 且可点击；标题「文档属性」SHALL 单行完整显示、SHALL NOT 被裁剪；A 一行条形态标题行 SHALL 维持既有高度不变。

#### Scenario: 标题栏高度减半

- **WHEN** 用户在编辑态或预览态打开 B 精排文档属性面板
- **THEN** `.dpb-b-head` 计算高度 SHALL 为 18px（容差 ±2px），较改前约 36px 减半；标题文字 `scrollHeight` SHALL ≤ `clientHeight`

#### Scenario: 标题栏控件仍可操作

- **WHEN** 用户点击标题栏折叠三角或「更多」按钮
- **THEN** 面板 SHALL 切换折叠/展开或弹出更多菜单，控件未被标题栏裁剪或不可点
