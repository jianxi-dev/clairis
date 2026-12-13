
## 冻结 / 回滚记录（2026-12-12）

- 方案 A「层级下沉」技术探针验证成功（网页透出、DOM 浮层在网页之上、侧栏/状态栏正常），但生产化被 DocPropertyBar 的 React 循环阻塞（原有组件问题与下沉耦合暴露，错误边界全屏拦截点击）。用户裁定回滚到 6bec4827 稳定态（方案 C：浮层遮挡为已知限制）。
- 回滚实现：git reset --hard 6bec4827；全部工作保留在 backup/pre-sink-rollback 分支（45+ 提交：原生菜单/浮窗容器/下沉探针/死锁与时序修复）。
- 后续若重启本方向：优先定位 DocPropertyBar 循环根因（组件栈只给两层、渲染计数未触发，建议给 setState 打点）；下沉链路的死锁（registry 锁不可重入）、StrictMode 双跑、透明链、NSWindowBelow 枚举值等经验均在备份分支。
- 右键菜单 / 更多菜单原生化一并回滚（用户要求）。

## 重启记录（2026-12-14 凌晨，无人值守移植）

按 2026-12-12 冻结记录的「后续若重启本方向」指引，从 backup/pre-sink-rollback 精选移植下沉核心（排除右键/更多菜单原生化与 ui-overlay 容器），在批七之后的 feat/browser-tab 上重建：

- **Rust**：新增 `commands/browser_probe.rs`（swizzle hitTest 挖除 + sink_core + 弹层豁免登记）；`browser_set_bounds` 自动下沉（仅可见页签）、`browser_hide`/`browser_close` 恢复不透明并清挖除区、`browser_close` 先恢复再销毁；`Cargo.toml` +macos-private-api/core-graphics；`tauri.conf.json` +macOSPrivateApi。
- **前端**：`index.html` sink-probe 透明链（html/body/.app-root）；`browserHost` setSinkStyle（多窗格计数 + 抑制期间关闭透明）/setSinkPopupExempt/showBrowser(sinkOn=真实激活)；BrowserView/TabInfoPopover/BrowserSettingsPanel 接线弹层豁免。
- **DocPropertyBar 循环**：渲染阶段 setState（loadedTypeKey/overrideMap）改 effect 驱动（607f8e4e 同款，ErrorBoundary 组件栈实锤的「真因之一」）。
- **比备份分支多修的三个坑**：
  1. 下沉态按 tabId 集合跟踪（备份用单一 bool，幂等短路会漏掉第二个页签的层级反转）；
  2. restore 分支改为单次 `addSubview:positioned:`（NSWindowAbove）重挂载，**不先 removeFromSuperview**——探针取证发现先摘挂产生无窗中间态，`WKWindowVisibilityObserver startObserving:` 在锁屏/后台断言崩溃（EXC_BREAKPOINT，崩溃报告 biaoyue-2026-12-14-011417.ips，备份分支该分支从未真正跑过）；
  3. objc 视图操作全部 `run_on_main_thread` 派发（同一次崩溃的另一层原因：探针线程直接操作 NSView）。
- **弹层交互**：任一 DOM 弹层打开时（source 登记）hitTest 挖除整体失效，主 webview 接管指针——弹层在网页之上且可点击；关闭后网页恢复直连。已接：地址栏建议/查找条/外部 scheme 确认/信息窗/浏览器设置面板。
- **验证（2026-12-14 01:14-01:20）**：cargo check/tsc/vitest 3189 过（1 失败为 docsGovernanceGate 存量）/eslint 0 error；`npm run tauri dev` 真机日志：会话恢复→下沉成功、StrictMode 双跑幂等短路、临时生命周期探针完整驱动「恢复→再下沉」往返无崩溃。**锁屏导致截图/orca 不可用**：网页透出、弹层显示与可交互性、切页签 opaque 恢复的像素级确认待用户晨验。
- 诊断开关：`BIAOYUE_NO_SWIZZLE=1`（跳过 hitTest 挖除）、`VITE_BIAOYUE_NO_TRANSPARENT=1`（跳过前端透明链）。


## 晨验修复（2026-12-14 06:40，用户反馈两症状）

用户晨验反馈：①主窗口透明漏桌面；②地址栏点不动、无法输入。截图取证 + 日志定位，三个根因全为移植代码缺陷：

