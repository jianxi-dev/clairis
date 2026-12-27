# design — excalidraw-editor-4

spec issue: [#3289](https://github.com/jianxi-dev/clairis/issues/3289)（输入对账 7 行已确认：其他默认 + #3 合并去掉独立「小赖字体」/改走官方手绘字体 + 离线打包 12.67MB 小赖字体包；#4 按钮已有只补齐中文提示；#7 浏览素材库右侧「...」按钮及菜单里的打开为弹出本地文件选择窗口导入素材库文件）。基线 `origin/main` `7765dfb8`。前置 change：excalidraw-editor-3（归档 `2026-12-27-excalidraw-editor-3`）。

## Context

excalidraw-editor-3 交付后用户真机复测暴露第三批问题：

- 预览态官方菜单仍出现「保存到...」空弹窗：`ExcalidrawReadonlyView.tsx:147` `canvasActions.export = { saveFileToDisk: false }`（truthy → 官方 `DefaultItems.Export` 渲染「保存到...」），编辑态 `ExcalidrawEditor.tsx:259` 已为 `export: false`，只读侧未同步。
- 字体选择器排序与本地字体渲染：官方字体选择器（`dist/prod/index.js` 的 `Ry`）按 `text.toLowerCase()` 排序，拉丁字族（Excalifont / Nunito / Cascadia）排在中文字族之前；1.9 起 `scripts/excalidraw-patches.mjs` 通过 `registerLocalFont` / `localFontCssFamily`（:289-293）注册本地系统字体（metadata id 2000+），选中后保存了 fontFamily id，但画布文字未真正切换（`ea` CSS family 串查找 / `bo` 回退链 / `fontFamilyOf`（`excalidrawInitialData.ts`）/ 本地字体 metadata `fontFaces` / CSS family 名映射 / FontFace 注册链路中某环断）。
- 手绘字体与独立「小赖字体」项：官方 0.18.1 把 Xiaolai（fontFamily=100）标 `fallback:!0`，`SKIPPED_FONT_FAMILIES = new Set(["Xiaolai","Liberation"])`（`scripts/excalidraw-patches.mjs:49`）把 Xiaolai 字体资源改写为 `local:Xiaolai`（:989-991）且 metadata 标 `local:!0`（:1090-1094），官方 12.67MB / 209 片 Xiaolai woff2 未打包进 `public/excalidraw-assets/fonts/`（现仅 7 个拉丁字族）；1.9 又把 Xiaolai 去 `fallback:!0` 变成独立可选字族（选择器显示「小赖字体 / Xiaolai」），与官方「手绘」字体重复。
- 字体分类按钮中文提示：`dist/prod/chunk-6U3AYISY.js` 英文默认 `handDrawn:"Hand-drawn"` / `normal:"Normal"` / `code:"Code"`；zh-CN locale 已含 `handDrawn:"手写"` / `normal:"普通"` / `code:"代码"`，但文字属性面板的字体分类按钮提示未走该键 / 未注入。
- 保存按钮加宽：`styles/viewers.css:1361-1363` `.excalidraw-editor-save { min-width: 5.5rem; }`（1.8 为防抖动加宽）；`ExcalidrawEditor.tsx` 保存按钮文案 `{saving ? "保存中…" : "保存"}`。
- 椭圆 / 菱形文字下移：`scripts/excalidraw-patches.mjs:195-215` 已把 bound-text reflow 公式 `Tt` / `Ar` 改为 `n-Se*2`（矩形口径），但双击后文字仍相对容器中心下移；需复现确认是 `Tt` / `Ar` 之外的文本 anchor / verticalAlign / y 计算问题。
- 素材库链路：`ExcalidrawViewer.tsx:75` `const [editing, setEditing] = useState(false)`（本地 state，切应用内浏览器页签 / 重挂载即丢）；`src/lib/excalidrawFileAccess.ts` 的 `browser-fs-access` shim `fileOpen` / `fileSave` 均 `notSupported()` 抛 `NOT_SUPPORTED_MESSAGE`（官方库「打开 / 导入」走 `browser-fs-access` → 失败弹「错误 / 无法加载素材库」）；addLibrary 深链（`#addLibrary=`）在应用内浏览器导航到本应用 origin（referrer 来自本应用）→ 加载本应用副本页。

## Goals / Non-Goals

**Goals**

- 预览态官方菜单与编辑态一致隐藏「保存到...」（保留「导出图片」）。
- 字体选择器中文名 / 本地化名排在英文字族之前；所选本地中文字体在画布（预览与编辑）真实渲染、保存往返回显。
- 官方「手绘」字体真实渲染中文手写字形（离线打包官方 12.67MB / 209 片 Xiaolai woff2，零远程）；移除 1.9 新增的独立「小赖字体 / Xiaolai」选择器项。
- 字体分类按钮（手绘 / 正常 / 代码）提示补齐中文，无英文残留；不新增按钮。
- 保存按钮去掉加宽、恢复 1.8 前原宽，文案恒定为「保存」，保存中状态用不改宽的方式表达，宽度不跳变。
- 椭圆 / 菱形双击文字垂直居中（与预览一致），仍单行、容器 100x50，保存往返保持。
- 素材库链路：编辑会话跨页签保持；addLibrary 深链拦截并导入当前编辑器；「...」菜单打开 / 导入接系统本地文件选择窗口导入 `.excalidrawlib`。

**Non-Goals**

- 不升级 `@excalidraw/excalidraw`（仍 pin 0.18.1）；不改 CSP / Office 边界。
- 不新增独立「小赖字体 / Xiaolai」选择器项（1.9 已加，本 change 合并 / 移除）。
- 不做完整离线素材库网页（仅拦截 addLibrary + 本地文件导入）。
- 不新增可配置字段 / 配置文件。
- #2 / #3 / #6 / #7(b) 根因未确认前不做猜测性重写（G1 复现 / 定位，DQ-2）。

## 决策

### D1 预览态官方菜单去「保存到...」

**根因**：`ExcalidrawReadonlyView.tsx:147` `canvasActions.export = { saveFileToDisk: false }`（truthy）→ 官方 `DefaultItems.Export` 在只读预览渲染「保存到...」，点击打开空弹窗（无可用项）。

**决策**：只读预览 `canvasActions.export` 改为 `false`（与编辑态 `ExcalidrawEditor.tsx:259` 一致），隐藏「保存到...」空弹窗，保留官方 `saveAsImage`（导出图片）。

**替代方案**：保留菜单但补 save-to-disk（否决——应用自身已有保存 / ⌘S，官方 save-to-disk 与主机文件模型冲突）。

**约束**：不改 CSP；pin 0.18.1。

### D2 字体选择器中文优先排序 + 本地中文字体真实生效

**根因**：官方字体选择器（`dist/prod/index.js` 的 `Ry`）按 `text.toLowerCase()` 排序，拉丁字族排在中文字族之前；1.9 的 `registerLocalFont` / `localFontCssFamily`（`scripts/excalidraw-patches.mjs:289-293`）注册本地字体后仅保存 fontFamily id，画布文字未真正切换（`ea` CSS family 串查找 / `bo` 回退链 / `fontFamilyOf`（`excalidrawInitialData.ts`）/ 本地字体 metadata `fontFaces` / CSS family 名映射 / FontFace 注册链路中某环断，G1 定位）。

**决策**：构建期补丁让字体选择器条目排序把中文名 / 本地化名（`localized` / `name` 含 CJK）排在英文字族之前（改 `Ry` 排序比较器，或注入排序权重）；并修本地中文字体渲染链路：使 `fontFamilyOf` 返回的 CSS family 串与本地字体 metadata `fontFaces` / FontFace 注册的 family 名一致，`ea` / `bo` 回退链对该字族生效，选中后画布文字真实切换到该字族（预览与编辑），保存往返回显。具体断点 G1 用真机 + DEV 打点定位。

**替代方案**：运行时改字体度量（否决——与官方引擎内部状态耦合，构建期补丁更稳）。

**约束**：离线零远程；CSP 无 `unsafe-eval`；pin 0.18.1；字体文件仅从本机读取，不外传。

### D3 手绘字体真实生效 + 合并去掉独立「小赖字体」项

**根因**：官方「手绘」字体（Excalifont / CJK 回退）的 Xiaolai 字形资源被 `SKIPPED_FONT_FAMILIES`（`scripts/excalidraw-patches.mjs:49`）跳过打包、URL 改写为 `local:Xiaolai`（:989-991），metadata 标 `local:!0`（:1090-1094），点「手绘」无字形变化；1.9 又把 Xiaolai 去 `fallback:!0` 变成独立可选字族（选择器显示「小赖字体 / Xiaolai」），与官方手绘字体重复。

**决策**：把官方 12.67MB / 209 片 Xiaolai woff2 字体资源离线打包进 `public/excalidraw-assets/fonts/Xiaolai/`（与其他字族同口径，`SKIPPED_FONT_FAMILIES` 移除 Xiaolai），让官方「手绘」字体（Excalifont / CJK 回退）真实渲染中文手写字形、零远程；同时**移除 1.9 新增的独立「小赖字体 / Xiaolai」选择器项**（合并回手绘字体，不保留重复入口）。

**替代方案**：保留独立「小赖字体」项并打包（否决——用户明确要求合并去掉独立项，改走官方手绘字体）。

**约束**：离线零远程；pin 0.18.1；字体文件本地打包，体积增长 ~12.67MB 可接受。

### D4 字体分类按钮中文提示补齐

**根因**：`dist/prod/chunk-6U3AYISY.js` 英文默认 `handDrawn:"Hand-drawn"` / `normal:"Normal"` / `code:"Code"`；zh-CN locale 已含 `handDrawn:"手写"` / `normal:"普通"` / `code:"代码"`，但文字属性面板的字体分类按钮提示未走该键 / 未注入。

**决策**：构建期补丁把字体分类按钮（手绘 / 正常 / 代码）的提示 / 标签接到 zh-CN locale 键（`labels.handDrawn` / `labels.normal` / `labels.code`），或注入中文提示，使按钮提示为中文、无英文残留；**不新增按钮**（按钮已存在）。

**替代方案**：新增按钮（否决——用户明确「按钮已有只是补齐中文提示」）。

**约束**：pin 0.18.1；补丁须幂等、`--check` 可校验。

### D5 保存按钮不加宽、真正解决抖动

**根因**：`styles/viewers.css:1361-1363` `.excalidraw-editor-save { min-width: 5.5rem; }`（1.8 为防抖动加宽）；`ExcalidrawEditor.tsx` 保存按钮文案 `{saving ? "保存中…" : "保存"}`（两态文案长度不同）。

**决策**：去掉 `.excalidraw-editor-save` 的 `min-width: 5.5rem` 加宽，恢复 1.8 前原宽；文案恒定为「保存」（不切换「保存中…」），保存中状态用不改宽的方式表达（内联 spinner / `disabled` / `aria-busy` / `data-saving` 样式），按钮宽度与空闲态一致且不跳变（≤1px）。

**替代方案**：保留加宽（否决——用户明确要求「不要为了避免按钮伸长而把按钮宽度调长，要解决问题」）。

**约束**：遵循 check-px（不写裸 px）；不改其他按钮宽度。

### D6 椭圆 / 菱形双击文字居中

**根因**：`scripts/excalidraw-patches.mjs:195-215` 已把 bound-text reflow 公式 `Tt` / `Ar` 改为 `n-Se*2`（矩形口径），但双击椭圆 / 菱形后绑定文字仍相对容器中心下移；疑似 `Tt` / `Ar` 之外的文本 anchor / verticalAlign / y 计算问题（G1 用真实文件复现确认）。

**决策**：G1 先用真实文件 `dazuka-m3-risk-process.excalidraw` 复现并定位精确根因（`Tt` / `Ar` / 文本 anchor / verticalAlign / y 计算），再落地构建期补丁修正，使文字垂直居中于容器（与预览一致），仍单行、容器 100x50，保存往返位置 / 尺寸保持。

**替代方案**：运行时改文字度量（否决——与官方引擎内部状态耦合，构建期补丁更稳）。

**约束**：pin 0.18.1；补丁须幂等、`--check` 可校验；真实文件验收。

### D7 素材库链路（编辑会话保持 + addLibrary 拦截 + 本地文件导入）

**根因**：
- (a) `ExcalidrawViewer.tsx:75` `const [editing, setEditing] = useState(false)` 本地 state，切应用内浏览器页签 / 重挂载即丢 → 回到只读预览；
- (b) addLibrary 深链（`#addLibrary=`）在应用内浏览器导航到本应用 origin（referrer 来自本应用）→ 加载本应用副本页；
- (c) `src/lib/excalidrawFileAccess.ts` 的 `browser-fs-access` shim `fileOpen` / `fileSave` 均 `notSupported()` 抛 `NOT_SUPPORTED_MESSAGE` → 官方库「打开 / 导入」失败弹「错误 / 无法加载素材库」。

**决策**：
- (a) 编辑会话跨页签保持：把 `editing` / dirty / 编辑器状态提升到 store（`stores/index.ts`）或持久化 ref，按 tabId 记忆，切页签 / 重挂载不丢；确保不 unmount / 重置。
- (b) addLibrary 深链拦截：在 `BrowserView.tsx` / `App.tsx` 拦截含 `#addLibrary=` 的导航，解析官方 hash 载荷，把素材库条目经官方 `mergeLibraryItems` / 库导入通路安装进当前 Excalidraw 编辑器，不在浏览器页签加载本应用页面。
- (c) 「...」菜单本地文件导入：让 `excalidrawFileAccess.ts` 的 `fileOpen` 走系统本地文件选择（复用 `tauri-plugin-dialog` 的 `open` + 既有文件读取命令 `open_file_direct` / `read_file_base64`，或 dialog allow-open），读取 `.excalidrawlib` 后交官方库导入通路导入当前编辑器；不再抛 `NOT_SUPPORTED_MESSAGE`。

**替代方案**：保留 shim 抛错（否决——用户明确要求弹出本地文件选择窗口导入）。

**约束**：离线零远程；不改 CSP；`tauri-plugin-dialog` 已依赖（`src-tauri/Cargo.toml:17`），需确认 `capabilities/default.json` dialog allow-open 权限；外部链接 / 深链须校验来源。

## 数据面

本 change 触及「菜单 / 图标 / 字体 / 快捷键关键词」等触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 / D4 / D5（design-system:§7.1） | 官方菜单项 / 字体分类提示 / 按钮宽度 | 沿用既有官方菜单 / locale / 按钮机制，不新增配置项 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件 |
| 校验 | addLibrary 深链来源（D7b）/ 素材库文件类型（D7c） | `#addLibrary=` hash + `.excalidrawlib` 扩展名 | 只校验来源 / 类型，不落配置 |
| 桥接 | `newBrowserTab(url)`（D7b）/ Tauri dialog + 文件读取命令（D7c）/ 本地字体枚举（D2） | 既有 store 动作 + 既有 / 复用命令 | 应用内浏览器复用既有页签链路；文件选择走系统对话框；字体命令只读系统字体，不落配置 |
| 消费 | 视图层菜单 / 字体选择器 / 保存按钮（D1 / D2 / D5） | 现有官方菜单 / 字体 API / 按钮样式 | 只消费现有官方 API 与样式，不新增主题 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（预览态空「保存到...」/ 英文字体排序 / 加宽保存按钮 / 素材库错误），不破坏既有配置 |
