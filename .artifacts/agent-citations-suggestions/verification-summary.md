# agent-citations-suggestions —— 3.1 全链汇验与证据汇总

日期：2026-12-19 ｜ 基线 main：`a08f7941`（2.8 合并后）｜ 汇验分支：`feat/agent-citations-3-1-integrate-verify`

## 1. 全链汇验 e2e

命令（PW_DEV_PORT=1450，复用本 worktree dev server）：

```
PW_DEV_PORT=1450 npx playwright test e2e/agent-citations-suggestions-e2e.spec.ts
→ 2 passed (4.7s)
```

覆盖链路（`e2e/agent-citations-suggestions-e2e.spec.ts`）：

1. **全链 A**：DOCX 当前文档问答 → 引用 chip 点击定位 `[data-biaoyue-anchor=blockKey]`；切到 XLSX 提问 → 证据 locator `sheet+range` 跟随当前文档、chip 定位工作表；切到 DRAWIO 提问 → `page:page1` 锚点定位页签；随后新建会话 / 切回默认会话 / 刷新页面 → 会话消息恢复。断言全程 `[data-agent-sidebar]` 不含 `[[ev:` 残留。
2. **全链 B**：Markdown 生成建议卡 → 接受（单次 CM6 事务，文档 body 等于 afterText）→ `Meta+z` 一步 undo 回到 beforeText；另一份文档先生成建议、用户输入新文本后再接受 → 状态 `stale` 且用户编辑保持、不被覆盖。

既有分票 e2e 回归（2.8 合并前）：`agent-citations` / `agent-suggestion-apply` / `agent-suggestions` / `agent-current-doc-qa` / `agent-evidence` / `agent-sessions` / `agent-progress` / `agent-sidebar` 共 **31 passed (13.6s)**。

## 2. 每张 ui-surface 票 state-coverage 汇总

汇总文件：`.artifacts/agent-citations-suggestions/state-coverage-summary.json`（明细由各票 `.artifacts/<票号>/state-coverage.json` 读取）。

| 票 | 状态数 | 状态清单 |
|---|---|---|
| 2.1 #2858 | 5 | sidebar-global-column / sidebar-default-width / sidebar-drag-clamp / sidebar-fold-persist / legacy-ai-removed |
| 2.2 #2859 | 7 | multi-session-create / session-switch-isolation / session-rename / session-delete / session-persist-reload / context-chips-update / cmd-k-continue |
| 2.3 #2860 | 8 | progress-visible / progress-cleared / cancel-pending / cancelled-message / cancel-then-resend / background-running / background-cancelled / progress-text |
| 2.4 #2861 | 4 | evidence-card-saved / snapshot-frozen / evidence-card-deleted / evidence-pack-sent |
| 2.5 #2862 | 4 | docx-qa / xlsx-qa / drawio-qa / workspace-search-unknown |
| 2.6 #2863 | 4 | suggestion-card / suggestion-rejected / suggestion-restored / suggestion-docx-only |
| 2.7 #2864 | 4 | suggestion-accepted / suggestion-stale / suggestion-target-closed / suggestion-batch-hunk |
| 2.8 #2865 | 4 | citation-chip-located / unknown-anchor-notice / citation-notice-dismissed / illegal-citation-stripped |

合计 **40 态**，每票 ≥4 态、全部 `assertion=passed`。状态判定断言为文本相等 / 状态往返（pending→accepted/rejected/stale）/ 渲染与 computed 状态，元素存在型断言数 = 0（元素定位仅用于取值与操作）。

抄录命令原始输出见 `state-coverage-summary.json` 与 `cw-evidence-raw.txt`。

## 3. 归档原始输出（`.artifacts/agent-citations-suggestions/`）

- `cw-evidence-raw.txt`：`./scripts/cw-evidence.sh doctor` 原始输出（python3/ffmpeg/ffprobe/屏幕捕获探测）。
- `cw-vision-raw.txt`：`./scripts/cw-vision.sh doctor` 原始输出（python3/ffmpeg/frame 可用、describe/analyze 后端就绪）。
- `e2e-integration-output.txt`：3.1 全链 e2e 原始运行输出（2 passed, 4.7s）。
- `build-output.txt`：`npm run build` 原始输出（exit 0，`✓ built in 7.84s`）。
- `state-coverage-summary.json`：每票状态与通过数汇总。
- 截图证据：`checkpoint-full-chain.png`、`full-chain-stale.png`、`e2e-01-docx-qa-citation.png`、`e2e-04-suggestion-accepted.png`。

