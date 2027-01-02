# 设计 — drawio-editing-feedback

spec issue: #3466（输入对账 12 行；确认：全按默认，`#6` 选 B 隐藏文件名，追加 `#12`）。本 change 修复 `drawio-editing` 真机测试反馈并补齐编辑态体验（中文 / 主题 / 全幅画布 / 顶栏与保存联动 / 隐藏文件名 / 切页签空白 / 便笺本与图例持久化 / 打印 / vsdx 夹具）。

## Context（已核验事实）

| 事实 | 位置 / 证据 |
|---|---|
| editor 只打包英文 `resources/dia.js`（`window.__DIA_TEXT__`），未设 `mxLanguage`，默认英文界面 | `biaoyue.html` 脚本区 / `resources/dia.txt` |
| `dia_zh.txt` 同版可得（GitHub raw v32.8.8，200/181,077B；含 `general=通用`、`scratchpad=便笺本`、`untitledDiagram=未命名绘图`） | 2027-01-01 抓取 `/tmp/dia_zh.txt`（见实施票证据） |
| 主题：bridge 仅 `document.documentElement.classList.toggle('dark')`，drawio 不认；官方 `ui.setDarkMode(true)` 才给 `.geEditor` 加 `geDarkMode` + `color-scheme: dark` | headless 探针 after-setDarkMode |
| 沙箱 iframe（`allow-scripts` 无 `allow-same-origin`）访问 `localStorage` 抛 SecurityError；`Object.defineProperty(window,'localStorage',{value:shim})` 可成功（Playwright 探针） | `isLocalStorage=false` → `Editor.isSettingsEnabled()` false → 自动主题勾不上 / 便笺本不见 |
| `.viewer-scope` 有 `max-width: var(--type-measure-wide)`（1200px）+ `padding: 1.5rem 1.5rem 4rem`；只读有 `.viewer-scope.drawio-readonly{max-width:none;margin-inline:0}`，编辑态 `.drawio-editor-host` 没有 | `src/styles/viewers.css`；探针 host 宽 920 / maxW 1200px |
| drawio `pageVisible` 默认 true、`pageBreaksVisible` true | 探针 editor-state |
| drawio 顶栏文件名 `ui.fname` 显示默认 `untitledDiagram`（Untitled Diagram）；`ui.fnameWrapper` 存在 | 探针 fname rect x=60 y=5 |
| Share 按钮 `ui.shareButton` 在 `ui.buttonContainer`（x=773 y=10）里 | 探针 share rect |
| 动作 id：`save`、`saveAs...`、`print...`、`new...`、`open...`、`export...`（带省略号） | `app.min.js` addAction 列表 |
| 现桥只替换到 `save`（设为 `flushNow()` 不落盘）；`saveAs`/`print` 等无匹配 | `biaoyue.html` install() |
| `ready` 是布尔 state；iframe 重载后再发 `drawio:editor:ready` 时 `setReady(true)` 不变 → effect 不重跑 → 不再发 load → 空白 | `DrawioEditor.tsx` |
| 切页签空白复现：before states=10 / cells=26；切走 display:none 时 graph container 0×0；切回 states=2 / cells=5、`window.__probeMarker` 丢失（iframe 文档重载）；`liveKeptIds` 每次把活跃页签挪到末尾 → React 移动 keyed wrapper（含 iframe） | headless probe（`e2e` 复用） |
| 宿主已有 `localStorage` 持久化先例（emoji recent / captureOverlay / docPropertyPanel / widthProbe） | `src/**` |
| drawio 本地存储键：`.drawio-config`（mxSettings：libraries/customLibraries/darkMode 等）、`.scratchpad`（ Scratchpad 便笺本）、`getLocalData/setLocalData` | `app.min.js` mxSettings / StorageFile |
| 页签右键打印无条件 `printMarkdownPreview(tab.content)`；drawio `tab.content` 为 XML 文本 | `src/components/TabBar.tsx` case print |
| `.artifacts/drawio-editing/minimal.vsdx` 只有空页（2484B，visio/pages/page1.xml 444B） | `unzip -l` / 探针 |
| 现有 e2e 依赖宿主 testid `drawio-editor-save` / `drawio-editor-exit` / `drawio-editor-status` | `e2e/tauri/drawio-editing.spec.ts` |

