# 需求输入包 — excalidraw-editor-4

## 来源可追溯

- **规格票**：GitHub issue [#3289](https://github.com/jianxi-dev/clairis/issues/3289)（`[spec][change=excalidraw-editor-4]`，open）；`## 输入对账` 7 行已确认：
  - 其他默认；
  - #3 合并去掉之前多出来的独立「小赖字体」，改走官方手绘字体 + 离线打包 12.67MB 小赖字体包；
  - #4 按钮已有只补齐中文提示；
  - #7 浏览素材库右侧「...」按钮及菜单里的打开为弹出本地文件选择窗口导入素材库文件。
- **前置 change**：excalidraw-editor-3（归档 `openspec/changes/archive/2026-12-27-excalidraw-editor-3/`）。
- **一手证据（用户截图 3 张，已直读）**：
  - `/Users/mason/Desktop/双击椭圆和菱形文字的位置变化.png`：双击椭圆 / 菱形后文字「制定计划」/「发现问题」不再垂直居中、相对容器中心下移。
  - `/Users/mason/Desktop/点击浏览素材库右侧的三个点按钮弹出的窗口.png`：点「...」菜单打开 / 导入弹「错误 / 无法加载素材库」错误对话框。
  - `/Users/mason/Desktop/点击浏览器添加到excaldraw后打开的本应用页面.png`：应用内浏览器加载本应用副本页（addLibrary 深链导航到本应用 origin）。
- **一手样本（真实文件）**：`/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw`（37KB，41 元素，obsidian-excalidraw-plugin 2.26.3）。核验：`hidden_start` 椭圆 100x50 绑定文字「制定计划」；`hidden_decision` 菱形 100x50 绑定文字「发现问题」。
- **代码根因观察**：
  - `src/components/Content/ExcalidrawReadonlyView.tsx:147` `canvasActions.export = { saveFileToDisk: false }`（truthy → 官方 `DefaultItems.Export` 在只读预览渲染「保存到...」）；编辑态 `ExcalidrawEditor.tsx:259` 已为 `export: false`。
  - `scripts/excalidraw-patches.mjs`：1.9 起 `SKIPPED_FONT_FAMILIES = new Set(["Xiaolai","Liberation"])`（:49）把 Xiaolai 字体资源改写为 `local:Xiaolai`（:989-991），metadata 标 `local:!0`（:1090-1094），官方 12.67MB / 209 片 Xiaolai woff2 未打包进 `public/excalidraw-assets/fonts/`（现仅 7 个拉丁字族）；`LOCAL_FONT_BRIDGE` / `registerLocalFont` / `localFontCssFamily`（:289-293）注册本地字体；选择器显示名补丁 `text:R.localized??(R.name!=="Xiaolia"?...)`（:299-305）。
  - `node_modules/@excalidraw/excalidraw/dist/prod/chunk-6U3AYISY.js`：字体分类标签 `handDrawn:"Hand-drawn"` / `normal:"Normal"` / `code:"Code"`（英文默认）；zh-CN locale 已含 `handDrawn:"手写"` / `normal:"普通"` / `code:"代码"`，但字体选择器 / 分类按钮的提示未走该键或未注入。
  - `src/styles/viewers.css:1361-1363` `.excalidraw-editor-save { min-width: 5.5rem; }`（1.8 加宽）；`ExcalidrawEditor.tsx` 保存按钮文案 `{saving ? "保存中…" : "保存"}`。
  - `scripts/excalidraw-patches.mjs:195-215` 椭圆 / 菱形 bound-text reflow 补丁（`Tt` / `Ar` 改为 `n-Se*2`）；G1 需复现双击后文字下移的精确根因（`Tt` / `Ar` / 文本 anchor / verticalAlign / y 计算）。
  - `src/components/Content/ExcalidrawViewer.tsx:75` `const [editing, setEditing] = useState(false)`（本地 state，切页签 / 重挂载即丢）；`:266-325` `startEditing` / `stopEditing`。
  - `src/lib/excalidrawFileAccess.ts`：`browser-fs-access` shim，`fileOpen` / `fileSave` / `open` / `saveFile` / `saveAs` 均 `notSupported()` 抛 `NOT_SUPPORTED_MESSAGE`；`supported = false`。
  - `src-tauri/Cargo.toml:17` `tauri-plugin-dialog = "2"` 已依赖；`src-tauri/capabilities/default.json` 需确认 dialog allow-open 权限。
  - `src/stores/index.ts:1283` `newBrowserTab(url?, title?)`；`src/App.tsx:178` `newBrowserTab(payload.url)`；`BrowserView.tsx` 为应用内浏览器页签。
- **基线**：`origin/main` `7765dfb8`。

## 空白显式化

- **未确认根因 / 方案**：
  - #2 本地中文字体「选中后画布未真正切换」的精确根因（`ea` CSS family 串查找 / `bo` 回退链 / `fontFamilyOf` / 本地字体 metadata `fontFaces` / CSS family 名映射 / FontFace 注册哪一环断）——G1 用真机 + DEV 打点定位。
  - #3 Xiaolai 离线打包方案（官方 209 片 woff2 是否整包打入 `public/excalidraw-assets/fonts/Xiaolai/`、`SKIPPED_FONT_FAMILIES` 移除后字体 URL 改写策略、`local:Xiaolai` 是否保留）——G1 定稿。
  - #6 椭圆 / 菱形文字下移的精确根因（`Tt` / `Ar` 之外的文本 anchor / verticalAlign / y 计算）——G1 用真实文件 `dazuka-m3-risk-process.excalidraw` 复现后再改。
  - #7(b) addLibrary 深链的精确 URL / hash 格式（`#addLibrary=` 载荷结构）——G1 用官方素材库页确认。
- **明确不做**：升级 0.18.1；改 CSP / Office 边界；新增独立「小赖字体」选择器项；完整离线素材库网页。
- **不阻断的空白**：
  - 真机 WKWebView 字体渲染 / 素材库导入 / 应用内浏览器拦截需真机确认（headless 不复现）。
  - 本地字体枚举 / FontFace 注册的性能与内存由实现时验证。

## 验收锚点 overview

锚点全表见 `openspec/changes/excalidraw-editor-4/anchors.md`（R-1..R-8）。要点：

- R-1 预览菜单（A-1.1 预览态无「保存到...」）。
- R-2 字体排序与本地中文字体（A-2.1 中文名优先排序 / A-2.2 本地中文字体真实渲染 + 保存回显）。
- R-3 手绘字体与合并（A-3.1 手绘字体生效 + 离线 12.67MB / A-3.2 独立「小赖字体」项移除）。
- R-4 字体分类中文提示（A-4.1 手绘 / 正常 / 代码中文，无英文残留）。
- R-5 保存按钮（A-5.1 不加宽、原宽、文案恒定「保存」+ 保存中指示）。
- R-6 椭圆 / 菱形文字居中（A-6.1 双击后垂直居中 / A-6.2 保存往返保持）。
- R-7 素材库链路（A-7.1 编辑态跨页签保持 / A-7.2 addLibrary 拦截导入 / A-7.3 「...」菜单本地文件选择导入）。
- R-8 汇验（A-8.1 e2e 全绿 + QG-6 + 真机清单）。
