# 需求输入包 — excalidraw-editor-3

## 来源可追溯

- **规格票**：GitHub issue [#3247](https://github.com/jianxi-dev/clairis/issues/3247)（`[spec][change=excalidraw-editor-3]`，open）；`## 输入对账（12 条）` 已确认：其他默认；#8 选应用内浏览器；新增 #11 小赖字体与本地字体、#12 去自研缩放按钮 + ⌘+/- 白板缩放（2026-12-26 用户补充）。
- **前置 change**：excalidraw-editor（归档 `openspec/changes/archive/2026-12-24-excalidraw-editor/`）、excalidraw-editor-2（归档 `openspec/changes/archive/2026-12-26-excalidraw-editor-2/`）。
- **一手证据（用户截图 6 张，已直读）**：
  - `/Users/mason/Desktop/编辑态未跟随主题和默认显示图内容的对齐方式.png`：编辑态背景纯白 + 官方工具条 / 素材库按钮不随主题；从预览进编辑内容停在左上 / 旧缩放。
  - `/Users/mason/Desktop/预览态暗色主题问题.png`：暗色主题预览画布发灰反色。
  - `/Users/mason/Desktop/字体提示信息未汉化.png`：tooltip「Show font picker」未汉化。
  - `/Users/mason/Desktop/编辑态双击椭圆和菱形变形的效果.png`：双击椭圆 / 菱形文字被挤压换行、容器长大。
  - `/Users/mason/Desktop/预览态-椭圆和菱形正常显示的效果.png`：预览态椭圆 / 菱形正常（对照）。
  - `/Users/mason/Desktop/内嵌白板无法识别.png`：行内代码 `![alt](x.excalidraw)` 被渲染成窄条「无法读取白板」。
- **一手样本（真实文件）**：`/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw`（37KB，41 元素，obsidian-excalidraw-plugin 2.26.3）。核验：`hidden_start` 椭圆 100x50 绑定文字 `kOMXG6gO`「制定计划」64x20；`hidden_decision` 菱形 100x50 绑定文字 `35FDhyJh`「发现问题」64x20。预览态正常（预览映射丢弃容器 `boundElements`，不触发 reflow）。
- **补充需求（2026-12-26 用户确认）**：#8「使用本应用内的浏览器打开」；#11「增加：xiaolai字体；目前无法选择本地字体」；#12「自研的工具栏右侧的缩放按钮未生效且与白板左下角的重复，去除此按钮，按cmd++-白板没反应」。
- **代码根因观察**：
  - `src/components/Content/ExcalidrawEditor.tsx:175` 只传 `theme: "light"|"dark"`（暖色映射为 light），无背景覆盖；`:182` `canvasActions.export = { saveFileToDisk: false }`（truthy → 渲染空「保存到...」）；`:395` 保存按钮文案 `{saving ? "保存中…" : "保存"}`。
  - `src/styles/viewers.css:1305` `.excalidraw-editor-save` 只有 padding，无固定宽度。
  - `src/components/Content/ExcalidrawViewer.tsx:70` `editorTheme` 初始 `"light"` 后由 effect 设置（暗色下可能双挂载）；`:109` `resolvedTheme` 只分 light/dark；`:232` 编辑传原始 parsed JSON。
  - `src/components/Content/ExcalidrawReadonlyView.tsx:31` `resolveCanvasBackgroundColor` 返回 `--app-bg`（暗色 `#131316`），官方 `theme="dark"` 再叠加 `filter: invert(93%) hue-rotate(180deg)` → 双重反转发灰。
  - `src/components/Content/excalidrawInitialData.ts:286` `mapSceneToInitialData` 丢弃 scroll / zoom，无 `scrollToContent`。
  - `src/editors/decorations/image.ts:2053` `createImageDecorations` 只跳过 fenced code（`findFencedRanges`），不跳过行内代码 span。
  - `src/editors/decorations/fileEmbed.ts:933` `toDOM` 设 `display:inline-block`，仅显式 `_width` 时设宽度；`src/styles/editor.css:1782` `.cm-embed-widget` 无宽度，`:1792` `.cm-embed-frame { width:100% }` → shrink-to-fit 窄条。
  - `scripts/excalidraw-patches.mjs`：已 patch node_modules prod 产物（字体 / eval-free / worker / browser-fs-access），由 `predev`/`prebuild`/`postinstall` 触发，`vite.config.ts` 的 `assertPatched` 校验；zh-CN 语言包缺失键与 bound-text 公式尚未 patch。
  - `node_modules/@excalidraw/excalidraw/dist/prod/locales/zh-CN-LNUGB5OW.js` 较英文默认（`dist/prod/chunk-6U3AYISY.js`）缺 ~79 键（`showFonts` / `changeStroke` / `changeBackground` / `clearCanvas` / `toggleGrid` / `loadScene` / `theme` / `hint` / `zoomToFitViewport` / `zoomToFitSelection` / `autoResize` / `imageCropping` / `copyElementLink` / `linkToElement` / `wrapSelectionInFrame` / `systemMode` / `saveLibraryError` / `arrowTool` / `createFlowchart` / `enterCropEditor` / `leaveCropEditor` / `sceneFonts` / `availableFonts` / `shortcutHint` 等）。
  - `node_modules/@excalidraw/excalidraw/dist/prod/chunk-K2UTITRG.js`：官方 bound-text reflow 公式 `Tt`（max width）/ `Ar`（max height）——椭圆 `round(width/2*sqrt2)-10` / `round(height/2*sqrt2)-10`，菱形 `round(width/2)-10` / `round(height/2)-10`；容器 100x50 → 椭圆 maxW=61 / maxH=25，菱形 maxW=40 / maxH=15，小于已存文字 64x20 → 双击换行 + 容器长大（`qa`：椭圆 `round((h+10)/sqrt2*2)`，菱形 `2*(h+10)`）。
  - `src/stores/index.ts:1283` `newBrowserTab(url)` 可新建应用内浏览器页签（`BrowserView`）；`src/components/Content/BrowserView.tsx` 为应用内浏览器页签（`browser://linkroute` 也走 `newBrowserTab`，见 `src/App.tsx:175`）。
  - 字体：`scripts/excalidraw-patches.mjs:48-49` `SKIPPED_FONT_FAMILIES = ["Xiaolai","Liberation"]` 把官方 Xiaolai 字体资源改写为 `local:Xiaolai` 并标 `fallback:!0,local:!0`（`chunk-K2UTITRG.js` 字体 metadata），字体选择器过滤 `R.fallback` 字族（`index.js` `Ry` 字体下拉过滤 `!R.serverSide&&!R.fallback`）→ Xiaolai 不可选；0.18.1 无 `queryLocalFonts` / 本地字体入口；`public/excalidraw-assets/fonts/` 仅 7 个拉丁字族（不含 Xiaolai，官方包内 209 片 12.67MB 被跳打包）。
  - 缩放：`src/components/Content/ExcalidrawViewer.tsx:399` 渲染自研 `ViewerZoomBar`，`useViewerZoom` 的 zoom 状态未传给 `ExcalidrawReadonlyView`（空转）；官方只读视图自带左下角缩放条（重复）；`src/App.tsx:751` `handleScaleDelta` 对 excalidraw 派发 `preview-scale`，但只读/编辑组件未消费到官方引擎 zoom → ⌘+/- 无反应。
  - `src-tauri/src/commands/file.rs:307` `open_file_external`（OS `open`/`explorer`）已存在（本 change #8 改用应用内浏览器页签，不再用它）。
- **基线**：`origin/main` `ec1fc90f`。

## 空白显式化

- **未确认根因 / 方案**：#11 本地字体的实现方案（Rust 枚举系统字体 + FontFace 注册 + 补丁字体表）在 G1 定稿；
- **未确认根因**：#9 首次进入编辑卡顿 / 未打开——根因未确认（DQ-2 要求 G1 用真实文件独立复现并记录根因后再改；候选：冷动态 import + 官方 chunk / 字体加载、`editorTheme` 初始 `"light"` 后 effect 设置导致暗色下双挂载、`startEditing` 并发）。
- **明确不做**：多语言系统本体；新导出功能；CSP / 依赖 pin 改动；#9 根因确认前的猜测性重写。
- **不阻断的空白**：
  - 暗色预补偿的精确算法（`invert(93%) hue-rotate(180deg)` 逆运算）由实现时计算并验证，锚点验收以「实际像素 ≈ `--app-bg`」为准。
  - 椭圆 / 菱形公式修正需验证矩形 / 多行文本 / 保存往返无回归。
  - 真机 WKWebView 主题跟随、首开性能、中文 IME、本地字体枚举 / 字体渲染、应用内浏览器打开素材库需真机确认。

## 验收锚点 overview

锚点全表见 `openspec/changes/excalidraw-editor-3/anchors.md`（R-1..R-11）。要点：

- R-1 主题与居中（A-1.1 编辑态背景跟随 / A-1.2 暖色 UI 跟随 / A-1.3 暗色预览背景 / A-1.4 亮暖预览不回归 / A-2.1 进入编辑居中）。
- R-2 中文化（A-3.1 字体选择器 tooltip 中文 / A-3.2 其他缺失键中文）。
- R-3 形状文字（A-4.1 双击椭圆不变形 / A-4.2 双击菱形不变形 + 回归）。
- R-4 内嵌白板（A-5.1 行内代码不解析 / A-5.2 真实内嵌全宽）。
- R-5 菜单与素材库（A-6.1 无「保存到...」空弹窗 / A-6.2 浏览素材库应用内浏览器打开）。
- R-6 首进编辑（A-7.1 不卡死 + 根因记录）。
- R-7 保存按钮（A-8.1 宽度稳定）。
- R-8 字体与本地字体（A-9.1 小赖字体可选 / A-9.2 本地字体可选）。
- R-9 缩放控件与快捷键（A-10.1 自研缩放按钮去除 / A-10.2 ⌘+/- 白板缩放生效）。
- R-10 汇验（A-11.1 e2e 全绿 + QG-6 + 真机清单）。
