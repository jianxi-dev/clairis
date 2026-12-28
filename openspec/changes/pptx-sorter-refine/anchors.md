# 验收锚点 — pptx-sorter-refine

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue #3340 `## 输入对账（6 行）`（#1 选备选 A）、用户 2026-12-28 真机复测反馈（对话原文）、与 `design.md` D1–D4。全部 `exact` / `state-machine`。R-1…R-5 对应 `tasks.md`。

## R-1 浏览态缩放（备选 A：独立记忆）

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-1.1 | exact | 浏览态缩放生效 | 浏览态点击工具条 + 一次：页网格网格项列宽 ≈ 11.25rem × zoom（计算样式 grid-template-columns 解析值含放大倍数），缩略图随比例缩放，页码字号不变；放大后网格按窗格宽自动换行 | 输入对账 #1;decision D1 |
| A-1.2 | state-machine | 独立记忆与 ⌘0 复位 | 浏览态 zoom 调至 1.5 → 切阅读态（阅读 zoom 不变）→ 回浏览态（zoom 仍 1.5）；⌘0 在当前视图复位 100%（浏览态列宽 = 基准，阅读态画布 = 960px） | 输入对账 #1;decision D1 |

## R-2 Esc 退出与文案互换

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-2.1 | state-machine | Esc 退出 + 文案互换 | 浏览态：按钮文案 = 「阅读视图」；按 Escape → 页网格节点数 = 0、选中数保留、按钮文案 = 「幻灯片浏览」；演示全屏打开时 Escape 退出演示（浏览态 Esc 不抢） | 输入对账 #2;decision D2 |

## R-3 分组标题

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-3.1 | exact | 分组标题小一档 | 分组标题计算样式 font-size = 11px（引用 `ledger:pptx 幻灯片浏览分组标题字号与整组选择`） | 输入对账 #3;decision D3 |
| A-3.2 | state-machine | 点击分组选整组 | 点击分组标题：该组全部页 selected（计数 = 该组页数 + 其他已选数，如组 3 页 + 已选 1 页 → 计数 4），重复点击不取消（计数不变），修饰键忽略；无分区平铺态无分组标题 | 输入对账 #4;decision D3 |

## R-4 单边框与单击替换（缺陷）

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-4.1 | state-machine | 单边框语义 | 单击第 2 页：第 2 页 outline = `--app-accent` 且 border-color ≠ accent（无第二条边框）；当前页未选中时无 outline、页码高亮/底色标记；缩略图栏同规则 | 输入对账 #5;decision D4 |
| A-4.2 | state-machine | 单击替换无残留 | 第 2 页选中后无修饰键单击第 3 页：第 3 页 outline = accent、为当前页；第 2 页 outline ≠ accent（无残留）；点空白清除后全部页 outline ≠ accent | 输入对账 #6;decision D4 |

## R-5 汇验与真机清单

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-5.1 | exact | 全量汇验与真机清单 | e2e 全绿（新增用例 ≥ 6 条）；QG-5 独立探针通过；真机清单 `.artifacts/pptx-sorter-refine/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#6;decision D1–D4 |