## 4. 真机确认清单（WKWebView；**需真机确认**）

> 依据 AGENTS.md：WKWebView 的字体度量 / 焦点 / 滚动锚定差异在 headless 不复现；以下条目**需真机确认**，headless e2e 仅作防退化守卫，不作为真机验收证据。

- [ ] **WKWebView 字体度量（需真机确认）**：DOCX 预览（标题/列表/表格）、XLSX 网格行高列宽、DRAWIO 标签文字在 WKWebView 与 Chromium 的字形/换行/度量一致；引用 chip 与建议卡文本不溢出。
- [ ] **焦点（需真机确认）**：点击引用 chip 定位后焦点可达目标节点；接受建议后 `⌘Z` 对 CM6 生效（一步撤销回 beforeText）；侧栏关闭/重开与输入框焦点恢复。
- [ ] **滚动（需真机确认）**：`scrollIntoView({block:"start"})` 在 WKWebView 的锚点顶部偏移、文档顶部回退、`.cm-scroller` 滚动锚定（编辑/接受建议时视口不跳变）。
- [ ] **hover（需真机确认）**：建议卡接受/拒绝、证据卡删除、引用 chip、提示条关闭按钮的悬停态与 pointer 命中；确认不被 lamp-pet 浮层遮挡（2.3/2.8 已各修复一次遮挡，真机复核）。

真机复跑入口：`npm run tauri dev`，按上表四类逐项手工确认并截图归档。

## 5. QG-6 集成 checkpoint 记录（change 共 11 票，每完成 ≤4 票一次）

1. **Checkpoint 1（1.1 #2856 / 1.2 #2857 / 2.1 #2858 / 2.2 #2859 合并后，main `b854f0e2`）**
   - 构建/打开：合入 main 的 vite/tsc 与 e2e（agent-sidebar / agent-sessions）通过。
   - **用户现在能看到什么**：工作区右侧出现唯一的全局 Agent 边栏（默认 360px、可拖拽 280–560 并记忆）；可新建/切换/重命名/关闭多个会话并刷新恢复；上下文 chips 随当前文档/选区/浏览器页签更新；`⌘⇧A` 与窗格右侧图标开合；旧小窗/停靠/状态栏星芒已移除。截图：`.artifacts/2858/`、`.artifacts/2859/`。
2. **Checkpoint 2（2.3 #2860 / 2.4 #2861 合并后，main `c63c7c65`）**
   - 构建/打开：e2e agent-progress（4）、agent-evidence（4）通过。
   - **用户现在能看到什么**：发送后右栏出现阶段/工具进度与「取消」（点取消后无后续工具调用并显示已取消、后台会话条仍带运行提示）；发送瞬间冻结上下文快照；右栏出现证据卡列表，可将选区「存为证据卡」并删除，证据包仅含系统+证据+问题。截图：`.artifacts/2860/`、`.artifacts/2861/`。
3. **Checkpoint 3（2.5 #2862 / 2.6 #2863 / 2.7 #2864 / 2.8 #2865 合并后，main `a08f7941`）**
   - 构建/打开：e2e 31 passed（current-doc-qa、suggestions、suggestion-apply、citations + evidence/sessions/progress/sidebar 回归）。
   - **用户现在能看到什么**：打开 DOCX/XLSX/DRAWIO 即可提问当前文档（无需 source/索引），回答带引用 chip，点击定位对应锚点，未知锚点回文档顶部并给出可关闭提示，非法引用被剥离并显示告警；Markdown 文档生成建议卡（before/after），可接受（单事务+一步撤销）、拒绝或过期（stale）；会话与建议/证据卡刷新后恢复。截图：`.artifacts/2862/`–`.artifacts/2865/`。
4. **Checkpoint 4（3.1 全链汇验，当前分支基于 main `a08f7941`）**
   - 构建/打开：`npm run build` exit 0（`✓ built in 7.84s`，日志 `build-output.txt`）；全链 e2e **2 passed**（日志 `e2e-integration-output.txt`，截图 `checkpoint-full-chain.png`、`full-chain-stale.png`）。
   - **用户现在能看到什么**：同一会话内 DOCX→XLSX→DRAWIO 问答与引用 chip 连续定位、切换文档证据随当前文档更新；随后新建/切回会话并刷新，消息恢复；Markdown 生成建议后接受可一步撤销，用户先编辑则接受置 stale 且保留用户文字。