## Goals / Non-Goals

**Goals**
- 编辑态默认中文界面（含侧栏分类 / 形状库名），主题跟随应用，画布全幅且无页面边界，drawio 顶栏不显示文件名。
- 去掉宿主编辑态顶部按钮区；drawio 自身保存 / ⌘S 保存并清「未保存」状态；drawio 顶栏右上「退出编辑」替代 Share。
- 切页签回来不空白；便笺本 / 更多图例 / 设置持久化跨重启；页签右键打印与 drawio File→Print 打印图形而非源码；含内容的 vsdx 夹具。

**Non-Goals**
- 不实现 drawio 云端功能（Drive/OneDrive/GitHub 等）与官方导出对话框；不翻译除中文外的语言包；不改上游 `app.min.js`（只改自建 `biaoyue.html` 与宿主代码）。

## Decisions

### D1 默认中文 + 官方 zh 语言包
新增 `public/viewers/drawio/editor/resources/dia_zh.js`（与 `dia.js` 同结构：`window.__DIA_TEXT__ = "…"`，脚本内联避免沙箱 XHR），在 boot 时按语言选择加载 `dia_zh.js` / `dia.js`，并设 `window.mxLanguage = 'zh'`（或 `en`）。语言选择口径参考 excalidraw：`preferredDrawioLang(config)` 读可选 `language`/`locale`，缺省 `zh`，支持 `zh*` / `en` 两类（其它值回落 `zh`）。菜单、对话框、侧栏分类与形状库名经 `mxResources` 随之中文（`general=通用`、`scratchpad=便笺本` 等）。

### D2 主题跟随官方 setDarkMode + 内存 localStorage 兼容层
bridge 收到 `drawio:editor:load`（含 `dark`）与 `drawio:editor:theme` 时调用 `ui.setDarkMode(!!dark)`（不再只切 html `.dark`）。在 iframe 中于 `bootstrap.js` 之前用 `Object.defineProperty(window, 'localStorage', { value: shim, configurable: true })` 注入内存 Storage 兼容层（getItem/setItem/removeItem/clear/key/length），使 `typeof localStorage` 可用 → `isLocalStorage=true` → `Editor.isSettingsEnabled()` 可用（「外观→自动」可勾），`isScratchpadEnabled()` 为 true（便笺本显示）。`Editor.isSettingsEnabled`/`isAutoDarkMode` 的勾选态以宿主主题消息为准（应用主题变化时 setDarkMode 覆盖显示）。持久化见 D8。

### D3 编辑态全幅 + 关闭 Page View
`src/styles/viewers.css` 增加 `.viewer-scope.drawio-editor-host { max-width: none; margin-inline: 0; }`（与只读 `.viewer-scope.drawio-readonly` 同口径）。bridge 在 `setFileData` 之后设置 `ui.editor.graph.pageVisible = false`（并 `pageBreaksVisible = false` 如存在），画布不受纸张页宽限制（`pageVisible` 只影响视图，不改文件内容）。

### D4 隐藏 drawio 顶栏文件名
bridge 在 `ui` 创建后设置 `ui.fnameWrapper.style.display = 'none'`（#6 选 B：不同步页签名，隐藏）。

### D5 移除宿主顶栏，drawio 顶栏「退出编辑」替代 Share
删除 `DrawioEditor.tsx` 的 `.drawio-editor-leading` 整块（状态文案 / 保存 / 退出编辑）及对应 testid；保留 alert/error。bridge 在 `ui` 创建后隐藏 `ui.shareButton`，在 `ui.buttonContainer` 顶部按钮区插入「退出编辑」按钮（与 Share 同位置），点击 `postMessage({type:'drawio:editor:exitRequest'})` → 宿主走既有退出路径 `onExit()`。应用层仍可用 ⌘S（宿主 App 派发）与 iframe 内 ⌘S（bridge keydown）保存。

