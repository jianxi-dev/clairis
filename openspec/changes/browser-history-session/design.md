# browser-history-session 设计

## Context

MVP（browser-in-tab）后的第二批浏览器能力迁移。两个已核实的技术事实约束设计：

1. **wry 0.55.1 的 decide-policy 回调不区分主框架/子框架**（`wkwebview/navigation.rs:50-83` 只取 URL，不读 `targetFrame`），`on_navigation` 会被 iframe 请求污染；主框架导航的可靠信号是 `on_page_load`（WKWebView didCommit/didFinish 仅主框架回调）。
2. **wry/tauri 无原生 goBack/canGoBack API**（`browser_cmd.rs` 现状后退走 `eval("history.back()")`）；`TabBrowserState.canGoBack/canGoForward` 为预埋死字段。

orca 参照实现：导航栈态由 Chromium 引擎持有（orca 只读布尔广播）；全局历史为跨页签数组（去重、上限 500）；会话恢复 schema 只存 URL/标题/布尔，不存栈；地址栏建议纯本地历史匹配、行 0 为「Enter 将执行的动作」。

## Goals / Non-Goals

**Goals:**
- 后退/前进按钮获得真实启停态（消费预埋 `canGoBack/canGoForward`）
- 跨页签全局访问历史：⌘Y 对话框 + 持久化 + 地址栏建议数据源
- 浏览器页签跨重启恢复最后 URL
- mailto: 等外部 scheme 确认后交系统

**Non-Goals:**
- link routing 多路决策（新页签后台开 / OAuth 弹窗 / disposition）
- find in page、下载处理、证书错误「继续访问」、完整 Memory Saver（进程级 discard）
- 地址栏行内补全、「切换到已开页签」提示、页签休眠
- 恢复导航栈（引擎栈不可序列化）

## Decisions

### D1 · 自建 URL 栈在 Rust 侧维护，统一栈重放后退/前进

- 状态：`struct BrowserNavState { back: Vec<String>, cur: String, forward: Vec<String> }`，注册表 `HashMap<String, BrowserTabState { webview, nav }>` 重构（现仅存 `Webview`）。
- 记录点：`on_page_load(Finished)` 后 `webview.url()` 取**最终 URL**（避开 redirect 中间跳）；连续相同 URL 与「等于 cur」视为刷新不推栈。
- 后退/前进：**重放 `browser_navigate`**，状态机内 `back.pop()`/`forward.pop()` 推演。
- 备选（已否）：`eval("history.back()")` 保留引擎栈、SPA 状态不丢，但引擎栈拿不到栈态布尔（`history.length` 无当前 index），且会话恢复后引擎栈为空、eval 必然失效，两套机制并存是 bug 温床。**升级路径**：真机验收若 SPA 状态损失不可接受，再改「在线栈走 eval + 恢复后重放」混合（本 design 预留，不在首版实现）。
- 不用 `on_navigation` 记栈：iframe 污染（见 Context 1）。

### D2 · 栈态并入现有 `browser://state` 事件

payload 增加 `can_go_back: bool` / `can_go_forward: bool`（serde camelCase 与既有 `tabId`/`url` 一致——注意现有 payload 字段是 snake_case 结构体直序列化，前端 `StatePayload` 按 camelCase 接收；**实现时核对现有序列化约定**，MVP 代码事件字段为 `tab_id/url/title/loading` 且前端接口为 camelCase `tabId`——serde rename 已配置，沿用同一机制）。前端 `updateBrowserState` 回灌预埋字段，按钮 `disabled` 态直读。

### D3 · 全局历史：Rust 侧追加与持久化，前端只读消费

- 记录：`Finished` 时 push `{url, title, visited_at}`（RFC3339 秒级）；连续重复 URL 仅更新时间；上限 500 条（超过丢最旧）。
- 持久化：`user/browser-history.json`（`config_base` 下，非 surface 文件——历史数据不是可配置面，不进六栏数据面文件体系）；写入走 `atomic_write` 同款语义；启动加载、变更即写（节流 500ms 合并写）。
- 命令：`browser_history_list()` / `browser_history_remove(url, visited_at)` / `browser_history_clear()`。
- `browser_clear_site_data`（dev 魔法词）连带调用清历史——诊断语义「回到干净状态」。
- **隐私**：只存 url/title/时间；无 mode/incognito 概念（后续 change 再议）。

### D4 · ⌘Y 键位与数据面

- `keybindings.default.json` 新增 `global-browser-history`（`keys.global: "⌘Y"`，family: global，label: 全局历史）；`shortcuts.ts` FALLBACK_SHORTCUTS 同步；`appDispatch.ts` 映射 `open-browser-history`。
- `DEFAULTS_LAYER_VERSION` 5→6（`surfaces.rs`，注释记录变更内容）；既有 v5→v6 快照回溯机制自动生效。
- **数据面六栏表**（本 design 末尾）按 `docs/agents/data-surface.md` 契约书写；命中信号：新快捷键（keybindings 面）、新命令（commands 面）。G0 阶段二 / G0-POST / G1 各跑 `./scripts/cw-data-surface.sh new|tickets|diff browser-history-session`。

