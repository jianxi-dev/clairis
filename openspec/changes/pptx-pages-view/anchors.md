# 验收锚点 — pptx-pages-view

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue #3302 `## 输入对账（5 行）`、用户 2026-12-27 WPS 幻灯片浏览截图（对话附件）、`docs/requirements/pptx-pages-view/{requirements,input-package}.md` 与 `design.md` D1–D5。全部 `exact` / `state-machine`。R-1…R-5 对应 `tasks.md`。

## R-1 页面宽度自适应

PPTX 查看器去 1200px 居中列宽上限、960px 默认显示宽度、窗格变窄自动等比缩放，既有缩放保留。

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-1.1 | exact | 宽窗格全幅 + 960px 基准 | 宽窗格（≥1200px）打开页面：pptx 的 `.viewer-scope` 无 1200px 居中上限（内容盒铺满窗格）；幻灯片画布 100% 显示宽 = 960px 且水平居中（左右留白相等），高按页比例 | 输入对账 #1;decision D1 |
| A-1.2 | state-machine | 窄窗格自动缩 + 缩放保留 | 窗格可用宽缩到 <960px：幻灯片画布宽 = 可用宽（误差 ≤1px），无横向滚动（scrollWidth ≤ clientWidth）；窗格恢复 ≥960px 画布回到 960px；⌘+ 放大后画布宽 > 960px 且 = 960×zoom；⌘0 回到 100% 即 960px；切页/卸载无残留监听 | 输入对账 #1;decision D1 |

## R-2 幻灯片浏览视图与多选

工具条「幻灯片浏览」打开页网格（页码 + 缩略图 + 分区标题分组）；单击 / Ctrl / Shift / 拖拽圈选多选；选中页边框线。

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-2.1 | exact | 幻灯片浏览页网格与分区 | 点击「幻灯片浏览」：页网格出现，页项数严格等于幻灯片总页数，每项含页码；有分区时分区标题文本与数量匹配（按 p14:sectionLst），无分区时分组标题数 = 0；退出后页网格节点数 = 0、无残留 | 输入对账 #2;decision D2/D3 |
| A-2.2 | state-machine | 多选四态与选中边框 | 页网格中单击第 2 页选中数 = 1；Ctrl 点第 4 页选中数 = 2；Shift 点第 6 页选中 2–6 页（5 页）；空白拖拽矩形覆盖第 3–5 页选中 3 页；选中项边框线计算样式含 accent（outline 色 = --app-accent）；点击空白清除后选中数 = 0 | 输入对账 #2;decision D2/D4 |
| A-2.3 | state-machine | 双击页回到阅读视图定位 | 双击页网格第 3 页：回到阅读视图且当前页 = 第 3 页（data-slide-active 第 3 页）；页网格节点数 = 0；选中残留数 = 0 | 输入对账 #2;decision D2 |

## R-3 缩略图多选

左侧缩略图栏多选与幻灯片浏览共享选中集；Ctrl/Shift 不切页不滚动；选中边框线。

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-3.1 | state-machine | 缩略图多选与共享选中集 | 缩略图栏单击第 2 页 = 单选并切到第 2 页；Ctrl 点第 4 页、Shift 点第 6 页后选中数为 5 且当前页仍为第 2 页（不滚动）；切到幻灯片浏览仍见同 5 页选中；选中缩略图边框线计算样式含 --app-accent | 输入对账 #3;decision D4 |

## R-4 复制选中页全部内容

选中页后 ⌘C / 复制按钮把所选页全部可读文本写入剪贴板；多页按页序；未选不劫持；无文本提示。

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-4.1 | state-machine | 复制选中页全部内容 | 选中第 2、4 页后按 ⌘C（或点复制按钮）：剪贴板文本含第 2 页与第 4 页的标题/正文/形状/表格/图表文字（严格包含关键字），不含未选第 1、3 页文本，页序为第 2 页在前第 4 页在后（「第 2 页」「第 4 页」分隔）；pptx 文件字节不变 | 输入对账 #4;decision D5 |
| A-4.2 | exact | 未选不劫持与无文本提示 | 未选中任何页时按 ⌘C：剪贴板不被写入/不拦截原生复制；选中纯图片无文本页点复制：剪贴板不写入且出现可读提示（role=alert）；清空选择后提示清除、选中数 = 0 | 输入对账 #4;decision D5 |

## R-5 汇验与真机清单

| id | kind | claim | assert | source |
| --- | --- | --- | --- | --- |
| A-5.1 | exact | 全量汇验与真机清单 | e2e 全绿（新增用例 ≥ 6 条）；QG-5 独立探针通过；真机清单 `.artifacts/pptx-pages-view/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#4;decision D1 |