### D6 保存联动 + drawio 动作接线（id 含省略号）
bridge 修复 action 覆盖：`save` → `post({type:'drawio:editor:saveRequest'})`（同 ⌘S，宿主 save() 做 flush + 落盘）；`saveAs...` → `post({type:'drawio:editor:saveAsRequest'})`（宿主把当前 XML 走 `save_as_file` 另存为并更新页签路径/基线）；`print...` → 见 D7；其余在线动作（`new...`/`open...`/`export...`）不触发官方网络/弹窗（保持既有 flush 语义或忽略）。宿主保存成功后向 iframe 发 `drawio:editor:saved`：bridge 设 `ui.editor.setModified(false)`、清状态条（`ui.clearStatus()`）并 `ui.updateUi()`，消除「Unsaved changes. Click here to save.」。

### D7 打印图形（页签右键 + drawio print/⌘P）
新增宿主打印辅助 `printDrawioSvg(svg)`（照 `printMarkdownPreview` 模式：建 `#biaoyue-print-root`、挂 `<img src="data:image/svg+xml;…">` 或内联 `<svg>`、调用 `window.print()`、afterprint 清理）。获取 SVG 两条路径：
- 编辑态：bridge 收到 `print...`（或 ⌘P）时从 `ui.editor.graph` / 画布 DOM 取当前页 SVG（序列化 `<svg>` 或 `mxImageExport` 输出），`postMessage({type:'drawio:editor:printRequest', svg})` → 宿主 `printDrawioSvg(svg)`。
- 只读态：DrawioViewer 的 srcdoc 脚本新增消息 `drawio:get-svg` → 把当前 `#drawio-canvas svg` 序列化回 `drawio:svg`；宿主暴露模块级按 `sessionKey` 注册的 `getSvg()`，`TabBar` 的 `print` 对 `fileKind === 'drawio'` 走它并 `printDrawioSvg`，不再 `printMarkdownPreview(tab.content)`（源码）。`vsdx/vsd` 无只读 canvas 时可按编辑器路径或先不打印（默认不动）。
（实现时若 graph.getSvg 不可用，退化为序列化已渲染 svg 元素；两者都满足「打印图形非源码」断言。）

### D8 本地存储持久化（便笺本 / 更多图例 / 设置）
宿主 `DrawioEditor` 以 `localStorage` 键 `biaoyue.drawio-storage.v1` 保存 JSON 快照（key→value 映射）。iframe `biaoyue.html` 改为 **boot 握手**：首屏只加载内联 loader，`postMessage({type:'drawio:editor:hello'})`；宿主回 `drawio:editor:boot`（含 `storage` 快照、`lang`、`dark`）；loader 先用快照建 localStorage shim（并 `Object.defineProperty`），再按序动态加载 `resources/dia_(zh|en).js` → `bootstrap.js` → `pako.min.js` → `app.min.js` → bridge → `main.js`。shim 每次 setItem/removeItem/clear 后 `postMessage({type:'drawio:editor:storage', storage: snapshot})`（宿主写回 localStorage）。重启→ boot 注入同快照 → `.drawio-config`（更多图例 libraries / darkMode 等）、`.scratchpad`（便笺本）保留。多页签并存时以后写覆盖前写（可接受）。iframe 读宿主 `localStorage` 失败时降级为仅内存（不影响编辑）。

### D9 切页签空白修复
根因：`ContentArea` 的 `liveKeptIds` 每次渲染把活跃页签挪到数组末尾 → React 对 keyed wrapper 重排 DOM（移动含 iframe 的节点）→ iframe 重新加载；`DrawioEditor` 的 `ready` 布尔不变，不再发 load → 空白。修复：
- 渲染顺序稳定：保留 LRU 淘汰逻辑（决定淘汰谁），但 JSX 渲染按稳定顺序（如按页签首次加入 keep-alive/`tabs` 键插入顺序）遍历，使切页签不移动 DOM 节点。
- 兜底：`DrawioEditor` 用递增 `readyNonce`（每次收到 `drawio:editor:ready` 自增）作 load effect 依赖，iframe 重载后再发一次 load。
（两条同时做；只做后者会丢未保存编辑。）

### D10 vsdx 含内容夹具
新增一个含形状/文字/连线的 `.vsdx` 样本（e.g. `e2e/fixtures/viewers/sample-content.vsdx` 或 mock 内置 base64），扩展 e2e 断言导入后画布出现文字/形状（不能只断言画布非空）。

### D11 打印/语言/存储的实现落点（无新公开 API）
不改 Rust 命令；全部在前端与静态资源内完成。宿主 localStorage 键仅在 `DrawioEditor` 与辅助函数内使用（模块级常量），不改后端配置 schema。

