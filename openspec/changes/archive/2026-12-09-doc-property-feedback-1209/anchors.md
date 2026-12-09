# 验收锚点 — doc-property-feedback-1209

本 change 无独立原型稿，锚点来源为设计条款（design-system）、实现决案与本次一手 e2e 观察。

## R-1 字段胶囊视觉统一

字段类型与字段值胶囊使用同一圆角档；带关闭钮的值胶囊复用标签胶囊的关闭行为。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 类型胶囊与值胶囊圆角相同 | 两者计算样式 border-radius 相等 | design-system:§7.6 |
| A-1.2 | state-machine | 带关闭钮值胶囊悬停才显现关闭钮 | 未悬停关闭钮不占独立宽度，悬停后可见 | e2e:doc-property-panel.spec.ts#capsule |

## R-2 日期时间面板 v4

时分滚轮高度在关爱缩放下不变，循环无空白，时间列与「今天」按钮间距加倍。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 时分滚轮高度不随关爱缩放变化 | 小 / 中 / 大档高度差为 0px | e2e:doc-property-panel.spec.ts#datetime-wheel |
| A-2.2 | state-machine | 59→00 与 00→59 连续循环 | 端点衔接无空白项 | e2e:doc-property-panel.spec.ts#datetime-loop |

## R-3 日期输入字号一致

日期与日期时间输入态字号、行高、内距与显示态一致。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 输入态字号与显示态一致 | font-size 差 ≤ 0.1px | e2e:doc-property-panel.spec.ts#2335 |

## R-4 数字字段图标可辨识

数字字段图标为 123 字形，经注册表与默认图标集同步。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 数字字段图标渲染 123 字形 | 图标 path 等于 ICONS.fieldNumber | src/ui/icons.ts#fieldNumber |

## R-5 列表文档链接显示态

编辑显示态与预览态只渲染文档名，YAML 存储保留 `[[文档名]]`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 编辑态胶囊只显示文档名 | 文本为 设计说明.md，不含 `[[` | e2e:doc-property-panel.spec.ts#2336 |
| A-5.2 | exact | 存储保留链接语法 | 源码含 `[[设计说明.md]]` | e2e:doc-property-panel.spec.ts#2336 |

## R-6 多选点击稳定

单击 / 双击多选 chip 不改变模式、不撤掉面板。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 单击 / 双击多选不切源码 | 面板保持可见，cm-content 不含 choice: | e2e:doc-property-panel.spec.ts#2337 |

## R-7 字段类型覆盖持久化

类型覆盖用稳定键保存，打开 / 保存 / 重命名后保持，不被还原为列表。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | state-machine | 改路径后多选类型保持 | .dpb-opt-chip 计数 2 且 .dpb-link-chip 计数 0 | e2e:doc-property-panel.spec.ts#2337 |

## R-8 单选新增入口收敛

新增字段选择区不提供单选；既有单选字段继续可用。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 新增选择区无单选 | 调色板项 12 且无 data-type=select | e2e:doc-property-panel.spec.ts#2338 |
| A-8.2 | state-machine | 存量单选字段仍可展示与编辑 | 行类型 title 含 单选，可进入输入 | e2e:doc-property-panel.spec.ts#2338 |
