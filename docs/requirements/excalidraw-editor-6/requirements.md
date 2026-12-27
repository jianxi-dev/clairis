# requirements.md — excalidraw-editor-6

> 需求定义面见 spec issue [#3318](https://github.com/jianxi-dev/clairis/issues/3318)（`## 输入对账（4 条）` 已确认：全按默认 ★ defaults；2026-12-27）。父票 #3247。前置 change：excalidraw-editor-3（归档 `2026-12-27-excalidraw-editor-3`）、excalidraw-editor-4（进行中，独立）、excalidraw-editor-5（进行中，独立）。基线 `origin/main` `ce8df979`（本 worktree `3589e25d`）。

## What（做什么）

把白板顶栏的编辑入口与编辑态操作收敛进画布左上角官方主菜单（4 条用户反馈，spec issue #3318 输入对账 4 条已确认）：

1. **预览态编辑入口并入左上角菜单**：预览态（页签预览）顶部画布外原独立「编辑」按钮 / 按钮区移除，编辑功能改为画布左上角官方主菜单（`☰` / `.main-menu-trigger`）展开后的第一项「编辑」，带编辑（铅笔）图标；点击进入编辑（现有 `startEditing`）；只读原因 / 编辑加载中 / 错误提示仍保留；官方菜单其余项保留；只读不可编辑时不出现编辑项。
2. **编辑态取消 / 保存 / 退出编辑并入同一菜单 + 取消顶部按钮区**：编辑态同一左上角主菜单顶部前三项依次为「取消」「保存」「退出编辑」，各带图标；沿用现有语义（取消 / 退出编辑均退出回预览 `onExit`，保存走现有 `save()`，保存中禁用 + 「保存中…」状态，保存错误 `excalidraw-editor-alert` 仍显示在画布上方）；移除顶部整条「编辑画布」工具条（`excalidraw-editor-title` + `excalidraw-editor-actions`）；官方菜单其余项保留。
3. **内嵌白板（含 MD 编辑态与预览态）编辑入口并入菜单**：文档内嵌只读白板（阅读 / 预览态 `.preview-embed-excalidraw` 与 MD 编辑态 `.cm-embed-excalidraw`）的编辑功能移入该内嵌白板自身左上角菜单第一项（带编辑图标），点击走现有 `openExcalidrawForEdit(filePath)` 打开目标文件进入编辑；移除块内独立「编辑白板」按钮（`EXCALIDRAW_EMBED_EDIT_CLASS` / `data-testid="embed-excalidraw-edit"` 及 `.cm-embed-excalidraw-edit` / `.preview-embed-excalidraw-edit` 样式）；无文件路径 / 读失败 / 非 Tauri 等不可编辑态不出现编辑项；官方菜单其余项保留。
4. **白板右下角帮助按钮去除**：所有白板视图（页签预览、编辑态、MD 内嵌、预览内嵌）都不再显示右下角官方帮助按钮（官方 `button.help-icon`，点击打开快捷键帮助弹窗）；不占位、无残留空白、不改变画布布局；官方菜单其他项、帮助弹窗能力与快捷键不变；零 console error。

## Why（为什么）

excalidraw-editor-3 / 4 / 5 把白板改为官方只读渲染 + 官方菜单，编辑入口与编辑态操作目前散落在两处：预览态顶部画布外独立「编辑」按钮（`ExcalidrawViewer.tsx` 的 `.excalidraw-readonly-leading`），编辑态顶部整条「编辑画布」工具条（`ExcalidrawEditor.tsx` 的 `.excalidraw-editor-toolbar`），内嵌白板块内独立「编辑白板」按钮（`excalidrawEmbedBody.ts`）。用户复测反馈这四处入口与画布左上角官方主菜单（`☰`）分裂，希望统一收进同一个左上角菜单：预览态菜单第一项「编辑」、编辑态菜单顶部「取消 / 保存 / 退出编辑」、内嵌白板自身菜单第一项「编辑」，并去掉右下角帮助按钮（spec issue #3318 输入对账 4 条已确认：全按默认 ★ defaults）。

## Scope（范围）

- **前端**：`src/components/Content/ExcalidrawViewer.tsx`（移除 `.excalidraw-readonly-leading` 的独立编辑按钮，保留只读原因 / 加载 / 错误提示；预览态官方菜单插入「编辑」项）、`src/components/Content/ExcalidrawEditor.tsx`（移除 `.excalidraw-editor-toolbar`，保留 `excalidraw-editor-alert` / status；编辑态官方菜单顶部插入「取消 / 保存 / 退出编辑」）、`src/components/Content/ExcalidrawReadonlyView.tsx`（`mountExcalidrawReadonly` / `ExcalidrawReadonlyView` 支持传入自定义 `MainMenu` 子节点，保留 e4 1.1 只读 `UIOptions`）、`src/components/Content/excalidrawEmbedBody.ts`（移除块内「编辑白板」按钮，内嵌菜单第一项「编辑」）、`src/components/Content/ExcalidrawCanvas.tsx`（编辑态官方菜单注入必要时）、`src/styles/viewers.css` / `src/styles/reader.css` / `src/styles/editor.css`（移除 / 收敛 `.excalidraw-edit-entry` / `.excalidraw-editor-toolbar` / `.cm-embed-excalidraw-edit` / `.preview-embed-excalidraw-edit` 样式，新增菜单项图标样式，统一隐藏 `.help-icon`）。
- **规格**：`reading` spec delta（`excalidraw 只读查看` / `excalidraw 只读 view 模式` / `excalidraw 编辑会话与保存` / `Markdown 内嵌白板` / `excalidraw 白板缩放` 按菜单入口 / 顶部按钮移除 / 内嵌编辑入口 / 帮助按钮隐藏做 MODIFIED）。
- **测试**：e2e 新增 / 更新 spec（预览态菜单编辑入口、编辑态菜单操作、内嵌菜单编辑入口、帮助按钮隐藏）+ 既有 excalidraw / markdown embed spec 回归。
- **不做**：升级 `@excalidraw/excalidraw@0.18.1`；不改 CSP / Office 永不回写边界；不删除官方帮助弹窗机制与快捷键；不改官方菜单其余项；不改非白板查看器行为。

## Non-goals

- 不改 Office / PDF / PPTX 等查看器行为；不改 CSP；不升级 `@excalidraw/excalidraw`。
- 不删除官方帮助弹窗能力（仅隐藏右下角 `.help-icon` 入口）；不改快捷键帮助弹窗内容。
- 不自造独立下拉菜单替换官方 `☰` 菜单（用官方 `MainMenu` 组合，保留官方项与官方开合 / Esc / 外部点击 / ARIA / 键盘通路）。
- 不改官方菜单其余项（LoadScene / SaveAsImage / SearchMenu / Help / ClearCanvas / Socials / ToggleTheme / ChangeCanvasBackground 等）。
- 不新增可配置字段 / 配置文件（无数据面路径改动）。
- 不动 excalidraw-editor-4 / excalidraw-editor-5 正在进行的链路（本 change 与之独立，e6 在 e4/e5 完成后按最新 main 实施）。
