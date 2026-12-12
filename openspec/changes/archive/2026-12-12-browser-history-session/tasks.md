# browser-history-session 任务清单

## 1. 票 1 · BR-7 导航栈态与后退/前进按钮

- [x] 1.1 `browser_cmd.rs`：注册表重构 `HashMap<String, BrowserTabState { webview, nav: BrowserNavState }>`；`BrowserNavState { back, cur, forward }` 纯函数推演（push/pop 截断/去重/刷新语义）+ Rust 单测
- [x] 1.2 `on_page_load(Finished)` 记最终 URL 入栈；`browser://state` payload 增加 `can_go_back`/`can_go_forward`
- [x] 1.3 `browser_back/forward` 改栈重放 `navigate()`；删除 eval 实现
- [x] 1.4 前端：`StatePayload` 接收新字段 → `updateBrowserState` 回灌 `TabBrowserState`；`BrowserView` 后退/前进按钮 disabled 态；`browserHost.browserHistory` 改走 `browser_navigate` 语义（重放由 Rust 完成，前端仅发意图）
- [x] 1.5 测试：vitest 按钮态回灌用例；e2e tauri mock 桩扩展（栈态事件断言）

## 2. 票 2 · BR-8 全局历史（⌘Y + 持久化）

- [x] 2.1 Rust：`BrowserHistory { url, title, visited_at }` 存储 + Finished 追加（连续去重/上限 500）+ `atomic_write` 持久化 `user/browser-history.json` + 启动加载
- [x] 2.2 命令：`browser_history_list/remove/clear` + 注册；`browser_clear_site_data` 连带清历史
- [x] 2.3 键位：`keybindings.default.json` 新增 `global-browser-history`（⌘Y）；`shortcuts.ts`/`appDispatch.ts`/快捷键数量断言 64→65；`DEFAULTS_LAYER_VERSION` v6
- [x] 2.4 前端：`BrowserHistoryDialog` 组件（搜索/点击新建页签跳转/删单条/清空）+ QuickOpen 命令入口
- [x] 2.5 测试：历史去重与上限单测；对话框组件测试；cw-data-surface.sh 三次机检通过

## 3. 票 3 · BR-9 地址栏历史建议

- [x] 3.1 建议数据层：输入匹配历史（URL+标题子串、最多 8 条、去重排序）纯函数 + 单测
- [x] 3.2 `BrowserView` 建议下拉 UI：行 0「Enter 将执行的动作」、↑↓ 键盘导航、Enter/点击导航、无匹配不渲染；焦点/滚动边界真机项标注
- [x] 3.3 测试：e2e tauri 输入建议断言

## 4. 票 4 · BR-10 会话恢复

- [x] 4.1 `paneTree.ts serializeLayout`：browser 页签补 `browserState.url` 可选字段（旧文件回落 path）
- [x] 4.2 `useConfig.ts restorePaneLayout`：http(s) path 分支 → `newBrowserTab(url)`；恢复失败保留骨架错误态不移除
- [x] 4.3 测试：恢复链单测（http(s) 分支 / 相对路径不受影响 / 骨架保留）；e2e 恢复场景

## 5. 票 5 · BR-11 外部 scheme 路由

- [x] 5.1 Rust：`browser_open` 挂 `on_navigation`（非 http/https 且非危险 scheme → 主框架判定 → Cancel + emit `browser://external`）；file/javascript/data 一律静默 Cancel
- [x] 5.2 前端：`browser://external` 监听 → 确认提示 → `browser_open_external`；iframe 噪声防重（同 URL 限频）
- [x] 5.3 测试：Rust scheme 判定单测；e2e mock 事件断言

## 6. 收口

- [x] 6.1 `bash scripts/verify.sh` 全绿（tsc/eslint/vitest/CSS manifest/cargo/两套 Playwright）（verify 全绿（#2486 存量 4 条除外，与 issue 登记逐条吻合））
- [x] 6.2 真机验收（硬要求）：后退/前进按钮态 ✓、SPA 后退体验 ✓、redirect 场景 ✓（msn/quiet.md）、⌘Y ✓（原生小窗）、重启恢复 ✓（URL+标题）、mailto 确认 ✓、clear-data 连带历史 ✓（用户逐项确认，2026-12-12）
- [x] 6.3 `/opsx-archive` 归档 + 更新 `docs/delivery/requirements-status.md`（BR-7~BR-11）+ `cw-tickets-check.sh --live` + 浏览器 spec Purpose 段补写（归档 + 台账 BR-7~BR-11 + Purpose 补写）
