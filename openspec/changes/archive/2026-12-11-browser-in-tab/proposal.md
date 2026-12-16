## Why

竞品 orca 把真实 Chromium 浏览器嵌在页签/窗格里，具备地址栏、前进/后退/刷新与新标签。标月当前页签只承载文档类内容（`FileKind` 无 browser），无法在页签内浏览网页。用户要求迁移该能力：让标月页签也能打开真实浏览器。

## What Changes

- 新增 `browser` 页签类型：在页签中打开真实网页（Tauri 原生子 webview，WKWebView），可导航任意 http(s) 网址。
- 新增浏览器工具栏：地址栏（输入网址/搜索词回车导航）、后退、前进、刷新、在主系统浏览器打开。
- 新建入口：QuickOpen 命令「新建浏览器页签」与 ⌘T 快捷键。
- 子 webview 随页签激活/隐藏、分屏、窗口 resize、全屏同步 bounds；关闭页签销毁 webview。
- URL 白名单：仅允许 http/https，拒绝 file/javascript 等协议。
- 本轮为 MVP：单窗格内浏览器；历史/会话恢复、devtools、profile、下载 UI、多窗格保活不在范围。

## Capabilities

### New Capabilities

- `browser-tab`: 页签内真实浏览器——新建浏览器页签、地址栏导航、前进/后退/刷新、子 webview 与页签 bounds 同步、关闭销毁、URL 白名单。

### Modified Capabilities

（无）

## Impact

- 依赖：tauri 启用 `unstable` feature（使用多 webview `add_child`/`set_bounds`），锁定当前 2.11.3。
- 代码：`src-tauri/Cargo.toml`、`src-tauri/capabilities/default.json`、`src-tauri/src/commands/browser_cmd.rs`（新）、`src-tauri/src/lib.rs`；前端 `src/types/index.ts`、`src/stores/index.ts`、`src/components/Content/BrowserView.tsx`（新）、`src/components/Content/ContentArea.tsx`、`src/components/TabBar.tsx`、`src/components/QuickOpen.tsx`、`src/App.tsx`。
- 数据面：新增入口命令（菜单/快捷键）与工具栏图标复用既有键（globe/chevronLeft/chevronRight/refresh），design.md 写六栏表并跑机检。
- 验收：本机 tsc/eslint/vitest/cargo check/verify.sh；WKWebView 定位、焦点、滚动锚定等须 `npm run tauri dev` 真机确认。