### D12 数据面
本 change 不改配置 schema / 主题 token / 菜单数据源 / 键盘绑定注册表 / 自定义可视化资产；宿主 localStorage 快照为 drawio 内部存储缓存（非用户可改的设置项），`docs/agents/data-surface.md` 触发信号未命中（`./scripts/cw-data-surface.sh new drawio-editing-feedback` 判定见下）。

## 数据面

无（不新增设置字段 / 前端菜单数据源 / 主题 token / 键盘绑定；宿主 localStorage 快照为内部运行时存储缓存，不提供用户设置入口）。机检：`./scripts/cw-data-surface.sh new drawio-editing-feedback`（验收时附原始输出）。


## 第二轮反馈决策（D13–D18）

### D13 暗色首帧 + 清未保存提示 + 长菜单限高
`DrawioEditor.tsx` 把 iframe `src` 设为 `/viewers/drawio/editor/biaoyue.html?dark=1|0`；loader 将 `urlParams.dark` 注入首屏。`drawio:editor:load` / `importVsdx` 完成后调用 `ui.clearStatus()` 与 `ui.editor.modified=false`。`biaoyue.html` 覆盖样式给 `.mxPopupMenu` 加 `max-height: calc(100vh - 8px); overflow-y: auto`。

### D14 标题栏折叠 + 退出编辑入菜单行 + Share 永久隐藏 + 全幅
bridge 覆盖样式隐藏 `.geAppIcon` / `.geFilenameContainer` / `.geButtonContainer`（含内联 `!important`），`.geMenubarContainer` 高 30px、`.geMenubar` top 0；`decorateUi` 把 `.biaoyue-exit-edit` 追加到 `.geMenubar` 并 `margin-left:auto`；Share 标记 `data-biaoyue-hide` display none 每次 updateUi 后重设。宿主 `.viewer-scope.drawio-editor-host` padding 0（真全幅）；官方页签行 `.geTabContainer` 上移 16px 让出状态热区，避免页签被 hotzone 挡住。

### D15 便笺本默认加载 + 重启保留 + 拖入
根因：官方 `EditorUi.prototype.init` 仅在 `mxSettings.settings.isNew || version <= 8` 时 `toggleScratchpad()`；已有 `.drawio-config` 后重启不再加载，便笺本消失。修复：App.main 回调与加载后调用 `ensureScratchpad(ui)`，若启用且 `ui.scratchpad` 为空则 `ui.loadScratchpad()`。拖入走官方 `addSelectionToScratchpad`，数据经 localStorage shim 同步宿主快照。

### D16 形状名中文补全 + 主题色变量 + 本地字体
`zhShapeTitle` 增加空格规范化与补充词表（圆角矩形 / 文本框等）；新增 `src/lib/drawioTheme.ts` 读应用主题 token 计算 drawio 变量（`--primary-color` / `--accent-color` / `--dark-*` 等），boot 与 theme 消息注入 iframe 根元素；`DrawioEditor` 调 `list_system_fonts` 发 `drawio:editor:fonts`，loader 把字体写入 `Menus.prototype.defaultFonts`。

### D17 vsdx 泳道图色差
官方 v32.8.8 导入器对 `shape=stencil(...)` 中不含 `<fill>`/`<fillstroke>` 指令的形状仍用 `fillColor` 填满，导致 Visio 容器（阶段列表）整页呈主题蓝。`importVsdx` 在 `setFileData` 前调用 `normalizeVsdxStencilFills(root)`：无 fill 指令的 stencil 形状把 style `fillColor` 置 `none`。并重建 `sample-content.vsdx` 为无自定义 Geometry 的两形状夹具。

### D18 打印适配 + 关闭不闪
`currentSvg` 改用官方 `graph.getSvg(null, 1, 8, false, null, true, null, null, null, false, null, theme)` 内容包围盒输出（viewBox/width/height），失败回退旧画布序列化；`printDrawioSvg` 支持 `string | string[]` 并包 `.drawio-print-page`；`print.css` 每页分页、SVG `max-height: 277mm`；`afterprint` 后双 rAF + 120ms 延迟移除打印根，消除关闭打印窗口时的屏幕闪回。


