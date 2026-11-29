# Tasks

## 1. 量化：check-px report-only + 基线快照

- [ ] 1.1 新增 `scripts/check-px.mjs`（剥离注释、按属性分类、`--report` / `--update-baseline` / `--only=css`），生成 `scripts/px-baseline.json`；报告覆盖 7 个 CSS 文件并排除 `tokens.css`，TS/TSX 只报告；新增脚本自测（注入 4px → 计数 +1；注释内 px 不计）。

## 2. 高频值 token 化（4px / 8px）

- [ ] 2.1 `tokens.css` 落 `--space-4/8` + `tokens.ts` 同步键集 + `spec.md` §1 supersede 与 §3 落地状态；样式层 spacing 类 4/8px 改引 `var(--space-4/8)`、radius 类改引 `var(--radius-4/8)`，共 ≥165 处值等价替换；计算样式探针证明替换前后同元素计算值相等。

## 3. 基线锁死（栅栏 + 接线）

- [ ] 3.1 `check-px.mjs` 转强制（总量/分类/新文件三判据 + `--update-baseline` 只许下降）；接 `verify.sh` 3g、CI `verify` job、pre-commit 快速档；基线锁定到替换后总量；注入 `padding: 4px` 必退 1。

## 4. 两页复盘与状态收口

- [ ] 4.1 新增 `docs/delivery/px-governance-retro.md`（2 页：口径 / 前后数字 / 方法 / 可复制四步 / 遗留）；更新计划 §Q5 状态与 `docs/delivery/requirements-status.md`。
