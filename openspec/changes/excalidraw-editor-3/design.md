# design — excalidraw-editor-3

spec issue: [#3247](https://github.com/jianxi-dev/clairis/issues/3247)（输入对账 12 条已确认：其他默认 + #8 应用内浏览器 + #11 小赖字体/本地字体 + #12 缩放控件与快捷键）。基线 `origin/main` `ec1fc90f`。前置 change：excalidraw-editor、excalidraw-editor-2（均已归档）。

## Context

excalidraw-editor-2 把预览 / 内嵌改为官方只读渲染、背景跟随 `--app-bg`、语言默认 `zh-CN`。用户真机试用暴露第二批问题：编辑态只传 `theme: "light"|"dark"` 无背景覆盖（`ExcalidrawEditor.tsx:175`），暖色映射为 light 导致官方 UI 纯白；进入编辑传原始 parsed JSON（`ExcalidrawViewer.tsx:232`）且 `mapSceneToInitialData`（`excalidrawInitialData.ts:286`）丢弃 scroll / zoom、无 `scrollToContent`；只读 `resolveCanvasBackgroundColor`（`ExcalidrawReadonlyView.tsx:31`）暗色返回 `#131316`，官方 `theme="dark"` 再叠加 `filter: invert(93%) hue-rotate(180deg)` → 双重反转发灰；zh-CN locale（`dist/prod/locales/zh-CN-LNUGB5OW.js`）较英文默认缺 ~79 键；官方 bound-text 公式（`dist/prod/chunk-K2UTITRG.js`）椭圆 / 菱形 maxW / maxH 偏小致双击换行长大；`createImageDecorations`（`image.ts:2053`）只跳过 fenced code，行内代码里的图片语法被解析成内嵌块，且 `.cm-embed-widget`（`editor.css:1782`）无宽度 → shrink-to-fit 窄条「无法读取白板」；`canvasActions.export = { saveFileToDisk: false }`（`ExcalidrawEditor.tsx:182`）truthy 渲染空「保存到...」；素材库「浏览素材库」为 `<a target="_excalidraw_libraries">`，WKWebView 无命名窗口处理器；首开卡顿根因未确认；`.excalidraw-editor-save`（`viewers.css:1305`）无固定宽度致按钮回弹。

## Goals / Non-Goals

**Goals**

- 编辑态背景与只读预览共用主题 / 背景解析，跟随 `--app-bg`（亮 / 暗 / 暖）；暖色官方 UI 覆盖为应用暖色 token，暗色保持官方暗色。
- 进入编辑忽略旧 scroll / zoom，按内容适配居中。
- 暗色预览背景经官方 filter 后落在 `--app-bg`，亮 / 暖不回归。
- zh-CN 语言包缺失键全部补齐（构建期补丁 + 断言），离线零远程。
- 椭圆 / 菱形绑定文字双击不重排、容器不长大（构建期补丁），矩形 / 多行 / 保存往返无回归。
- 行内代码不解析图片 / 内嵌；无显式宽度的白板内嵌块默认全宽（其他类型内嵌宽度不变）。
- 隐藏空「保存到...」菜单项（保留「导出图片」）；素材库「浏览素材库」经应用内浏览器页签打开官方链接。
- 首进编辑不卡死（G1 复现确认根因），有加载反馈与可读错误。
- 保存按钮宽度稳定。
- 字体选择器可选小赖字体（Xiaolai）与系统本地已安装字体（离线，G1 定实现方案）。
- 白板预览去自研缩放按钮（保留「编辑」入口），⌘+ / ⌘- / ⌘0 经官方引擎缩放白板（预览与编辑态）；官方左下角缩放控件保留。

**Non-Goals**

- 不做多语言系统本体（只补 zh-CN 缺失键）；不做新导出功能；不改 CSP / 依赖 pin。
- 不做 #9 根因确认前的猜测性重写（先复现，DQ-2）。
- 不新增可配置字段 / 配置文件。

## 决策

### D1 编辑态主题跟随（编辑态背景 + 暖色官方 UI + 暗色预览预补偿）

**根因**：`ExcalidrawEditor.tsx:175` 只传 `theme`（暖色映射 light），无背景覆盖；官方 UI CSS 变量仅由 light / dark 驱动，暖色下纯白。只读 `resolveCanvasBackgroundColor` 暗色返回 `#131316`，官方 `theme="dark"` 叠加 `filter: invert(93%) hue-rotate(180deg)` → 双重反转。

**决策**：抽出共享的主题 / 背景解析（编辑与只读共用）：亮 / 暖直接用 `--app-bg` 原始值；暗色传**预补偿**背景色，使其经官方 `invert(93%) hue-rotate(180deg)` 后落在 `--app-bg`（实现时计算精确逆运算，锚点以实际像素 ≈ `--app-bg` 验收）。暖色主题下对官方 `.excalidraw` 的岛屿 / 按钮 / 图标填充等 CSS 变量做覆盖，取应用暖色 surface / 边框 token；暗色保持官方暗色 UI。`viewBackgroundColor` 仍不取 scene 自带值。

**替代方案**：只改 `theme` prop（否决——暖色无对应官方主题，UI 仍纯白）；只读侧单独处理暗色（否决——编辑 / 只读需同一解析，避免漂移）。

**约束**：离线零远程；不改 CSP；`@excalidraw/excalidraw` pin 0.18.1。

### D2 进入编辑默认居中（忽略旧缩放 / 滚动）

**根因**：`ExcalidrawViewer.tsx:232` 编辑传原始 parsed JSON（`appState` 无 / 旧 scrollX / scrollY / zoom），`mapSceneToInitialData`（`excalidrawInitialData.ts:286`）也丢弃 scroll / zoom，且从不设 `scrollToContent`。

**决策**：进入编辑时忽略文件自带 scroll / zoom，按内容适配并居中（`initialData.scrollToContent: true`，或 API ready 后 `excalidrawAPI.scrollToContent(elements, { fitToContent: true })`）。编辑与只读映射共用同一「忽略旧视口」规则。

**替代方案**：保留文件视口（否决——用户明确要默认居中）。

### D3 zh-CN 语言包补齐全部缺失键（构建期补丁 + 校验）

**根因**：官方 zh-CN locale（`dist/prod/locales/zh-CN-LNUGB5OW.js`）较英文默认（`dist/prod/chunk-6U3AYISY.js`）缺 ~79 键（`showFonts` / `changeStroke` / `changeBackground` / `clearCanvas` / `toggleGrid` / `loadScene` / `theme` / `hint` / `zoomToFitViewport` / `zoomToFitSelection` / `autoResize` / `imageCropping` / `copyElementLink` / `linkToElement` / `wrapSelectionInFrame` / `systemMode` / `saveLibraryError` / `arrowTool` / `createFlowchart` / `enterCropEditor` / `leaveCropEditor` / `sceneFonts` / `availableFonts` / `shortcutHint` 等），未翻译键回退英文。

**决策**：扩展 `scripts/excalidraw-patches.mjs`（已 patch node_modules prod 产物、由 `predev`/`prebuild`/`postinstall` 触发、`vite.config.ts` `assertPatched` 校验），注入全部缺失 zh-CN 键的中文翻译，并断言「zh-CN 缺失键数 = 0」。语言包仍本地打包，零远程。

**替代方案**：运行时合并语言包（否决——增加运行时复杂度和远程风险，构建期补丁与既有流水线一致）。

**约束**：pin 0.18.1；补丁须幂等、`--check` 可校验。

### D4 椭圆 / 菱形绑定文字双击不变形（构建期补丁）

**根因**：官方 bound-text reflow 公式（`dist/prod/chunk-K2UTITRG.js` 的 `Tt` max width / `Ar` max height）椭圆 `round(width/2*sqrt2)-10` / `round(height/2*sqrt2)-10`，菱形 `round(width/2)-10` / `round(height/2)-10`；容器 100x50 → 椭圆 maxW=61 / maxH=25，菱形 maxW=40 / maxH=15，小于已存文字 64x20 → 双击换行 + 容器长大（`qa`：椭圆 `round((h+10)/sqrt2*2)`，菱形 `2*(h+10)`）。预览态丢弃 `boundElements` 不触发 reflow，故预览正常。

**决策**：构建期补丁修正椭圆 / 菱形 bound-text max width / height（如采用 `width - 2*padding` / `height - 2*padding`，与矩形同口径），使已放得下的文字不重排、容器不长大。须验证矩形 / 多行文本 / 保存往返无回归。官方 excalidraw.com 上游行为相同——本补丁为我方构建期修正。

**替代方案**：运行时改文字度量（否决——与官方引擎内部状态耦合，构建期补丁更稳）。

**约束**：pin 0.18.1；补丁须幂等、`--check` 可校验；真实文件 `dazuka-m3-risk-process.excalidraw` 验收。

### D5 内嵌白板：行内代码不解析 + 无宽度默认全宽

**根因**：`createImageDecorations`（`image.ts:2053`）只跳过 fenced code（`findFencedRanges`），不跳过行内代码 span，行内 `![alt](x.excalidraw)` 被建成 `FileEmbedWidget`；`.cm-embed-widget`（`editor.css:1782`）无宽度、`fileEmbed.ts:933` `toDOM` 设 `display:inline-block` 且仅显式 `_width` 时设宽度，`.cm-embed-frame { width:100% }`（`editor.css:1792`）→ shrink-to-fit 窄条「无法读取白板」。

**决策**：`createImageDecorations` 增加行内代码 span 跳过（复用 / 扩展既有 code range 计算，覆盖行内代码上下文）；无显式宽度的**白板**内嵌块（`data-embed-kind="excalidraw"`）默认全宽（对齐 `.cm-embed-widget[data-md-auto]` 的宽度规则或 `width:100%` 至 `--type-measure`）；PDF/HTML 等 iframe 类内嵌不改为全宽（否则块手柄左缘召唤区被 iframe 覆盖，附件手柄回归）。预览路径（`renderers/markdown.ts` marked）已安全，须复核。

**替代方案**：仅靠 CSS 撑宽（否决——行内代码里的误解析仍会产生 widget，须从解析层跳过）。

### D6 官方菜单「保存到...」隐藏 + 素材库「浏览素材库」系统浏览器打开

**根因**：`ExcalidrawEditor.tsx:182` `canvasActions.export = { saveFileToDisk: false }` truthy → `DefaultItems.Export` 渲染「保存到...」，对话框隐藏 save-to-disk 后 `browser-fs-access` shim 抛 NOT_SUPPORTED，无可用项；素材库浏览按钮为 `<a class="library-menu-browse-button" href="https://plus.excalidraw.com/..." target="_excalidraw_libraries">`（`dist/prod/index.js`），WKWebView 无命名窗口处理器 → 点击无响应。

**决策**：`canvasActions.export: false` 隐藏空「保存到...」菜单项，保留官方 `saveAsImage`（导出图片）；在 `ExcalidrawEditor` 宿主拦截 `.library-menu-browse-button` 点击，`preventDefault`，校验 URL 为 https 且来自官方素材库域名（`plus.excalidraw.com` / `excalidraw.com`）后经既有 `open_file_external`（`src-tauri/src/commands/file.rs:307`）系统浏览器打开。

**替代方案**：保留菜单但补 save-to-disk（否决——应用自身已有保存 / ⌘S，官方 save-to-disk 与主机文件模型冲突）。

**约束**：外部链接须显式确认 / 白名单域名；不改 CSP。

### D7 首次进入编辑卡顿修复（含真实文件复现确认根因）

**根因**：**待 G1 复现确认（DQ-2）**。候选：冷动态 `import("./ExcalidrawEditor")` + `loadExcalidraw()` 官方 chunk / CSS + 场景字体加载；`ExcalidrawViewer.tsx:70` `editorTheme` 初始 `"light"` 后由 effect（`:131`）设置，暗色下可能双挂载；`startEditing` 并发。

**决策**：G1 先用真实文件 `dazuka-m3-risk-process.excalidraw` 独立复现并记录根因，再落地修复。方向：消除双挂载（首渲染即用 resolved theme / 直接传 resolved theme）；预览 ready 后预加载编辑引擎 chunk（hover / focus / idle）；提供即时加载反馈与失败 / 超时可读错误。

**约束**：根因未确认前不做猜测性重写（DQ-2）。

### D8 保存按钮宽度稳定

**根因**：`ExcalidrawEditor.tsx:395` 文案 `{saving ? "保存中…" : "保存"}` + `.excalidraw-editor-save`（`viewers.css:1305`）只有 padding、无固定宽度 → 点击时盒宽跳变回弹。

**决策**：`.excalidraw-editor-save` 设稳定 min-width（token 基准，如 `min-width: calc(var(--sf-ctrl-height) * N)` 或 `rem` / `em`，不用裸 px，遵循 check-px），两种文案下盒宽变化 ≤1px。

**替代方案**：固定 width（否决——多语言 / 文案长度变化会截断，min-width 更稳）。

### D9 字体：小赖字体（Xiaolai）可选 + 系统本地字体可选

**根因**：官方 0.18.1 把这几个字族注册进字体表后，字体选择器过滤 `!R.serverSide && !R.fallback` 的字族（`dist/prod/index.js` 的字体下拉）；`scripts/excalidraw-patches.mjs:48-49` `SKIPPED_FONT_FAMILIES` 把 Xiaolai / Liberation 字体资源改为 `local:<family>` 且 metadata 标 `local:!0, fallback:!0`（`chunk-K2UTITRG.js`），因此 Xiaolai 不可选。0.18.1 无 `queryLocalFonts` / 本地字体入口；`public/excalidraw-assets/fonts/` 仅 7 个拉丁字族（Xiaolai 209 片 12.67MB 被跳打包）。

**决策**：字体选择器 SHALL 能选择「小赖字体（Xiaolai）」且对中文文本正确渲染（优先使用本地已安装 Xiaolai 字体，缺省回退内置 / 系统中文字形，不显示缺字方块）；字体选择器 SHALL 能列出并选择系统本地已安装字体，离线可用、零远程、不引入新远程字体。实现路径由 G1 定稿：候选 A = 扩展 `scripts/excalidraw-patches.mjs` 让官方字体表把 Xiaolai 作为可选字族（去掉 fallback 过滤或注册新字族）+ 本地字体枚举（Rust / CoreText 列出系统字体）→ 读取字体文件 → 浏览器 `FontFace` 注册 → 将本地字族注入选择器（初始数据 / 补丁注册）；候选 B = 只加 Xiaolai 可选字族。默认按 A 满足用户「目前无法选择本地字体」全句。

**约束**：离线零远程；CSP 无 `unsafe-eval`；pin 0.18.1；字体文件仅从本机读取，不外传。

### D10 白板缩放：去自研缩放按钮 + ⌘+ / ⌘- / ⌘0 生效

**根因**：`ExcalidrawViewer.tsx:399` 渲染自研 `ViewerZoomBar`，`useViewerZoom`（`ViewerZoom.tsx`）的 zoom 状态从未传给 `ExcalidrawReadonlyView` → 按钮空转；官方只读视图自带左下角缩放控件 → 重复。`App.tsx:751` `handleScaleDelta` 对 excalidraw 派发 `preview-scale`，但白板组件未消费到官方引擎 zoom；编辑态（EditorHost 挂载后）同样无人消费 → ⌘+/- 无反应。

**决策**：移除 excalidraw 查看器自研缩放条的缩放按钮（− % +），保留「编辑」入口（leading）；保留官方只读视图左下角缩放控件。⌘+ / ⌘- / ⌘0 在白板预览与编辑态 SHALL 通过官方引擎 API（`excalidrawAPI.updateScene` 调整 `appState.zoom`，或等价的官方缩放动作）改变白板缩放，SHALL NOT 落到全局字号。预览与编辑共用同一缩放入口 / 事件消费。

**替代方案**：保留自研缩放条并禁用官方左下角（否决——官方控件功能完整，用户明确要求去自研按钮）。

**约束**：分屏时只作用于聚焦窗格（沿用 1.8 的 paneId 规则）；不影响 pdf / pptx / xlsx 等查看器的 `preview-scale` 行为。

## 数据面

本 change 触及「主题 / 菜单 / 图标 / 快捷键关键词」等触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 / D6 / D8 / D10（design-system:§7.1） | 主题背景 token / 官方菜单项 / 按钮 min-width / 缩放快捷键 | 沿用既有主题变量与官方菜单 / 快捷键机制，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件 |
| 校验 | 素材库链接白名单（D6） | https + 官方素材库域名 | 只校验外部链接，不落配置 |
| 桥接 | `newBrowserTab(url)`（D6）/ 本地字体枚举命令（D9） | 既有 store 动作 + 新 Tauri 字体枚举命令 | 应用内浏览器复用既有页签链路；字体命令只读系统字体，不落配置 |
| 消费 | 视图层主题（D1）/ 官方 API zoom（D10）/ 本地字体注册（D9） | 现有主题变量 + 官方引擎 API + FontFace | 只消费现有主题变量与官方 API，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（官方默认主题 / 空「保存到...」/ 首次进编辑默认 / 字体选择器默认），不破坏既有配置 |
