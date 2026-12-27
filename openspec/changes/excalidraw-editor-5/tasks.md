# tasks — excalidraw-editor-5

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor-5/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor-5/anchors.md`（R-1..R-5）。
> 对账：spec issue [#3303](https://github.com/jianxi-dev/clairis/issues/3303) `## 输入对账（3 条）` 已确认（全按默认 ★ defaults；2026-12-27）。
> 依赖：1.2 依赖 1.1；1.4 依赖 1.2；2.1 依赖 1.1–1.4。
> 无数据面（见 design.md `## 数据面`）。
> QG-6 集成 checkpoint：本 change 共 5 票（< 6），QG-6 不强制；2.1 仍执行一次集成 checkpoint（构建 + 浏览器逐场景打开记录「用户现在能看到什么」），记录含 `QG-6` 字样。

## 1. 修正任务

- [ ] 1.1 `[change=excalidraw-editor-5/1.1]` 编辑态内嵌白板初始按容器宽度适配居中 + resize 重适配（手动缩放后不强制）
  - 用户可见结果：编辑态内嵌白板初始视图按容器宽度等比适配并居中，横向全部图形可见、右侧不越界；容器 resize 后重新适配；用户手动缩放后不被强制覆盖
  - 实现：`excalidrawEmbedBody.ts` / `ExcalidrawReadonlyView.tsx` 的 `mountExcalidrawReadonly` 支持初始 fit-to-width（API ready 后 `scrollToContent(elements, { fitToContent: true })` + 横向全可见），`ResizeObserver` 监听容器 resize 重适配，用户手动缩放后设标记不再覆盖；内嵌专用，页签预览不回归
  - e2e：`e2e/tauri/excalidraw-embed-fit.spec.ts`（宽场景所有图形 bounds 在容器内、右边界不越界、水平居中；resize 后重适配；手动缩放后不强制）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.2 `[change=excalidraw-editor-5/1.2]` 预览态内嵌白板正常显示图形（宽度 / 高度 / 挂载时序修复，不空白不窄条）
  - 用户可见结果：预览态内嵌白板正常显示图形（正常宽度可见，不空白、不窄条、无「无法读取白板」）
  - 实现：`PreviewView.tsx` 挂载时机前移到宿主布局后（rAF / ResizeObserver 首次布局）；`reader.css` `.preview-embed-excalidraw-canvas` 高度显式化（官方根 `height:100%` 有解）；复核类名混用（宿主 `.preview-embed-excalidraw` vs canvas `.cm-embed-excalidraw-canvas`）
  - e2e：`e2e/tauri/excalidraw-embed-preview-render.spec.ts`（canvas 可见 / 有内容 / 宽幅非窄条 / 无空白 / 无「无法读取白板」）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.3 `[change=excalidraw-editor-5/1.3]` 「编辑白板」打开后内容默认适配居中（与进入编辑默认居中同口径，不停左上角小图）
  - 用户可见结果：预览态内嵌白板点「编辑白板」打开的目标文件进入编辑后内容适配居中（与 e3 1.2 同口径），不停在左上角小图
  - 实现：内嵌「编辑白板」经 `openExcalidrawForEdit` → App `open-excalidraw-edit` → `requestExcalidrawEdit` → `ExcalidrawViewer` `editRequest` effect 链路复用 `ignoreStoredViewport` + API ready 后 `scrollToContent(fitToContent: true)`，并确保 fit 在容器布局后执行（rAF / ResizeObserver）；验证直接进编辑不回归
  - e2e：`e2e/tauri/excalidraw-embed-edit-open-center.spec.ts`（点「编辑白板」打开后内容 bounds 在画布可视区内并居中，和正常进入编辑一致）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.4 `[change=excalidraw-editor-5/1.4]` 内嵌白板（编辑 + 预览）主题跟随应用当前主题（亮 / 暗 / 暖）并实时刷新
  - 用户可见结果：内嵌白板（编辑态 + 预览态）主题 / 背景跟随当前实际生效应用主题（亮 / 暗 / 暖，与页签白板预览 / 编辑一致）；亮 / 暖下不再暗色；切换主题后自动刷新
  - 实现：`excalidrawEmbedBody.ts` 的 `resolveTheme()` 改用 `resolveAppTheme(document.documentElement)`（读 html class `.dark` / `.warm`）；`ExcalidrawReadonlyView` 的 `theme` 传入响应 html class 变化（复用 `useEffect [scene, theme]` 重挂载或 `MutationObserver`）；暖色官方 `theme` 为 light（UI 由 CSS 覆盖接管），暗色传预补偿背景色
  - e2e：`e2e/tauri/excalidraw-embed-theme.spec.ts`（亮 / 暖 / 暗应用主题下内嵌编辑态与预览态背景 / 主题正确；亮 / 暖下不为暗色；切换主题后自动刷新）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 汇验

- [ ] 2.1 `[change=excalidraw-editor-5/2.1]` 全量汇验 + 真机清单 + QG-6 集成 checkpoint
  - 用户可见结果：4 个修正全部用户路径端到端通过；真机清单落档标注「需真机确认」项
  - 实现：全量 e2e / vitest / cargo 回归；QG-6 集成 checkpoint（构建后逐场景浏览器打开记录用户可见行为，记录含 `QG-6`）；真机清单文档 `.artifacts/excalidraw-editor-5/real-device-checklist.md`
  - e2e：全部 excalidraw / markdown embed spec 全绿
  - 视觉锚点：design-system:§7.1 控件密度
