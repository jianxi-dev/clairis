# 设计 — px-literals-governance-v1

## 1. 扫描口径（为什么是 CSS-only）

计划原文写「样式层 px 字面量（实测 1247 处 / 80 种取值）」。以当前仓库复测：`src/**/*.css` 去 `tokens.css` 得 **1257 处 / 96 种**，与计划数字差 10 处 / 16 种（近期 UI 批次新增）。这个数字与「样式层」语义吻合，因此口径定为：

- **纳入**：`src/**/*.css`，排除 `src/styles/tokens.css`。
- **排除理由**：`tokens.css` 是刻度定义源（`--radius-4: 4px` 这类定义必须写字面值），纳入会造成「定义即违例」的自指循环。与 Q0 的色值检查豁免 `tokens.css` / `tokens.ts` 同构。
- **只报告不设栅栏**：`src/**/*.ts|tsx` 内联 px（实测 520 处）。布局常量常参与数值计算（如 `const gap = 8` 再乘倍率），强行 token 化会破坏可读性与类型推断；首期只量化，留待后续专项。
- **注释剥离**：与 `check-tokens.mjs` 的 `stripComments` 同构。`editor.css` 的注释里有「视觉条仍只有 4px」「8px 间距」等描述句，直接 grep 会把文档算成代码。剥离后统计才是真实字面量。

## 2. 分类规则（决定能否安全 token 化）

按声明属性名分类，而不是按值：

| 类别 | 属性模式 | 首期处理 |
|---|---|---|
| `spacing` | `padding*` / `margin*` / `gap` / `row-gap` / `column-gap` / `inset` / `top` / `right` / `bottom` / `left` | 4/8px → `--space-4/8` |
| `radius` | `border-radius` / `border-*-radius` | 4/8px → `--radius-4/8`（已存在） |
| `size` | `width` / `height` / `min-*` / `max-*` / `flex-basis` | 不动（容器尺寸不是间距刻度） |
| `border` | `border*-width` | 不动（发丝线语义，§3 明确不入刻度） |
| `other` | `transform` / `box-shadow` / 其余 | 不动（阴影与位移不是间距刻度） |

当前分类实测（原始 grep，未剥注释）：`4px` 间距 67 / 圆角 27 / 其他 7 / 宽高 4；`8px` 间距 64 / 圆角 7 / 其他 17 / 宽高 12。故首期可安全替换集合 = 间距 131 + 圆角 34。

**语法安全边界**：`var()` 不能用于 `@media` / `@container` / `@supports` 的条件值，也不能用于 `@keyframes` 名。已核验这三个位置在 4/8px 上零命中；替换只作用于声明块内的属性值，不做全文替换。

## 3. token 落地（为什么只落 4/8 两档）

`spec.md` §3 的刻度是规范值；计划首期只要求高频 `4px/8px`。若一次性把 8 档全落进 `tokens.css`，会引入 6 个零消费者的 token（违反最小改动与「不建无消费者的面」的同一取向）。因此：

- `tokens.css` `:root` 增 `--space-4: 4px;` `--space-8: 8px;`，注释标明「首期刻度；其余档随触及迁移，见 spec §3」。
- `tokens.ts` 的 `TOKEN_NAMES` 同步增 `"space-4"` / `"space-8"`。Q0 的 B 检查要求两处键集相等，缺一即红。
- `spec.md` §1 的「token 名称是目标……尚未定义」supersede 为「间距刻度 `--space-4/8` 已落地；其余档按需落地」；§3 表下补一行落地状态。
- 值等价：`--space-4` 的定义值就是 `4px`，因此 `padding: 4px` → `padding: var(--space-4)` 的计算值不变。这是「无 UI 变化」的根据，不是承诺。

## 4. 栅栏规则（只减不增）

`check-px.mjs` 默认强制，`--report` 只读，`--update-baseline` 写基线。判定：

1. 全局样式层总量 `total > baseline.total` → 退 1。
2. 任一分类 `byClass[k] > baseline.byClass[k]` → 退 1（防止把圆角字面量换成等量的间距字面量后总量持平）。
3. 基线中不存在的 CSS 文件出现 px → 退 1（新文件必须零 px 起步）。
4. `--update-baseline` 写入前校验：新总量必须 `<=` 旧总量，否则拒写退 1（除非显式 `--force`，供故意放宽时留痕）。
5. `--report` 恒退 0，供复盘取数。

基线结构：`{version, generatedAt, scope, total, byClass, byValue, files:{path:{total,byClass}}}`。`byValue` 只作报告（不参与栅栏判定），避免「换一种取值就绕过」。

## 5. 门禁接线

| 位置 | 命令 | 期望 |
|---|---|---|
| `scripts/verify.sh` | 新增「3g. Px Gate」→ `node scripts/check-px.mjs` | 全量强制 |
| `.github/workflows/ci.yml` `verify` job | 新增 `Px gate` 步骤 | 全量强制 |
| `.husky/pre-commit` | `node scripts/check-px.mjs --only=css`（只扫 CSS，<1s） | 快速档 |

`--only=css` 与默认行为一致（栅栏本来就只扫 CSS），保留该开关是为了让 pre-commit 的意图显式，并给未来扩展 ts 报告留出口。

## 数据面

本 change 的文本触及 `src/styles/tokens.css`，命中 `docs/agents/data-surface.md` §二 路径信号（`DATA_SURFACE_PATHS` 含 `src/styles/tokens.css`）。判定：这是**设计刻度词表的扩容**，不新增任何用户可配置面、不新增 AI 可写面、不改变任何既有面的合并/快照语义。按下表填六栏（误报优先原则）：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | `design-system:§3` | — | 间距刻度先有条款再落 token；值必须与 §3 表逐字一致 |
| 存储 | `src/styles/tokens.css` | `--space-4` | token 唯一定义源；只加不改既有值 |
| 校验 | `scripts/check-tokens.mjs` | `checkB` | `tokens.ts` 键集 == `tokens.css` 变量集，缺一即退 1 |
| 桥接 | `src/styles/tokens.ts` | `TOKEN_NAMES` | 类型化键集，供 TSX 内联样式经 `tokenVar()` 引用 |
| 消费 | `src/styles/editor.css` | `var(--space-4)` | 样式层只引变量，不再写 4px 字面值 |
| 回滚 | `src/styles/tokens.css` | `--space-4` | 值等价替换；revert 本 change 的提交即恢复字面量，无运行时状态或快照参与 |

`diff` 模式在 G1 出口运行（那时 `var(--space-4)` 已真实存在）。

## 7. 偏差与不做

- **偏差（非遗漏）**：计划写「Q0 的 A 检查加 px 基线只减不增」。实现上把 px 栅栏放在独立的 `check-px.mjs` 而不是塞进 `check-tokens.mjs`：色值与尺寸是两类语义，混在一个脚本里会让 `--only=A` 的 pre-commit 快速档语义变模糊，也会让 `token-baseline.json` 与 px 基线互相污染。两者共享同一「基线只减不增」纪律，接线位置并列（3c / 3g）。
- **不做**：TS/TSX 内联 px 强制化；`--space-2/6/10/12/16/24` 与 `--fs-*` 批量替换；`1px` / `3px` / `5px` / `14px` / `20px` / `22px`；任何视觉改版。
- **风险与缓解**：165 处替换的最大风险是语法误伤（在非声明上下文插 `var()`）。缓解＝按声明块解析替换、剥离注释、替换后 `check-tokens` B 全量校验每个 `var(--x)` 有定义、`npx tsc` + `npm test` + `playwright` 全绿、计算样式探针比对。
