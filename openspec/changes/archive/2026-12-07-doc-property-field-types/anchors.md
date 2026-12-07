# 验收锚点 — doc-property-field-types

锚点来源：spec issue #2182 + 维护者 2026-12-06 反馈 + 截图（无属性脱离 1/2、日期时间输入框）+ design.md 决策。R-1…R-12 对应 tasks.md 1.1–8.1。

## R-1 类型注册表与枚举地基

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-1.1 | exact | 类型注册表条目数 | 14 | #2182 用户原话1 / design D1 |
| A-1.2 | exact | TS 注册表 id 与 Rust 两处白名单的差异数 | 0 | design D2 / spec P-3 |

## R-2 标签 / 复选框 / 开关

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-2.1 | exact | 标签字段写回 YAML 后数组项数 | 2 | #2182 用户原话1 / spec P-3 |
| A-2.2 | exact | 复选框 true 时显示字符 | "☑" | spec P-3 |
| A-2.3 | state-machine | 开关切换：aria-checked true→false | true→false | spec P-3 |

## R-3 链接与联系类型

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-3.1 | exact | 非法网址被拒绝的写回次数 | 0 | spec P-3 |
| A-3.2 | exact | 电子邮件显示态 mailto 链接节点数 | 1 | spec P-3 |
| A-3.3 | exact | 电话显示态 tel 链接节点数 | 1 | spec P-3 |

## R-4 单选 / 多选稳定哈希配色

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-4.1 | exact | 删除中间选项后其余选项颜色变化数 | 0 | #2182 决策2 / design D5 |
| A-4.2 | exact | 选项菜单行与值胶囊色索引差异数 | 0 | design D5 |

## R-5 文件和媒体

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-5.1 | exact | 文件选择框返回 2 个文件后字段数组项数 | 2 | #2182 决策4 / design D1 |
| A-5.2 | exact | 单击文件媒体值区触发的文件选择框调用次数 | 1 | #2182 用户原话4 |

## R-6 内联字段选择区

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-6.1 | exact | 选择区渲染的类型项数 | 14 | #2182 用户原话5 / spec 添加字段控件区 |
| A-6.2 | exact | 选择区顶边与首个字段行顶边之差（px） | 0 | #2182 用户原话5 / design D6 |
| A-6.3 | exact | 关闭选择区后文档内容变化字节数 | 0 | spec 添加字段控件区 |

## R-7 日期时间面板 v2

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-7.1 | exact | 时分滚轮同时可见行数下限 | 7 | #2182 截图 / design D7 |
| A-7.2 | state-machine | 点击面板后 Esc：打开→关闭 | 打开→关闭 | #2182 用户原话10 |
| A-7.3 | exact | 日期时间输入框最小宽度（ch） | 18 | #2182 截图 / design D7 |
| A-7.4 | exact | 顶部箭头与日历首末列中心差上限（px） | 2 | #2182 截图 / design D7 |

## R-8 预览折叠与无 frontmatter 嵌入

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-8.1 | exact | 预览态折叠三角计算 opacity | 1 | #2182 用户原话7 / spec P-1 |
| A-8.2 | exact | 无 frontmatter 预览时属性块位于预览正文流之外的节点数 | 0 | #2182 截图 / spec P-1 |
| A-8.3 | exact | 预览折叠后文档内容变化字节数 | 0 | spec 控件悬停显隐与折叠淡出 |

## R-9 B 模式值区整列可点

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-9.1 | exact | 点击值列空白后进入录入态的次数 | 1 | #2182 用户原话8 / spec 值区整列可点 |
| A-9.2 | exact | 扩展热区前后行高差（px） | 0 | spec 值区整列可点 |

## R-10 footer 收口

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-10.1 | exact | footer 内「N 个字段」计数节点数 | 0 | #2182 用户原话11 / spec P-10 |
| A-10.2 | exact | 托管日期与 footer 上下内缘中心差上限（px） | 1 | #2182 用户原话11 |

## R-11 created / updated 回退与首次保存

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-11.1 | exact | 打开缺失键文档时写回次数 | 0 | #2182 决策12 / design D11 |
| A-11.2 | exact | 首次保存后写入的缺失键数 | 2 | #2182 决策12 |
| A-11.3 | exact | 已存在键被覆盖的次数 | 0 | design D11 |

## R-12 集成验收与交付

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-12.1 | exact | `scripts/verify.sh` 退出码 | 0 | design / quality-gates |
| A-12.2 | exact | 单测失败数 | 0 | design / quality-gates |
