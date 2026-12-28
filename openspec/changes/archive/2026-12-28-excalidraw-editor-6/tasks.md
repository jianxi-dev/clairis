# tasks — excalidraw-editor-6

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor-6/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor-6/anchors.md`（R-1..R-5）。
> 对账：spec issue [#3318](https://github.com/jianxi-dev/clairis/issues/3318) `## 输入对账（4 条）` 已确认（全按默认 ★ defaults；2026-12-27）。
> 依赖：1.2 依赖 1.1；1.3 依赖 1.1；2.1 依赖 1.1–1.4；1.4 独立。
> 无数据面（见 design.md `## 数据面`）。
> QG-6 集成 checkpoint：本 change 共 5 票（< 6），QG-6 不强制；2.1 仍执行一次集成 checkpoint（构建 + 浏览器逐场景打开记录「用户现在能看到什么」），记录含 `QG-6` 字样。

## 1. 修正任务

- [x] 1.1 `[change=excalidraw-editor-6/1.1]` 预览态编辑入口移入左上角官方菜单第一项（带图标）+ 移除顶部独立编辑按钮
  - 用户可见结果：预览态（页签预览）画布左上角官方主菜单（`☰`）展开后第一项为带编辑（铅笔）图标的「编辑」，点击进入编辑；顶部画布外原独立「编辑」按钮 / 按钮区移除；只读原因 / 编辑加载中 / 错误提示仍保留；官方菜单其余项保留；只读不可编辑时不出现编辑项
  - 实现：`ExcalidrawViewer.tsx` 移除 `.excalidraw-readonly-leading` 内的 `excalidraw-edit-entry` 按钮（保留 `readonlyReason` / `editStarting` / `editorError` 提示）；`ExcalidrawReadonlyView.tsx` 的 `ExcalidrawReadonlyView` / `mountExcalidrawReadonly` 支持传入自定义 `MainMenu` 子节点，预览态传入顶部第一项「编辑」（`MainMenu.Item` + `icon` = `pencil` SVG + `onSelect` → 现有 `startEditing`）；只读不可编辑时不渲染该项；保留 e4 1.1 只读 `UIOptions`（`canvasActions.export:false` 等）
  - e2e：`e2e/tauri/excalidraw-preview-menu-edit.spec.ts`（展开官方菜单第一项「编辑」带 svg 图标 + 点击 `startEditing` 进入编辑 + 顶部独立编辑按钮数量 = 0 + 官方菜单其余项保留）
  - 视觉锚点：design-system:§7.1 控件密度
- [x] 1.2 `[change=excalidraw-editor-6/1.2]` 编辑态「取消 / 保存 / 退出编辑」移入菜单顶部前三项（带图标）+ 移除顶部工具条
  - 用户可见结果：编辑态同一左上角主菜单顶部前三项依次为带图标的「取消」「保存」「退出编辑」；取消 / 退出编辑退出回预览，保存走现有保存（保存中禁用 + 「保存中…」），保存错误提示仍显示在画布上方；顶部整条「编辑画布」工具条移除；官方菜单其余项保留
  - 实现：`ExcalidrawEditor.tsx` 的 `ExcalidrawCanvas` 传自定义 `<MainMenu>` 给官方 `<Excalidraw>`（`children`），顶部前三项「取消」（`onExit`）/「保存」（`save()`，`saving` 时 `disabled` + 「保存中…」）/「退出编辑」（`onExit`），各带图标（`close` / `export` / `undo` 语义，G1 在既有 `IconName` 内定稿）；移除 `.excalidraw-editor-toolbar`（`excalidraw-editor-title` + `excalidraw-editor-actions`），保留 `excalidraw-editor-alert` / status；与 e4 1.5 保存状态兼容（不因状态文案改变菜单项布局 / 宽度或无指示）
  - e2e：`e2e/tauri/excalidraw-edit-menu-actions.spec.ts`（菜单顶部三项顺序 / 文案 / svg 图标 + 取消 / 退出回预览 + 保存成功 + 保存中禁用与「保存中…」+ 保存错误 alert 在画布上方 + 顶部工具条数量 = 0）
  - 视觉锚点：design-system:§7.1 控件密度
