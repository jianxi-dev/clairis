## Why

excalidraw-editor-3（已归档 `2026-12-27-excalidraw-editor-3`）把 Markdown 内嵌白板改为官方只读渲染并全宽，excalidraw-editor-4（进行中）修预览态菜单 / 字体 / 素材库链路。真机复测暴露内嵌白板自身的三处问题（spec issue [#3303](https://github.com/jianxi-dev/clairis/issues/3303) 输入对账 3 条已确认：全按默认 ★ defaults）：

- 编辑态内嵌白板初始视图未按嵌块容器宽度适配，宽场景图形右侧越界；
- 预览态内嵌白板只显示空白暗色窄卡片 + 「编辑白板」按钮、无图形；点「编辑白板」打开的 `dazuka-m3-risk-process.excalidraw` 编辑画布内容停在左上角很小；
- 编辑态内嵌白板在亮 / 暖色应用主题下仍显示暗色。

## What Changes

- **编辑态内嵌按宽度适配**：内嵌只读白板初始视图按嵌块容器宽度等比适配并居中（fit-to-width，横向全部图形可见、不越界）；容器 resize 时重新适配；用户手动缩放后不被强制覆盖。
- **预览态内嵌显示图形 + 编辑白板打开居中**：预览态内嵌白板正常显示图形（正常宽度可见，不空白、不窄条）；点「编辑白板」打开的目标文件进入编辑后自动适配居中（与 e3 1.2 进入编辑默认居中同口径），不停左上角小图。
- **内嵌白板主题跟随**：内嵌白板（编辑态 + 预览态）主题 / 背景复用 e3 1.1 共享主题解析（`resolveAppTheme`），跟随当前实际生效应用主题（亮 / 暗 / 暖），切换主题实时刷新；亮 / 暖下不再暗色。
- **规格修订**：`reading` spec 的 `Markdown 内嵌白板` requirement 更新（新增编辑态 fit-to-width / 预览态显示 / 编辑白板打开居中 / 主题跟随场景）。

## Capabilities

### Modified Capabilities

- `reading`：Markdown 内嵌白板。

### New Capabilities

- 无。

## Impact

- **前端**：`excalidrawEmbedBody.ts`（`resolveTheme` 改用共享主题解析、`mountExcalidrawReadonly` 补 fit 参数）、`ExcalidrawReadonlyView.tsx`（初始 fit-to-width + resize 重适配 + 主题实时刷新）、`PreviewView.tsx`（预览内嵌挂载时序 / 高度）、`ExcalidrawViewer.tsx`（`editRequest` 进入编辑 fit 时序）、`App.tsx`（`open-excalidraw-edit` 链路必要时）、`styles/reader.css` / `styles/editor.css`（`.preview-embed-excalidraw` / `.cm-embed-excalidraw` 高度与宽度规则）、`lib/excalidrawTheme.ts`（必要时扩展响应式主题订阅）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无（不触及数据面路径；`cw-data-surface.sh new` 命中「主题 / 菜单」关键词但无配置字段改动，按契约补六栏说明）。
- **兼容性**：普通 `.md`、其他查看器、Office 永不回写、CSP / 离线硬约束不变；`@excalidraw/excalidraw` 仍 pin 0.18.1；非白板内嵌（PDF / HTML / 图片）不变。
