# 需求输入包 — excalidraw-editor-5

## 来源可追溯

- **规格票**：GitHub issue [#3303](https://github.com/jianxi-dev/clairis/issues/3303)（`[spec][change=excalidraw-editor-5]`，open）；`## 输入对账（3 条）` 已确认：全按默认 ★ defaults（2026-12-27）。
- **父票**：#3247（excalidraw-editor-3 输入对账 12 条）。
- **前置 change**：excalidraw-editor-3（归档 `openspec/changes/archive/2026-12-27-excalidraw-editor-3/`）、excalidraw-editor-4（进行中，独立）。
- **一手证据（用户截图 3 张，已直读）**：
  - `/Users/mason/Desktop/内嵌白板编辑态图形默认未按宽度适配页面.png`：编辑态内嵌白板初始视图未按嵌块容器宽度适配，图形右侧越界。
  - `/Users/mason/Desktop/内嵌白板预览态不显示.png`：预览态内嵌白板只显示空白暗色窄卡片 + 「编辑白板」按钮，无图形。
  - `/Users/mason/Desktop/内嵌白板预览态点击编辑打开显示的图像位置.png`：点「编辑白板」打开的 `dazuka-m3-risk-process.excalidraw` 编辑画布内容停在左上角很小。
  - `/Users/mason/Desktop/内嵌白板编辑态未跟随主题.png`：编辑态内嵌白板在亮 / 暖色应用主题下仍显示暗色。
- **一手样本（真实文件）**：`/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw`（37KB，41 元素，obsidian-excalidraw-plugin 2.26.3）。
- **代码根因观察**：
  - `src/components/Content/excalidrawEmbedBody.ts`：`resolveTheme()` 读旧 `useEditorStore.getState().config.theme ?? "system"` + matchMedia（不走 e3 1.1 共享主题解析），`mountExcalidrawReadonly(canvas, scene, resolveTheme())` 未给官方 `<Excalidraw viewModeEnabled>` 设初始 fit / `scrollToContent`（默认 scroll 0 / zoom 1，宽场景右侧裁切）。
  - `src/components/Content/ExcalidrawReadonlyView.tsx`：`mountExcalidrawReadonly` 挂载后无 fit-to-width；`ExcalidrawReadonlyView` 的 `useEffect` 依赖 `[scene, theme]`，主题切换会重建 `initialData` 并重挂载（可复用为响应式主题刷新入口）；`excalidrawAPI` 回调已暴露 `updateScene` / `getAppState`，可扩展 `scrollToContent`。
  - `src/components/Content/PreviewView.tsx:614-619` / `:643-670`：预览内嵌白板走 `hydratePreviewExcalidrawEmbeds` → `renderExcalidrawEmbedBody(host, loading, readPath)`；`.preview-content .preview-embed-excalidraw-canvas`（`reader.css:1411`）`min-height: 70vh`，官方根 `height:100%` 可能为 0；类名混用（`.preview-embed-excalidraw` 宿主 vs `.cm-embed-excalidraw-canvas` canvas）。
  - `src/components/Content/ExcalidrawViewer.tsx:301` `ignoreStoredViewport(parsed)` + `:320-325` `editRequest` effect → `startEditing`；`ExcalidrawEditor.tsx:274` API ready 后 `scrollToContent(elements, { fitToContent: true })`（e3 1.2 路径）。内嵌「编辑白板」经 `openExcalidrawForEdit` → App `open-excalidraw-edit` → `requestExcalidrawEdit` → `editRequest` effect，可能与 1.2 的 fit 路径 / 时序不同（或容器尚未布局时 fit 计算为 0）。
  - `src/lib/excalidrawTheme.ts`：`resolveAppTheme(document.documentElement)` 读 html class（`.dark` / `.warm`）；`resolveCanvasBackgroundColor` / `resolveEngineTheme` 已具备，内嵌侧未复用。
  - `src/styles/editor.css:1862-1905` `.cm-embed-excalidraw` / `.cm-embed-excalidraw-canvas`（`height:100%` / `min-height:70vh`）；`src/styles/reader.css:1401-1445` `.preview-embed-excalidraw` / `-canvas`。
- **基线**：`origin/main`（excalidraw-editor-4 进行中，本 change 独立）。

## 空白显式化

- **fit-to-width 精确方案**：官方 `<Excalidraw viewModeEnabled>` 的初始 fit 可用 `initialData.scrollToContent: true` 或 API ready 后 `excalidrawAPI.scrollToContent(elements, { fitToContent: true })`；「按容器宽度等比适配」的精确判据（fit-to-width vs fit-to-content）在 G1 用真实文件复现确认，锚点验收以「所有图形 bounds 在容器内、右边界不越界、水平居中」为准。
- **预览态空白根因**：`.preview-embed-excalidraw-canvas` 高度链路（`min-height:70vh` / 官方根 `height:100%`）与挂载时序（`hydratePreviewExcalidrawEmbeds` 在预览渲染后异步）哪个是主因，G1 用真机 + DEV 打点确认；修复方向为宿主高度显式化 + 挂载时机前移。
- **主题切换机制**：内嵌侧 `resolveTheme()` 走旧 store + matchMedia 的替换方案（改用 `resolveAppTheme(document.documentElement)`）与实时刷新机制（html class 变化的 MutationObserver / 复用 `ExcalidrawReadonlyView` 的 theme 依赖重挂载）在 G1 定稿。
- **明确不做**：升级 0.18.1；CSP / Office 改动；新内嵌格式；非白板内嵌改动。
- **不阻断的空白**：真机 WKWebView 的内嵌白板 fit / 预览渲染 / 主题切换需真机确认；本地 `npm run dev` 无 Tauri 环境时内嵌白板走「需在 Tauri 桌面环境中运行」回退，真机验收一律走 `npm run tauri dev`。

## 验收锚点 overview

锚点全表见 `openspec/changes/excalidraw-editor-5/anchors.md`（R-1..R-5）。要点：

- R-1 编辑态内嵌按宽度适配（A-1.1 初始 fit-to-width + resize 重适配 + 手动缩放不强制）。
- R-2 预览态内嵌显示图形（A-2.1 画布可见 / 有内容 / 非窄条 / 无空白 / 无「无法读取白板」）。
- R-3 编辑白板打开居中（A-3.1 进入编辑后内容适配居中，不停左上角小图）。
- R-4 内嵌白板主题跟随（A-4.1 亮 / 暖 / 暗主题正确 + 切换实时刷新）。
- R-5 汇验（A-5.1 e2e 全绿 + QG-6 checkpoint + 真机清单）。
