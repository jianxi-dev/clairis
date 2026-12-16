# browser-batch5-navigation — Design

> 输入：spec issue #2502（输入对账承接批四 #2498）· 探索稿批五 · 批四盘点（2026-12-13，feat/browser-tab）

## D1 link routing 策略化（BR-16）

- **config 字段**：`browserLinkRouting.policy: "current-tab" | "new-tab"`，默认 `"new-tab"`。缺省/非法回落默认（validate_config）。
- **双通道（2026-12-13 晨测四轮终局：页面级劫持整体移除）**：LINK_ROUTING_JS 注入已删——window.open 劫持与原生 popup 双通道齐发是双开根源（统计参数致两次 URL 不同，去重键也拦不住）；所有新窗口请求统一走 on_new_window 单通道；Rust 侧保留 1.5s 去重兜底（键=scheme://host+path，剥 query/fragment）。原修订记录：晨测发现 target=_blank 点击的页面级路由与 on_new_window 原生 popup 齐发导致一击双开（preventDefault 拦不住 WebKit popup 策略）——页面级只劫持 window.open JS 调用，**target=_blank 锚点统一走 on_new_window 单通道**按策略分流。原双通道描述：
  - guest 侧（页面级）：LINK_ROUTING_JS 改造——拦截 window.open 与 target=_blank 点击后**不再直接 location.href**，改为 `__biaoyueBridge.post('linkroute', { url })`；Rust on_navigation 消费 'linkroute'：策略 current-tab → eval 当前页导航（沿用 on_new_window 的延迟跳转经验）；策略 new-tab → emit `browser://linkroute` 给前端 → 前端 `newBrowserTab(url)`。
  - 原生 popup：on_new_window 分流同策略——current-tab 保持现有延迟跳转；new-tab 直接 emit 同事件新开页签（about:/blob: 纯 Deny 语义不变）。
- **环防护**：策略②新页签打开后新页签同样装注入脚本——链接自身 target=_blank 再点会再开新页签，符合浏览器直觉，无环。
- **已知限制**：策略②下 window.open 返回值不可用（页面 JS 依赖 open 返回句柄的场景失效——罕见，真机评估）；OAuth 回调在页签内完成（无原生窗口）。

## D2 地址栏输入建议（BR-17 前半）

- **行内补全**：纯函数 `inlineCompletion(input, history)`——两类匹配：① 含 scheme/点的输入 → 完整 URL 前缀匹配；② 裸词（无 scheme 无点，晨测反馈「只输域名无法补全」）→ host 前缀匹配补全到完整 URL。候选与输入相同（全等）则无补全。幽灵文字用绝对定位 span 叠加在 input 后渲染（透明文字仅外露后缀）；Tab 选中候选回填。历史数据沿用地址栏聚焦时已拉的 BR-8 列表（不新增 IPC）。
- **已开页签提示**：纯函数 `matchingOpenTab(input, tabs)`——输入归一化（去尾部斜杠、小写 host）后与已开 browser 页签 URL 比对全等；命中时建议区首行渲染「切换到已开页签：<标题>」，选中走 `focusTab(tabId)` 既有动作，不新建页签、不导航。
- 两类建议共存：切页签行优先于默认动作行（行 0 语义不变：Enter 默认动作）。

## D3 地址显示策略（BR-17 后半）

- 纯函数 `displayAddress(url, focused)`：非聚焦 https → 去前缀；聚焦 → 完整；http（公网，即非 localhost/127.0.0.1）→ 恒显示完整并加警示 class（琥珀色文字档，引用语义色 token）。
- 内部状态 url 不变——仅展示层裁剪；聚焦/编辑时必须显示真实完整值（防把裁剪值当输入提交）。

## 数据面

信号命中：新配置字段（路由策略）→ config 存储与校验。无新快捷键/命令。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 | BR-16（specs/browser-tab/spec.md） | 策略枚举二选一，默认 new-tab |
| 存储 | src-tauri/src/config.rs；settings.json | `browserLinkRouting.policy` | 可选字段，缺省回落 "new-tab" |
| 校验 | src-tauri/src/config.rs | validate_config | 仅接受 "current-tab"/"new-tab"，非法/缺省回落默认 |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 未知字段忽略；config watcher 热读取 |
| 消费 | src-tauri/src/commands/browser_cmd.rs | on_navigation('linkroute') / on_new_window | 策略变更下一次导航生效（桥消息按当前快照读取） |
| 回滚 | snapshots/ | restore_config_snapshot | 配置写前快照；路由无持久化状态，重启即复位 |

## 测试与真机纪律

- Rust：policy 校验回落、on_new_window 分流纯函数单测。
- vitest：inlineCompletion / matchingOpenTab / displayAddress 纯函数。
- e2e（mock 桩）：策略② window.open → 新页签 + browser_open 带目标 URL；策略① → browser_navigate；Tab 接受补全；切页签提示选中聚焦；http/https 显示形态。
- **真机（并入批收口）**：真实站点 _blank 链接、OAuth 流程页签承载、补全手感。
