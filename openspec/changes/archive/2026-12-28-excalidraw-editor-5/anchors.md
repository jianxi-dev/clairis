# 验收锚点 — excalidraw-editor-5

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3303](https://github.com/jianxi-dev/clairis/issues/3303) 输入对账 3 条、用户截图 3 张与真实样本（`dazuka-m3-risk-process.excalidraw`）、`docs/requirements/excalidraw-editor-5/{requirements,input-package}.md` 与 `design.md` D1–D3。全部 `exact` / `state-machine`。R-1…R-5 对应 `tasks.md`。

## R-1 编辑态内嵌按宽度适配

编辑态内嵌白板初始视图按容器宽度等比适配并居中；容器 resize 重新适配；手动缩放后不强制覆盖。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 编辑态内嵌初始 fit-to-width | 编辑态内嵌白板（真实 `dazuka-m3-risk-process.excalidraw`，41 元素）：所有图形 bounds 在容器内，右边界不超过容器右缘；横向全部图形可见（无越界裁切）；内容水平居中于容器 | 输入对账 #1;decision D1 |
| A-1.2 | state-machine | resize 后重新适配且不强制手动缩放 | 容器宽度从 1200px 缩到 700px（变化 ≥1px）后图形重新按容器宽度适配（右边界不越界）；用户手动缩放后缩放值保留（强制覆盖次数 = 0） | 输入对账 #1;decision D1 |

## R-2 预览态内嵌显示图形

预览态内嵌白板正常显示图形，不空白、不窄条。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 预览态内嵌显示图形 | 预览态内嵌白板（真实 dazuka 场景）：canvas 可见且有内容（非空白），宽度为正常宽幅（非窄条，宽度 ≥ 正文宽 50%），无「无法读取白板」文案，无「正在加载白板…」残留 | 输入对账 #2;decision D2 |

## R-3 编辑白板打开居中

点「编辑白板」打开后进入编辑态且内容适配居中。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 编辑白板打开居中 | 预览态内嵌白板点「编辑白板」：打开目标文件进入编辑态（编辑工具条出现），内容适配居中（内容 bounds 在画布可视区内、内容中心 ≈ 画布中心），不停在左上角小图；与直接打开该文件进入编辑的行为一致 | 输入对账 #2;decision D2 |

## R-4 内嵌白板主题跟随

内嵌白板（编辑态 + 预览态）主题 / 背景跟随当前实际生效应用主题并实时刷新。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 内嵌白板主题跟随 | 亮 / 暖 / 暗三个应用主题下，内嵌编辑态与预览态白板背景 / 主题正确（亮 `#f7f7f6` / 暖 `#f2e9da` / 暗 `#131316`）；亮 / 暖下不为暗色；切换主题后自动刷新（无需重开页签） | 输入对账 #3;decision D3 |

## R-5 汇验与真机清单

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 汇验与真机清单 | e2e 全绿；QG-6 集成 checkpoint 记录含 `QG-6`；真机清单 `.artifacts/excalidraw-editor-5/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#3;decision D1 |
