## ADDED Requirements

### Requirement: 托管日期样式（斜体 + C/M 下角标）

footer 的托管日期值 SHALL 以斜体渲染；日期文本后 SHALL 带下角标 `C`（创建）/ `M`（修改）；SHALL NOT 显示「创建」「修改」汉字；托管日期字号 SHALL 与「添加字段」控件一致（沿用 #2362 口径）。托管日期仍 SHALL 只读、带锁图标、不纳入关爱缩放。

#### Scenario: 斜体 + 下角标

- **WHEN** 用户查看 footer 的创建 / 修改日期
- **THEN** 日期值 SHALL 为斜体，日期后 SHALL 显示下角标 `C` / `M`，SHALL NOT 出现「创建」「修改」汉字

#### Scenario: 字号一致

- **WHEN** 用户测量 footer 托管日期文字与「添加字段」控件文字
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

字段名录入框 SHALL 默认约 8 个汉字宽；内容超长时 SHALL 随内容增长，且 SHALL 受既有最大宽约束；编辑态 SHALL 提供一键清除（×），清除后 SHALL 保持焦点。

#### Scenario: 8 汉字起宽与增长

- **WHEN** 用户打开字段名录入框
- **THEN** 录入框默认宽度 SHALL 约等于 8 个汉字；输入更长名时宽度 SHALL 增大且不超过既有最大宽

#### Scenario: 一键清除保持焦点

- **WHEN** 用户在编辑态点击清除（×）
- **THEN** 录入框内容 SHALL 清空，焦点 SHALL 仍在录入框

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
