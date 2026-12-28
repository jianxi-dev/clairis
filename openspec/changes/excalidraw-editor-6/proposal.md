## Why

excalidraw-editor-3 / 4 / 5 把白板改为官方只读渲染 + 官方菜单后，编辑入口与编辑态操作散落在三处与画布左上角官方主菜单（`☰`）分裂的位置（spec issue [#3318](https://github.com/jianxi-dev/clairis/issues/3318) 输入对账 4 条已确认：全按默认 ★ defaults）：

- 预览态顶部画布外有独立「编辑」按钮（`ExcalidrawViewer.tsx` 的 `.excalidraw-readonly-leading` / `excalidraw-edit-entry`）；
- 编辑态顶部有整条「编辑画布」工具条（`ExcalidrawEditor.tsx` 的 `.excalidraw-editor-toolbar`：取消 / 保存 / 退出编辑）；
- 内嵌白板块内有独立「编辑白板」按钮（`excalidrawEmbedBody.ts`）；
- 白板右下角官方帮助按钮（`.help-icon`）不再需要显示。

## What Changes

- **预览态编辑入口并入左上角菜单**：移除预览态顶部画布外独立「编辑」按钮 / 按钮区（`.excalidraw-readonly-leading` 中的 `excalidraw-edit-entry` 按钮），编辑功能改为画布左上角官方主菜单（`☰`）展开后第一项「编辑」，带编辑（铅笔）图标；点击进入编辑（现有 `startEditing`）；只读原因 / 编辑加载中 / 错误提示仍保留；官方菜单其余项保留；只读不可编辑时不出现编辑项。
- **编辑态取消 / 保存 / 退出编辑并入同一菜单 + 取消顶部按钮区**：同一左上角主菜单顶部前三项依次为「取消」「保存」「退出编辑」，各带图标；沿用现有语义（取消 / 退出编辑均退出回预览 `onExit`，保存走现有 `save()`，保存中禁用 + 「保存中…」状态，保存错误 `excalidraw-editor-alert` 仍显示在画布上方）；移除顶部整条「编辑画布」工具条（`excalidraw-editor-title` + `excalidraw-editor-actions`）；官方菜单其余项保留。
- **内嵌白板（含 MD 编辑态与预览态）编辑入口并入菜单**：文档内嵌只读白板的编辑功能移入该内嵌白板自身左上角菜单第一项（带编辑图标），点击走现有 `openExcalidrawForEdit(filePath)` 打开目标文件进入编辑；移除块内独立「编辑白板」按钮（`EXCALIDRAW_EMBED_EDIT_CLASS` / `data-testid="embed-excalidraw-edit"` 及 `.cm-embed-excalidraw-edit` / `.preview-embed-excalidraw-edit` 样式）；无文件路径 / 读失败 / 非 Tauri 等不可编辑态不出现编辑项；官方菜单其余项保留。
- **白板右下角帮助按钮去除**：所有白板视图（页签预览、编辑态、MD 内嵌、预览内嵌）统一隐藏右下角官方帮助按钮（`.help-icon`），不占位 / 无残留空白 / 不改变画布布局；官方菜单其他项、帮助弹窗能力与快捷键不变；零 console error。
- **规格修订**：`reading` spec 的 excalidraw 只读查看 / 只读 view 模式 / 编辑会话与保存 / Markdown 内嵌白板 / 白板缩放 requirement 更新（菜单入口 / 顶部按钮移除 / 内嵌编辑入口 / 帮助按钮隐藏）。

## Capabilities

### Modified Capabilities

- `reading`：excalidraw 只读查看；excalidraw 只读 view 模式；excalidraw 编辑会话与保存；Markdown 内嵌白板；excalidraw 白板缩放。

### New Capabilities

- 无（不新增独立 capability；菜单入口 / 帮助按钮隐藏并入既有 requirement 的 scenario）。

## Impact

- **前端**：`ExcalidrawViewer.tsx`（移除独立编辑按钮，保留只读原因 / 加载 / 错误提示；预览态官方菜单注入「编辑」项）、`ExcalidrawEditor.tsx`（移除 `.excalidraw-editor-toolbar`，保留 alert / status；编辑态官方菜单注入「取消 / 保存 / 退出编辑」）、`ExcalidrawReadonlyView.tsx`（`ExcalidrawReadonlyView` / `mountExcalidrawReadonly` 支持传入自定义 `MainMenu` 子节点，保留 e4 1.1 只读 `UIOptions`）、`excalidrawEmbedBody.ts`（移除块内「编辑白板」按钮，内嵌菜单注入「编辑」项）、`styles/viewers.css` / `styles/reader.css` / `styles/editor.css`（收敛旧按钮样式、新增菜单项图标样式、统一隐藏 `.help-icon`）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无（不触及数据面路径；`cw-data-surface.sh new` 命中「菜单 / 图标」关键词但无配置字段改动，按契约补六栏说明）。
- **兼容性**：普通 `.md`、其他查看器、Office 永不回写、CSP / 离线硬约束不变；`@excalidraw/excalidraw` 仍 pin 0.18.1；官方菜单其余项与帮助弹窗能力不变；非白板查看器不变。
- **测试**：既有 `e2e/tauri/*.spec.ts` 多处 `excalidraw-edit-entry` / `excalidraw-editor-toolbar` / `embed-excalidraw-edit` 消费点需随实现同步更新（本 change 规划制品不含代码 / 测试改动）。
