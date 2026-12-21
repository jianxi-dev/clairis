# QG-6 集成 checkpoint — data-sources-local-index 6.1（#2939）

> 节奏：change 共 14 票，每完成 ≤4 票执行一次「合并当前 main → 构建 → 浏览器打开一次 → 记录用户现在能看到什么」。
> 本文件是 6.1 的汇总记录；前序 checkpoint 见 `.artifacts/data-sources-local-index/qg6-checkpoint-{1,2,3}.md`。

## 条目 1 — 2026-12-21（第 13/14 票完成时）

**合并当前 main**：`7e83845b`（`feat(rail): 左栏默认钉住/窄窗折叠/手动隐藏记忆（≥960 自适应）(#2969)`），本 worktree 分支 `feat/ds-6-1-full-chain` 已跟踪到该提交，工作区干净。

**构建**：`npm run build` 成功（`✓ built in 5.79s`，仅 chunk >500kB 提示，无错误）。

**浏览器打开一次**：headless Chromium 打开 `http://localhost:1469`（dev server，`VITE_DEV_PORT=1469`），seed 一个源「甲」+ 就绪索引 + 资料树（根层自动展开、docs 已展开）+ workspace 命中，并点击「说明.md」打开正文。截图存 `.artifacts/2939/browser-open.png`（1440×900）。

**用户现在能看到什么**（可感知能力盘点）：

- **左栏资料段**：顶部数据源切换条显示「甲」+ 就绪状态点（绿）；其下搜索框占位「搜索当前数据源…」；资料树呈现「甲 → docs / 说明.md」，docs 已展开出「笔记.md」；段头为 资料 / 最近 / 收藏 / 分类（有源态，无「现在」）。
- **索引状态**：切换条状态点为「就绪」；设置页数据源行显示 已索引 3 · 失败 0 · 待处理 0。
- **源内搜索**：在搜索框输入关键词 → 命中经 `workspace_search` 返回，结果区显示「数据源检索 N 条」+ 命中卡（含来源源名分组）。
- **工作区问答**：右侧 Agent 侧栏顶部 source chip 显示「甲」；提问后回答带引用 chip（角标数字），点击 chip 经 `document_open_view` 打开源文档并定位到标题；未知锚点降级回文档顶部并显示单条「未找到引用锚点」提示。
- **正文**：点击资料树「说明.md」→ 打开预览，标题「说明」+ 正文「资料树根层文件。」。
- **归档 / 移除**：设置页归档后左栏切换条消失、资料树不残留、搜索占位回退「搜索本机文件」走 `search_documents`；移除经确认卡后配置清空。

**视觉探针**：`cw-vision.sh analyze` 输出显示画面 99.2% 亮色、主色 `#f0f0f0`、accent 0.14%（蓝紫 1036 / 红橙 782），与「纸面 + 强调色」的设计口径一致；`cw-vision.sh describe` 确认左栏排版层级（大标题「说明」+ 正文）与右下角悬浮按钮。原始输出见 `cw-vision.out`。

**证据工具链**：`cw-evidence.sh doctor` 显示 python3 / ffmpeg / ffprobe / libx264 / ass 均就绪，但屏幕捕获 `capture_ready: no`（终端未获「屏幕录制」权限），按脚本指引走 headless 文件协议（`cw-evidence.sh headless`），本票的运行时证据由 Playwright 截图 + 状态断言承担。原始输出见 `cw-evidence.out`。

## 汇验发现的回归与修复

| 发现 | 根因 | 修复 | 验证 |
|---|---|---|---|
| 设置页添加 / 归档 / 移除后，左栏切换条 / 资料树 / Agent chip 仍停在旧源列表 | `SettingsView` 写操作后只刷新自身本地 state，从不广播 `biaoyue:sources-changed`；rail 与 Agent 的共享 scope 依赖该事件（`useDataSourceScope`） | `refreshSources` 增加 `{ broadcast: true }` 选项，五个写操作（添加 / 设默认 / 归档 / 移除 / 重建索引）后 `setSourceList(list)` + `notifySourcesChanged()` | 全链 e2e 节点①②③⑤通过；数据源全套 42 态 + rail 既有 29 态回归全绿 |

## 真机确认

见 `machine-checklist.md`；WKWebView 相关项（字体 / 焦点 / 滚动 / 悬停 / 下载 / 高亮 / 引用定位滚动）headless 不可信，须在真机 `npm run tauri dev` 手动确认。
