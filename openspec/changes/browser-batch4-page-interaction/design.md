# browser-batch4-page-interaction — Design

> 输入：spec issue #2498（含输入对账确认）· 探索稿批四 · 现状盘点（2026-12-13，feat/browser-tab 工作区）

## D1 JS 注入桥（基建）

**决策**：guest→宿主单向消息通道走 **`on_navigation` 拦截自定义 scheme `biaoyue-bridge://`**。

- guest 侧：`initialization_script` 注入 `window.__biaoyueBridge.post(type, payload)`（JSON → encodeURIComponent → `location.href = 'biaoyue-bridge://msg?t=…&p=…'`，host 固定 `msg`）。
- 宿主侧：`WebviewWindowBuilder.on_navigation`（tauri 2.11.3 已暴露，browser_cmd.rs builder 现挂 on_new_window/on_download/initialization_script 同位）命中该 scheme → `return false` 取消导航 + 解码负载（host 白名单精确匹配 `msg`）→ `app.emit("browser://bridge", {tabId, type, payload})` 转发主 webview（复用 BR-13 `browser://download` 事件模式）。
- **信任边界（已知缺口，票 2.1 前评估）**：任何 guest 页面 JS 可直接拼 `biaoyue-bridge://` URL 伪造消息（同内容世界无法做来源鉴权）。当前无消费方未变现；票 2.1/3.1 接入前按「消息只是页面自身可控数据的转发」评估危害面（伪造 context 仅影响自绘菜单显示内容），如需根治走 WKWebView 独立 content world（需 with_webview objc 管线，成本另评）。
- **备选已排除**：tauri 2.11.3 WebviewWindowBuilder 无 `on_ipc`/`with_ipc_handler`（Cargo registry 源码核实）；`with_webview` + objc2 WKScriptMessageHandler 平台耦合重；custom protocol fetch 跨源受 WKWebView CORS 限制。
- **风险与对策**：选区大文本 URL 编码长度——WebKit URL 上限远大于元数据负载，够用；桥脚本幂等（`window.__biaoyueBridge` 哨兵，同 LINK_ROUTING_JS 模式）；导航取消不得误伤业务导航——scheme 白名单精确匹配 `biaoyue-bridge://` 前缀。
- 桥消息类型本批两个：`find`（查找指令/结果回传）、`context`（右键元数据上报）。批五 link routing 策略②直接消费同一通道。

## D2 find in page（BR-14）

- **键位分流**：⌘F 全局处理处按 `fileKind === 'browser'` 分流（tabs store 已有 browser 语义，`src/stores/index.ts` detectFileKind/isBrowserTab）→ 打开 browser 查找条；编辑器页签搜索浮窗路径不动。**不新增键位注册**。探索稿提到的 `DEFAULTS_LAYER_VERSION` 在当前代码未检索到——G1 实施时核实是否有键位版本机制需 bump；无则记录结论。
- **guest 侧高亮**（2026-12-13 修订：mark.js 包裹 → **CSS Custom Highlight API**）：TreeWalker 扫文本节点建 Range，`CSS.highlights` 注册 `biaoyue-find`（批量层）与 `biaoyue-find-active`（当前项层）。**零 DOM 变更**——「不修改页面内容语义」从 unwrap 恢复降级为构造性满足，消除包裹/拆分文本节点的 stale 引用问题；WKWebView Safari 17.2+ 支持（真机确认项），不支持 API 的引擎只计数无高亮。原 mark.js 方案降为备选记录。
- **虚拟化**：批量层上限 **500 个 Range**（匹配数 >500 时超出部分只计数不渲染）；当前项走 active 层**恒渲染**，跳转在全部匹配上可用（含 >500 区间）。
- **滚动**：当前项 Range 出视口时经 startContainer 父元素 `scrollIntoView({block:'center'})`（容器级滚动，长段落内精确滚动真机打磨）。
- **跳转按钮（2026-12-13 晨测反馈）**：查找条增「上一个/下一个」按钮（chevronUp/Down，无匹配置灰），与 Enter/Shift+Enter 同一 goto 通道。
- **回传**：计数/当前位置经桥 `find` 类型回传（`{total, current}`），查找条显示「当前/总数」。
- **跳转**：Enter/Shift+Enter → 桥下发 `{action:'goto', index}` → guest scrollTo + active 高亮样式。
- **清除**：Esc/关闭 → `{action:'clear'}` → `CSS.highlights.delete` 两层注册；页面语义不动（API 本身零 DOM 变更）。
- **样式注入（2026-12-13 晨测修订）**：`::highlight()` 规则必须在 guest 文档内定义——宿主 CSS 管不到子 webview（晨测「高亮不显示」根因）；FIND_JS 注入 `<style id="biaoyue-find-style">`（颜色与宿主 token 同值硬编码）。`run()` 改 try/finally 保证结果回传。
- iframe 内匹配本批不支持（跨源 iframe 注入桥脚本不达——WKWebView initialization_script 默认主 frame；记 Out of Scope 真机说明）。

