## ADDED Requirements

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
