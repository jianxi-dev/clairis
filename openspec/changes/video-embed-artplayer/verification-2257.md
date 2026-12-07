# 全量验证归因 — 票 #2257（video-embed-artplayer/3.1）

日期：2026-12-08
worktree：`/Users/mason/ToHighs/clairis-video-verify`（分支 `chore/video-embed-verify-2257`，基线 `origin/main` = d63a5397）
对照主干：`/tmp/verify-main-2257`（detached `origin/main` d63a5397）
端口：本 worktree 1436（dev server cwd 已核为 clairis-video-verify）；主干 1437（cwd 已核为 /tmp/verify-main-2257）

## 1. 门禁结果

| 阶段 | 结果 |
|---|---|
| TypeScript | 通过 |
| ESLint | 失败：66 warning（0 error），阈值 50 |
| Unit tests | 通过 |
| CSS manifest | 通过 |
| Docs governance | 通过 |
| Token gate | 通过 |
| Interaction gate | 通过 |
| Icon gate | 通过 |
| Surface constants | 失败：`src/lib/shortcuts.ts:79` FALLBACK_SHORTCUTS 63 项 vs 基线 62 |
| Px gate | 通过：1032 处（基线 1032） |
| Rust | 通过 |
| E2E Browser | 失败：100 failed / 2002 passed / 3 flaky / 18 skipped |
| E2E Tauri Mock | 失败：6 failed / 144 passed |

`bash scripts/verify.sh` 退出码 = 1（非 0）。

## 2. 逐项归因（纯净主干对照）

判定口径：同一用例在主干同端口复现同一失败 ⇒ 既有/环境；主干通过而本 worktree 失败 ⇒ 本票回归。

### 2.1 ESLint（66 warning）

- 主干复跑：`npx eslint src/ --max-warnings 50` 同为 **66 problems (0 errors, 66 warnings)**，退出码一致。
- 结论：**既有**，非本票引入。

### 2.2 Surface constants（63 vs 62）

- 主干复跑：`node scripts/check-surface-constants.mjs` 同为 `FALLBACK_SHORTCUTS 硬编码 63 项，基线 62 项`。
- 结论：**既有**，非本票引入。

### 2.3 E2E Browser（100 failed）

- 主干复跑：**101 failed / 1998 passed / 6 flaky / 18 skipped**（同量级）。
- 失败清单集合对照：交集 **99** 条；仅本 worktree 失败 1 条，仅主干失败 8 条。
- 仅本 worktree 失败的 1 条：`e2e/menu-floating.spec.ts:105`（右键菜单面板/行几何与阴影等于 --shadow-menu 探针）。单独复跑该 spec：本 worktree 2 failed、主干同 spec 亦 2 failed（同两条：105 与 164）⇒ **环境性抖动**，非回归。
- 失败签名以 30s `Test timeout` 为主（136 处），叠加少量 `net::ERR_CONNECTION_REFUSED`（15 处），属并行 worktree 争用下的环境性失败（batch21 已归因同类）。
- 结论：**既有/环境**，无本票回归。

### 2.4 E2E Tauri Mock（6 failed）

主干复跑失败清单与本 worktree **完全一致**：

- `e2e/tauri/html-toolbar-surface.spec.ts:80 / 87 / 94`
- `e2e/tauri/keybindings-surface.spec.ts:109`
- `e2e/tauri/pane-scale.spec.ts:1269 / 1293`

（主干另多 1 条 `reading-view.spec.ts:113`，为主干侧抖动。）

结论：**既有/环境**，非本票引入。

## 3. 本 change 交付用例

本 change 新增/相关的 22 条 e2e 全部通过（11.6s）：

- `e2e/edit-video-artplayer-2254.spec.ts`
- `e2e/container-video-artplayer-2256.spec.ts`
- `e2e/container-video-evidence-2256.spec.ts`
- `e2e/floating-preview-video-hydrate.spec.ts`
- `e2e/video-embedded-unify.spec.ts`

## 4. 规格校验

`openspec validate video-embed-artplayer --strict` ⇒ `Change 'video-embed-artplayer' is valid`，退出码 0。
`openspec status --change video-embed-artplayer --json` ⇒ `isComplete: true`。

## 5. 结论

- 自动化门禁中，本票引入的代码未造成任何回归；所有失败项均在纯净主干复现。
- 既有失败（ESLint 66 warning、surface-constants 63/62、浏览器层环境性超时、tauri-mocked 6 条）为仓库/环境存量问题，需独立于本票处理。
- 真机手点项（编辑态视频控制条、覆盖层定位与滚动跟随、容器内视频、悬浮预览、海报首帧）**未执行**，需用户在 WKWebView 真机逐项确认。
