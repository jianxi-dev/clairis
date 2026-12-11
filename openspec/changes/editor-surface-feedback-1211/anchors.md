# 验收锚点 — editor-surface-feedback-1211

锚点来源：用户 2026-12-11 反馈截图与对账表（32 条，确认行「全按默认」）；本批无独立原型稿，锚点来源为对账行号 + 用户截图 + design.md 决策号。R-1…R-13 对应 tasks.md 1.1–13.1。

## R-1 页签信息窗字段行过滤（tasks 1.1）

非 markdown 文档的页签信息窗不渲染字段显隐行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 非 markdown 活动页签信息窗无字段行 | `tab-info-fields` 节点数 = 0 | 用户反馈 2026-12-11 / 对账 #3 |
| A-1.2 | state-machine | markdown 活动页签信息窗有字段行 | `tab-info-fields` 节点数 = 1 | 用户反馈 2026-12-11 / 对账 #3 |
| A-1.3 | state-machine | 非活动 markdown 页签信息窗无字段行 | `tab-info-fields` 节点数 = 0 | doc-property-panel P-11 |

## R-2 页签信息窗横向平滑切换（tasks 2.1）

横向滑入相邻页签时信息窗保持挂载、锚点平移。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 从页签 A 滑入 B 期间信息窗不卸载 | 滑入过程 `tab-info-popover` 节点数恒 ≥ 1 | 用户反馈 2026-12-11 / 对账 #4 |
| A-2.2 | exact | 平移后信息窗锚点 x 与页签 B 左缘差 | ≤ 2px | design D2 |

## R-3 字段名清除钮与宽度（tasks 3.1）

清除钮在框内右侧；默认 10 汉字宽；清空不缩窄。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 空录入框默认宽度 | ≈ 10 个汉字宽（容差 ±1px） | 用户反馈 2026-12-11 / 对账 #9 |
| A-3.2 | state-machine | 清空后宽度不缩窄 | 清除前后宽度差 ≤ 1px | 用户反馈 2026-12-11 / 对账 #9 |
| A-3.3 | exact | 清除钮在录入框内右侧 | 清除钮矩形 ⊂ 录入框矩形，且右缘距录入框右缘 ≤ 8px | 用户反馈 2026-12-11 / 对账 #9 |

## R-4 两处隐藏单选（tasks 4.1）

修改类型菜单与新增选择区都不出现单选。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 修改类型菜单项数 | 12（不含单选） | 用户反馈 2026-12-11 / 对账 #10 |
| A-4.2 | exact | 新增选择区项数 | 12（不含单选） | doc-property-feedback-1209 6.1 |
| A-4.3 | state-machine | 存量单选字段仍按单选渲染 | 类型图标 = fieldSelect 且值区可编辑（节点数 = 1） | doc-property-panel P-3 |

## R-5 移除头部添加字段（tasks 5.1）

头部无「+ 添加字段」按钮；「更多」菜单保留添加入口。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 面板头部添加字段按钮节点数 | 0 | 用户反馈 2026-12-11 / 对账 #11 |
| A-5.2 | state-machine | 「更多」菜单含添加字段项 | `dpb-menu-add-field` 节点数 = 1 | doc-property-panel 头区「更多」菜单 |

## R-6 托管日期字号与角标（tasks 6.1）

字号对齐标题；角标缩小一档并斜体。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | footer 托管日期字号与「文档属性」标题字号差 | ≤ 0.1px | 用户反馈 2026-12-11 / 对账 #13 |
| A-6.2 | exact | C/M 角标字号小于日期字号 | 角标 font-size ≤ 0.6em 且严格小于日期 font-size | 用户反馈 2026-12-11 / 对账 #13 |
| A-6.3 | exact | C/M 角标斜体 | 计算 `font-style` 严格等于 "italic" | 用户反馈 2026-12-11 / 对账 #13 |

## R-7 仅日期完全隐藏 + hover 显示（tasks 7.1）

