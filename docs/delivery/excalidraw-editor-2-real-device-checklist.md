---
title: Excalidraw 编辑体验修正真机验证清单
type: delivery
status: accepted
last_updated: 2026-12-26
source_of_truth: supporting
---

# Excalidraw 编辑体验修正真机验证清单（excalidraw-editor-2 2.1 / #3227）

> 状态约定：`[ ]` 需真机确认（headless 无法覆盖 WKWebView / Tauri 实机）。执行：`npm run tauri dev`。

## 一、只读预览与主题

- [ ] 官方只读视图首开耗时（尤其 871 条 freedraw 的大文件）
- [ ] 亮 / 暗 / 暖三个主题下白板背景跟随主题色 `--app-bg`、切换主题实时刷新
- [ ] 预览全幅画布（无正文列宽限制）在真机窗口缩放下正常

## 二、编辑与快捷键

- [ ] ⌘S 保存后留在编辑态（真机 global shortcut 转发路径，与网页 keydown 不同）
- [ ] 编辑态内 ⌘Z / ⌘⇧Z 撤销重做；mac Ctrl+Z 转发生效（真机 WKWebView 键盘事件路径）
- [ ] macOS 原生菜单 撤销/重做 与 md 编辑器 Cmd 变体
- [ ] 编辑器 UI 中文化显示（中文工具提示/菜单）；语言包本地加载无远程请求

## 三、打开与内嵌

- [ ] 裸 `.md` 的 Obsidian 白板在真实文件（iCloud 路径）打开为白板
- [ ] Markdown 内嵌白板真实相对路径（含空格/中文）渲染；引用缺失真实错误信息可读
- [ ] 内嵌白板画布高度是否正常（headless 下预览态官方引擎算出高度可能为 0，需真机确认）

## 四、分屏

- [ ] 左右窗格各开 excalidraw：触控板捏合只缩当前窗格（headless 模拟的是派发事件；真机 WKWebView 捏合 `event.target` 路径待确认）
- [ ] 滚轮缩放 / ⌘+/- 缩放只作用于聚焦窗格

## 五、已知非本 change 问题

- `e2e/tauri/format-readonly-diagrams.spec.ts` 3 条 toggleMode 断言、`format-readonly-docx.spec.ts` 2 条、`format-readonly-xlsx-pptx.spec.ts` 4 条在干净 main 同样失败（既有基线）。