### D5 · 会话恢复走既有 paneLayout 链，最小侵入

- `serializeLayout`（`paneTree.ts`）：browser 页签现仅存 `path`（初始 URL）——补存 `browserState.url`（最后 URL）为新可选字段；旧文件无该字段回落 `path`。
- `restorePaneLayout`（`useConfig.ts`）：`openFileSkeleton` 之前判 `path` 为 http(s) → `newBrowserTab(url)`；恢复后栈为空、按钮双禁（BR-10 场景 2）。
- 恢复失败（URL 非法）保留骨架页签并显示错误态——与现有「文件打不开移除骨架」行为分叉，browser 分支不移除（用户可见丢失原因）。

### D6 · 外部 scheme：on_navigation 判定 + 确认弹层

- `on_navigation` 回调（全框架）：URL scheme 非 http/https 且非 file/javascript/data 时，对照 `webview.url()` 判主框架（子框架忽略）→ `Cancel` 该导航 + emit `browser://external { tab_id, url, scheme }`。
- 前端确认弹层（复用 app 既有 toast/确认交互；不新建通用对话框组件）→ 确认后 `browser_open_external`。
- `file:`/`javascript:`/`data:` 一律 Cancel 且不弹（BR-11 场景 2；与 BR-6 地址栏白名单语义互补——地址栏输入路径仍走 `validate_url` 拒绝）。

## Risks / Trade-offs

- [重放后退丢 SPA 页内状态（bilibili 搜索结果页后退丢滚动/筛选）] → design 明示取舍；真机验收专项体验；备选混合方案（D1）预留在案，不达标再升级。
- [redirect 多跳导致自建栈与引擎栈漂移] → 仅 `Finished` 记最终 URL + 连续去重；真机验证 redirect 场景（如 bilibili 首页跳转）。
- [`on_page_load(Finished)` 在崩溃/恢复场景不触发] → 栈缺失场景按钮态保守禁用，不阻塞导航。
- [历史文件损坏] → 读取 try-catch 回落空历史 + 备份坏文件（沿用 config 快照习惯）。
- [⌘Y 与系统/编辑器冲突] → 已查键位注册表 65 条无 ⌘Y；真机确认无系统拦截（WKWebView 级别，headless 不复现）。
- [DEFAULTS_LAYER_VERSION v6 重建用户键位面] → 既有快照回溯机制兜底（surfaces.rs），用户无感。

## 数据面

信号命中：新快捷键 ⌘Y（keybindings 面）、新命令（commands 面）；浏览器历史为运行时数据非配置面，独立持久化文件不进 surface 体系。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 历史对话框/地址栏建议复用既有图标（globe/search/chevron）不新增图标；控件密度遵 §7.1；浏览器行为规格由本 change delta BR-7~BR-11 承载 |
| 存储 | src-tauri/src/resources/keybindings.default.json；resources/commands.default.json；config_base/user/browser-history.json | `global-browser-history` 条目；`open-browser-history` 命令；历史 JSON 数组 | 键位串 ⌘Y、command id 与 label 与规格一致；历史仅 url/title/visited_at |
| 校验 | src-tauri/src/surfaces.rs | keybindings_conflict_free；DEFAULTS_LAYER_VERSION v6 | ⌘Y 与既有 65 条无冲突；v5→v6 迁移重建物化面；历史读取损坏回落空并保留坏文件 |
| 桥接 | src/lib/keybindings/appDispatch.ts；src/lib/dataSurfaces/loader.ts | `open-browser-history` 映射；getSurfaceItems("keybindings"/"commands") | 面未加载回落 FALLBACK_SHORTCUTS；未知命令忽略 |
| 消费 | src/components/BrowserHistoryDialog（新）；src/components/Content/BrowserView.tsx | ⌘Y → 对话框；地址栏建议读历史 | 对话框搜索/跳转/删单条；建议最多 8 条、行 0 动作提示 |
| 回滚 | snapshots/（surfaces 快照） | restore_surface_snapshot | 键位面重建前快照可回溯；历史文件不做快照，`biaoyue:clear-data` / `browser_history_clear` 一键清空 |

## Open Questions

- 历史条目是否需要「同一 URL 多次访问保留多条」（现设计：去重连续、更新时间，非连续访问各留一条）→ 票 2 实现时按测试观察定。
- 地址栏建议的键盘交互细节（↑↓ 与地址栏光标移动冲突）→ 票 3 真机定。
