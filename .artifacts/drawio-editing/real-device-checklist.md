# WKWebView 真机确认清单（drawio-editing 4.1 / QG-6）

> 本清单列出 drawio 编辑态在 **WKWebView（macOS/iOS 真机）** 上必须人工确认的项。
> headless Chromium（Playwright）**不复现** WKWebView 的包体加载、内存峰值、首帧
> 渲染、字体度量与 ITP 资源缓存差异——这些是本仓「平台差异以真机日志为准」范畴
> （见 `AGENTS.md`）。e2e 只能作防退化守卫，**不能**当验收证据。
>
> 探针环境：macOS Apple Silicon（M 系列）+ WKWebView；对照 headless Chromium 1200x800。

## 一、为什么必须真机确认（platform-diff 说明）

| 维度 | headless Chromium | WKWebView 真机 | 差异影响 |
|---|---|---|---|
| JS 引擎 | V8 | JavaScriptCore | 12MB `app.min.js` 解析/编译耗时不同；JSC 大文件解析更慢 |
| 资源加载 | 磁盘直读，无 ITP | ITP 智能追踪防护会延迟/拦截第三方 origin 资源 | 编辑态 iframe 为 opaque origin（`null`），资源请求形态与 Chromium 不同 |
| 内存 | 桌面进程，内存上限宽松 | WKWebView 有 jetsam 内存上限（iOS 更严） | 12MB JS + 14MB 图标解码峰值可能触发内存警告 |
| 首帧 | 无合成器 vsync 差异 | CoreAnimation 合成，首帧受图层准备影响 | 画布首帧时间不可比 |
| 字体 | 系统字体直取 | WKWebView 字体度量与回退链不同 | 官方 UI 文案 / 画布文字排版可能位移 |
| 沙箱 | Chromium sandbox | WKWebView 进程沙箱 + App Sandbox | `allow-scripts` 无 `allow-same-origin` 的 opaque origin 行为需真机复核 |

## 二、逐项确认清单

### 1. editor 包体大小

- **实测（headless 构建产物）**：`public/viewers/drawio/editor/` 共 **40M**（磁盘），
  其中 `js/app.min.js` 12M、`js/extensions.min.js` 4.6M、`js/stencils.min.js` 3.7M、
  `js/shapes-14-6-5.min.js` 1.5M、`images/` 14M、`biaoyue.html` 404K。
  只读 viewer `viewer.min.js` 3.7M。前端 chunk：`DrawioEditor-*.js` 4.9KB +
  `drawioSource-*.js` 135B（动态 `import()`，默认读路径不加载）。
- **需真机确认**：`npm run tauri dev` 启动后，打开一个 `.drawio` → 点「编辑」，
  在 Xcode / Instruments 里观察 WKWebView 实际加载的资源体积与磁盘占用。
  **为什么 headless 不复现**：headless 直接读 `public/` 静态目录，无 WKWebView
  资源缓存（ITP）与 HTTP 缓存层；真机首次加载会走网络栈 + 缓存写盘。
- **手点步骤**：
  1. `npm run tauri dev` 起真机应用；
  2. 打开一个 `.drawio` 文件（只读视图）；
  3. 点「编辑」进入编辑态；
  4. Xcode → Debug → View Memory / Network，记录 WKWebView 进程内存与加载资源清单。

### 2. 内存占用

- **需真机确认**：进入编辑态后 WKWebView 进程的常驻内存峰值（预期 > 100MB，
  因 12MB JS 解析 + 14MB 图标解码 + 画布渲染层）。
  **为什么 headless 不复现**：headless Chromium 跑在桌面，内存上限与 WKWebView
  进程模型不同；WKWebView 在 iOS 上有严格 jetsam 上限，内存峰值会直接杀进程。
- **手点步骤**：
  1. 编辑态下打开 Instruments → Allocations / Memory Graph；
  2. 记录「进入编辑态前 / 后」内存差值；
  3. 拖 10+ 形状、切页、撤销重做，观察内存是否持续增长（泄漏）。

### 3. 首帧时间（点「编辑」→ 画布可见）

