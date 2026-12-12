---
title: "浏览器迁移后续批次研究方案（未实现功能）"
type: design
status: draft
last_updated: 2026-12-12
source_of_truth: historical
---

# 浏览器迁移后续批次研究方案（未实现功能）

> 状态：**未定案探索**（design/explorations 定位：非实现依据；各批次启动前须走 OpenSpec 闭环）
> 依据：orca 竞品源码盘点（`~/ToHighs/AI-doc/竞品分析学习/orca-main`）+ 本仓 MVP（browser-in-tab，2026-12-11 归档）与第二批（browser-history-session，BR-7~BR-11）现状
> 更新：2026-12-12

## 一、总览与批次建议

| 批次 | 内容 | 主题 | 依赖 |
|---|---|---|---|
| 三（建议下一个） | 页签休眠降级版 + 触控板滑动手势 + 下载处理 | 资源与体验 | 无硬依赖 |
| 四 | find in page + 右键菜单 | 页内交互 | 共享「JS 注入桥」基建 |
| 五 | link routing 多路决策 + 地址栏行内补全/切页签提示 | 导航增强 | 依赖 JS 注入桥 |
| 六 | favicon 全链路（页签/历史/地址栏）+ 发布版清数据入口 | 打磨 | 历史已就位 |
| 不做 | 证书错误「继续访问」（WKWebView 无 bypass）、读模式（orca 也没有） | — | — |

「JS 注入桥」是批次四/五的共同基建：给子 webview 注入初始化脚本，建立 guest→宿主的单向消息通道（`window.webkit.messageHandlers` 或 `postMessage` + tauri IPC），用于读取选区/链接/图片元数据与页内查找。**它是多项功能的解锁点，值得先行立独立小票。**

## 二、逐项研究

### 1. 页签休眠降级版（Memory Saver 简化）

- **orca 做法**：Chromium 进程级 discard + 系统内存压力采样 + 电源监听（`browser-page-idle-discard.ts`），完整版强依赖 Electron，**不迁移**。
- **Tauri/WKWebView 可行性**：WKWebView 无 per-tab discard，但 ① 不可见 webview 引擎自带 JS timer 节流；② `browser_hide` 已有；③ webview 可销毁重建（历史栈第二批已自建，销毁不丢栈态——但引擎内滚动位置/表单状态丢失）。
- **推荐路线**：两级休眠——① 隐藏超 N 分钟：注入 JS 暂停视频/动画（`document.querySelectorAll('video').forEach(v=>v.pause())` 等）；② 隐藏超 M 小时：销毁 webview，页签只留 URL/标题/自建栈，回切时 `ensureBrowser` 重建 + 栈重放到当前页（第二批的重放机制正好支撑）。阈值进 config（**命中数据面信号**，需六栏表）。
- **工作量级**：中。**风险**：重建后登录态/滚动丢失，需真机确认可接受性。

### 2. 触控板双指滑动前进/后退

- **现状**：wry 有 `with_back_forward_navigation_gestures`（`setAllowsBackForwardNavigationGestures`），**tauri 2.11.3 未透传**。
- **路线**：升级 tauri/wry 后确认是否透传；否则给 wry 提 PR（一行透传，上游友好）；再不行 fork 补丁（维护成本，最后手段）。
- **工作量级**：小（取决于上游）。**注**：手势走引擎栈，与自建栈重放并存会漂移——启用手势时栈推演需改听 `on_page_load` 已有记录点自动归一（第二批机制天然兼容：Finished 记录 + 同 URL 去重）。

### 3. 下载处理

- **新发现（2026-12-12 核实）**：tauri 2.11.3 已暴露 `WebviewBuilder#on_download`（`DownloadEvent { url, destination }`，destination 可改写）——此前评估「wry 支持有限」已过时，**可行性上调为可做**。
- **推荐路线**：`on_download` → 弹保存对话框（复用 tauri-plugin-dialog）→ 改写 destination → 完成后 notifyApp 提示。进度条第二批不做（DownloadEvent 无进度粒度，后续研究 wry download delegate）。
- **工作量级**：中。

### 4. find in page（页内查找）

- **orca 做法**：`webview.findInPage()`（Electron 内建）。
- **WKWebView**：macOS 13.4+ 有 `WKFindInteraction`（`findInteraction.findString`），wry 未封装；另一路 JS 注入自实现（mark.js 式高亮 + 计数）。
- **推荐路线**：**依赖 JS 注入桥**，走 JS 自实现（可控高亮样式、匹配计数、逐个跳转）；原生 findInteraction 列为 spike 备选（若 objc2-web-kit 手摸成本可控）。
- **工作量级**：中～难（高亮性能在大文档要虚拟化）。

### 5. 右键菜单

- **orca 做法**：`context-menu` 事件 + IPC 转发 + 自绘菜单（编辑命令、新页签打开链接、保存/复制图片、检查元素）。
- **WKWebView**：无原生 per-element 菜单元数据 API；JS 注入桥可拿 linkUrl/imgSrc/选区（`contextmenu` 事件 + `window.getSelection()`）。
- **推荐路线**：注入桥采元数据 → `contextmenu` preventDefault → 主 webview 自绘菜单（复用现有菜单组件体系）→ 动作回传 guest 执行（JS eval）。编辑命令（复制/粘贴）可直接走现有 `browser_reload` 同款 eval 通道。
- **工作量级**：中～难。**风险**：preventDefault 后原生菜单能力（拼写/输入法）丢失，需真机权衡。

