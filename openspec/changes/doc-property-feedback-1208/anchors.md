# 验收锚点 — doc-property-feedback-1208

锚点来源：spec issue #2286 首评七列对账表（用户 2026-12-08 确认）+ 7 张原始截图 + design D1–D15 + design-system §2.1 / §2.3 / §5 / §7.2 / §7.6。

## R-1 模式收口（A 停用 + 固定 B）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 设置页「显示样式」子块存在数 | 0 | 用户 A「设置中…去掉」 |
| A-1.2 | exact | 标题栏 L/T 切换图标存在数 | 0 | 用户 A「切换按钮都去掉」 |
| A-1.3 | state-machine | 旧配置 `docPropertyVariant: A` 启动后面板形态 | A → B | design D1 |
| A-1.4 | exact | `docPropertyVariant` / `displayStyle` 存储字段保留数 | 2 | 用户 A「后续根据需要再定」 |

## R-2 类型注册表 13 项 + 旧覆盖归一 + 图标

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | `PROP_FIELD_TYPES` 项数 | 13 | 用户 #9「复选字段先取消」 |
| A-2.2 | exact | 注册表含 `checkbox` | 0 | 用户 #9 |
| A-2.3 | state-machine | 旧 `checkbox` 覆盖读取后字段类型 | checkbox → boolean | design D2 |
| A-2.4 | exact | 数字字段图标 path 笔画数 | ≤6 | design-system §2.1 |
| A-2.5 | exact | 文件字段图标概念键 | `"attachment"` | design D13 |
| A-2.6 | state-machine | 旧 `checkbox` 模板 / 别名配置加载后字段类型渲染为布尔开关；校验错误数 | 0 | design D2 |
| A-2.7 | exact | Rust 两处 `check_enum` 白名单含 legacy `checkbox` | 1 | design D2（旧配置可加载） |
| A-2.8 | exact | Rust 模板白名单精确集 == 注册表 13 + `unknown` + legacy `checkbox` | 1 | design D2 |
| A-2.9 | exact | Rust 别名白名单精确集 == 注册表 13 + legacy `checkbox` | 1 | design D2 |

## R-3 日期/日期时间面板 v3

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 面板底部提示元素存在数 | 0 | 用户 #1「文字提示内容全部取消」 |
| A-3.2 | exact | 「清除」左缘与月历首列左缘差（px） | ≤2 | 用户 #1「清除与最左列日期对齐」 |
| A-3.3 | exact | 「今天」右缘与月历末列右缘差（px） | ≤2 | 用户 #1「今天与最右列日期对齐」 |
| A-3.4 | exact | 日历列与时分滚轮列间距（px） | 4（原 8 减半） | 用户 #1「间隔缩窄一半」 |
| A-3.5 | exact | 滚轮容器底缘与 footer 按钮底缘差（px） | ≤1 | 用户 #1「底部与今天按钮的底部齐」 |
| A-3.6 | state-machine | 23 时继续下滚 / 00 时继续上滚后的值 | 00 / 23 | 用户 #1「0 与最大值续接无缝」 |
| A-3.7 | exact | 滚动过程中空白带（连续滚动时无内容的高度） | 0 | 用户 #1「会出现空白区」 |
| A-3.8 | exact | 日期面板宽度 = 固定 300px | 0（内容宽） | 用户 #1「缩窄弹出宽度」 |

## R-4 双击稳定 + 提示唯一

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 双击多选 chip 后文档模式 | 源码 → edit（面板保持渲染） | 用户 #2「双击…会使属性变成源码」 |
| A-4.2 | state-machine | 双击普通值区后 frontmatter 源码块可见性 | 双击前 0 → 双击后 0（不可见） | 用户 #2 |
| A-4.3 | exact | 编辑态类型控件 `title` 层数 | 1 | 用户 #10「会出现 3 种」 |
| A-4.4 | exact | 只读态类型控件文案 | `"开关"` | 用户 #10 |

## R-5 单选双通道

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 值区键入 `新选项` 并 Enter 后的字段值 | 空 → `"新选项"` | 用户 #3「选 B」 |
| A-5.2 | state-machine | 点击 ▾ 后选项菜单出现 | 1 | 用户 #3「点击菜单打不开」 |
| A-5.3 | exact | 失焦提交次数 | 1 | design D3 |

## R-6 文件单击 + 输入满格

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 单击文件空白值区后系统选择框调用数 | 1 | 用户 #5「点击就可录入」 |
| A-6.2 | exact | `.dpb-file-add` 按钮存在数 | 0 | 用户 #5「移除添加文件」 |
| A-6.3 | exact | 列表输入框宽 − 值列宽（px） | ≤1 | 用户 #5「占满值列」 |
| A-6.4 | exact | 电话输入框宽 − 值列宽（px） | ≤1 | 用户 #5 |
| A-6.5 | exact | 电子邮件输入框宽 − 值列宽（px） | ≤1 | 用户 #5 |
| A-6.6 | exact | 网址输入框宽 − 值列宽（px） | ≤1 | 用户 #5 |

