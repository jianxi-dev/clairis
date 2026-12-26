# 验收锚点 — excalidraw-editor-3

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3247](https://github.com/jianxi-dev/clairis/issues/3247) 输入对账 10 条、用户截图 6 张与真实样本（`dazuka-m3-risk-process.excalidraw`）、`docs/requirements/excalidraw-editor-3/{requirements,input-package}.md` 与 `design.md` D1–D10。全部 `exact` / `state-machine`。R-1…R-11 对应 `tasks.md`。

## R-1 主题跟随

编辑态背景跟随应用主题（亮 / 暗 / 暖）；暖色官方 UI 跟随；暗色预览背景正确；亮 / 暖预览不回归。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 编辑态背景跟随主题 | 亮 / 暗 / 暖三个应用主题下，编辑态画布背景实际渲染值 = 当前主题 `--app-bg`（亮 `#f7f7f6` / 暗 `#131316` / 暖 `#f2e9da`）；scene 自带 `viewBackgroundColor` 不生效 | 输入对账 #1;decision D1 |
| A-1.2 | exact | 暖色编辑态 UI 跟随 | 暖色主题下编辑态官方工具条 / 岛屿按钮背景 = 应用暖色 surface token（暖色系如 `#f2e9da`，不再纯白 `#ffffff`）；亮 / 暗主题官方 UI 正常 | 输入对账 #1;decision D1 |
| A-1.3 | exact | 暗色预览背景正确 | 暗色主题只读预览实际像素 / 计算背景 ≈ `--app-bg` `#131316`（非浅灰）；元素颜色经官方暗色反转正常显示 | 输入对账 #3;decision D1 |
| A-1.4 | exact | 亮 / 暖预览不回归 | 亮色预览背景 = `#f7f7f6`、暖色 = `#f2e9da`，与 `--app-bg` 一致 | 输入对账 #3;decision D1 |

## R-2 进入编辑居中

从预览进入编辑时忽略旧 scroll / zoom，按内容适配并居中。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 进入编辑居中 | 打开含偏移元素 / 旧 zoom 0.2 scroll 的文档，从预览点编辑：内容适配并居中于可视区（元素中心 ≈ 画布中心）；不沿用旧 zoom / scroll | 输入对账 #2;decision D2 |

## R-3 引擎中文化补齐

zh-CN 语言包缺失键全部补齐，含字体选择器 tooltip。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 字体选择器提示中文 | 编辑态选中文字工具显示字体选择器按钮，tooltip 为中文「显示字体选择器」（或等价中文），不含 "Show font picker"；zh-CN 词典缺失键数 = 0 | 输入对账 #4;decision D3 |
| A-3.2 | exact | 其他缺失工具提示中文 | 抽查 `clearCanvas` / `toggleGrid` / `theme` / `hint` 等 4 类键的界面文案为中文，英文残留 = 0 | 输入对账 #4;decision D3 |

## R-4 椭圆 / 菱形绑定文字不变形

双击椭圆 / 菱形进入文字编辑不重排、容器不长大；矩形 / 多行回归正常。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 双击椭圆不变形 | 真实 dazuka 场景：双击 `hidden_start` 椭圆中央 → 文字仍单行「制定计划」，椭圆 width=100 height=50 不变 | 输入对账 #5;decision D4 |
| A-4.2 | state-machine | 双击菱形不变形 | 双击 `hidden_decision` → 文字单行「发现问题」，菱形 100x50 不变；矩形 / 已有换行文本回归正常 | 输入对账 #5;decision D4 |

## R-5 内嵌白板识别与全宽

行内代码不解析图片 / 内嵌；真实内嵌白板全宽显示。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 行内代码图片语法不渲染内嵌 | `- [ ] \`![alt](x.excalidraw)\`` 编辑态渲染为代码文本，含 `![alt](x.excalidraw)` 原文，内嵌白板 widget 数量 = 0，无「无法读取白板」 | 输入对账 #6;decision D5 |
| A-5.2 | state-machine | 真实内嵌白板全宽显示 | `![白板](x.excalidraw)` 独占段：白板画布可见、widget / frame 宽度 ≥ 正文宽 50%（等于正文宽度）、窄条数 = 0；块上有「编辑白板」入口；相对路径解析 | 输入对账 #6;decision D5 |

## R-6 官方菜单与素材库

菜单无「保存到...」空弹窗；素材库「浏览素材库」系统浏览器打开。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 菜单无「保存到...」空弹窗 | 编辑态打开官方菜单：「保存到...」项数量 = 0；「导出图片」仍可用；应用保存按钮 / ⌘S 不变 | 输入对账 #7;decision D6 |
| A-6.2 | state-machine | 浏览素材库外部打开 | 点击素材库侧栏「浏览素材库」→ 调用系统打开外部链接的命令且 URL 为官方素材库 https 链接（`plus.excalidraw.com` / `excalidraw.com`），不出现无响应 | 输入对账 #8;decision D6 |

## R-7 首次进入编辑

首开真实场景不卡死，有加载反馈与就绪。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | state-machine | 首进编辑不卡死 | 首开真实 dazuka 场景点击编辑：可感知加载反馈出现、在阈值内进入 ready 编辑画布（host `data-status=ready`），无需二次点击；根因确认记录（DQ-2） | 输入对账 #9;decision D7 |

## R-8 保存按钮宽度稳定

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 保存按钮宽度稳定 | 点击保存 / 保存中状态：按钮盒宽变化 ≤1px，不向左拉长回弹 | 输入对账 #10;decision D8 |

## R-9 字体与本地字体

字体选择器可选小赖字体（Xiaolai）与系统本地已安装字体；离线可用。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | state-machine | 小赖字体可选并渲染 | 编辑态字体选择器列出「小赖字体 / Xiaolai」条目；选中后中文文本按该字族渲染（缺字方块数 = 0 / 加载失败 = 0），远程字体请求 = 0 | 输入对账 #11;decision D9 |
| A-9.2 | state-machine | 系统本地字体可选 | 字体选择器列出本机已安装字体（本地字体分组，条目数 ≥ 1），选中后文本按所选字族渲染；离线可用（远程请求 = 0） | 输入对账 #11;decision D9 |

## R-10 缩放控件与快捷键

白板预览去自研重复缩放按钮；⌘+/⌘-/⌘0 对白板缩放生效（预览与编辑态），不落到全局字号。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 自研缩放按钮去除 | 白板预览工具条无自研缩放按钮（`viewer-zoom-bar` / − % + 数量 = 0），仍有「编辑」入口；官方左下角缩放控件存在且可用 | 输入对账 #12;decision D10 |
| A-10.2 | state-machine | ⌘+/⌘-/⌘0 白板缩放生效 | 白板预览与编辑态按 ⌘+/⌘-/⌘0：官方画布/缩放百分比变化；全局字号不变；分屏只影响聚焦窗格 | 输入对账 #12;decision D10 |

## R-11 汇验与真机清单

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | 汇验与真机清单 | e2e 全绿；QG-6 checkpoint 记录含 `QG-6`；真机清单 `.artifacts/excalidraw-editor-3/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #1–#12;decision D1 |