- [x] 1.3 `[change=excalidraw-editor-6/1.3]` 内嵌白板（MD 编辑态 + 预览态）编辑入口移入内嵌菜单第一项 + 移除块内「编辑白板」按钮
  - 用户可见结果：文档内嵌只读白板（阅读 / 预览态 `.preview-embed-excalidraw` 与 MD 编辑态 `.cm-embed-excalidraw`）自身左上角菜单第一项为带编辑图标的「编辑」，点击打开目标文件进入编辑；块内独立「编辑白板」按钮移除；无文件路径 / 读失败 / 非 Tauri 等不可编辑态不出现编辑项；官方菜单其余项保留
  - 实现：`ExcalidrawReadonlyView.tsx` 的 `ExcalidrawReadonlyView` / `mountExcalidrawReadonly` 支持传入自定义 `MainMenu` 子节点（1.1 已加，复用）；`excalidrawEmbedBody.ts` 的 `renderExcalidrawEmbedBody` 移除块内 `entry` 按钮（`EXCALIDRAW_EMBED_EDIT_CLASS` / `EXCALIDRAW_EMBED_EDIT_TESTID`），改传内嵌菜单第一项「编辑」（`onSelect` → 现有 `openExcalidrawForEdit(filePath)`）；不可编辑态（无路径 / 读失败 / 非 Tauri）不渲染编辑项；收敛 `.cm-embed-excalidraw-edit` / `.preview-embed-excalidraw-edit` 样式；保留 e5 内嵌 fit / 主题行为
  - e2e：`e2e/tauri/excalidraw-embed-menu-edit.spec.ts`（MD 编辑态内嵌菜单第一项「编辑」带图标 + 点击打开目标文件进入编辑 + 预览态内嵌同 + 块内 `embed-excalidraw-edit` 数量 = 0 + 不可编辑态编辑项数量 = 0）
  - 视觉锚点：design-system:§7.1 控件密度
- [x] 1.4 `[change=excalidraw-editor-6/1.4]` 所有白板视图隐藏右下角 `.help-icon` 帮助按钮
  - 用户可见结果：所有白板视图（页签预览、编辑态、MD 内嵌、预览内嵌）都不再显示右下角官方帮助按钮（`?`），不占位 / 无残留空白 / 不改变画布布局；官方菜单其他项、帮助弹窗能力与快捷键不变；零 console error
  - 实现：共享 CSS / 渲染层统一隐藏官方 `.help-icon`（作用域限定官方 `.excalidraw` 根内，如 `.excalidraw .help-icon { display: none; }`），覆盖四类白板视图；不删除官方帮助弹窗机制（`MainMenu.DefaultItems.Help` 菜单项与快捷键 `?` 仍可开弹窗）
  - e2e：`e2e/tauri/excalidraw-help-icon-hidden.spec.ts`（四类白板视图 `.help-icon` computed display = none / 数量 0 + 帮助弹窗仍可经快捷键 / 菜单打开 + 零 console error）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 汇验

- [x] 2.1 `[change=excalidraw-editor-6/2.1]` 全量汇验 + 真机清单 + QG-6 集成 checkpoint
  - 用户可见结果：4 个修正全部用户路径端到端通过；真机清单落档标注「需真机确认」项
  - 实现：全量 e2e / vitest / cargo 回归；QG-6 集成 checkpoint（构建后逐场景浏览器打开记录用户可见行为，记录含 `QG-6`）；真机清单文档 `.artifacts/excalidraw-editor-6/real-device-checklist.md`
  - e2e：全部 excalidraw / markdown embed spec 全绿
  - 视觉锚点：design-system:§7.1 控件密度
