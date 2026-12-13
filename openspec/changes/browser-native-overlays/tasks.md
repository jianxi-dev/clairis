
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
