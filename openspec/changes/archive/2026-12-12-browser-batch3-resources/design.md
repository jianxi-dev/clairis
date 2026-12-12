# browser-batch3-resources 设计

## Context

第二批（browser-history-session）已交付自建导航栈与全局历史，为本批休眠销毁重建提供支撑（栈保留 + 重放）。Spike 结论（探索文档三节，2026-12-12）：

- `on_download`：`Requested` 可改写 destination（绝对路径）；`Finished` macOS 不回 path 只有 success 布尔 → 完成提示用 Requested 时缓存的路径。
- tauri ≥2.3.0 有 `backgroundThrottling`（macOS 14+）：休眠第①级若升级 tauri 可显式配置节流；当前锁定 2.11.3（<2.3），第①级用注入 JS 实现。
- dialog 插件已注册（`tauri-plugin-dialog`，lib.rs），保存对话框复用。

## Goals / Non-Goals

**Goals:** 隐藏页签资源回收（两级）；文件下载可用。
**Non-Goals:** 手势（上游 PR 跟踪）、下载进度条、内存压力响应、设置页完整休眠 UI（阈值先走配置文件，UI 后批）。

## Decisions

### D1 · 休眠调度在 Rust 侧，hide/show 即时钟

`browser_hide`/`browser_show` 命令内登记 `hidden_at: Instant`（BrowserTabState 加字段）。调度用低成本 tick：复用 `spawn_config_watcher` 同款 tokio 任务模式，每分钟扫一次注册表——超阈值 A：`webview.eval(暂停 JS)`（去重：nav 加 `suspended` 标志）；超阈值 B：`webview.close()` + nav 保留 + `dormant=true`。`browser_show` 遇 dormant → 重建 webview（URL=nav.cur）+ 清 dormant。阈值读 config（`browserSleep.suspendAfterMinutes / destroyAfterHours`，默认 30/1440）。暂停 JS 内容常量放 Rust，避免前端往返。

备选（否）：前端计时上报——hidden 态主 webview 不可见时 timer 被节流，不可靠。

### D2 · 休眠销毁不改 UI 契约

销毁是纯 Rust 侧行为，前端无感知；`ensureBrowser` 的 `opened` Set 会因重建失效——dormant 重建走 Rust 内部，不经过前端 ensureBrowser（避免 Set 状态机打架）。BrowserView 激活时仍发 `browser_show`，Rust show 命令内部处理重建。**核对点**：前端 `syncBounds` 在 dormant 期调用会报「页签不存在」——现网 `browser_set_bounds` 对不存在页签返回 Err，`syncBounds` catch 忽略（browserHost.ts 已有容错），无需改。

### D3 · 下载走 on_download + dialog 插件

`browser_open` 挂 `.on_download`：`Requested` → 弹保存对话框（dialog 插件 Rust API，同步拿路径；默认文件名取 URL 最后段）→ 改写 destination 或返回 false（用户取消）；`Finished(success)` → emit `browser://download { url, path, success }` → 前端 notifyApp 提示（复用 appNotice，无新组件）。对话框是模态阻塞——on_download 回调线程上直接调用 dialog 阻塞 API 可能卡 webview 线程，**实现时核对**：若阻塞则改 async channel（Requested 先返回 true + 临时目录，Finished 前移文件——复杂化，优先验证阻塞方案，不行再降级为「默认下载到 ~/Downloads + notifyApp 提示路径、不做对话框」的降级方案，design 记录）。

### D4 · 阈值配置落点（数据面）

`settings.json` 新增 `browserSleep: { suspendAfterMinutes?: number, destroyAfterHours?: number }`：进 `validate_config`（正整数/缺省回落）；桥接 useConfig → 命令参数（`browser_set_sleep_thresholds` 或随 config 读取时下发——实现取后者：Rust 侧 config watcher 已有，改配置热生效）。设置页 UI 本批不做（配置文件可改）。

## Risks / Trade-offs

- [休眠重建后滚动/表单丢失] → S4 待真机；阈值 B 默认 24 小时足够宽容。
- [on_download 阻塞对话框风险] → 见 D3 降级方案；spike 先行。
- [注入暂停 JS 对 SPA 状态的干扰] → 只暂停媒体/动画（querySelectorAll video/audio/canvas animation），不动 timer；真机验证。
- [dormant 与 hide/show 竞态] → 全部在注册表锁内状态机化，单测覆盖。

## 数据面

信号命中：新配置字段（休眠阈值）→ config 存储与校验；无新快捷键/命令。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 不新增图标（复用 clock/arrowUp）；休眠无 UI 视觉变更，行为规格由本 change delta BR-12/13 承载 |
| 存储 | src-tauri/src/config.rs；settings.json | `browserSleep.suspendAfterMinutes` / `browserSleep.destroyAfterHours` | 可选字段，缺省回落默认 30/1440 |
| 校验 | src-tauri/src/config.rs | validate_config | 正整数校验；A<B 关系校验（换算后），非法回落默认 |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 未知字段忽略；Rust 侧 config watcher 热读取 |
| 消费 | src-tauri/src/commands/browser_cmd.rs | 休眠调度 tick / on_download | 阈值变更下一 tick 生效；暂停 JS 幂等 |
| 回滚 | snapshots/ | restore_config_snapshot | 配置写前快照；休眠本身无持久化状态，重启即复位 |

## Open Questions

- on_download 阻塞对话框是否卡 webview 线程 → 票 2 spike 先行（D3 有降级预案）。
- backgroundThrottling 是否随 tauri 升级引入第①级 → 记录，不阻塞本批。