### 6. link routing 多路决策

- **orca 做法**：`setWindowOpenHandler` 按 disposition/postBody/frameName 四路分流（新页签前台/后台、OAuth 原生弹窗、系统浏览器）。
- **Tauri 现状**：MVP 已收敛「`on_new_window` 一律当前页签导航」；WKWebView `createWebViewWith` 未暴露，**无法真开第二个 guest 窗口**。
- **推荐路线（降级版）**：注入桥拦截 `<a target=_blank>` 与 `window.open`（MVP 的 on_new_window 已通一条路），路由策略两选一可配：① 当前页签导航（现状）；② 新建浏览器页签打开（`newBrowserTab(url)` 现成）。OAuth 弹窗场景归入②自然解决。策略开关进 config（数据面信号）。
- **工作量级**：中。**取舍**：②更贴近 orca 体验，推荐为默认。

### 7. 地址栏增强第二批

- **行内补全**：输入时对 host/path 补全（`getBrowserAddressBarInlineCompletion` 思路），纯前端，建议数据源复用全局历史；Tab 键接受补全。**易**。
- **切换到已开页签提示**：输入命中已开 browser 页签 URL 时提示切页签。**易**。
- **地址显示策略**：不聚焦时隐藏 `https://` 前缀、公网 http 保留 scheme 示警（orca 的 `browser-address-display` 策略）。**易**。
- 三项合一票即可，无硬依赖。

### 8. favicon 全链路

- **路线**：`https://<host>/favicon.ico` 拉取落盘缓存（config 目录 cache 子目录）→ 页签/历史对话框/地址栏建议三处消费；失败回落 globe 图标。跨域 fetch 在子 webview 侧做（注入桥）或 Rust 侧 reqwest 直取（更稳，推荐 Rust）。
- **工作量级**：中（缓存失效策略 + 大小写域名归一）。

### 9. 发布版「清站点数据」入口

- dev 魔法词 `biaoyue:clear-data` 已存在；发布版需正式入口（QuickOpen 命令或设置页按钮）+ 二次确认。
- **流程**：走 OpenSpec 闭环（QuickOpen 命令 → commands 面 + 数据面六栏表），小票。

### 10. 多 pane 焦点降级（可选研究）

- 现状：多 pane 并存保活，无降级。非焦点 pane 的 webview 可注入暂停媒体/动画（复用休眠第①级机制）。价值存疑（pane 少、场景少），列观察项，不排期。

## 三、需要先行 spike 的技术点

| Spike | 问题 | 判据 |
|---|---|---|
| S1 原生历史栈 | tauri/wry 上游是否接受透传 `goBack/canGoBack/backForwardList`（objc2-web-kit 已有绑定）；拒绝则评估 fork 维护成本 | 若可行，自建栈重放可升级为「引擎栈 + 栈态原生读」，SPA 状态丢失问题根治 |
| S2 find 原生路 | objc2-web-kit 的 `WKFindInteraction` 手摸成本 vs JS 注入方案 | 2h 内 PoC 不通即走 JS |
| S3 on_download 行为 | `DownloadEvent.destination` 改写后 wry 是否真正落盘、失败回调语义 | 写 20 行 PoC 挂 browser 页签试 |
| S4 休眠重建体验 | 销毁重建后 cookie/登录态保持（data store 持久）但滚动/表单丢失的接受度 | 真机在 bilibili/知乎试 |

### Spike 结论（2026-12-12 更新）

- **S1 手势透传**：tauri 2.11.3 的 Rust builder 与 JS API 均无 `back_forward_navigation_gestures` 透传（wry 独有，仅 macOS）。路线 = 给 tauri 提 PR 透传（一行级，上游友好）；fork 为最后手段。
- **S3 下载语义**（源码核实，PoC 免了）：`DownloadEvent::Requested { url, destination: &mut PathBuf }` 可改写落盘路径（须绝对路径），返回 false 取消；`Finished { url, path, success }` **macOS 上 path 恒为 None**（API 限制），只有 success 布尔。设计对策：Requested 改写路径时缓存路径，Finished(success) 用缓存路径提示用户。
- **意外发现**：tauri ≥2.3.0 提供 `backgroundThrottling`（后台节流策略，macOS 14+ / iOS 17+）——页签休眠第①级可部分借力（隐藏 webview 的 timer 节流可显式配置）。升级 tauri 时一并评估。

## 四、流程与纪律提醒

- 每批次启动走 `/opsx-propose`（proposal + design + tasks，中文）；触及配置字段/快捷键/命令的批次 design.md 必写「## 数据面」六栏表，G0/G0-POST/G1 跑 `cw-data-surface.sh`。
- WKWebView 行为结论（手势、find、休眠节流、下载落盘）一律真机取证，headless 绿灯不作验收（AGENTS.md 硬约定）。
- 键位新增（如 ⌘F 页内查找与现有 ⌘F 搜索浮窗冲突——搜索浮窗是编辑器 ⌘F，browser 页签场景可复用同一键位按 fileKind 分流）需查键位注册表冲突并 bump `DEFAULTS_LAYER_VERSION`。

## 五、优先级一句话

**下一批建议：S3 下载 PoC + 页签休眠降级版 + 手势透传确认**（三件事都小、独立、无基建依赖）；JS 注入桥立基建票后，页内查找/右键菜单/link routing 降级版成批次四。