仅托管日期文档面板完全隐藏；hover 显示。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | state-machine | 仅日期文档默认无面板节点 | `.dpb-panel` 节点数 = 0（无折叠标题行） | 用户反馈 2026-12-11 / 对账 #14 |
| A-7.2 | state-machine | hover 后面板可见 | hover 后 `.dpb-panel` 节点数 = 1 且 `opacity` = 1 | 用户反馈 2026-12-11 / 对账 #14 |
| A-7.3 | state-machine | 有用户字段文档默认展开 | `.dpb-panel` 节点数 = 1 且非折叠 | doc-property-panel 默认折叠策略 |

## R-8 标注 emoji 13 类预览（tasks 8.1）

13 类标注预览态显示所选 emoji。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | state-machine | 带 `emoji=` 的标注块预览显示所选 emoji | 预览头部文本严格等于所选 emoji "📌" | 用户反馈 2026-12-11 / 对账 #8 |
| A-8.2 | exact | 带 `emoji=` 时类型字形被抑制 | `.callout-title::before` 的计算 `content` 严格等于 "none" | editing E-60 |
| A-8.3 | state-machine | 13 类标注块各自显示所选 emoji | 13 类各一块预览头部 = 各自 emoji | editing E-60 / E-52 |

## R-9 下划线 4+4 两排（tasks 9.1）

线型面板分两排，每排 4 项。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | 线型区排数 | 2 | 用户反馈 2026-12-11 / 对账 #20 |
| A-9.2 | exact | 第一排项序 | 第一排 4 项顺序严格等于 实线 / 虚线 / 点线 / 波浪 | 用户反馈 2026-12-11 / 对账 #20 |
| A-9.3 | exact | 第二排项序 | 第二排 4 项顺序严格等于 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔 | 用户反馈 2026-12-11 / 对账 #20 |

## R-10 嵌入视频控制条默认隐藏（tasks 10.1）

嵌入态控制条默认隐藏，hover 显示。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | state-machine | 嵌入态默认控制条不可见 | 控制条 `opacity` = 0 或不可见 | 用户反馈 2026-12-11 / 对账 #26 |
| A-10.2 | state-machine | hover 后控制条可见 | hover 后控制条 `opacity` = 1 | 用户反馈 2026-12-11 / 对账 #26 |
| A-10.3 | state-machine | 独立视频页签控制条不默认隐藏 | 独立页签控制条计算 `opacity` = 1（可见） | file-management C-6 |

## R-11 旋转 180° 适配（tasks 11.1）

旋转 180° 后按容器适配。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | 旋转 180° 后视频外框尺寸与容器比例一致 | 外框宽高比与容器宽高比差 ≤ 0.02（无 letterbox 黑边） | 用户反馈 2026-12-11 / 对账 #27 |
| A-11.2 | exact | 旋转 180° 后画面 transform 含 rotate(180deg) | `transform` 含 `rotate(180deg)` | file-management C-6 |

## R-12 嵌入态隐藏全屏满宽箭头（tasks 12.1）

嵌入态控制条无全屏 / 满宽 / 左右箭头。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-12.1 | exact | 嵌入态全屏按钮节点数 | 0 | 用户反馈 2026-12-11 / 对账 #30 |
| A-12.2 | exact | 嵌入态上一集 / 下一集按钮节点数 | 0 | 用户反馈 2026-12-11 / 对账 #30 |
| A-12.3 | state-machine | 独立页签保留这些按钮 | 独立页签 `data-name="fullscreen"` 节点数 = 1 | file-management C-6 |

## R-13 嵌入视频两态可调整窗口大小（tasks 13.1）

编辑态与预览态都可拖拽调整宽度并写回 `{width=…}`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-13.1 | state-machine | 编辑态拖拽后源码写回 `{width=…}` | 源码含 `{width=` 且值严格等于拖拽后宽度（如 480px） | 用户反馈 2026-12-11 / 对账 #31 |
| A-13.2 | state-machine | 预览态拖拽后源码写回 `{width=…}` | 源码含 `{width=` 且值严格等于拖拽后宽度（如 480px） | 用户反馈 2026-12-11 / 对账 #31 |
| A-13.3 | state-machine | 重开文档后预览宽度与写回值一致 | 预览 `.preview-media-slot` 宽度与写回 width 差 ≤ 1px | file-management C-6 |
