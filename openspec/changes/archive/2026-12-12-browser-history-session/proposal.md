# browser-history-session — 浏览器迁移第二批

## Why

浏览器 MVP（browser-in-tab，2026-12-11 归档）落地了页签内真实浏览器的最小闭环，但按 orca 竞品盘点，三块低依赖高价值能力仍缺失：① 后退/前进按钮永远可点（栈态缺失，`TabBrowserState.canGoBack/canGoForward` 是预埋死字段）；② 浏览器页签跨重启丢失（恢复链把 URL 当文件路径读盘失败后移除）；③ mailto: 等外部 scheme 点击直接报错。本批补齐这三块并顺带建立全局访问历史（⌘Y），为地址栏建议提供数据源。

## What Changes

- **导航栈态与后退/前进按钮**：Rust 侧 per-tab 自建 URL 栈（记录点 = `on_page_load(Finished)` 主框架最终 URL），后退/前进改为栈重放 `navigate()`；栈态（`can_go_back`/`can_go_forward`）并入 `browser://state` 事件，前端按钮据此启停。**已知限制**：SPA 页内状态后退丢失（design.md 记录备选升级路径）。
- **全局访问历史（⌘Y）**：Rust 追加 `{url, title, visited_at}`（去重连续、上限 500）持久化到 `user/browser-history.json`；前端 ⌘Y 对话框支持搜索/跳转/删单条；`biaoyue:clear-data` 连带清历史。
- **地址栏历史建议**：输入时匹配历史（URL+标题）最多 8 条，行 0 显示 Enter 将执行的动作。
- **会话恢复**：浏览器页签重启还原「最后 URL」（恢复链识别 http(s) → `newBrowserTab(url)`）；不恢复导航栈（orca 同款）。
- **外部 scheme 交给系统浏览器**：主框架导航到非 http(s) scheme（mailto:/tel: 等）时弹确认后经现有 `browser_open_external` 打开；`file:` 一律拒绝不放行。
- **BREAKING**：无。`keybindings.default.json` 新增条目 → `DEFAULTS_LAYER_VERSION` bump v6（既有快照机制兜底）。

## Capabilities

### New Capabilities

（无——全部能力归属既有 `browser-tab` capability 的扩展）

### Modified Capabilities

- `browser-tab`：新增 5 条 requirement——BR-7 导航栈态与后退/前进按钮态、BR-8 全局访问历史（⌘Y + 持久化）、BR-9 地址栏历史建议、BR-10 浏览器页签会话恢复、BR-11 外部 scheme 路由。

## Impact

- **Rust**：`src-tauri/src/commands/browser_cmd.rs`（注册表重构为 `BrowserTabState { webview, nav }`；新命令 `browser_history_list/remove/clear`；事件 payload 扩字段）、`src-tauri/src/surfaces.rs`（DEFAULTS_LAYER_VERSION v6）、`src-tauri/src/resources/keybindings.default.json`（+1 条）。
- **前端**：`src/components/Content/BrowserView.tsx`（按钮态、建议下拉）、新 `BrowserHistoryDialog` 组件、`src/lib/browserHost.ts`（新桥）、`src/lib/shortcuts.ts` + `src/lib/keybindings/appDispatch.ts`（+1 条）、`src/lib/paneTree.ts` 与 `src/hooks/useConfig.ts`（恢复链）、`src/types/index.ts`。
- **测试**：`src/__tests__/`（栈推演/历史去重/恢复链/快捷键数量 64→65）、`e2e/mocks/tauri-mock.js`（新命令桩）。
- **数据面**：命中 keybindings 面（⌘Y）与 commands 面（历史命令）；design.md 含「## 数据面」六栏表，G0/G0-POST/G1 跑 `cw-data-surface.sh`。
