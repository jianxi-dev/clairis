# browser-batch7-startpage — Tasks

> 垂直切片：2 张功能票（1.1/2.1）+ 收口段（不拆票）。票 2.1 的设置写回依赖
> 1.1 的 config 字段接线（弱依赖：字段先落），Blocked by 1.1。

## 1. 票 1.1 · BR-21 初始页 + browserHome 字段（blocked by 无）

- [x] 1.1 初始页：config browserHome + newBrowserTab 空路径语义 + BrowserStartPage
  - Rust：config.rs browserHome 字段（空/合法 http(s) 校验，非法拒绝）+ 单测
  - 前端：types 镜像；stores newBrowserTab 无 url 时读 browserHome——有值加载之，无值建 path="" 页签（不调 browser_open、标题「新标签页」）；BrowserView 空 path 渲染 BrowserStartPage（搜索框/常用站点/设置入口占位）；browserHost historyTopSites 纯函数 + 单测
  - 测试：e2e（初始页渲染且无 browser_open 调用/搜索直达/常用站点直达/browserHome 直达）
  - 真机验收项：初始页真实表现（并入批收口）
  - 接线归属：config 读取（useConfig 镜像）与 newBrowserTab 语义在本票接线；设置入口按钮本票只放占位（面板票 2.1）

## 2. 票 2.1 · BR-22 浏览器设置面板（blocked by 1.1）

- [x] 2.1 设置入口 + 模态面板 + browserHome 写回
  - 前端：BrowserView 工具栏齿轮按钮 + BrowserSettingsPanel 模态（createPortal + suppressBrowserWebviews/restore）；QuickOpen 命令 cmd:browser-settings；保存校验（空/合法 URL，非法行内提示不写 config）；写回走 useConfig 保存体系即时生效
  - 测试：vitest 校验状态机 + e2e（双入口打开/写回生效/清空回初始页/非法拒绝）
  - 真机验收项：面板与子 webview 抑制表现（并入批收口）
  - 接线归属：QuickOpen 命令经 props 回调接线（同 onOpenBrowser 模式）；写回复用 useConfig 既有保存函数，无新 Rust 命令

## 3. 收口（不拆票）

- [x] 3.1 分票门禁全绿（cargo/vitest/tsc/eslint/e2e）+ 整仓 verify 存量归属沿用豁免记录
- 3.2 真机验收：初始页/设置面板/主页直达（用户回贴）
- 3.3 `/opsx-archive` 归档 + requirements-status.md BR-21/22 回填