## R-7 胶囊滑出 + 高度档

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 默认态 `.dpb-tag-x` 计算宽度（px） | 0 | 用户 #7「不预留空间」 |
| A-7.2 | exact | hover 态 `.dpb-tag-x` 计算宽度（px） | 14 | 用户 #7「关闭按钮撑开胶囊宽度」 |
| A-7.3 | exact | 默认态胶囊总宽 < hover 态胶囊总宽 | 1 | 用户 #7 |
| A-7.4 | exact | `.dpb-opt-chip` 计算圆角 | `--radius-8` | design D6 |
| A-7.5 | exact | 标签胶囊内 TagIcon 存在数 | 1 | 用户 #7（保留图标） |

## R-8 预览态多选胶囊

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 预览态多选值渲染的胶囊节点数 | 胶囊节点数 = 值个数（3 值 → 3 胶囊） | 用户 #12「多选变成了非胶囊形」 |
| A-8.2 | exact | 只读胶囊带 × 按钮数 | 0 | design D7 |
| A-8.3 | exact | 预览态胶囊色索引与编辑态一致 | 1 | design-system §6 色板 |

## R-9 dropSlot 移除 + 末尾落点

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | `.dpb-drop-slot` 存在数 | 0 | 用户 #8「这行去除」 |
| A-9.2 | state-machine | 拖类型到字段区末尾释放后新增字段数 | 1 | 用户 #8「仍能把类型拖到末尾」 |
| A-9.3 | exact | 新增字段类型图标 | `"calendar"`（日期项） | design D8 |

## R-10 footer 垂直居中

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | footer 内容盒中心与日期盒中心差（px） | ≤1 | 用户 #11「垂直未居中」 |
| A-10.2 | exact | footer 日期水平对齐 | 右对齐（日期盒右缘与 footer 右缘差 ≤1px） | 用户 #11「保持右对齐」 |

## R-11 托管日期文件元信息

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | birthtime 不可用时 footer「创建」日期节点数 | 0 | 用户 #14「只用文件元信息」 |
| A-11.2 | state-machine | birthtime 不可用时首存后 frontmatter 含 `created` 键 | 0 | 用户 #14「不冒充 created」 |
| A-11.3 | exact | footer「修改」日期 = 文件 mtime 的 YYYY-MM-DD | 1 | 用户 #14 |
| A-11.4 | exact | 打开文档时写回文件次数 | 0 | design D10 |

## R-12 标题同步

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-12.1 | exact | 新建文档 frontmatter 含 `title` 键数 | 0 | 用户 #15「不自动加 title」 |
| A-12.2 | exact | 空 title 时页签名 | 文件名（`"未命名"` 节点数 0） | 用户 #15「保留文件名」 |
| A-12.3 | state-machine | 面板提交 title 后页签名 | 提交前原页签名 → 提交后 `title 主名 + 原扩展名` | 用户 #15「同步」 |
| A-12.4 | state-machine | 重命名页签后 frontmatter title | 改名前旧 title → 改名后 = 新页签名主名 | 用户 #15 |
| A-12.5 | exact | 同步回写循环次数 | 0 | design D11 |

## R-13 标签自动键

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-13.1 | exact | 添加标签类型后的新字段键 | `"tags"` | 用户 #13「字段名称自动带上」 |
| A-13.2 | exact | 已存在 `tags` 时再次添加的字段键 | `tags-2` | design D12 |
| A-13.3 | exact | 添加后进入 `new-field` 改名态次数 | 0 | 用户 #13 |

## R-14 数字与附件图标

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-14.1 | exact | `fieldNumber` 图标 path 含「123」字形 | 1 | 用户 #4「看不出是数字标识」 |
| A-14.2 | exact | 文件字段类型图标键 | `"attachment"` | design D13 |
| A-14.3 | exact | 两图标经 `iconSvg` 注册表渲染 | 1 | design-system §2.2 |

## R-15 提示统一

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-15.1 | exact | 外层 `.dpb-b-type` 带 `title` 节点数 | 0 | 用户 #10 |
| A-15.2 | exact | 编辑态类型按钮 `title` 文案 | `"开关（点击选择类型）"` | 用户 #10 |
| A-15.3 | exact | 同一控件被 TooltipLayer 接管层数 | 1 | design D14 |

## R-16 日期面板几何（内容宽 / 无提示）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-16.1 | exact | 日期/日期时间面板计算宽度（px） | ≠300；= 日历列宽 + 间距 + 时分列宽 + 左右内距（容差 ≤2） | 用户 #1「缩窄」 |
| A-16.2 | exact | `.dpb-dt-hint` 元素存在数 | 0 | 用户 #1 |
| A-16.3 | exact | 面板 footer 按钮顺序 | 清除 → 今天 | 用户 #1 |
