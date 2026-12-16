## 1. Rust 后端：原生子 webview 命令

- [x] 1.1 `Cargo.toml` 给 tauri 加 `unstable` feature；`capabilities/default.json` 补 core:webview create/set-bounds/close 权限并编译通过（数据面: 桥接；视觉锚点: 无）
- [x] 1.2 新建 `src-tauri/src/commands/browser_cmd.rs`：模块级 `Mutex<HashMap<String, Webview<Wry>>>` 注册表；`browser_open` 用 `window.add_child(WebviewBuilder::new(tab_id, WebviewUrl::External(url)), pos, size)` 创建并注册，`on_page_load` emit `browser://state`（数据面: 桥接；视觉锚点: 无）
- [x] 1.3 实现 `browser_navigate`/`browser_back`/`browser_forward`/`browser_reload`/`browser_set_bounds`/`browser_hide`/`browser_show`/`browser_close`；URL 白名单 validate_url 仅 http(s)（数据面: 校验；视觉锚点: 无）
- [x] 1.4 `mod.rs` 导出模块、`lib.rs` generate_handler! 注册全部 browser 命令；`cargo check` 通过（数据面: 桥接；视觉锚点: 无）

## 2. 前端：类型与 store

- [x] 2.1 `src/types/index.ts`：`FileKind` 加 `"browser"`；新增 `TabBrowserState`（url/title/loading/canGoBack/canGoForward）；`Tab` 加可选 `browserState?`（数据面: 存储；视觉锚点: 无）
- [x] 2.2 `src/stores/index.ts`：新增 `newBrowserTab(url?)`（默认起始页，path 存 url、content 空、fileKind browser、editorMode preview）与 `updateBrowserState(tabId, patch)`（数据面: 存储；视觉锚点: 无）
- [x] 2.3 防污染：`isMediaKind`、App.tsx flush/save、contentSync、Preview/Editor 分支全部跳过 browser 页签；`iconOfType` 对 browser 返回 `globe`（数据面: 存储,消费；视觉锚点: design-system:§2）

## 3. 前端：渲染与交互

- [x] 3.1 新建 `src/components/Content/BrowserView.tsx`：占位 div + 工具栏（地址栏、后退/前进/刷新/系统浏览器打开，图标复用既有键），提交地址栏 invoke browser_navigate，监听 `browser://state` 更新 store（数据面: 消费；视觉锚点: design-system:§2,design-system:§7）
- [x] 3.2 bounds 同步：占位 div ResizeObserver + window.resize + store 订阅，rAF 节流，getBoundingClientRect 转相对主窗口逻辑像素 invoke browser_set_bounds；切走页签 hide；卸载/关闭 invoke browser_close（数据面: 消费；视觉锚点: 无）
- [x] 3.3 `ContentArea.tsx`/`PaneTreeView.tsx` 增 browser 分支渲染 BrowserView，不渲染 CodeMirror/Preview（数据面: 消费；视觉锚点: 无）
- [x] 3.4 `QuickOpen.tsx` commands 增 cmd:browser；`App.tsx` 加 handleQuickOpenBrowser 与 ⌘T/Ctrl+T 分支（数据面: 消费；视觉锚点: design-system:§7）

## 4. 测试与验收

- [x] 4.1 单测：store 新建/状态更新、URL 白名单纯函数；`src/__tests__/` 下（数据面: 校验；视觉锚点: 无）
- [x] 4.2 e2e tauri mock：`e2e/mocks/tauri-mock.js` 加 browser_* invoke 桩，断言 create/close/load_url 调用（数据面: 消费；视觉锚点: 无）
- [x] 4.3 `bash scripts/verify.sh` 全绿（数据面: 桥接；视觉锚点: 无）
- [x] 4.4 `npm run tauri dev` 真机手动验收：新建/导航/前进后退刷新/页签切换隐藏/分屏拖动/resize/全屏/缩放/输入法焦点/滚动锚定；记录需真机确认项（数据面: 消费；视觉锚点: 无）
- [x] 4.5 `/opsx-apply` 勾任务、`/opsx-archive` 归档、更新 `docs/delivery/requirements-status.md`、交付对账表（数据面: 规格,回滚；视觉锚点: 无）
