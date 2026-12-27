# requirements.md — excalidraw-editor-5

> 需求定义面见 spec issue [#3303](https://github.com/jianxi-dev/clairis/issues/3303)（`## 输入对账（3 条）` 已确认：全按默认 ★ defaults）。父票 #3247。前置 change：excalidraw-editor-3（归档 `2026-12-27-excalidraw-editor-3`）、excalidraw-editor-4（进行中，本 change 与之独立）。

## What（做什么）

对 Markdown 内嵌白板做真机修正（3 条用户反馈，spec issue #3303 输入对账 3 条已确认）：

1. **编辑态内嵌白板按宽度适配**：编辑态内嵌白板的初始视图按嵌块容器宽度等比适配并居中（fit-to-width，横向全部图形可见、不越界）；容器 resize 时重新适配；用户手动缩放后不被强制覆盖。
2. **预览态内嵌白板显示图形 + 编辑白板打开居中**：预览态内嵌白板正常显示图形（正常宽度可见，不空白、不窄条）；点「编辑白板」打开的目标文件进入编辑后自动适配居中（与 e3 1.2 进入编辑默认居中同口径），不停在左上角小图。
3. **内嵌白板主题跟随**：内嵌白板（编辑态 + 预览态）主题 / 背景跟随当前实际生效的应用主题（亮 / 暗 / 暖，与页签白板预览 / 编辑一致），切换主题实时刷新；亮 / 暖下不再显示暗色。

## Why（为什么）

excalidraw-editor-3 把 Markdown 内嵌白板改为官方只读渲染并全宽（1.5 / D5），excalidraw-editor-4 修了预览态菜单 / 字体 / 素材库链路。真机复测暴露内嵌白板自身的三处问题：编辑态内嵌白板初始视图未按嵌块容器宽度适配，宽场景图形右侧越界（截图 `内嵌白板编辑态图形默认未按宽度适配页面.png`）；预览态内嵌白板只显示空白暗色窄卡片 + 「编辑白板」按钮、无图形（截图 `内嵌白板预览态不显示.png`），点「编辑白板」打开的 `dazuka-m3-risk-process.excalidraw` 编辑画布内容停在左上角很小（截图 `内嵌白板预览态点击编辑打开显示的图像位置.png`）；编辑态内嵌白板在亮 / 暖色应用主题下仍显示暗色（截图 `内嵌白板编辑态未跟随主题.png`）。

## Scope（范围）

- **前端**：`src/components/Content/excalidrawEmbedBody.ts`（`resolveTheme` 改用共享主题解析、`mountExcalidrawReadonly` 调用补 fit 参数）、`src/components/Content/ExcalidrawReadonlyView.tsx`（`mountExcalidrawReadonly` / `ExcalidrawReadonlyView` 支持初始 fit-to-width + resize 重适配 + 主题实时刷新）、`src/components/Content/PreviewView.tsx`（预览内嵌白板挂载时序 / 高度修复）、`src/components/Content/ExcalidrawViewer.tsx`（`editRequest` 进入编辑的 fit 时序）、`src/App.tsx`（`open-excalidraw-edit` 链路必要时）、`src/styles/reader.css` / `src/styles/editor.css`（`.preview-embed-excalidraw` / `.cm-embed-excalidraw` 高度与宽度规则）、主题解析（复用 `src/lib/excalidrawTheme.ts`，必要时扩展响应式主题订阅）。
- **规格**：`reading` spec delta（`Markdown 内嵌白板` MODIFIED；必要时 `excalidraw 编辑会话与保存` MODIFIED 复用进入编辑默认居中口径）。
- **测试**：e2e 新增 4 个 spec（fit / preview-render / edit-open-center / theme）+ 既有 excalidraw / markdown embed spec 回归。
- **不做**：升级 `@excalidraw/excalidraw@0.18.1`；不改 CSP / Office 永不回写边界；不新增内嵌格式；不改非白板内嵌（PDF / HTML / 图片）行为。

## Non-goals

- 不改 Office / PDF / PPTX 等查看器行为；不改 CSP；不升级 `@excalidraw/excalidraw`。
- 不新增内嵌文件格式（仅修 `.excalidraw` / `.excalidraw.md` / 裸 `.md` 白板既有链路）。
- 不改非白板内嵌（PDF / HTML / 图片 / 视频）的宽度 / 高度 / 主题行为。
- 不新增可配置字段 / 配置文件（无数据面路径改动）。
- 不动 excalidraw-editor-4 正在进行的预览态菜单 / 字体 / 素材库链路（两 change 独立）。
