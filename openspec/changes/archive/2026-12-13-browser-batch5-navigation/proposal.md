# browser-batch5-navigation — 浏览器迁移批次五：导航增强

## Why

批四后浏览器导航仍是 MVP 收敛行为：新窗口请求一律当前页签导航（多任务丢上下文，OAuth 类弹窗把当前页顶走）；地址栏无行内补全、命中已开页签无切换提示、恒显示完整 URL。来源：探索稿批五，输入对账已确认（spec issue #2502，承接批四 #2498「全按默认」）。

## What Changes

- **link routing 多路决策（BR-16）**：路由策略进 config（`browserLinkRouting.policy`，① current-tab ② **new-tab 默认**）。双通道改造：guest 注入脚本拦截 target=_blank/window.open 经注入桥按策略路由；Rust `on_new_window` 原生 popup 分流同策略。
- **地址栏输入建议（BR-17 前半）**：行内补全——输入时按全局历史（BR-8）实时显示幽灵文字补全，Tab 接受；已开页签提示——输入命中已开 browser 页签 URL 时建议区首行出现「切换到已开页签」，选中即切。
- **地址显示策略（BR-17 后半）**：非聚焦隐藏 `https://` 前缀；公网 http 保留 scheme 并警示显示。
- **不做（本批）**：批六（favicon、清数据入口）；OAuth 原生弹窗（WKWebView 无法真开第二个 guest 窗口）；修饰键细分路由。

## Capabilities

### New Capabilities

（无——归属既有 browser-tab capability 扩展）

### Modified Capabilities

- `browser-tab`：新增 2 条 requirement——BR-16 链接路由策略、BR-17 地址栏输入建议与地址显示。

## Impact

- **Rust**：`config.rs`（browserLinkRouting 字段 + validate_config）、`commands/browser_cmd.rs`（LINK_ROUTING_JS 策略化 + on_new_window 分流 + 注入桥 'linkroute' 消息消费）。
- **前端**：`BrowserView.tsx`（补全幽灵文字/切页签提示/地址显示）、`browserHost.ts`（补全与提示纯函数）。
- **数据面**：命中 config 字段（路由策略）→ 六栏表完整落点；无新快捷键/命令。
- **测试**：Rust 校验/分流单测；vitest 纯函数；e2e 策略两态 + 补全 + 显示形态；真机（OAuth、真实 _blank 链接）。
