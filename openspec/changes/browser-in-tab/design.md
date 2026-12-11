## Context

标月是 Tauri 2.11.3 + React 18 + Zustand 桌面 Markdown 阅读/编辑器。页签 `Tab`（`src/types/index.ts`）当前只承载文档类 `FileKind`（markdown/html/pdf/...），内容区按 `fileKind`/`editorMode` 渲染 Preview/PDF/CodeMirror；模式切换用 CSS display 不 remount。本仓无 worktree 概念，orca 的 per-worktree 浏览器隔离不适用，不迁移。

本机 tauri 2.11.3 源码核对确认：启用 `unstable` feature 后可用 `window.add_child(WebviewBuilder, position, size)`、`Webview::set_bounds(dpi::Rect)`/`set_position`/`set_size`、`on_page_load`/`on_navigation`/`load_url`/`close`，`WebviewUrl::External(url)` 加载外部网页。`lib.rs:179-197` 已有 `WebviewWindowBuilder` 子窗（overlay）先例。

## Goals / Non-Goals

**Goals：**

- 页签内打开真实网页（原生子 webview，非 iframe），可导航任意 http(s) 网址。
- 地址栏 + 后退/前进/刷新 + 系统浏览器打开；bounds 跟随页签激活、分屏、resize、全屏。
- 关闭页签销毁 webview；URL 白名单拒绝非 http(s)。

**Non-Goals：**

- iframe 方案（多数站点 X-Frame-Options/CSP 拒绝嵌套，无真实导航语义）。
- 历史/会话恢复、devtools、profile、密码管理、下载 UI、多窗格并存保活、link routing、Memory Saver、远端托管、orca agent 自动化。
- 页签拖拽保活与跨窗格移动（后续 change）。

## Decisions

### D1 原生子 webview（`unstable` 多 webview）而非 iframe

`window.add_child(WebviewBuilder::new(tab_id, WebviewUrl::External(url)), pos, size)` 把 WKWebView 作为主窗口子视图嵌入页签占位区。理由：iframe 被绝大多数站点拒绝嵌套，不满足「浏览器」预期。代价：Cargo 加 `unstable`，capabilities 补 `core:webview` 权限；锁定 2.11.3（unstable API 后续可能变动）。

### D2 Tab 模型加 `FileKind "browser"`，URL 存 `path`

最小 diff：复用 `Tab.path` 存 URL、`content` 恒空，新增可选 `browserState?`。所有 save/flush/media/editor/contentSync 分支显式跳过 browser，避免写盘与内容同步污染。`iconOfType` 对 browser 返回既有 `globe`。

### D3 bounds 同步机制

BrowserView 占位 div 的 `ResizeObserver` + `window.resize` + store 订阅（activeTabId/focusedPaneId/fullscreen/split ratio），rAF 节流；`getBoundingClientRect()` 取相对主窗口的逻辑像素直传 `browser_set_bounds`（Tauri 内部按 scale_factor 换算，不乘 DPR、不用 screen 坐标）。切走页签用零尺寸/隐藏而非 close（保历史）；关闭页签才 close。

### D4 事件回传

Rust `on_page_load`/`on_navigation` → `app.emit("browser://state", {tabId,url,title,loading,canGoBack,canGoForward})` → 前端监听更新 `browserState`，驱动地址栏与按钮态。canGoBack/Forward 若无法从事件直接取得，先置 false（MVP 接受），后续用 `eval` 补。

### D5 入口与图标

QuickOpen commands 增 `cmd:browser`（label「新建浏览器页签」，hint「⌘T」）；App.tsx 加 `handleQuickOpenBrowser` 与 ⌘T 分支。工具栏图标全部复用 `src/ui/icons.ts` 既有键（globe/chevronLeft/chevronRight/refresh/externalLink/home/lock/search），不新增图标。

### D6 URL 白名单

`browser_open`/`browser_navigate` 只接受 `http:`/`https:`（用 `url::Url` 解析校验），拒绝 file/javascript/data 等；无效 URL 返回 `AppError`。

## 数据面

命中信号：新增「菜单项/命令」与「快捷键」（⌘T）。图标复用既有键不新增（无图标落点）。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2,design-system:§7 | openspec/specs/browser-tab/spec.md BR-1..BR-6 | 图标复用既有键、控件密度取 token；行为断言逐条覆盖 |
| 存储 | src/types/index.ts / src/stores/index.ts | Tab.browserState / newBrowserTab | URL 存 path，browser 页签不落盘 |
| 校验 | src-tauri/src/commands/browser_cmd.rs | validate_url | 仅 http(s)，拒绝 file/javascript/data |
| 桥接 | src-tauri/src/lib.rs + capabilities/default.json | generate_handler! + core:webview 权限 | 命令注册且权限放行，编译通过 |
| 消费 | src/components/Content/BrowserView.tsx + QuickOpen + App.tsx | BrowserView / cmd:browser / ⌘T | 新建、导航、bounds、关闭可见可用 |
| 回滚 | git（worktree 分支 feat/browser-tab） | revert commit | 移除文件与注册即可回退，无用户数据迁移 |

票面第 8 字段（数据面）：T1=`规格,校验,桥接`；T2=`存储,消费,回滚`。

## Risks / Trade-offs

- 原生 webview 浮在 DOM 上、不受圆角/overflow 裁剪 → 切走页签必须可靠隐藏（零尺寸），否则残影；缓解：bounds 同步覆盖所有可见性变化，真机逐项验证。
- WKWebView 焦点独立于 CodeMirror、滚动锚定与输入法差异 → 本地 headless 不可复现；缓解：`npm run tauri dev` 真机清单验收，headless 仅测 IPC 桩与纯函数。
- `unstable` API 在 Tauri 升级可能变动 → 锁定 2.11.3，升级前单独评估。
- ⌘T 可能被 WKWebView/系统占用 → 真机确认；被占用则保留 QuickOpen 入口、换组合键（后续小调整）。

## Open Questions

- canGoBack/Forward 事件是否可取：MVP 先置 false；真机验证后再决定是否加 `eval` 补。
- 任意网址的安全边界：本轮仅协议白名单，不限制域名（内网可达）；如需域名策略另起 change。
