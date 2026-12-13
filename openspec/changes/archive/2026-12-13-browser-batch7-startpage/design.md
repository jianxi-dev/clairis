# browser-batch7-startpage — Design

> 输入：spec issue #2563（对账已确认按默认）· 维护者晨间交互需求 2026-12-13

## D1 初始页（BR-21）

- **语义**：`newBrowserTab()` 无 url 且 config 未设 `browserHome` → 创建 `path: ""` 的页签，**不调 browser_open**（无子 webview）；BrowserView 检测 `tab.path === ""` 渲染 `<BrowserStartPage>` 替代 webview 占位。地址栏显示空；标题「新标签页」。
- **首次导航**：初始页搜索提交/点站点 → `navigateBrowser(tabId, url)` → ensure 链路创建 webview（既有命令内部会 browser_open）。session 恢复的空 path 页签同样进初始页。
- **常用站点**：纯函数 `historyTopSites(history)`——按 url 去重（取最近 visitedAt）取前 8。数据复用地址栏已拉的 BR-8 列表。
- **搜索**：`searchUrl(query)` 既有函数（默认 bing）。
- **`browserHome` 直达**：newBrowserTab 无 url 时读 config（useConfig 桥接已有 browserHome 镜像），有值 → 照旧加载。

## D2 浏览器设置（BR-22）

- **入口**：① 工具栏右侧齿轮按钮（testid browser-settings-btn）② QuickOpen 命令 `cmd:browser-settings`（经 props 回调接线，同既有 onOpenBrowser 模式）。
- **面板**：`BrowserSettingsPanel` 模态（createPortal 到 body）+ `suppressBrowserWebviews()`（显性模态，页面暂隐可接受——BR-15 教训注记：此为用户主动打开的模态，非被动遮挡）。
- **首版设置项**：默认主页输入框（当前值 = config.browserHome ?? ""）+ 保存/取消。校验：空 或 parseAddress 判定为合法 http(s) URL；非法 → 行内提示不写 config。
- **写入**：invoke 既有 config 保存通道（useConfig 的 scheduleSave 体系——面板经 callback 由 BrowserView 持有 setConfig？直接 `useStore.getState().updateConfig({ browserHome })`——查 useConfig 的写路径，沿用 settings 场景的保存函数）。

## 数据面

信号命中：新配置字段（browserHome）+ 命令面（浏览器设置命令）。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D2 | BR-21/BR-22（specs/browser-tab/spec.md） | 初始页/设置双 requirement |
| 存储 | src-tauri/src/config.rs；settings.json | `browserHome` | 可选字段，缺省 None = 初始页 |
| 校验 | src-tauri/src/config.rs | validate_config | 空 或 合法 http(s) URL；非法拒绝 |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 镜像到 TS config 类型 |
| 消费 | stores/index.ts（newBrowserTab）；BrowserView（设置面板写回） | browserHome 读取 + 写回 | 缺省回落初始页；写后即时生效 |
| 回滚 | snapshots/ | restore_config_snapshot | 写前快照，沿用既有机制 |

## 测试与真机纪律

- Rust：browserHome 校验（空/合法/非法/非 http 协议拒绝）单测。
- vitest：historyTopSites 去重排序；设置面板保存状态机（mock invoke）。
- e2e（mock 桩）：新页签初始页渲染（无 browser_open 调用）/搜索直达 navigate/常用站点点击/设置面板打开写入 browserHome/主页直达/非法 URL 拒绝。
- 真机：初始页在真实 webview 环境的表现（并入批收口）。