- **hitTest y 轴镜像（地址栏死因）**：AppKit `hitTest:` 的 point 在 superview 坐标系（左下原点），挖除区 rect 是视口左上原点坐标——直接比对把挖除区镜像到窗口顶部，地址栏点击穿透到下层死掉、网页区域反而不挖。修复：`convertPoint:fromView:` 转本地坐标 + 按 `isFlipped` 归一到左上原点（备份分支同款错误，当时只验了视觉未验点击）。
- **内容区黑**：BrowserView 根 div 自带 `bg-[var(--app-bg)]`(#131316) 盖住沉底子 webview。修复：加 `browser-root` 类，下沉时 CSS 放开为 transparent。
- **chrome 区漏桌面**：页签条/工具栏/侧栏表面自身无背景，底色原本全靠 `.app-root` 透下来；`.app-root` 透明后必须自绘。修复：`html.sink-probe` 下给 `.app-chrome`/`.rail-root` 补 `var(--app-bg)` 底色，`.tab-strip` 有 inline `background: transparent` 需 `!important` 盖过。

**像素级验证（解锁屏后）**：窗口截图证实网页透出、页签条/侧栏/工具栏不透明；合成点击命中地址栏文本框、键入生效、建议下拉 opaque 盖在网页之上；弹层豁免日志随建议开合翻转。cargo/tsc/vitest 3189 过（1 失败为 docsGovernanceGate 存量）。

## 晨验修复二轮（2026-12-14 07:10，用户反馈三症状）

透明/页面操作已确认修复。三新反馈处置：

- **设置按钮位置**：齿轮从地址栏胶囊内移到「在系统浏览器打开」（向上箭头）右侧（BR-22 入口微调）；补全幽灵文字右侧预留 40px→24px。像素截图已确认位置正确。
- **关视频页声音不消失**：根因在 wry——`Drop for InnerWebView`（wkwebview/mod.rs）removeFromSuperview 后**故意 retain**，WKWebView 永不释放，页面仍存活继续出声。修复：browser_close 先 `stop_page_media`（公开 API `loadHTMLString:""` 换空文档停媒体）再 close。
- **关闭时窗口抖动**：close 路径原先先走 sink_core(false) 把子 webview 重挂回顶层再销毁——重挂产生一帧可见闪动（用户描述为右下→左上抖动）。修复：新增 `sink_teardown`（只清挖除区/沉态簿记 + 最后一个沉态页签时恢复不透明，不触碰子视图）；顺带补 restore 时窗口背景色恢复 windowBackgroundColor（clearColor 残留会在不透明后 resize 暴露区漏异常底色）。

验证：cargo/tsc 绿；vitest 409 相关用例过。真机待用户复核：关视频页声音停止、关闭无抖动。注：GUI 自动化驱动验证因用户实例抢占前台而中止（合成按键可能误入用户实例地址栏，已停止自动化）。

## 晨验修复三轮（2026-12-14 07:20，用户反馈两症状）

浏览器页签里状态栏与快捷键失效：

- **状态栏图标/主题菜单点不动**：状态栏（悬浮形态）与主题/宽度 portal 菜单悬浮于内容区**之上**，其覆盖区在 hitTest 挖除范围内——DOM 浮层显示在网页之上但点击全被穿透进下层网页。现有弹层豁免是全局失效式（任一弹层开→挖除整体停用），常驻浮层用它会令网页整体不可点。新增**区域豁免**：`browser_probe_exempt(source, rect)` 登记浮层 rect，rect 内指针不挖除、主 webview 接管，网页其余部分保持直连。已接：状态栏根（常驻）/主题菜单（开时）/宽度面板（开时）/QuickOpen（全局豁免式，开时）。前端 `useSinkExemptRect` hook（挂载测量 + resize/ResizeObserver 重测 + 卸载注销）。
- **浏览器页里 ⌘P/⌘O 无反应**：焦点在子 webview，宿主收不到 keydown；guest 只桥接了 ⌘F。扩展 guest capture 拦截（f/p/o → hotkey 桥），宿主 BrowserView 收到后合成同键位 KeyboardEvent 派回 window，走既有 matchAppBinding 分发（ctrl 由 appDispatch 归一 ⌘），不复制命令语义。

验证：cargo/tsc 绿；vitest 29 相关用例过。真机待用户复核：状态栏点击、主题/宽度菜单项、浏览器页里 ⌘P/⌘O。

## 音频修复二次修正（2026-12-14 07:26，AV 探针实证）

用户复核：关视频页声音仍不消失。Rust 生命周期探针（BIAOYUE_AV_PROBE=1：t+10s 自动开本地视频页 + ping 探针，t+25s 走真实 browser_close）实证：

- **loadHTMLString 无效**：它是异步加载，随后的 close/teardown 取消在途加载，wry retain 泄漏的原页面继续持有定时器/媒体（close 后 ping 持续 = 页面仍活）。
- **升级 `_close`（WKWebView SPI）**：同步拆除当前页面与 WebContent 连接——close 后 ping 立即停止、31s 无复发、实例无崩溃（_close 与 window.close 同语义，app 已启用 macOSPrivateApi）。保留 loadHTMLString 作公开 API 兜底。
- 探针已移除（临时代码）。

待用户真机复核：关视频页声音立即停止。