## 第三轮反馈决策（D19–D23）

### D19 便笺本轻提示 + 拖入兜底
- 「+」按钮点击捕获：仅当目标是 `title` 为「添加」的 `.geLibraryButton` 且画布无选区时，阻止官方 `na` 弹窗并展示 `.biaoyue-toast` 轻提示（2.2s 自消）。
- 拖入兜底：document 捕获 mousedown（须落在 `.geDiagramContainer`）与 mouseup（落点须在便笺本库容器/投放区）；mouseup 后用 `setTimeout 0` 检查便笺本 DOM 的 `.geItem` 数量（官方新增同步 append），未增长且事件未被消费时调用 `ui.addSelectionToScratchpad(savedEvent)`；官方成功时不会重复。

### D20 vsdx 默认只读预览 + 退出回预览 + 图形选择框悬停保护
- 新增 `src/lib/vsdxImport.ts`：离屏 iframe 走 `biaoyue.html` boot 握手 → `import-vsdx` → `loaded` → `flush` 收 `changed.xml`，按 `baseSha256` 缓存转换结果。
- `DrawioViewer`：移除 vsdx 自动 `startEditing` effect；只读 effect 对 vsdx 用转换 XML 本地合成页清单（diagram id/name）并送 viewer 渲染；编辑入口 `startEditing` 保持用 `readVsdxSource` + 编辑器导入；`stopEditing` 递增 reloadToken 复用缓存回只读预览。
- 图形选择框：包装 `ui.hideShapePicker`，当弹层存在且指针不在 `.geShapePicker` 内时延迟 240ms 再真正隐藏；document capture mouseover 进入弹层取消计时并置 inside，mouseout 离开立即隐藏；240ms 裕量足够从悬停箭头滑入（悬停弹出仍由官方 300ms 延迟逻辑触发）。同时编辑 iframe 的 `title` 置空、以 `aria-label` 保留可访问名，避免 WebKit 的 title 悬浮提示干扰。

### D21 隐藏「折叠 / 展开」按钮
`hideCollapseExpandButton()` 在 `decorateUi` 与 App.main 回调执行：遍历 `.geToolbarContainer .geButton`，title 等于 `mxResources.get("collapseExpand")`（或中文「折叠 / 展开」/英文 Collapse / Expand）时设 `display:none` + `data-biaoyue-hide`；不动「全屏」「格式」。

### D22 字体中文名 + 符号字体过滤
- 字体列表携带 `{family, localized}`；`__biaoyueApplyFonts` 建立 `__BI_FONT_LABELS__` 并继续把 family 加入 `Menus.prototype.defaultFonts`。
- 包装 `Menus.prototype.styleChange`：只替换菜单 label 参数为 localized 显示名，值数组仍为 family，保证选字体写入原 family。
- Rust `list_system_fonts`：对每个 family 取 NSFont 的 `fontDescriptor.symbolicTraits`，高 4 位类别为 `0xC0000000`（symbolic）时过滤；前端另按字体名黑名单兜底。

### D23 图形 / 分类名称汉化扩充
重写 `zhShapeTitle`：先查 `NAME_PHRASES` 短语表，再查官方 zh 资源精确项，再处理 `X with Y` →「带Y的X」、`A / B` 分段，最后逐词查 `NAME_WORDS` 与官方资源单词并组合（CJK 与拉丁词间留空格；未知词保留原文，厂商专有名词不译）。包装 `Sidebar.prototype.createItem`（参数 1 名称）、`createTitle`、`createSection`，覆盖所有库条目与分类标题。


## 第四轮反馈决策（D24–D26）

### D24 字体选中框显示中文名
`localizedFontLabel(value)` 统一把 family 映射为 `localized`（含去引号兼容）；`Menus.prototype.styleChange` 与 `Toolbar.prototype.setMenuText` 均经此映射，后者负责「文本→字体」按钮当前值文本。存盘/模型仍使用原 family，不改字体匹配语义。

### D25 预览态 ⌘+/-/0 缩放画布
`App.tsx` 的 `handleScaleDelta` 把 `drawio`/`vsdx` 纳入 `viewerScaleKind`（走 `preview-scale` 事件，不再改 `readerFontSize`）；键盘处理增加 `"+"`。`DrawioViewer` 在非编辑态监听 `preview-scale`（复用 paneId 隔离规则），通过现有 `handleZoomIn/Out/Reset` 向 viewer iframe 发 `drawio:zoom` / `drawio:reset`。编辑态不消费该事件（保持 drawio 编辑器自身交互）。

