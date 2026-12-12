# browser-batch6-polish — Design

> 输入：spec issue #2506（输入对账承接批四 #2498）· 探索稿批六 · 批四/五盘点（2026-12-13）

## D1 favicon 全链路（BR-18）

- **拉取**：Rust `browser_favicon(url)` async 命令（`tauri::async_runtime::spawn` + reqwest async，同批三下载模式）：host 小写归一 → `https://<host>/favicon.ico`，5s 超时、响应体 1MB 上限、状态码须成功；魔数探测 MIME（ico/png/jpeg/gif/webp）→ data URL 返回；失败返回 None。
- **缓存**：app_cache_dir/favicon/，文件名 = 归一化 host（`[a-z0-9._-]` 白名单化，其余替换 `_`）；写前查缓存，命中不发起网络。
- **前端**：`src/lib/favicon.ts` `useFavicon(url)`——模块级 Map（url→dataUrl|failed）+ 在途去重（同 url 并发只发一次）；失败态会话内缓存（spec：不重复拉取）。hook 不入 store（模块级缓存即可，无跨组件响应式需求——各消费点独立渲染）。
- **三处消费**：TabBar browser 页签图标（TabBar.tsx:727 tabIcon 分支）、BrowserHistoryDialog 条目图标（:241）、BrowserView 地址栏建议行图标（clock → favicon/globe）。均为 `<img>` 14-16px + 失败/未到 globe。
- **已知限制**：仅 `/favicon.ico` 直取；404 但 HTML 有 link rel=icon 的站点回落 globe（后续按需）。

## D2 清站点数据入口（BR-19）

- QuickOpen commands 数组新增 `{key: "cmd:browser-clear-data", label: "清空浏览器站点数据…", icon: "refresh"}`；run 不直接执行——置 QuickOpen 内 `confirmPending` 状态：选中项位置显示「再按 Enter 确认清空（Esc 取消）」，Enter 执行 / Esc 或输入变化退出确认态。
- 执行链路：`invoke("browser_clear_site_data")` → 关 QuickOpen → 若当前 active 页签为 browser：`closeBrowser(tabId)` + `ensureBrowser(tabId, 当前URL, bounds)` 重建（复用 dev 魔法词同款链路，BrowserView 内已有实现可提为 browserHost 复用函数？BrowserView 内闭包依赖组件 refs——保持 dev 魔法词不动，QuickOpen 路径：清数据后对每个 browser 页签 closeBrowser + 下一帧由 BrowserView desired effect 自动重建）。简化：清数据后对所有已创建 browser 页签 closeBrowser；BrowserView 的 ensure effect 在页签激活时自动重建。
- 无浏览器页签时命令照常可执行（清的是全局数据存储），执行后 notifyApp 提示结果。

## 数据面

信号命中：命令面（新命令）。无新 config 字段/快捷键。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D2 | BR-19（specs/browser-tab/spec.md） | 固定命令，不开放配置 |
| 存储 | src-tauri/src/commands/browser_cmd.rs | favicon 缓存目录（app_cache_dir/favicon/） | 仅站点图标缓存，无用户配置写路径；settings.json 不动 |
| 校验 | src-tauri/src/commands/browser_cmd.rs | host 白名单化 + 魔数 MIME + 大小上限 | 非图响应拒绝；1MB 超限拒绝 |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 不动（无新字段） |
| 消费 | src/components/QuickOpen.tsx；src/lib/favicon.ts | 清数据命令 + favicon 三处消费 | 固定动作消费既有 browser_clear_site_data / newBrowserTab 语义 |
| 回滚 | snapshots/ | restore_config_snapshot | 无配置写路径故无新增快照点；favicon 缓存可整目录删除即复位，重启恢复缺省回落语义 |

## 测试与真机纪律

- Rust：host 归一/文件名白名单、魔数 MIME、data URL 编码纯函数单测；缓存命中不发起网络（用例断言）。
- vitest：useFavicon 缓存/失败态/在途去重（mock invoke）；QuickOpen 两步确认状态机。
- e2e（mock 桩）：mock browser_favicon 返回 dataUrl → 页签/历史/建议行 `<img>` 出现；失败回落 globe；QuickOpen 两步确认 Enter/Esc 链路。
- **真机（并入批收口）**：真实站点 favicon 拉取/落盘/缓存命中；清数据后 bilibili 可重载。
