# browser-batch7-startpage — 浏览器批七：初始页与浏览器设置

## Why

浏览器页签打开即加载 bing（DEFAULT_BROWSER_URL 硬编码）：慢、把搜索引擎当默认主页；且浏览器无任何设置入口。维护者晨间交互需求（spec issue #2563，对账已确认按默认）。

## What Changes

- **BR-21 初始页**：新建浏览器页签不自动加载地址——`newBrowserTab()` 无 url 且未配置 `browserHome` 时，页签显示应用内初始页（React DOM，无子 webview）：搜索框（Enter 走默认搜索）、常用站点（全局历史去重 top 8）、设置入口；配置了 `browserHome` 则新建页签直接加载。首次导航/点站点时才创建子 webview。
- **BR-22 浏览器设置**：工具栏齿轮 + QuickOpen「浏览器设置」命令 → 模态设置面板（抑制子 webview）：默认主页设置（空 = 初始页 / URL），存 config `browserHome`。
- **不做（本批）**：初始页自定义/编辑、搜索引擎切换、其他浏览器设置项。

## Capabilities

### New Capabilities

（无——归属既有 browser-tab capability 扩展）

### Modified Capabilities

- `browser-tab`：新增 2 条 requirement——BR-21 初始页、BR-22 浏览器设置。

## Impact

- **Rust**：`config.rs`（browserHome 字段 + 校验：空或合法 URL）。
- **前端**：`stores/index.ts`（newBrowserTab 默认不载地址、path 空语义）、`components/BrowserStartPage.tsx`（初始页）、`components/BrowserSettingsPanel.tsx`（设置面板）、`BrowserView.tsx`（空 path 渲染初始页/齿轮按钮/面板接线）、`browserHost.ts`（historyTopSites 纯函数）、`lib/commands/builtins.ts` 或 QuickOpen（浏览器设置命令）。
- **数据面**：命中 config 字段（browserHome）+ 命令面（浏览器设置命令）→ 六栏表。
- **测试**：Rust 校验单测；vitest historyTopSites/设置状态机；e2e 初始页渲染/搜索直达/常用站点/设置面板写入/主页直达。
