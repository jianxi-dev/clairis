# 6.1 全量验证失败分类（#2234）

## 结论

**本批（editor-surface-batch21）零回归**。所有失败在 pristine `origin/main`（5479f5e2）上逐条复现，判定为既有 / 环境。

关键前提：本分支 `feat/full-verify-2234` HEAD = f2afe700，是 `origin/main`（5479f5e2）的**祖先**，无任何本批独有提交；`git diff HEAD origin/main` 仅 2 个 Rust 文件（`src-tauri/src/lib.rs`、`src-tauri/src/surfaces.rs`，默认层版本迁移），**零 TS/TSX/e2e 差异**。因此浏览器层失败不可能由本批引入。

## 环境根因

本机同时运行 14+ 个 sibling worktree 的 vite dev server。verify.sh 的 Playwright webServer 配置 `reuseExistingServer: true`，端口 1422 被其他会话反复占用 / 重启，导致运行中 dev server 被顶掉：

- 最终运行日志中 `net::ERR_CONNECTION_REFUSED at http://localhost:1422/` × 171、`ERR_CONNECTION_RESET` × 5（共 176 处），分布在整个浏览器层套件（行 2121–12633）。
- 两次全量运行失败数不一致（97F/5flaky vs 110F/108flaky），正是服务器被反复顶掉的抖动特征。
- 直接证据：单独重跑 batch21 相关 spec（干净端口 1433）→ **29 passed / 0 failed**。

## 失败分类表

| 组 | 规格 | main 对照（5479f5e2，端口 1429） | 判定 |
| --- | --- | --- | --- |
| ESLint | `npx eslint src/ --max-warnings 50` | 64 warnings（与 HEAD 逐字相同） | 既有 |
| Surface constants | `check-surface-constants.mjs` FALLBACK_SHORTCUTS 63 vs 基线 62 | 同样 63 vs 62 失败 | 既有 |
| Browser 层 | 97 failed / 5 flaky（首次） | 95 failed / 7 flaky | 既有（95 条失败集完全一致；另 2 条 reading-view、theme-shadow:72 在 main 的 flaky 列表内） |
| Tauri-mocked | 6 failed（html-toolbar ×3、keybindings ×1、pane-scale ×2） | 7 failed（同 6 条 + reading-view） | 既有（6 条逐条复现） |
| Px gate | `check-px.mjs` 1032/1032 通过 | — | 通过 |

### Browser 层集合对照

- HEAD 失败集 ∩ main 失败集 = 95（完全一致）
- 仅在 HEAD 失败：`e2e/tauri/reading-view.spec.ts:113`（滚动恢复，已知抖动）、`e2e/theme-shadow.spec.ts:72`（在 main 的 flaky 列表内）
- 仅在 main 失败：无

### Tauri-mocked 6 条（逐条复现于 main）

- html-toolbar-surface.spec.ts:80 / 87 / 94
- keybindings-surface.spec.ts:109
- pane-scale.spec.ts:1269 / 1293（#2043 搜索浮窗拖拽，既有已知）

## batch21 相关 e2e 隔离复跑（干净端口 1433 / 1434）

- 浏览器层：outline-height-adapt-2229 / outline-indicator-zoom-2232 / outline-elevation-2233 / callout-title-blank-menu-2230 / list-depth3-enter-2228 / restore-clean-backfill-2226 / tab-strip-blank-drag / startup-restore-2078 → **29 passed (15.8s)**
- tauri-mocked：pane-scale.spec.ts → 28 passed，2 failed（#2043 两条，与 main 一致，既有）

## 证据文件

- `verify-full.log`（首次全量，EXIT=1）
- `verify-final.log` / `verify-final-exit.txt`（最终全量，EXIT=1）
- `baseline-main/browser-main.log`（main 对照，95F/7flaky）
- `baseline-main/tauri-main.log`（main 对照，7F）
- `batch21-isolation.log`（29 passed）
- `tauri-batch21-isolation.log`（28 passed / 2 既有失败）

## 真机待确认（7 项，未手点）

右缘细线 / 重启蓝点 / 三层续写 / 大纲高度·指示条·分层 / 标注标题 / 关爱超大档 / 拖拽区浮层 —— 均待用户真机确认。