## D3 右键菜单（BR-15）

- **采集**：桥脚本监听 `contextmenu`（capture）：`closest('a')`→linkUrl、`closest('img')`→imgSrc、`window.getSelection()`→选区文本（截断 2KB），组装 `context` 消息经桥上报；随后 guest 侧 `preventDefault()`。
- **渲染**：主 webview 收 `browser://bridge`（type=context）→ 在鼠标位置渲染自绘菜单（复用现有菜单组件体系；坐标经 bounds 换算——browser 子 webview 相对主窗口偏移已有 bounds 同步逻辑 BR-4 可复用）。
- **动作集（固定，不配置）**：链接→新页签打开（`newBrowserTab` 前端现成）/复制链接地址；图片→复制图片地址；选区→复制选区；空白→后退/前进/刷新（按 BR-7 栈态置灰）。动作执行走既有命令（`browser_back/forward/reload`）与 eval 通道（复制选区 → guest `document.execCommand('copy')` 或桥回传文本走前端剪贴板）。
- **风险（真机验收项）**：preventDefault 后丢失原生拼写/输入法菜单——探索稿已标注，交付时真机确认可接受性；不可接受则降级（仅空白区 preventDefault，链接/图片上让原生菜单）。

## D4 菜单组件与渲染位置

自绘菜单渲染在主 webview 层（非 guest 内），复用现有浮层/菜单组件；`createPortal` 逃逸层叠上下文（AGENTS.md UI 检查清单第 4 条）；点击外部/滚动/页签切换关闭菜单。

## 数据面

信号命中：快捷键（⌘F 分流）、菜单项（右键菜单动作集）。**无新增配置字段**：分流不改键位注册（编辑器 ⌘F 行为不变，browser 页签内语义按 fileKind 固定分流，非可配置面）；菜单项为固定动作集，不开放用户配置；无新命令。六栏逐行显式记录：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1/D2/D3 | BR-14/15（specs/browser-tab/spec.md） | 分流语义与菜单动作集为固定行为规格，无用户可配置面 |
| 存储 | src-tauri/src/config.rs | settings.json schema 不动 | 不新增 config 字段，无缺省回落需求 |
| 校验 | src-tauri/src/config.rs | validate_config（无新分支） | 无新校验规则；键位分流判据为代码语义 `fileKind === 'browser'` |
| 桥接 | src/hooks/useConfig.ts | applyRustConfig | 不动（无新字段桥接） |
| 消费 | src/components/Content/BrowserView.tsx；src/lib/keybindings/ | ⌘F 分流 + 右键菜单渲染 | 固定动作集消费既有命令（browser_back/forward/reload/newBrowserTab），不读任何面 |
| 回滚 | snapshots/ | restore_config_snapshot | 无配置写路径，重启即复位；快照机制沿用既有，无新增回滚点 |

## 测试与真机纪律

- Rust：桥 URL 解码/负载校验纯函数单测；导航拦截不误伤业务导航（scheme 白名单）单测。
- vitest：⌘F 分流；菜单状态机（出现/动作/关闭/置灰）。
- e2e（mock 桩）：桥消息桩 → 查找条出现/计数/关闭；context 消息桩 → 菜单渲染与动作。
- **真机（WKWebView，硬约定）**：preventDefault 输入法影响、大页高亮性能（bilibili 长评论页）、桥消息真实到达。dev-only 探针 + 用户回贴日志，headless 绿灯不作验收（memory 纪律）。