- **需真机确认**：从点击「编辑」到官方画布容器（`.geDiagramContainer`）可见的耗时。
  headless e2e 用 30s 超时等待（`frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 })`），
  实测 headless 约数秒；真机预期更慢（12MB JS 解析）。
  **为什么 headless 不复现**：V8 解析 12MB JS 远快于 JSC；且无 WKWebView 首帧合成开销。
- **手点步骤**：
  1. 秒表 / Instruments Time Profiler 计时；
  2. 点「编辑」→ 画布出现，记录耗时；
  3. 重复 3 次（冷启动 / 热缓存 / 二次进入）取区间。

### 4. 编辑态首屏（官方 UI 完整性）

- **需真机确认**：官方菜单栏（File/Edit/View/Arrange/Extras/Help）、侧栏形状库、
  画布、页签条、底部缩放条全部渲染且无错位。
  **为什么 headless 不复现**：WKWebView 字体度量与 Chromium 不同，官方 UI 的
  按钮宽度 / 换行可能位移；headless 截图不能代表真机排版。
- **手点步骤**：
  1. 编辑态截图（真机）；
  2. 逐项核对：菜单栏六项、侧栏 General 形状、画布网格、页签、缩放条；
  3. 与 headless 截图（`.artifacts/3435/01-drawio-reopen-newvalue.png` 等）对比。

### 5. `.vsdx` 导入真机

- **需真机确认**：打开 `.vsdx` → 官方 `importVisio` 在 WKWebView 内完成 OOXML 解码
  （`extensions.min.js` 内联 JSZip + mxVsdxCodec）→ 画布渲染。
  **为什么 headless 不复现**：JSZip 在 JSC 下的 `Uint8Array` / `Blob` 行为与 V8
  有差异；且 4.6MB `extensions.min.js` 的解析耗时在真机更显著。
- **手点步骤**：
  1. 真机打开 `.artifacts/drawio-editing/minimal.vsdx`；
  2. 确认自动进编辑态且画布出现 Page-1；
  3. 确认原 `.vsdx` 字节不变（保存产出 `.drawio`）。
- **headless 已验**：e2e「Visio：打开 .vsdx 进入可编辑画布 + 原文件字节不变」通过
  （证据 `.artifacts/3433/`）。

### 6. 另存为弹窗真机交互

- **需真机确认**：新建 Drawio 图 → 首次 ⌘S → 系统「另存为」对话框（Tauri dialog）
  → 选路径 → 落盘 → 画布保留、可再次 ⌘S 覆盖。
  **为什么 headless 不复现**：headless 用 mock 的 `save_as_file`（无系统对话框）；
  真机走原生 NSOpenPanel/NSSavePanel，取消 / 确认路径的返回值与焦点行为不同。
- **手点步骤**：
  1. 命令面板 → 「新建 Drawio 图」；
  2. 画一个形状 → ⌘S；
  3. 系统另存为弹窗：确认落盘 / 取消各一次；
  4. 确认取消后保持编辑态、不弹错误、不清脏（e2e 已断言同口径）。

## 三、headless 已验项（证据指针，不作真机验收替代）

| 项 | 证据 |
|---|---|
| 编辑态零远程请求 | `.artifacts/drawio-editing/offline-probe.md`（编辑+保存全链 0 请求，console error 0，CSP 0 违规） |
| 全链 28 用例 | `e2e/tauri/drawio-editing.spec.ts`（只读/编辑/保存/重开/新建/vsdx） |
| 重开链 | `.artifacts/3435/01-drawio-reopen-newvalue.png` |
| vsdx 导入 | `.artifacts/3433/`、`.artifacts/drawio-editing/vsdx-spike.md` |
| CSP 零违规 | 1.1 / 1.4 用例 `securitypolicyviolation` 断言 |

## 四、结论

- **本机（headless）无法真机确认的项**：上文逐项标注「需真机确认」的 6 项，
  均已写明「为什么 headless 不复现」与手点步骤。
- **可先行的防退化守卫**：e2e 28 用例 + 离线探针已全绿，真机确认前不得据此判定
  WKWebView 内存 / 首帧 / 包体达标。
