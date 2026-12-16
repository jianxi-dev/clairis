# browser-batch4-page-interaction — 浏览器迁移批次四：页内交互

## Why

批三归档后，浏览器页签缺页内交互能力：无页内查找（长文只能肉眼找）；无右键菜单（无法「新页签打开」「复制链接地址」等浏览器基本动作）。两者共享「JS 注入桥」基建（guest→宿主单向消息通道）——该基建也是批五 link routing 策略与地址栏增强的解锁点，先行立项可让后续批次直接消费。来源：探索稿批四（`docs/design/explorations/browser-next-batches/browser-next-batches.md`），输入对账已确认（spec issue #2498，全按默认）。

## What Changes

- **JS 注入桥（基建，D1）**：initialization_script 注入桥脚本 + Rust 侧 `on_navigation` 拦截自定义 scheme `biaoyue-bridge://`（tauri 2.11.3 无 `on_ipc`/`with_ipc_handler` 透传，2026-12-13 源码核实）→ 解码负载 → emit tauri 事件转发主 webview。`no-ui-impact` 纯基建。
- **find in page（BR-14）**：browser 页签内 ⌘F 打开查找条（与编辑器 ⌘F 搜索浮窗按 fileKind 分流，不新增键位注册）→ 注入桥下发关键词 → guest 侧 JS 高亮（mark.js 式，大文档限制渲染量）→ 计数与逐个跳转（Enter/Shift+Enter/Esc）回传展示。
- **右键菜单（BR-15）**：注入桥在 guest 侧采 `contextmenu` 事件元数据（linkUrl/imgSrc/选区文本）→ preventDefault → 主 webview 自绘菜单（复用现有菜单组件体系）→ 动作回传 guest 执行（eval 通道）。固定动作集：新页签打开、复制链接地址、复制图片地址、复制选区、后退/前进/刷新。
- **不做（本批）**：批五（link routing 策略②+config 开关、地址栏三项）、批六（favicon、清站点数据入口）——后续 change 承接；原生 WKFindInteraction spike（JS 方案直接走，受阻再议）；菜单「检查元素」（dev 可后置）。

## Capabilities

### New Capabilities

（无——归属既有 browser-tab capability 扩展）

### Modified Capabilities

- `browser-tab`：新增 2 条 requirement——BR-14 页内查找、BR-15 右键菜单。

## Impact

- **Rust**：`commands/browser_cmd.rs`（注入桥脚本 + `on_navigation` 拦截 `biaoyue-bridge://` + 事件转发；eval 回传动作复用现有通道）。
- **前端**：`BrowserView.tsx`（查找条 UI + 桥事件监听 + 右键菜单渲染）、`src/lib/keybindings/`（⌘F 按 fileKind 分流）、菜单组件复用现有体系。
- **数据面**：预计命中「快捷键/菜单项」识别信号，design.md 出六栏表（分流不新增键位注册、菜单项为固定动作集无配置落点，以脚本判定为准）。
- **测试**：Rust 桥解码纯函数单测；vitest 分流与菜单状态机；e2e mock 桩（桥消息、菜单动作）；真机验收（preventDefault 后输入法影响、大页高亮性能）。
