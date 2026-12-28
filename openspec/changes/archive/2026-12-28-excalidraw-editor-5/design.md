# design — excalidraw-editor-5

spec issue: [#3303](https://github.com/jianxi-dev/clairis/issues/3303)（输入对账 3 条已确认：全按默认 ★ defaults）。父票 #3247。前置 change：excalidraw-editor-3（归档）、excalidraw-editor-4（进行中，独立）。

## Context

excalidraw-editor-3 把 Markdown 内嵌白板改为官方只读渲染（`mountExcalidrawReadonly` → `<Excalidraw viewModeEnabled />`）并全宽（1.5 / D5），编辑 / 预览 / 容器三宿主共用 `excalidrawEmbedBody.ts` 的 `renderExcalidrawEmbedBody`。真机复测暴露三处问题：

- **编辑态内嵌未按宽度适配**：`excalidrawEmbedBody.ts` 的 `mountExcalidrawReadonly(canvas, scene, resolveTheme())` 未给官方 `<Excalidraw viewModeEnabled>` 设初始 fit / `scrollToContent`，官方默认 scroll 0 / zoom 1，宽场景（如 `dazuka-m3-risk-process.excalidraw`）图形右侧越界。
- **预览态内嵌空白**：预览路径 `PreviewView.tsx:643` `hydratePreviewExcalidrawEmbeds` → `renderExcalidrawEmbedBody`；`.preview-content .preview-embed-excalidraw-canvas`（`reader.css:1411`）`min-height: 70vh`，官方根 `height:100%` 可能为 0；宿主类名 `.preview-embed-excalidraw` 与 canvas 类 `.cm-embed-excalidraw-canvas` 混用，挂载时序在预览渲染后异步。
- **内嵌主题不跟随**：`excalidrawEmbedBody.ts` 的 `resolveTheme()` 读旧 `useEditorStore.getState().config.theme ?? "system"` + matchMedia，不走 e3 1.1 的共享主题解析（`resolveAppTheme(document.documentElement)`，读 html class `.dark` / `.warm`），且 `mountExcalidrawReadonly` 主题挂载一次不随主题切换刷新。
- **编辑白板打开左上角小图**：内嵌「编辑白板」经 `openExcalidrawForEdit` → App `open-excalidraw-edit` → `requestExcalidrawEdit` → `ExcalidrawViewer` 的 `editRequest` effect → `startEditing`；`startEditing` 走 `ignoreStoredViewport`（e3 1.2 / D2）+ `ExcalidrawEditor` API ready 后 `scrollToContent(fitToContent: true)`，但内嵌打开的页签可能容器尚未布局时 fit 计算为 0，或时序与直接进编辑不同。

## Goals / Non-Goals

**Goals**

- 编辑态内嵌白板初始视图按容器宽度等比适配并居中（fit-to-width，横向全部图形可见、不越界）；容器 resize 重新适配；用户手动缩放后不强制覆盖。
- 预览态内嵌白板正常显示图形（正常宽度可见，不空白、不窄条、无「无法读取白板」）。
- 点「编辑白板」打开的目标文件进入编辑后自动适配居中（与 e3 1.2 同口径），不停左上角小图。
- 内嵌白板（编辑态 + 预览态）主题 / 背景跟随当前实际生效应用主题（亮 / 暗 / 暖），切换主题实时刷新；亮 / 暖下不再暗色。

**Non-Goals**

- 不改 Office / PDF / PPTX 等查看器；不改 CSP；不升级 `@excalidraw/excalidraw@0.18.1`。
- 不新增内嵌格式；不改非白板内嵌（PDF / HTML / 图片）宽度 / 高度 / 主题。
- 不新增可配置字段 / 配置文件。
- 不动 excalidraw-editor-4 的预览态菜单 / 字体 / 素材库链路。

## 决策

### D1 编辑态内嵌按容器宽度适配（fit-to-width + resize 重适配）

**根因**：`excalidrawEmbedBody.ts` 的 `mountExcalidrawReadonly` 未给官方 `<Excalidraw viewModeEnabled>` 设初始 fit；官方默认 scroll 0 / zoom 1，宽场景右侧裁切。

**决策**：`mountExcalidrawReadonly` / `ExcalidrawReadonlyView` 支持「初始 fit-to-width」：API ready 后 `excalidrawAPI.scrollToContent(elements, { fitToContent: true })` 并保证横向全部图形可见（必要时按容器宽 / 内容宽比计算 zoom，右边界不越界）；容器 resize 时（`ResizeObserver`）重新适配；用户手动缩放（官方 zoom 变化）后设标记，不再强制覆盖。内嵌专用（页签预览已是全幅，不回归）。

**替代方案**：只靠 CSS 缩放（否决——官方 canvas 内部坐标不变，越界仍存在）；用 `scrollToContent` 不带 fitToContent（否决——只居中不保证横向全可见）。

**约束**：`@excalidraw/excalidraw` pin 0.18.1；内嵌专用，不改页签预览行为。

### D2 预览态内嵌显示图形 + 编辑白板打开居中

**根因**：预览路径 `.preview-embed-excalidraw-canvas` 高度链路（`min-height:70vh` / 官方根 `height:100%`）与异步挂载时序导致空白；内嵌「编辑白板」经 `editRequest` 链路进入编辑，fit 时序与直接进编辑不同（或容器未布局时 fit 为 0）。

**决策**：(a) 预览宿主高度显式化（`.preview-embed-excalidraw-canvas` 给定确定高度，官方根 `height:100%` 有解），挂载时机前移到宿主布局后（`requestAnimationFrame` / `ResizeObserver` 首次布局）；(b) 内嵌「编辑白板」打开的页签进入编辑时复用 e3 1.2 的 `ignoreStoredViewport` + API ready 后 `scrollToContent(fitToContent: true)`，并确保 fit 在容器布局后执行（rAF / ResizeObserver），与直接进编辑同口径。

**替代方案**：预览态只给固定高度（否决——不随内容 / 视口）；编辑白板打开沿用旧视口（否决——用户明确要居中）。

**约束**：不改非白板内嵌；fit 时序变更须验证直接进编辑不回归。

### D3 内嵌白板主题跟随应用当前主题（响应式）

**根因**：`excalidrawEmbedBody.ts` 的 `resolveTheme()` 读旧 `useEditorStore.getState().config.theme ?? "system"` + matchMedia，不走 e3 1.1 共享解析；`mountExcalidrawReadonly` 主题挂载一次不刷新。

**决策**：内嵌侧改用 `resolveAppTheme(document.documentElement)`（读 html class `.dark` / `.warm`，与页签预览 / 编辑一致）；主题切换实时刷新——`ExcalidrawReadonlyView` 已有 `useEffect` 依赖 `[scene, theme]` 会重建 `initialData` 并重挂载，内嵌把 `theme` 传入即可响应；或加 `MutationObserver` 监听 html class 变化后更新。亮 / 暖下官方 `theme` 为 light（暖色 UI 由 CSS 覆盖接管，沿用 e3 1.1），暗色传预补偿背景色。

**替代方案**：继续用旧 store + matchMedia（否决——与页签预览 / 编辑漂移，且暖色误判为亮）；只在挂载时读一次（否决——切换主题不刷新）。

**约束**：复用 `lib/excalidrawTheme.ts`，不新增主题 token；不改页签预览 / 编辑主题链路。

## 数据面

本 change 触及「主题 / 菜单关键词」触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 / D2 / D3（design-system:§7.1） | 内嵌白板 fit / 预览高度 / 主题背景 token | 沿用既有主题变量与官方 fit / 高度机制，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件 |
| 校验 | 无 | 不适用 | 无新增校验规则 |
| 桥接 | 无新增命令 | 不适用 | 复用既有读盘 / 主题解析，不落配置 |
| 消费 | 视图层内嵌白板（D1 / D2 / D3） | 现有主题变量 + 官方 fit / resize API | 只消费现有主题变量与官方 API，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（内嵌未适配 / 预览空白 / 内嵌暗色），不破坏既有配置 |
