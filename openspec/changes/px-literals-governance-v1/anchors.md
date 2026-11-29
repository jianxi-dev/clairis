# 验收锚点 — px-literals-governance-v1

锚点来源：计划 `docs/delivery/plans/malleability-delivery-plan.md` §Q5（四步做法 + 三条完成判据）；设计系统 `docs/design/system/spec.md` §3 间距刻度；实测起点见 spec issue #1822 的「量化基线」评论。

## R-1 量化扫描器与基线快照

UQ-5 报告层：`check-px.mjs` 先 report-only 量化，剥离注释、按属性分类，覆盖全部样式层 CSS 并排除 token 定义源。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 扫描范围恰为 7 个样式层 CSS 且排除 tokens.css | `node scripts/check-px.mjs --report` 的 `files` 键集合等于 `editor/doc-property/search-float/reader/primitives/player/print` 七个路径，不含 `src/styles/tokens.css`，且退出码为 0 | 计划 §Q5 步骤 1 / spec issue #1822 |
| A-1.2 | state-machine | 注释内 px 不计入统计 | 在 `editor.css` 注释里写一句「视觉条仍只有 4px」，重跑 `--report` 后 `byValue["4px"]` 与写前相等；删注释再跑仍相等 | 计划 §Q5 步骤 1 / `scripts/check-tokens.mjs:stripComments` |
| A-1.3 | exact | 基线快照与同次报告一致 | `node scripts/check-px.mjs --update-baseline` 写出的 `scripts/px-baseline.json` 的 `total` 等于同次 `--report` 打印的 `total`，`version` 为 1 | 计划 §Q5 步骤 3「数字进基线」 |

## R-2 高频值 token 化

UQ-5 token 层：`--space-4/8` 落地并与 §3 一致；样式层间距类与圆角类的 4/8px 字面量替换为 token，值等价。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 两个间距 token 落地且键集对账通过 | `src/styles/tokens.css` 含 `--space-4: 4px` 与 `--space-8: 8px`；`src/styles/tokens.ts` 的 `TOKEN_NAMES` 含 `"space-4"` 与 `"space-8"`；`node scripts/check-tokens.mjs` 退出码 0 | spec §3 / UQ-1 键集对账 |
| A-2.2 | exact | 间距类与圆角类 4/8px 命中归零 | `node scripts/check-px.mjs --report` 的 `byValueClass` 中，值 4px 与 8px 在 `spacing` 与 `radius` 两个类别下的四项计数均为 0；样式层 `var(--space-4)`、`var(--space-8)`、`var(--radius-4)`、`var(--radius-8)` 引用合计计数 ≥ 165 | 计划 §Q5 步骤 2 / spec §3、§5 |
| A-2.3 | exact | 替换值等价（计算样式相等） | 探针读取被替换元素的计算样式：`padding`、`gap`、`border-radius` 均等于替换前字面量（如 `4px` / `8px`），无空值、无未解析 `var(...)` | 计划 §Q5「完成判据」/ UQ-3 计算样式断言 |

## R-3 基线锁死与门禁接线

UQ-5 栅栏层：总量/分类/新文件三判据强制，`--update-baseline` 只许下降，三处接入。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 注入新增 px 必红 | 在任一 `src/styles/*.css` 声明里加 `padding: 4px` 后 `node scripts/check-px.mjs` 退 1 并打印该 `file:line`；移除后退 0 | 计划 §Q5 步骤 3 / UQ-5 Scenario 1 |
| A-3.2 | exact | 基线上升被拒写 | 以临时基线（`total` 减 1）跑 `--update-baseline` 时退 1 且不写盘；恢复真实基线后跑 `--update-baseline` 退 0 | 计划 §Q5「只减不增」 |
| A-3.3 | exact | 三处接线在位 | `scripts/verify.sh` 含「3g. Px Gate」；`.github/workflows/ci.yml` 含 `node scripts/check-px.mjs`；`.husky/pre-commit` 含 `scripts/check-px.mjs` | UQ-5 Scenario 4 / Q0 的 3c 接线同构 |

## R-4 复盘与状态收口

UQ-5 交付层：一份 2 页专项复盘，计划与需求台账同步。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 复盘文档存在且含前后数字 | `docs/delivery/px-governance-retro.md` 存在；含替换前总量 1257、替换后总量与 4px/8px 分类前后数字；含「扫描 → 量化 → 分批修 → 规则沉淀 → 栅栏」四步复述 | 计划 §Q5「完成判据」 |
| A-4.2 | exact | 计划与台账状态更新 | `docs/delivery/plans/malleability-delivery-plan.md` §Q5 状态为 ✅ 且 §0 总览 B7 行状态为 ✅；`docs/delivery/requirements-status.md` 含 `px-literals-governance-v1` 与 UQ-5 记录 | 计划 §0 / requirements-status 维护规则 |
