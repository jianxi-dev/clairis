# 验收锚点 — excalidraw-editor-2

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3217](https://github.com/jianxi-dev/clairis/issues/3217) 输入对账 12 条、用户截图与一手样本（`思考致富.excalidraw.md`：871 freedraw 全带 pressures）、`docs/requirements/excalidraw-editor-2/{requirements,input-package}.md` 与 `design.md` D1–D10。全部 `exact` / `state-machine`。R-1…R-6 对应 `tasks.md`。

## R-1 官方只读预览、主题与全幅

预览与内嵌改官方只读渲染；背景跟随应用当前主题色（--app-bg）；excalidraw 与 draw.io 预览全幅。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 预览官方只读渲染保真 | 打开含 10+ 条带 pressures 的 freedraw 场景 `.excalidraw`：预览笔迹与编辑态一致；页面不含「项不支持元素」文案（计数 = 0）；无编辑工具条 / 输入框 | 输入对账 #3;decision D1 |
| A-1.2 | exact | 背景跟随应用主题色 | 在亮 / 暗 / 暖三个应用主题下白板背景 = 当前主题 `--app-bg` 计算值（暖色纸面 `#f2e9da`、亮 `#f7f7f6`、暗 `#131316`）；夹具 scene `viewBackgroundColor` 为红色时预览与编辑背景 SHALL NOT 显示红色 | 输入对账 #5;decision D2 |
| A-1.3 | exact | excalidraw 预览全幅 | excalidraw 预览内容容器 `max-width` 为 none（宽度 = 窗格内容宽度，无 800px 等列宽上限） | 输入对账 #4;decision D3 |
| A-1.4 | exact | draw.io 预览全幅 | `.drawio` 预览容器 `max-width: none`（无 800px 列宽上限），宽度 = 窗格内容宽度 | 输入对账 #4 补充;decision D3 |

## R-2 `.md` 白板内容识别

裸 `.md`（Obsidian excalidraw 结构）按白板打开；普通 `.md` 不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 裸 `.md` 白板识别 | 打开扩展名 `.md` 且 frontmatter 含 `excalidraw-plugin: parsed` + `## Drawing` 块的文件：白板预览与「编辑」入口出现（节点数 ≥ 1），文件名保持 `.md`，乱码文本出现次数 = 0 | 输入对账 #2;decision D4 |
| A-2.2 | state-machine | 普通 `.md` 不受影响 | 打开不含 `excalidraw-plugin:` frontmatter 的 `.md`：按 Markdown 预览渲染，白板入口计数 = 0 | 输入对账 #2;decision D4 |

## R-3 保存留编辑态 / 导出按钮移除 / 快捷键

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 保存后留在编辑态 | 编辑态画一个元素后 ⌘S 保存成功：保存调用数 = 1、磁盘更新；编辑宿主仍在（count = 1）、dirty = false；可继续画并再次保存 | 输入对账 #7;decision D5 |
| A-3.2 | exact | 工具栏导出按钮移除 | 编辑态工具栏 `excalidraw-export-svg` / `excalidraw-export-png` 按钮数量 = 0；SVG/PNG 容器保存仍可用（回归通过） | 输入对账 #8;decision D6 |
| A-3.3 | state-machine | excalidraw 内撤销快捷键生效 | 编辑态画一个元素后按 Ctrl+Z（或 Cmd+Z）：元素被撤销（元素数回到画前）；按 Ctrl/Cmd+Shift+Z：元素恢复；焦点仍在本编辑器 | 输入对账 #11;decision D7 |
| A-3.4 | state-machine | macOS md 编辑器 Cmd 撤销/重做生效 | md 编辑器输入 1 字符后按 Cmd+Z：文档内容回退（变化 1 次）；按 Cmd+Shift+Z：恢复（Ctrl 变体保持） | 输入对账 #11 补充;decision D7 |

## R-4 Markdown 内嵌白板修复

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 内嵌白板正常显示 | Markdown 含 `![白板](x.excalidraw)`：内嵌块出现白板（矩形节点 ≥ 1），不含「无法读取白板」文案；块上「编辑白板」入口点击后进入编辑态 | 输入对账 #9;decision D9 |
| A-4.2 | state-machine | 内嵌缺失仍可读回退 | 引用不存在的白板文件：可读回退文案 1 条、无空白白板块、编辑入口数量 = 0 | 输入对账 #9;decision D9 |

## R-5 分屏捏合缩放隔离

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 左右窗格捏合互不影响 | 左右窗格各开一个 excalidraw；在左格派发捏合（gesturestart/gesturechange）：左格 zoom 变化，右格 zoom 保持 1；反之亦然 | 输入对账 #10;decision D8 |
| A-5.2 | state-machine | 滚轮行为不变 | 左格滚轮缩放：左格 zoom ≠ 1，右格 zoom 严格等于 1；每格缩放独立记忆 | 输入对账 #10 补充;decision D8 |

## R-6 中文化与汇验

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 引擎中文默认 | 进入编辑态：官方引擎界面文案含中文字符（如工具条 / 菜单中文标签）；`preferredExcalidrawLang()` 默认返回 `zh-CN` | 输入对账 #1;decision D10 |
| A-6.2 | exact | 语言包离线 | 加载 zh-CN 语言包：远程请求数 = 0（请求全部同源 / 本地 chunk） | 输入对账 #1;decision D10 |
| A-6.3 | exact | 汇验与真机清单 | e2e 全绿；QG-6 checkpoint 记录含 `QG-6`；真机清单 `.artifacts/excalidraw-editor-2/real-device-checklist.md` 存在、非空且含「需真机确认」 | 输入对账 #12;decision D1 |
