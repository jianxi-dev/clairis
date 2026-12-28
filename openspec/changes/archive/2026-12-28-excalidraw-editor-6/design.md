# design — excalidraw-editor-6

spec issue: [#3318](https://github.com/jianxi-dev/clairis/issues/3318)（输入对账 4 条已确认：全按默认 ★ defaults；2026-12-27）。父票 #3247。前置 change：excalidraw-editor-3（归档）、excalidraw-editor-4（进行中，独立）、excalidraw-editor-5（进行中，独立）。基线 `origin/main` `ce8df979`（本 worktree `3589e25d`）。

## Context

excalidraw-editor-3 / 4 / 5 把白板改为官方只读渲染 + 官方菜单（`☰` / `.main-menu-trigger`），但编辑入口与编辑态操作仍散落在三处与官方菜单分裂的位置：

- **预览态独立编辑按钮**：`ExcalidrawViewer.tsx:473` `.excalidraw-readonly-leading` 内 `:488-497` 渲染 `excalidraw-edit-entry` 按钮（`onClick={startEditing}`），画布左上角另有官方 `☰` 菜单，两处入口并存。
- **编辑态顶部工具条**：`ExcalidrawEditor.tsx:468-502` `.excalidraw-editor-toolbar`（标题 `编辑画布` + 取消 / 保存 / 退出编辑按钮区），与画布左上角官方 `☰` 菜单并存；保存中状态 / 文案在工具条按钮内（`:488-491`）。
- **内嵌块内编辑按钮**：`excalidrawEmbedBody.ts:117-128` `renderExcalidrawEmbedBody` 在宿主块内 append `button「编辑白板」`（`EXCALIDRAW_EMBED_EDIT_CLASS` / `data-testid="embed-excalidraw-edit"`），与内嵌白板自身官方 `☰` 菜单并存。
- **右下角帮助按钮**：官方 `HelpButton`（`dist/dev/index.js:16713-16723`，`className: "help-icon"`）由 `Footer`（`:16787`）在右下角渲染，四类白板视图（页签预览 / 编辑态 / MD 内嵌 / 预览内嵌）共用官方组件，应用未隐藏。

官方 `MainMenu`（`dist/types/excalidraw/index.d.ts:7,29` 导出）用 `MainMenuTunnel` + `DropdownMenu`，trigger `data-testid="main-menu-trigger"`（`:17559`），`children` 渲染进 `DropdownMenu.Content`（`:17572-17585`）；`MainMenu.Item` 支持 `icon` / `order` / `onSelect`；官方 `LayerUI` 把 `Excalidraw` 的 `children` 放在 `DefaultMainMenu` 之前（`:21326-21329`），故自定义 `<MainMenu>` 作为 children 覆盖官方 fallback，可组合 `MainMenu.DefaultItems.*` 保留官方项。

## Goals / Non-Goals

**Goals**

- 预览态编辑入口移入画布左上角官方主菜单第一项「编辑」（带图标），点击进入编辑；顶部独立编辑按钮 / 按钮区移除（只读原因 / 加载 / 错误提示保留）。
- 编辑态「取消 / 保存 / 退出编辑」移入同一菜单顶部前三项（各带图标），动作语义沿用；顶部整条工具条移除（保存错误 alert 仍在画布上方）。
- 内嵌白板（MD 编辑态 + 预览态）编辑入口移入内嵌白板自身菜单第一项「编辑」（带图标），点击走 `openExcalidrawForEdit`；块内独立「编辑白板」按钮移除；不可编辑态不出现编辑项。
- 所有白板视图右下角 `.help-icon` 帮助按钮统一隐藏，不占位 / 无残留空白 / 不改画布布局；帮助弹窗能力与快捷键不变。

**Non-Goals**

- 不改 Office / PDF / PPTX 等查看器；不改 CSP；不升级 `@excalidraw/excalidraw@0.18.1`。
- 不删除官方帮助弹窗能力（仅隐藏右下角入口）；不改快捷键帮助弹窗内容。
- 不自造独立下拉菜单替换官方 `☰` 菜单；不改官方菜单其余项。
- 不新增可配置字段 / 配置文件。
- 不动 excalidraw-editor-4 / excalidraw-editor-5 正在进行的链路（本 change 独立，e6 在 e4/e5 完成后按最新 main 实施）。

## 决策

### D1 预览态编辑入口并入左上角菜单 + 移除顶部独立编辑按钮

**根因**：`ExcalidrawViewer.tsx:473` `.excalidraw-readonly-leading` 内 `:488-497` 独立 `excalidraw-edit-entry` 按钮与画布左上角官方 `☰` 菜单（`ExcalidrawReadonlyView` 挂载的官方 `MainMenu`）并存，两处编辑入口分裂。

**决策**：预览态官方 `<Excalidraw>`（经 `ExcalidrawReadonlyView`）传入自定义 `<MainMenu>` 作为 children，在其顶部插入第一项「编辑」（`MainMenu.Item`，`icon` = 应用 `pencil` SVG，`onSelect` → 现有 `startEditing`）；只读不可编辑（`readonlyReason` / 无路径 / 读失败 / 非 Tauri）时不渲染该项。移除 `.excalidraw-readonly-leading` 内的 `excalidraw-edit-entry` 按钮，保留 `readonlyReason` / `editStarting` / `editorError` 提示（提示仍在顶部按钮区位置，仅去掉按钮）。官方菜单其余项（`MainMenu.DefaultItems.*`）保留。

**替代方案**：保留顶部独立按钮同时菜单加项（否决——用户明确「移入」且不保留旧按钮）；自造独立左上角下拉菜单（否决——与官方菜单分裂，用户明确「放入左上角按钮里」即官方 `☰`）。

**约束**：pin 0.18.1；保留 e4 1.1 只读 `UIOptions`（`canvasActions.export:false` 等）菜单项语义；`startEditing` 加载 / 错误时序不变。

### D2 编辑态「取消 / 保存 / 退出编辑」并入菜单 + 移除顶部工具条

**根因**：`ExcalidrawEditor.tsx:468-502` `.excalidraw-editor-toolbar`（标题 + 取消 / 保存 / 退出编辑）与画布左上角官方 `☰` 菜单并存；保存中状态 / 文案在工具条按钮内（`:488-491`）。

**决策**：编辑态官方 `<Excalidraw>`（`ExcalidrawCanvas`，`:246-300`）传入自定义 `<MainMenu>` 作为 children，顶部前三项依次「取消」「保存」「退出编辑」（各带图标：取消 = `close`，保存 = `export` / `save` 形，退出编辑 = `export` / `undo` 语义，G1 在既有 `IconName` 内定稿）；动作沿用现有语义：取消 / 退出编辑 → `onExit`，保存 → 现有 `save()`（保存中 `disabled` + 「保存中…」文案，不因状态文案改变菜单项布局 / 宽度或无指示，与 e4 1.5 保存状态兼容）。移除 `.excalidraw-editor-toolbar` 整条（`excalidraw-editor-title` + `excalidraw-editor-actions`），保留 `excalidraw-editor-alert`（画布上方）与 status。官方菜单其余项保留。

**替代方案**：保留顶部标题条只移除按钮（否决——用户明确「取消顶部的按钮区」整条移除）；「取消」= 放弃修改恢复编辑前内容、「退出编辑」= 回预览（否决——现有语义两者同 `onExit`，输入对账 ★ 默认沿用现有语义）。

**约束**：pin 0.18.1；保存错误 alert 仍在画布上方（非按钮区）；⌘S 保存链路不变；e4 1.5 若已实现保存按钮不加宽 / 文案恒定，菜单项保存状态须与其兼容（最终保存入口在菜单内）。

### D3 内嵌白板（MD 编辑态 + 预览态）编辑入口并入菜单 + 移除块内按钮

**根因**：`excalidrawEmbedBody.ts:117-128` `renderExcalidrawEmbedBody` 在宿主块内 append 独立「编辑白板」按钮，与内嵌白板自身官方 `☰` 菜单并存；内嵌用 `mountExcalidrawReadonly`（`ExcalidrawReadonlyView.tsx:250-263`）挂载，未传自定义 `MainMenu`。

**决策**：`ExcalidrawReadonlyView` / `mountExcalidrawReadonly` 支持传入自定义 `MainMenu` 子节点（新增可选 prop，默认不传 → 官方默认菜单不变，页签预览行为不回归）；内嵌侧传入顶部第一项「编辑」（带图标，`onSelect` → 现有 `openExcalidrawForEdit(filePath)`）。移除 `renderExcalidrawEmbedBody` 的块内 `entry` 按钮与 `EXCALIDRAW_EMBED_EDIT_CLASS` / `EXCALIDRAW_EMBED_EDIT_TESTID` 消费（样式 `.cm-embed-excalidraw-edit` / `.preview-embed-excalidraw-edit` 一并收敛）。无文件路径 / 读失败 / 非 Tauri 等不可编辑态不渲染编辑项（现 `renderExcalidrawEmbedBody` 已在这些分支提前 return，不挂载白板）。官方菜单其余项保留。

**替代方案**：保留块内按钮同时菜单加项（否决——用户明确「移入」且不保留旧按钮）；内嵌自造菜单（否决——与官方菜单分裂）。

**约束**：pin 0.18.1；保留 e5 内嵌 fit / 主题行为（同一 `mountExcalidrawReadonly`）；`openExcalidrawForEdit` 链路（`open-excalidraw-edit` → App → `requestExcalidrawEdit`）不变。

### D4 所有白板视图隐藏右下角帮助按钮

**根因**：官方 `HelpButton`（`dist/dev/index.js:16713-16723`，`className: "help-icon"`）由 `Footer`（`:16787`）在右下角渲染，四类白板视图共用官方组件，应用未隐藏。

**决策**：统一隐藏 `.help-icon`（共享 CSS / 渲染层），作用域限定官方 `.excalidraw` 根内（如 `.excalidraw .help-icon { display: none; }`），覆盖页签预览 / 编辑态 / MD 内嵌 / 预览内嵌；不删除官方帮助弹窗机制（`MainMenu.DefaultItems.Help` 菜单项与快捷键 `?` 仍可开弹窗）。不占位 / 无残留空白 / 不改画布布局。

**替代方案**：从官方产物整块移除 `HelpButton` 渲染与对应快捷键（否决——用户明确「帮助弹窗能力与快捷键不变」，仅去除右下角入口）；逐视图单独隐藏（否决——四类视图共用官方组件，统一隐藏更稳）。

**约束**：pin 0.18.1；选择器不得误伤其他视图；零 console error。

## 数据面

本 change 触及「菜单 / 图标关键词」触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 / D2 / D3 / D4（design-system:§7.1） | 官方菜单项 / 菜单图标 / `.help-icon` 隐藏 | 沿用既有官方 `MainMenu` 与 `IconName` 图标集、共享 CSS，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件 |
| 校验 | 无 | 不适用 | 无新增校验规则 |
| 桥接 | 无新增命令 | 不适用 | 复用既有 `open-excalidraw-edit` 链路与官方菜单 API，不落配置 |
| 消费 | 视图层白板菜单 / 图标 / 帮助按钮（D1–D4） | 现有官方 `MainMenu` / `IconName` / 共享 CSS | 只消费现有官方 API 与既有图标 / 样式，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（顶部独立编辑按钮 / 编辑态工具条 / 块内编辑按钮 / 右下角帮助按钮），不破坏既有配置 |