### D26 图形名称中文前置与词表扩充
- `/` 分段：中文段与未译英文段分组，中文在前、英文/专名在后（`Atlassian / Apps` → `应用 / Atlassian`、`AWS17 / Analytics` → `分析 / AWS17`）。
- 逐词组合：已译中文词拼为前半段，未译英文/专名置于后半段（`iOS Icons` → `图标 iOS`）；映射为自身的专名（iOS/Android/UML/BPMN 等）按未译处理。
- 词表扩充：补齐 Drop/Donut/Sad/Smiley/Flash/Sun/Moon、通用 UI 控件、网络/云/存储、BPMN、状态/操作等大量非专名术语；厂商与产品专名保持原文。
- 暴露 `window.__biaoyueZhTitle` 只读测试钩子。


## 第五/六轮反馈决策（D27–D28）

### D27 图形名称全量汉化补全
补齐 BPMN（Decorator/Initiating/Non-Initiating/Multi-Instance/Sequential/Terminate/Participant 等）、ER（Bi-Directional Association）、Mockup（Radiobutton/Checkboxes/Rating/Color Picker/Formatting Toolbar）、Basic（Arc/Bang/Cone/Diag Strap/Plaque/Polygon/Polyline/Pyramid/Wave…）、UML/SysML/ArchiMate/iOS7/Android/Flowchart 词汇与短语；资源精确匹配仅接受含中文的译名（避免 `url=URL` 这类原样映射覆盖术语表）；token 的 ASCII 逗号转中文逗号；`__biaoyueZhTitle` 暴露作 e2e 断言。核心库 829 条标题 0 残留英文；其余长尾以厂商/产品专名与缩写为主保留原文。

### D28 vsdx 预览打开性能优化
1. `src/lib/vsdxImport.ts`：离屏编辑器 iframe 单例（`data-biaoyue-vsdx-converter`）懒启动一次并常驻，多请求串行排队复用；转换失败/超时才销毁重建。
2. 缓存：内存 Map + localStorage `biaoyue.vsdx-preview-cache.v2:<sha256>`（`{xml, at}`；单条 >2MB 不落盘，最多保留 3 条贪心淘汰最旧）。命中缓存完全不启动引擎。
3. `DrawioViewer` 并行 `loadViewerScript()` 与 `readVsdxSource`/转换；`buildFrameSrcdocCached` 按 viewer 脚本文本缓存 3.7MB srcdoc。
4. 效果：首次打开仍需加载官方编辑器（app.min.js 12MB + extensions.min.js 4.6MB）并转换；同会话第二个 vsdx 或重启后重开同一文件命中缓存/单例显著提速。


## 第七轮反馈决策（D29–D30）

### D29 连字符/斜杠复合词与核心库残余术语
`zhWord` 在精确/资源未命中时按 `-` 拆分逐段翻译（全部段命中才组合，如 `Compensation-Event` → 补偿事件；`non-interrupting` 等显式词条优先）；token 内 `A/B` 按 `/` 拆译（Join/Fork → 汇合/分叉）；补齐 bright/catching/throwing/focused/pressed/scroll/numbers/sub-conversation 等残余术语；资源精确匹配仅接受含中文译名。核心库 829 标题中仅剩 iPad/iPhone 品牌名保留拉丁字母。

### D30 移除只读预览加载文案与闪烁
`DrawioViewer` 的 `loading` 初始值设为 `Boolean(filePath)`（有路径首帧即空白加载壳，不会先闪“该图没有可显示的页”或旧文案）；`loading` 分支返回无文本空白壳；`srcdoc` 未就绪时 `drawio-frame-loading` 不渲染文字。缓存命中/快速打开时不再出现「正在读取 Draw.io 图…」闪烁。


## 第八轮反馈决策（D31–D32）

