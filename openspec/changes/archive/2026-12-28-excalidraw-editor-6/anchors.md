# 验收锚点 — excalidraw-editor-6

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3318](https://github.com/jianxi-dev/clairis/issues/3318) 输入对账 4 条、`docs/requirements/excalidraw-editor-6/{requirements,input-package}.md` 与 `design.md` D1–D4。全部 `exact` / `state-machine`。R-1…R-5 对应 `tasks.md`。

## R-1 预览态菜单编辑入口

预览态（页签预览）编辑入口移入画布左上角官方主菜单第一项「编辑」（带图标）；顶部独立编辑按钮 / 按钮区移除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 预览态菜单第一项「编辑」带图标且进入编辑 | 展开官方菜单（`[data-testid="main-menu-trigger"]`）：首项文案含「编辑」且该项内含 `svg` 图标（图标数 ≥1）；点击后进入编辑态（`.excalidraw-editor-host` 数量 = 1）；官方菜单其余项仍存在：菜单项总数 ≥2 且官方「帮助」项数量 ≥1（官方 DefaultItems.Help 无条件渲染；e4 1.1 已隐藏导出/保存到项，勿断言其存在） | 输入对账 #1;decision D1 |
| A-1.2 | exact | 顶部独立编辑按钮移除 | 预览态 `.excalidraw-edit-entry` 数量 = 0；`[data-testid="excalidraw-edit-entry"]` 数量 = 0；只读原因提示（`excalidraw-readonly-reason`）/ 编辑加载中（`excalidraw-edit-starting`）/ 错误提示（`excalidraw-edit-error`）分支仍存在（对应态下数量 = 1） | 输入对账 #1;decision D1 |

## R-2 编辑态菜单操作

编辑态「取消 / 保存 / 退出编辑」移入菜单顶部前三项（各带图标）；动作语义沿用；顶部工具条移除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 菜单顶部三项顺序 / 文案 / 图标 | 展开官方菜单：前三项文案依次为「取消」「保存」「退出编辑」（索引 0/1/2），每项内含 `svg` 图标（每项图标数 ≥1）；官方菜单其余项仍存在：菜单项总数 ≥3（自定义 3 项 + 官方项）且官方「帮助」项数量 ≥1 | 输入对账 #2;decision D2 |
| A-2.2 | state-machine | 三项动作语义沿用 + 保存中状态 | 点「取消」/「退出编辑」均退出回预览（`.excalidraw-editor-host` 数量 = 0，`excalidraw-readonly-host` 数量 = 1）；点「保存」触发保存（保存调用数 +1，磁盘字节变化）；保存中菜单项 `disabled` = true 且文案含「保存中」；保存错误时 `excalidraw-editor-alert` 数量 = 1 且位于画布上方 | 输入对账 #2;decision D2 |
| A-2.3 | exact | 顶部工具条移除 | 编辑态 `.excalidraw-editor-toolbar` 数量 = 0；`[data-testid="excalidraw-editor-toolbar"]` 数量 = 0；`excalidraw-editor-title`（「编辑画布」）数量 = 0；`excalidraw-editor-actions` 数量 = 0 | 输入对账 #2;decision D2 |

## R-3 内嵌白板菜单编辑入口

内嵌只读白板（MD 编辑态 + 预览态）编辑入口移入内嵌白板自身菜单第一项「编辑」（带图标）；块内独立「编辑白板」按钮移除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | MD 编辑态内嵌菜单第一项「编辑」进入编辑 | MD 编辑态内嵌白板（`.cm-embed-excalidraw`）展开官方菜单：首项文案含「编辑」且含 `svg` 图标；点击后打开目标文件进入编辑态（`.excalidraw-editor-host` 数量 = 1）；`open-excalidraw-edit` 派发路径不变 | 输入对账 #3;decision D3 |
| A-3.2 | state-machine | 预览态内嵌菜单第一项「编辑」进入编辑 | 预览态内嵌白板（`.preview-embed-excalidraw`）展开官方菜单：首项文案含「编辑」且含 `svg` 图标；点击后打开目标文件进入编辑态（`.excalidraw-editor-host` 数量 = 1） | 输入对账 #3;decision D3 |
| A-3.3 | exact | 块内独立「编辑白板」按钮移除 | 内嵌白板块内 `[data-testid="embed-excalidraw-edit"]` 数量 = 0；`.cm-embed-excalidraw-edit` 数量 = 0；`.preview-embed-excalidraw-edit` 数量 = 0 | 输入对账 #3;decision D3 |
| A-3.4 | state-machine | 不可编辑态不出现编辑项 | 无文件路径 / 读失败 / 非 Tauri 态：内嵌白板不挂载（无 `.excalidraw` 画布），菜单编辑项数量 = 0，块内编辑按钮数量 = 0，仍有可读回退文案 | 输入对账 #3;decision D3 |

## R-4 帮助按钮隐藏

所有白板视图（页签预览、编辑态、MD 内嵌、预览内嵌）右下角官方帮助按钮统一隐藏。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 四类视图 `.help-icon` 隐藏 | 页签预览 / 编辑态 / MD 内嵌 / 预览内嵌四类视图中 `.help-icon` 元素数量 = 0（或 computed `display` = `none`）；无残留空白（画布布局 bounds 变化 = 0） | 输入对账 #4;decision D4 |
| A-4.2 | state-machine | 帮助弹窗能力与快捷键不变 | 官方菜单「帮助」项仍存在（数量 ≥1）且点击可打开帮助弹窗（弹窗数量 = 1）；快捷键 `?` 仍可打开帮助弹窗；关闭后弹窗数量 = 0 | 输入对账 #4;decision D4 |
| A-4.3 | exact | 零 console error | 四类白板视图打开 / 操作全程 console error 数量 = 0 | 输入对账 #4;decision D4 |

## R-5 汇验与真机清单

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 汇验与真机清单 | e2e 全绿；QG-6 集成 checkpoint 记录含 `QG-6`；真机清单 `.artifacts/excalidraw-editor-6/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#4;decision D1 |
