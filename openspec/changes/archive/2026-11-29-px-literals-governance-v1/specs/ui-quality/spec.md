## ADDED Requirements

### Requirement: UQ-5 样式层 px 字面量纪律

`src/styles/` 下的 CSS SHALL 以设计刻度 token 取代 px 字面量，并以基线栅栏锁定存量。首期 SHALL 落地 `--space-4` / `--space-8` 两个间距 token（值 SHALL 与 `docs/design/system/spec.md` §3 逐字一致），并 SHALL 将样式层「间距类」与「圆角类」的 `4px` / `8px` 字面量替换为对应 token 引用。替换 SHALL 值等价：同一元素在替换前后 `padding` / `gap` / `border-radius` 的计算值 SHALL 相等。栅栏 SHALL 覆盖 `src/**/*.css` 并排除 `src/styles/tokens.css`；样式层 px 总量、任一分类计数、以及新增含 px 的 CSS 文件 SHALL NOT 超过基线。TS/TSX 内联 px SHALL 只进报告，不设栅栏。

#### Scenario: 新增 px 字面量被拒

- **WHEN** 在任一 `src/styles/*.css` 声明里新增一处 `padding: 4px`
- **THEN** `node scripts/check-px.mjs` SHALL 退 1，并打印该 `file:line`

#### Scenario: 基线只减不增

- **WHEN** 样式层总量高于 `scripts/px-baseline.json` 的 `total`
- **THEN** 栅栏 SHALL 退 1；`--update-baseline` 在总量上升时 SHALL 拒写并退 1

#### Scenario: token 值等价

- **WHEN** 对任一被替换元素读取 `getComputedStyle` 的 `padding` / `gap` / `border-radius`
- **THEN** 计算值 SHALL 等于替换前的字面量（如 `4px`），不得出现 `var(...)` 未解析或空值

#### Scenario: 门禁接线在位

- **WHEN** 查看 `scripts/verify.sh`、`.github/workflows/ci.yml` 与 `.husky/pre-commit`
- **THEN** 三者 SHALL 分别含「3g. Px Gate」段、`check-px` 步骤与 `check-px` 快速档调用

#### Scenario: token 键集对账不回退

- **WHEN** 运行 `node scripts/check-tokens.mjs`
- **THEN** A/B/C SHALL 全绿（`tokens.ts` 键集包含 `space-4` / `space-8`，且无异味对比度回退）