### D31 恢复 pako + 资产补齐（stencil / 搜索索引 / logo 图片）
根因：bridge 早先为让未压缩 diagram 通过 `Graph.decompress` 而 `delete window.pako`，使 `stencils.min.js` 的 `decode` 与搜索索引解压失败（工程/电路等 stencil 分类空白、搜索报 WebKit JSON Parse error）；且离线包缺 `img/lib` 资源导致 Atlassian 等图片型图形显示问号。
修复：在 `install()` 恢复 `window.pako = PAKO`，同时把 `Graph.decompress` 包装为「输入以 `<` 开头（XML）时原样返回」；移除临时自建的 `resources/stencils` 与 `mxUtils.get` stencil 拦截（`stencils.min.js` 已内置 stencil 压缩数据）；从本机官方 draw.io 包补齐 `editor/img/**`（含 `img/lib`、clipart 等）与 `stencils/clipart/Gear_128x128.png`（保留 LICENSE）。

### D32 徽标 / 电路 / 箭头词表补全
新增 `BRAND_NAMES` 188 条（Web Logos/Web Icons 标题→中文常用名/音译，如 Facebook=脸书、Google=谷歌、Amazon=亚马逊、Box=盒子、iOS=苹果系统、JSON=轻量数据、RSS=订阅源、draw.io=绘图）；新增 `INLINE_PHRASES` 多词术语内联替换（Field Effect/Flip-Flop/Current Transformer/Bridge Rectifier/触点类/D Type/JK·RS Flip-Flop/双栅极/N·P 沟道）；补充箭头（Tailed Arrow with Notch→带缺口带尾箭头、Notched Arrow→带缺口箭头）与电气词表（Diode/Schottky/Gunn/Zener/Tunnel/Varactor/Transorb、JFET/IGBT/NMOS/PMOS/NPN/PNP、Switch/Relay/Capacitor/Inductor 等）；`zhWord` 支持数字-连字符组合（2-Way→2路）。


## 第九轮反馈决策（D33）

### D33 对象标题解包 + 树形/流程工程词表

- `createItem` 等包装的参数若为 DOM Element（`setAttributeForCell` 会把 `l.value` 包成 `UserObject` 元素，随后被当作模板标题传入），先取 `getAttribute("label") || textContent || ""` 再走 `zhShapeTitle` 翻译，避免侧栏出现 `[object Element]` / 缩略图无标题。
- 补词：sub/topic/organization/division/orgchart/tree/parent/child/central/idea 等树形图词；PID/流程工程 180+ 术语（pump/compressor/drier/feeder/valve/exchanger/centrifuge/agitator/transmitter/pressure/flange/turbine/damper/cyclone/...）。
- 翻译口径收窄：仅对多词缩写/专有代号（ISO/PSV/ISO model code 等）保留原文，其余通用词与品牌/项目名尽量中文化。

## 第十轮反馈决策（D34–D35）

### D34 整词整体翻译 + 分类/添加元素窗口本地化

- 图形名作为整体查短语表：新增 `directed / directed data association`→有向数据关联、`sankey link`→桑基图连线、`jump-in arrow`→跳入箭头、`reboiler`→再沸器、`snake`→蛇形、`bzzzzt`/`bzzzt`→调用编排活动等整词映射，避免仅按单词逐词直译导致短语含义偏差。
- 分类/厂商词从短语表移入 `NAME_WORDS` 末尾覆盖旧条目（`engineering`/`electrical`/`software`/`networking`/`atlassian`/`archimate` 等），并补 `alibaba cloud`→阿里云、`google cloud platform`→谷歌云平台、`ibm cloud`→IBM 云、`atlassian (legacy)`→旧版艾特莱森 等分类短语。
- `translateSidebarEntries(ui)` 在 `App.main` 回调递归翻译 `sidebar.entries` 的 title，更多图形（添加元素）窗口分类标题与条目名随之中文；分类标题仍由资源文件/词表组合得到。

### D35 现代 Web Logos / Web Icons

- 新增 `public/viewers/drawio/editor/resources/brands/*.svg` 68 个本地品牌 SVG（simple-icons 图形 + 品牌色圆角底）。
- 覆盖 `Sidebar.prototype.addWebLogosPalette` / `addWebIconsPalette` 用 `MODERN_BRANDS` 重建（保留 `webicons`/`weblogos` 库 id 与 64/48px 尺寸、搜索标签），品牌库启用后网页图标/网页徽标均为现代品牌。
- `MODERN_BRAND_LABELS` 跳过 `zhShapeTitle` 二次翻译，现代品牌条目保持既定名称（如 GitHub、YouTube、微信、哔哩哔哩、OpenAI）。

