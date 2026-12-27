# 验收锚点 — excalidraw-editor-4

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3289](https://github.com/jianxi-dev/clairis/issues/3289) 输入对账 7 行、用户截图 3 张与真实样本（`dazuka-m3-risk-process.excalidraw`）、`docs/requirements/excalidraw-editor-4/{requirements,input-package}.md` 与 `design.md` D1–D7。全部 `exact` / `state-machine`。R-1…R-8 对应 `tasks.md`。

## R-1 预览态菜单

只读预览态官方菜单与编辑态一致隐藏「保存到...」，保留「导出图片」。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 预览态菜单无「保存到...」 | 只读预览态打开官方菜单：「保存到...」项数量 = 0；「导出图片」项仍可用；编辑态菜单不回归（同为 0） | 输入对账 #1;decision D1 |

## R-2 字体排序与本地中文字体

字体选择器中文名优先排序；所选本地中文字体在画布真实渲染、保存回显。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 字体选择器中文名优先排序 | 字体选择器条目中中文名 / 本地化名字体（小赖、本地中文字体如苹方-简、宋体-简）排在任何英文字族（Excalifont / Nunito / Cascadia）之前：中文条目索引 < 英文条目索引，中文在英文前顺序差 ≥1 | 输入对账 #2;decision D2 |
| A-2.2 | state-machine | 本地中文字体真实渲染并回显 | 选中本地中文字体后画布中文文本 computed / canvas `font-family` 包含对应中文字族名（非回退字体）；保存重开回显同一字族；远程字体请求 = 0 | 输入对账 #2;decision D2 |

## R-3 手绘字体与合并

官方「手绘」字体真实渲染中文手写字形（离线 12.67MB）；独立「小赖字体」项移除。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 手绘字体生效 | 选文字点「手绘」按钮后中文字形由系统无衬线切为手绘（Xiaolai / 小赖）笔迹；12.67MB 本地字体资源加载成功（远程字体请求 = 0）；与正常 / 代码字体渲染不同 | 输入对账 #3;decision D3 |
| A-3.2 | exact | 独立「小赖字体」项移除 | 字体选择器中独立「小赖字体 / Xiaolai」项数量 = 0（不出现独立项）；手绘字体本身可用 | 输入对账 #3;decision D3 |

## R-4 字体分类中文提示

字体分类按钮（手绘 / 正常 / 代码）提示为中文，无英文残留。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 字体分类按钮中文提示 | 文字属性面板字体分类按钮（手绘 / 正常 / 代码）的提示 / 标签为中文；英文残留（Hand-drawn / Normal / Code）= 0；按钮数量不变 | 输入对账 #4;decision D4 |

## R-5 保存按钮

保存按钮不加宽、保持原宽、文案恒定为「保存」+ 保存中指示。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 保存按钮不加宽不抖动 | 保存按钮宽度 = 1.8 加宽前原宽（不含 `min-width: 5.5rem` 撑宽）；点击保存前后宽度变化 ≤1px；文案保持「保存」；保存中指示（spinner / disabled / aria-busy）存在 | 输入对账 #5;decision D5 |

## R-6 椭圆 / 菱形文字居中

双击椭圆 / 菱形后文字垂直居中（与预览一致），仍单行、容器 100x50。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 双击后文字垂直居中 | 双击椭圆 / 菱形后文字中心 y ≈ 容器中心 y（偏移 ≤2px，与预览位置一致，不下移）；文字仍单行；容器 width=100 height=50 不变 | 输入对账 #6;decision D6 |
| A-6.2 | state-machine | 保存往返位置保持 | 保存重开后文字中心偏移 ≤2px；容器 width=100 height=50 保持 | 输入对账 #6;decision D6 |

## R-7 素材库链路

编辑会话跨页签保持；addLibrary 深链拦截导入；「...」菜单本地文件选择导入。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 打开素材库页签后仍保持编辑态 | 编辑态点「浏览素材库」打开应用内浏览器页签后切回白板：编辑工具条数量严格等于 1，仍处于编辑态（非只读预览） | 输入对账 #7;decision D7 |
| A-7.2 | state-machine | addLibrary 深链拦截导入 | 素材库页「Add to Excalidraw」/ `#addLibrary=` 深链被拦截并导入本应用当前编辑器（素材库条目可用）；不加载本应用副本页 | 输入对账 #7b;decision D7 |
| A-7.3 | state-machine | 「...」菜单本地文件选择导入 | 点浏览素材库右侧「...」菜单的打开 / 导入：弹出系统本地文件选择窗口，选择 `.excalidrawlib` 后导入成功（库条目数 +≥1）；无「错误 / 无法加载素材库」 | 输入对账 #7c;decision D7 |

## R-8 汇验与真机清单

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 汇验与真机清单 | e2e 全绿；QG-6 checkpoint 记录含 `QG-6`；真机清单 `.artifacts/excalidraw-editor-4/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#7;decision D1 |
