# 真机确认清单 — data-sources-local-index（#2939 / 6.1）

> 本清单列出 headless（Playwright Chromium）**不可信**、必须在真机 WKWebView（`npm run tauri dev`）手动确认的点。
> 每条含「为什么 headless 不可信」与「确认方法」。交付说明的「需真机确认」小节须逐项列出。

## 1. WKWebView 字体渲染

- **为什么 headless 不可信**：headless Chromium 用系统字体栈渲染，WKWebView 走 WebKit 的文字排版（字重、字距、CJK 回退链、`font-feature-settings`）与 macOS 字体平滑不同；中文标题 / 正文的字形、行高、截断位置可能不一致。
- **确认方法**：真机打开一个含中文标题 + 长正文的源文档，对比设计系统 §7.10 的字号 / 行高；检查资料树文件名长截断、Agent 引用 chip 文本不换行。

## 2. 焦点与键盘

- **为什么 headless 不可信**：headless 无真实键盘焦点环与输入法（IME）合成；`contenteditable` 的焦点获取 / 失焦、Esc 关闭浮层、⌘, 开设置、⌘P 快速打开等键位在 WKWebView 的 `keyDown` 链路与 Chromium 不同（曾出现 `[contenteditable]` 拦截导致点击失效的抖动）。
- **确认方法**：真机用键盘走完「⌘, → 数据与备份 → Esc 关闭 → ⌘P 快速打开 → Esc」；在资料树搜索框输入中文（IME 组合态）确认不串字、不抢焦点；点引用 chip 后按 Esc 关提示。

## 3. 滚动锚定

- **为什么 headless 不可信**：WKWebView 的滚动锚定（scroll anchoring）补偿在含图片 / 视频块的文档里会拉回 `scrollTop`，headless 完全不复现（仓库既有结论：`overflow-anchor: none` 已加，但真机行为需复验）。本 change 的引用定位会 `scrollIntoView` 到标题，若锚定补偿触发会跳回。
- **确认方法**：真机打开长文档（含图片 / 视频块），点引用 chip 定位到中部标题，观察是否稳定停在该标题（不被拉回顶部 / 抖动）；再点未知锚点确认回顶一次到位。

## 4. 悬停浮层与 dwell

- **为什么 headless 不可信**：资料树行悬停预览、切换条 dwell 打开（90ms）/ 宽限关闭（150ms）依赖真实指针轨迹与 dwell 计时；headless 的 `hover()` 是瞬时事件，无法复现「飞过不打开」「离开并集宽限」的时序，且 WKWebView 的 `pointerenter/leave` 与 Chromium 有差异。
- **确认方法**：真机鼠标快速掠过切换条（应不打开）、停留 100ms+（应打开）、移出后面板延迟关闭；资料树行悬停出预览窗，移开即消。

## 5. 下载与文件写入

- **为什么 headless 不可信**：本 change 的源命令只读写 `user/sources.json` 与索引 DB，绝不删源文件；但「添加目录」走原生 `plugin:dialog|open`，headless 用 `__tauri_dialog_stub__` 桩替代，真实对话框的目录选择 / 取消 / 权限（沙盒容器目录）行为未验证。
- **确认方法**：真机点「添加目录…」选一个真实目录（如 `~/Documents/项目`），确认添加后源文件数不变（只读配置）；归档 / 移除后确认源目录文件仍在、`user/sources.json` 更新、索引 DB 行被清理。

## 6. 源内搜索高亮

- **为什么 headless 不可信**：命中摘要的高亮（`rail-hit` mark）与 CJK 查询的命中区间切分在 WKWebView 的文本度量下可能偏移；headless 的字符串索引与 WebKit 的字形簇边界不完全一致。
- **确认方法**：真机搜索 1 / 2 / 3 字中文词，确认命中卡摘要里关键词高亮位置正确、不截断半个字。

## 7. 引用定位滚动

- **为什么 headless 不可信**：`document_open_view` 打开源文档后 `scrollIntoView` 的滚动容器在 WKWebView 可能是 `.content-scroll` 或 `.cm-scroller`（预览 / 编辑两态不同），且受第 3 条锚定补偿影响；headless 只验证逻辑命中，不验证真机滚动落点。
- **确认方法**：真机分别在预览态与编辑态点引用 chip，确认滚动到目标标题 / 块且光标不乱跳；未知锚点回顶后无残留提示（重复点不累积）。

---

**执行环境**：macOS WKWebView（Tauri 2），`npm run tauri dev`。headless 证据（截图 / 状态断言）见 `.artifacts/2939/`，仅作防退化守卫，不作真机验收证据。
