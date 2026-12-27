# 需求输入包 — excalidraw-editor-6

## 来源可追溯

- **规格票**：GitHub issue [#3318](https://github.com/jianxi-dev/clairis/issues/3318)（`[spec] excalidraw-editor-6 白板顶栏收敛：预览态编辑入口与编辑态取消/保存/退出并入左上角菜单`，open）；`## 输入对账（4 条）` 已确认：全按默认 ★ defaults（2026-12-27 用户「其他默认」+「确认」；第 3 条明确包含 MD 编辑态；第 4 条统一隐藏右下角 `.help-icon` 帮助按钮）。对账 comment `8121078341`。
- **父票**：#3247（excalidraw-editor-3 输入对账 12 条）。
- **前置 change**：excalidraw-editor-3（归档 `openspec/changes/archive/2026-12-27-excalidraw-editor-3/`）、excalidraw-editor-4（进行中，独立）、excalidraw-editor-5（进行中，独立）。
- **基线**：`origin/main` `ce8df979`（本 worktree 分支 `docs/excalidraw-editor-6-artifacts`，HEAD `3589e25d` = excalidraw-editor-4 1.3 合并后树）。
- **一手证据**：无用户截图（4 条均为 UI 入口位置 / 可见性调整，真机复测反馈）；行为以 spec issue 输入对账 4 条 + 现有代码为准。
- **代码根因观察**（精确文件 / 行号，本 worktree `3589e25d`）：

  - **预览态独立编辑按钮**：`src/components/Content/ExcalidrawViewer.tsx:473` `<div className="excalidraw-readonly-leading">`，其内 `:481-497` `editStarting` 时显示「正在加载编辑引擎…」、否则 `:488-497` 渲染 `<button className="excalidraw-edit-entry" data-testid="excalidraw-edit-entry" onClick={startEditing}>编辑</button>`；`:474-480` `readonlyReason` 提示、`:498-510` `editorError` 提示。`startEditing`（`:266`）点击即置 `editStarting` 显示加载反馈。
  - **编辑态顶部工具条**：`src/components/Content/ExcalidrawEditor.tsx:468-502` `<div className="excalidraw-editor-toolbar" data-testid="excalidraw-editor-toolbar" role="toolbar">`，含 `:474` `<span className="excalidraw-editor-title">编辑画布</span>` 与 `:475-501` `<div className="excalidraw-editor-actions">`：`excalidraw-cancel-edit`（`onExit`）、`excalidraw-save`（`disabled={saving}`，文案 `{saving ? "保存中…" : "保存"}`）、`excalidraw-exit-edit`（`onExit`）；`:503-510` `excalidraw-editor-alert` 在工具条下方画布上方。`ExcalidrawCanvas`（`:150`）在 `:246-300` 用官方 `<Excalidraw>` 挂载，`UIOptions.canvasActions`（`:252-260`）`loadScene:false / saveToActiveFile:false / export:false`，未传 `children` → 官方 `DefaultMainMenu`（`dist/dev/index.js:21056-21074`）渲染默认项。
  - **内嵌块内编辑按钮**：`src/components/Content/excalidrawEmbedBody.ts:24-25` `EXCALIDRAW_EMBED_EDIT_CLASS = "cm-embed-excalidraw-edit"` / `EXCALIDraw_EMBED_EDIT_TESTID = "embed-excalidraw-edit"`；`:29-35` `openExcalidrawForEdit(filePath)` 派发 `open-excalidraw-edit`（`{ path, edit: true }`）；`:103-135` `renderExcalidrawEmbedBody` 挂载只读白板后 `host.appendChild(entry)` 块内「编辑白板」按钮（`:117-128`），点击 `openExcalidrawForEdit(filePath)`；`:116` `mountExcalidrawReadonly(canvas, scene, resolveTheme())`。
  - **只读挂载（页签预览 + 内嵌共用）**：`src/components/Content/ExcalidrawReadonlyView.tsx`：`ExcalidrawReadonlyView`（`:63`）在 `:126-190` 用官方 `<Excalidraw viewModeEnabled ...>` 挂载，`UIOptions.canvasActions`（`:170-181`）`loadScene:false / saveToActiveFile:false / export:false / changeViewBackgroundColor:false`（e4 1.1 只读语义），未传 `children`；`mountExcalidrawReadonly(host, scene, theme)`（`:250-263`）经 `createRoot` 挂载同组件（内嵌用），`className="excalidraw-readonly-fill"`。
  - **官方 MainMenu 组合能力**（`node_modules/@excalidraw/excalidraw` 0.18.1）：`MainMenu` 从 `@excalidraw/excalidraw` 导出（`dist/types/excalidraw/index.d.ts:7,29`）；`dist/dev/index.js:17538-17600` `MainMenu` 用 `MainMenuTunnel` + `DropdownMenu`，trigger `data-testid="main-menu-trigger"` / `className="main-menu-trigger"`（`:17559-17560`），`children` 渲染进 `DropdownMenu.Content`（`:17572-17585`）；`MainMenu.Item` 支持 `icon` / `value` / `order` / `onSelect`（`dist/types/.../MainMenu.d.ts`）；`MainMenu.DefaultItems.{LoadScene,SaveToActiveFile,SaveAsImage,Export,SearchMenu,Help,ClearCanvas,Socials,ToggleTheme,ChangeCanvasBackground}` 与 `MainMenu.Separator` / `Group`；官方 `LayerUI` 把 `Excalidraw` 的 `children` 放在 `DefaultMainMenu` 之前（`dist/dev/index.js:21326-21329`：`layerUIJSX = [children, DefaultMainMenu, ...]`），`Excalidraw` 把 `props.children` 透传给 `LayerUI`（`:29908`）→ 自定义 `<MainMenu>` 作为 children 会覆盖官方 fallback（`withInternalFallback("MainMenu", ...)`）。
  - **右下角帮助按钮**：官方 `HelpButton`（`dist/dev/index.js:16713-16723`）渲染 `className: "help-icon"`，`Footer`（`:16725-16790`）右下角渲染 `HelpButton`（`:16787`）；应用未在 `src/` 引用 `help-icon`，各视图（页签预览 / 编辑态 / MD 内嵌 / 预览内嵌）共用官方组件。
  - **样式**：`src/styles/viewers.css:1286-1306` `.excalidraw-readonly-leading` / `.excalidraw-edit-entry`（+ `:1304` hover）；`:1308-1408` `.excalidraw-editor-host` / `.excalidraw-editor-toolbar`（`:1324`）/ `.excalidraw-editor-title`（`:1335`）/ `.excalidraw-editor-actions`（`:1340`）/ `.excalidraw-editor-{cancel,save,exit}`（`:1346-1375`，含 `:1361-1363` `.excalidraw-editor-save { min-width: 5.5rem; }`）/ `.excalidraw-editor-alert`（`:1377`）；`src/styles/reader.css:1401-1440` `.preview-embed-excalidraw` / `-canvas` / `-edit`（`:1424`，hover `:1436`）；`src/styles/editor.css:1862-1905` `.cm-embed-excalidraw` / `-canvas` / `-edit`（`:1883`，hover `:1895`）。
  - **图标集**：`src/ui/icons.ts` `IconName` 含 `pencil`（`:364`，label 编辑）、`close`（`:279`）、`export`（`:372`）、`undo`（`:703`）等；`iconSvg(name, size)`（`:932`）返回 SVG 字符串（24 viewBox，`currentColor`）。
  - **既有测试耦合**：`e2e/tauri/*.spec.ts` 多处 `getByTestId("excalidraw-edit-entry")` 进入编辑、`getByTestId("excalidraw-editor-toolbar")` 断言编辑态；`e2e/tauri/markdown-board-embed.spec.ts:183,207,285,314,322,383,425` 用 `embed-excalidraw-edit`；`src/__tests__/components/ExcalidrawViewer.test.tsx:124,166` 断言 `excalidraw-editor-toolbar` / `excalidraw-edit-entry`。这些是 e6 实现时须同步更新的消费点（本 change 只出规划制品，不改代码 / 测试）。

## 空白显式化

- **菜单项插入方式**：官方 `MainMenu` 作为 `Excalidraw` 的 `children` 覆盖默认 fallback，在其顶部插入 app items（预览 / 内嵌：`编辑` 第一项；编辑：`取消`、`保存`、`退出编辑` 前三项），官方项（`DefaultItems`）保留。`order` / `value` 取值与官方项的相对顺序在 G1 用真实引擎确认（官方 `DropdownMenuItem` 按 `order` 排序，未指定时按渲染顺序）；锚点验收以「展开菜单后前三项 / 第一项的可见顺序与文案」为准。
- **图标复用**：沿用 `src/ui/icons.ts` 既有线性图标（编辑 = `pencil`；取消 = `close`；保存 = `export` 或新增 `save` 形；退出编辑 = `export` / `undo` 语义或新增），不新增图标库；若既有图标无语义对应，G1 在既有 `IconName` 内选最接近者并在 design 记名。
- **保存中状态在菜单项的表达**：e4 1.5（保存按钮不加宽 / 文案恒定「保存」+ 保存中指示）与 e6 菜单项保存状态需兼容——菜单项承担禁用 + 「保存中…」提示，不因状态文案改变菜单项布局 / 宽度或无指示；e6 在 e4/e5 完成后按最新 main 实施，G1 确认 e4 1.5 是否已落地再定稿。
- **帮助按钮隐藏方式**：统一隐藏 `.help-icon`（共享 CSS / 渲染层），覆盖 preview / edit / embedded all；不删除官方帮助弹窗机制（`Help` 菜单项 / 快捷键 `?` 仍可开弹窗）。精确选择器作用域（官方 `.excalidraw` 根内 `.help-icon`）在 G1 确认，避免误伤其他视图。
- **内嵌菜单挂载**：内嵌用 `mountExcalidrawReadonly`（`createRoot` 挂载 `ExcalidrawReadonlyView`），需让 `ExcalidrawReadonlyView` 支持传入自定义 `MainMenu` 子节点；保留 e5 内嵌 fit / 主题行为（e5 用同一挂载）。
- **明确不做**：升级 0.18.1；CSP / Office 改动；删除官方帮助弹窗；自造独立下拉菜单；改官方菜单其余项；新增配置字段。
- **不阻断的空白**：真机 WKWebView 的菜单开合 / 图标渲染 / 内嵌菜单位置需真机确认；本地 `npm run dev` 无 Tauri 环境时内嵌白板走「需在 Tauri 桌面环境中运行」回退，真机验收一律走 `npm run tauri dev`。

## 验收锚点 overview

锚点全表见 `openspec/changes/excalidraw-editor-6/anchors.md`（R-1..R-5）。要点：

- R-1 预览态菜单编辑入口（A-1.1 菜单第一项「编辑」带图标 + 点击进入编辑；A-1.2 顶部独立编辑按钮 / 按钮区移除，只读原因 / 加载 / 错误提示保留）。
- R-2 编辑态菜单操作（A-2.1 菜单顶部前三项「取消」「保存」「退出编辑」各带图标 + 顺序；A-2.2 动作语义沿用 + 保存中禁用 / 「保存中…」+ 保存错误 alert 仍在画布上方；A-2.3 顶部工具条移除）。
- R-3 内嵌白板菜单编辑入口（A-3.1 MD 编辑态内嵌菜单第一项「编辑」+ 点击打开目标文件进入编辑；A-3.2 预览态内嵌同；A-3.3 块内独立「编辑白板」按钮移除；A-3.4 不可编辑态不出现编辑项）。
- R-4 帮助按钮隐藏（A-4.1 四类白板视图 `.help-icon` display hidden / 数量 0；A-4.2 帮助弹窗能力与快捷键不变；A-4.3 零 console error）。
- R-5 汇验（A-5.1 e2e 全绿 + QG-6 checkpoint + 真机清单）。
