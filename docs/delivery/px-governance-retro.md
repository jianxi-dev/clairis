---
title: "样式层 px 字面量专项复盘（B7 / Q5）"
type: delivery
status: accepted
last_updated: 2026-11-29
source_of_truth: supporting
---

# 样式层 px 字面量专项复盘（B7 / Q5）

> 对应 change `px-literals-governance-v1`（spec issue #1822 / 票 #1823–#1826）。这是交付复盘（supporting），功能行为真相源仍以 `openspec/specs/` 与 `docs/design/system/spec.md` 为准。

## 一句话结论

闭环跑通了。样式层 px 从 1184 降到 1019，4px 与 8px 在间距、圆角两类归零，基线锁死，三处门禁接线。计划 §Q5 的三条完成判据（高频值替换完成、基线下降并锁死、一份两页复盘）全部满足，B7「治理示范」由 ⬜ 转 ✅。

## 口径

- **算**：`src/**/*.css` 里的 px 字面量，排除 `src/styles/tokens.css`。实测覆盖 7 个文件（`editor` / `doc-property` / `search-float` / `reader` / `primitives` / `player` / `print`）。
- **不算**：TS/TSX 内联 px 333 处只报告、不进总量、不设栅栏。布局常量常参与数值计算（如 `const gap = 8` 再乘倍率），强行 token 化会破坏可读性与类型推断，留待后续专项。
- **为什么剥注释**：`editor.css` 注释里有「扩大命中区到 ≥ 16px，视觉条仍只有 4px」这类描述句，直接 grep 会把文档算成代码。剥离注释后统计才是真实字面量，与 `check-tokens.mjs` 的 `stripComments` 同构。
- **为什么排除 `tokens.css`**：它是刻度定义源（`--radius-4: 4px` 这类定义必须写字面值），纳入会造成「定义即违例」的自指循环。与 Q0 色值检查豁免 `tokens.css` / `tokens.ts` 同构。

## 数字

前后对照（原始 grep 含注释 → 剥注释 → 替换 + 基线锁死）：

| 阶段 | 样式层总量 | 不同取值 | 4px | 8px |
|---|---|---|---|---|
| 原始 grep（含注释） | 1257 | 96 | 106 | 92 |
| 剥注释后（`check-px --report`） | 1184 | 91 | 102 | 89 |
| 替换 + 基线锁死后 | 1019 | 91 | 8 | 18 |

按属性分类（替换前 → 替换后）：

| 类别 | 替换前 | 替换后 | 说明 |
|---|---|---|---|
| spacing | 412 | 281 | 4/8px 全量替换 |
| radius | 68 | 34 | 4/8px 全量替换 |
| size | 272 | 272 | 容器尺寸不入刻度，不动 |
| border | 4 | 4 | 发丝线语义，不入刻度 |
| other | 428 | 428 | 阴影 / 位移，不入刻度 |

4px / 8px 明细：

| 值 \| 类别 | 替换前 | 替换后 |
|---|---|---|
| 4px \| spacing | 67 | 0 |
| 8px \| spacing | 64 | 0 |
| 4px \| radius | 27 | 0 |
| 8px \| radius | 7 | 0 |
| 4px \| size | 4 | 4 |
| 4px \| other | 4 | 4 |
| 8px \| size | 12 | 12 |
| 8px \| other | 6 | 6 |

替换规模：160 条声明 / 165 个值；样式层 `var(--space-4/8)` 与 `var(--radius-4/8)` 引用合计 200 处。剩余 4px 8 处、8px 18 处全部落在 size 与 other 两类，属尺寸与阴影位移，按规范不动。

## 五步闭环

1. **扫描**：`node scripts/check-px.mjs --report`。产物是按值 / 按类 / 按文件的量化报告，恒退 0。算过的标准是报告能复现 1184 / 91，且注释内 px 不计入。
2. **量化**：`scripts/px-baseline.json` 快照（`total` / `byClass` / `byValue` / `files`）。算过的标准是快照与同次报告逐字一致，`version` 为 1。
3. **分批修**：4/8px 值等价替换。间距类改引 `var(--space-4/8)`，圆角类改引 `var(--radius-4/8)`；负值（`-4px` 等位移）与 sizing 保留字面量。算过的标准是计算样式探针证明替换前后同元素 `padding` / `gap` / `border-radius` 相等。
4. **规则沉淀**：`tokens.css` 落 `--space-4: 4px` / `--space-8: 8px`，`tokens.ts` 同步键集；`spec.md` §1 的「尚未定义」supersede 为已落地，§3 补一行落地状态。算过的标准是 `check-tokens` 的 B 检查（两处键集相等）全绿。
5. **栅栏**：`check-px.mjs` 转强制，三判据（总量 / 分类 / 新文件）任一超基线即退 1；`--update-baseline` 只减不增，总量上升拒写。接线三处：`verify.sh` 3g、CI `Px gate`、pre-commit 快速档。算过的标准是注入 `padding: 4px` 必退 1 并点名 `file:line`。

## 可复制到下一个专项

命令级序列，可直接照抄：

1. 选定面（如 `src/**/*.css` 或 `src/**/*.tsx`）。
2. 写扫描器并支持 `--report`（只读、恒退 0、按属性 / 域分类、剥注释）。
3. 定基线：`--update-baseline` 生成快照，与同次 `--report` 核对一致。
4. 按属性 / 域分批替换为 token，每批跑计算样式探针证明值等价。
5. 重锁基线：`--update-baseline`，只减不增。
6. 接三处门禁：`verify.sh` 一段、CI 一个 step、pre-commit 快速档。
7. 注入必红验证：在纳管面加一处违规，确认退 1 且点名位置。
8. 复盘：口径 / 前后数字 / 方法 / 可复制步骤 / 遗留。

替换什么：高频、语义属刻度、值等价可证的取值（如此次的 4px / 8px 间距与圆角）。不替换什么：负值（位移语义）、尺寸（容器宽高）、发丝线（边框宽度）。

## 遗留

- `--space-2/6/10/12/16/24` 与 `--fs-*` 未落地，仍以 `spec.md` §3 字面值为准，不假装 token 已存在。
- TS/TSX 内联 px 333 处只报告，未设栅栏。
- `1px` 214 处按 `spec.md` §3「不进入刻度的值」不 token 化（发丝线与边框，语义固定）。
- 负值 19 处保留字面量（`-4px` 位移，非间距刻度）。

## 两条教训

**并行 worktree 端口陷阱。** 计算样式探针先用 1437，`getComputedStyle` 读 `--space-4` 得到空串，看起来像 token 没落地。`lsof -p` 查明该端口的 dev server cwd 是 `clairis-wt-ui-primitives`（另一个 worktree），`reuseExistingServer` 复用了旧代码。换空闲的 1439 并核验 cwd 后通过。并行 track 越多，「跑了但跑错代码」越容易发生，端口必须先验 cwd 再用。

**自报绿灯不可信。** 首版栅栏的违规列表按文件字典序取前 40 行，`doc-property.css`（226 处）吃满 cap，注入 `editor.css` 时违规列表不点名该文件，而验收判据要求打印 `file:line`。独立复核发现后改为「增长文件优先 + 增量摘要 + 尾部命中」，并加自检 `(n)` 锁定该行为：只列相对基线增长的文件，按 delta 降序，文件内取尾部命中。自检通过不等于交付判据成立，判据要独立复核。