## 第十一轮反馈决策（D36–D37）

### D36 箭头 / 标识 / 运动图形名全量整词翻译

`biaoyue.html` 的 `NAME_PHRASES` 新增 304 条整词映射：箭头库（Triad/Quad/Bent/Chevron/Slender/Stylised/Sharp/Callout Quad 等）、Eject/Tape Ejecting、basic/flowchart 残余，以及 `signs/*` 11 个标识分类（animals/food/healthcare/nature/people/safety/science/sports/tech/transportation/travel）全部 pictogram 名称（含数字变体）。修复 `zhShapeTitle` 对已含中文标题直接返回导致「标识 / Sports」不翻译的问题：含 ` / ` 的中英混合标题逐段翻译英文段并保留斜杠顺序（→ 标识 / 运动），纯中文标题保持原样（不影响 `PN 二极管` 等既有输出）。新增 `sports=运动` 词。

### D37 网页徽标 vs 网页图标：视觉区分 + 171 品牌覆盖

- 两套本地 SVG 资产：`resources/brands/*.svg` 为品牌色圆角底 + 白/黑图形（网页徽标）；`resources/brand-icons/*.svg` 为透明底 + 品牌色/浅灰图形（网页图标），在浅/暗主题下可辨且与徽标明显不同。
- `MODERN_BRANDS` 从 68 扩充至 171：在原有中国/全球互联网品牌基础上，补齐中国 AI（DeepSeek/Kimi/通义千问/MiniMax）与平台（网易云音乐/快手/字节跳动/微信读书/阿里巴巴/Signal 等）、美国 AI 与工具（Anthropic/Google Gemini/Perplexity/Hugging Face/Cursor/GitHub Copilot/Windsurf/Meta AI/Ollama/Mistral AI/OpenRouter/LangChain/Replicate/Suno/ElevenLabs 等）、开发者/云/办公/数据库/金融/娱乐/学习站点（Vercel/Cloudflare/AWS/Azure/Supabase/Notion 类之外新增 Jira/Confluence/Linear/Stripe/MongoDB/PostgreSQL/Redis/Steam/PlayStation/Duolingo/Grammarly 等）。
- `tiktok` 品牌默认标签改为「抖音」，检索仍保留 `tiktok` slug 关键字；`MODERN_BRAND_LABELS` 跳过名称二次翻译，保持官方名（GitHub、OpenAI 等）与中文名（微信、抖音等）。
- 两个 palette 分别设置 tooltip 前缀「网页徽标」「网页图标」，使用相同品牌列表但不同视觉资产。

## 第十二轮反馈决策（D38）

### D38 热门 AI / 开发工具品牌扩充

- `MODERN_BRANDS` 从 171 扩充到 206（新增 35 个）：opencode、pi、orca、omarchy 四个用户点名品牌，并补齐热门 AI/终端/编辑器/开发工具与桌面生态：Claude Code、Cline、Amp、Trae、Warp、Zed、VS Code、VSCodium、JetBrains、IntelliJ IDEA、PyCharm、WebStorm、Neovim、Vim、Sublime Text、Ghostty、Alacritty、kitty、tmux、iTerm2、fish shell、Homebrew、Raycast、Arch Linux、CachyOS、Hyprland、GNOME、KDE、NixOS、Obsidian、Anytype。
- 图标来源：opencode / omarchy / 其余开发工具来自 simple-icons（CC0）；Pi 使用官方 `https://pi.dev/logo-auto.svg` 的三色像素 π（转为 24×24，保留原填色）；Orca 使用本机正式应用 `Orca.app` 包内 `logo.svg` 的鲸鱼路径（转为 24×24 居中，品牌底色取应用图标主色 `#242424`）。
- 两套资产同步重新生成：`resources/brands/`（彩色圆角底徽标，64px 模板）与 `resources/brand-icons/`（透明底图形，48px 模板）各 206 个；`MODERN_BRAND_LABELS` 自动包含新增名称，保持官方显示名（OpenCode/Pi/Orca/Omarchy 等）并保留搜索 slug。
