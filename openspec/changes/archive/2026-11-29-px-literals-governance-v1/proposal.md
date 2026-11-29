## Why

样式层 `src/styles/*.css`（不含 `tokens.css`）实测 **1257 处 px 字面量 / 96 种取值**：`1px` 214、`2px` 126、`4px` 106、`8px` 92、`12px` 81……。设计系统 `docs/design/system/spec.md` §3 早已定下间距刻度 `--space-2/4/6/8/10/12/16/24`，但 §1 同时写明「token 名称是目标……尚未在 `tokens.css` 定义」。规范与实现之间因此缺一条可机检的收敛通路：改间距只能逐文件搜字面值，新代码继续写裸 px 无人可拦，品质线也缺一个能复制的专项治理样板。

计划 `docs/delivery/plans/malleability-delivery-plan.md` §Q5 是 B7 治理示范的唯一剩余项，完成判据为「首期高频值替换完成；基线数字下降并锁死；一份 2 页专项复盘」。

## What Changes

- **量化**：新增 `scripts/check-px.mjs`，先 report-only 扫描 `src/**/*.css`（排除 `src/styles/tokens.css`），剥离注释后按属性类别（间距 / 圆角 / 宽高 / 其他）分类，输出按值、按类、按文件的报告，并生成 `scripts/px-baseline.json` 快照。TS/TSX 内联 px 只进报告，不设栅栏。
- **token 化**：`tokens.css` 落 `--space-4: 4px` / `--space-8: 8px`（与 §3 一致），同步 `tokens.ts` 键集；样式层间距类 `4px/8px` 改引 `var(--space-4/8)`，圆角类改引既有 `var(--radius-4/8)`。值等价，计算样式不变。
- **锁死**：`check-px.mjs` 转强制模式——样式层总量或分类超出基线、或新增含 px 的 CSS 文件即退 1；接 `verify.sh`（新增 3g）、CI `verify` job、pre-commit 快速档；`--update-baseline` 只允许基线下降。
- **复盘**：新增 `docs/delivery/px-governance-retro.md`（2 页），记录口径、前后数字、方法、可复制步骤。
- **规格**：`spec.md` §1 的「尚未定义」改为已落地，§3 补落地状态；`ui-quality` 新增 UQ-5。

## Capabilities

### New Capabilities

（无。本 change 扩展既有 `ui-quality` 能力。）

### Modified Capabilities

- `ui-quality`：新增 UQ-5（样式层 px 字面量纪律：token 化、基线栅栏、只减不增、门禁接线、值等价）。

## Impact

- 脚本：`scripts/check-px.mjs`（新）、`scripts/px-baseline.json`（新）。
- 样式：`src/styles/tokens.css`（+2 个间距 token）、`src/styles/tokens.ts`（+2 键）；`src/styles/{editor,doc-property,search-float,reader,primitives,player,print}.css` 的值等价替换。
- 门禁：`scripts/verify.sh` 新增 3g、`.github/workflows/ci.yml` 新增 Px gate、`.husky/pre-commit` 新增快速档。
- 文档：`docs/design/system/spec.md` §1/§3、`docs/delivery/px-governance-retro.md`（新）、计划与 requirements-status 状态行。
- 数据面：触及 `src/styles/tokens.css`（命中路径信号），六栏表见 `design.md`「数据面」；本 change **不新增任何用户可配置面**，只新增设计刻度变量。
- 视觉：**无可见变化**。替换为值等价 token（`--space-4: 4px`），并以计算样式探针证明替换前后同元素计算值相等。票面标 `no-ui-impact`。
- 需求输入门（L-1）：纯基建 + `no-ui-impact`，豁免。
