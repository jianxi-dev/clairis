---
title: Orca UI 规范与开发工作流学习：如何让 Agent 按规范高质量交付
type: research
source_of_truth: supporting
status: draft
last_updated: 2026-12-20
---

# Orca UI 规范与开发工作流学习：如何让 AGENT 按规范高质量交付

> 日期：2026-12-13
> 对象：`/Users/mason/ToHighs/AI-doc/竞品分析学习/orca-main`（Orca 1.4.214 下载快照，无 `.git`）
> 动机：标月在 UI / 图标 / 交互规范执行上有严重问题，需要学习 Orca 如何让 agent 在开发过程中守住统一规范。
> 方法：一手读取 Orca 仓库源码与文档（AGENTS.md、CONTRIBUTING.md、docs/STYLEGUIDE.md 与 styleguide/ 五件、agents-md-refs/ 六件、.oplintrc.json、skills/ 与 skill-guides/、.github/workflows/ 48 个、docs/development.md、config/scripts/component-fixtures/）。所有引用带 `path:line`。
> 前置：`docs/research/competitors/orca-agent能力迁移分析.md`（agent 能力迁移）、`docs/research/technical/orca-plugin-management-analysis.md`（插件管理）。

---

## 第一部分：UI 规范

### 1.1 规范长什么样——「规则」与「数值」分离

Orca 的 UI 规范由 **1 个总纲 + 5 个按需深钻** 组成，全部在 `docs/`：

| 文件 | 行数 | 作用 |
|---|---|---|
| `docs/STYLEGUIDE.md` | — | 总纲：身份、token 纪律、组件规则、UX 规则、跨平台规则、**「本指南未覆盖时怎么办」** |
| `docs/styleguide/color.md` | 53 | 完整角色表、git decorations、列表行状态 |
| `docs/styleguide/components.md` | 121 | button / primitive-picker / tooltip / icon / shortcut-chip / form / scrollbar 规格 |
| `docs/styleguide/native-chat.md` | 30 | chat 字号与配色（**lint 强制的**） |
| `docs/styleguide/ux-rules.md` | 31 | 上述 UX 规则的**理由**（何时该偏离） |
| `docs/styleguide/ux-review-rubric.md` | 32 | **评审一个屏幕/截图/原型的输出格式** |

**核心设计（这是最值得标月抄的一条）**：

> `docs/STYLEGUIDE.md` 开篇明写：`Token values live in src/renderer/src/assets/main.css (canonical); this file documents _roles and rules_, not values.`

规范文档**只写角色与规则**，像素值/色值只在 `main.css` 定义一次。这与标月「视觉数值只在 `docs/design/system/spec.md` 定义一次」是同一个骨架——但 Orca 多了一层：**规范文档本身规定了「什么时候该读哪个深钻」**（`Read only when the task touches the topic`），把规范做成了**按需加载的 agent 指令**，而不是一份让人望而却步的长文档。

身份定调（一句话）：`monochrome and quiet` —— 中性灰承载 chrome，颜色只留给状态（选中环、破坏性、git 装饰）；Orca 主要承载别的工具（Monaco、xterm、Markdown 预览），自己的 UI 应当退后做画框。

### 1.2 规范是**怎么被执行**的——四层机制

这是回答「agent 开发如何遵循规范」的关键。Orca 不是靠人自觉，而是四层：

**第一层：AGENTS.md 硬性条款（每次启动注入）**

`AGENTS.md` 里有专门一节 `## Design System`：

> All UI work — layout, color, typography, spacing, component selection, UX behavior — must follow `docs/STYLEGUIDE.md`. Use the tokens defined in `src/renderer/src/assets/main.css` (the canonical source) and the shadcn primitives in `src/renderer/src/components/ui/`. **Don't invent new color values, font sizes, or shadow tiers when a documented one already covers the role.**

agent 每次会话都被注入这段，等于把规范变成 prompt 的一部分。这是**成本最低、覆盖最广**的一层。

**第二层：lint 把违规变成编译错误**

`.oxlintrc.json` 里有大量 `no-restricted-imports` / `no-restricted-properties` 规则（至少 8 处），把「绕过 primitive 自己写」「引用会漂移的清单」变成 lint 报错。另有 `config/oxlint-dead-classes.json` —— 一份**死类清单**，把已经漂移/废弃的 CSS 类名登记为不可再用的 dead，lint 拒绝引用。

> 对照标月：如果标月的 UI 不统一问题反复出现，最可能的缺口就是这一层——**没有把「规范」变成机器可拒绝的规则**，只靠文档和 review。

**第三层：秒级截图验证循环**

`docs/agents-md-refs/component-fixtures.md` + `config/scripts/component-fixtures/`（7 个 mjs）：

- 每个展示型组件旁边写 `*.fixture.tsx`（`defineFixture({ width, render, interact })`）
- `pnpm fixtures:shot <id>` → **约 100ms 出一张 headless Chromium 截图**，PNG 落 `.cache/fixtures/`，渲染错误和 console 错误直接打印，任一失败即非零退出
- 首次调用起一个 detached server（Vite + headless Chromium），之后每次 ~100ms
- `pnpm dev:fixtures` 提供人工浏览的 explorer（`/fixtures?id=...&theme=light`）
- **给 agent 用的 MCP server**：`opencode.json` 里注册了 `orca-component-fixtures` MCP，agent 可直接调用

`AGENTS.md` 的 `## Electron UI Validation` 把它定成纪律：

- 展示型组件用 `pnpm fixtures:shot`，**不启动 Electron**
- 依赖真实 app 状态/IPC/终端/窗口装饰的才用 `$electron` skill + Playwright CDP
- 截图/GIF 只能用 dev build + seeded data/fixtures/mockups，**绝不用真实数据**
- 全程 `ORCA_BACKGROUND_LAUNCH=1`，**绝不抢用户桌面焦点**（不得 `show()` / `bringToFront()` / `app.focus()`）

**第四层：关键流程的 golden E2E**

`tests/e2e/golden-journeys/`（10 个 spec，如 `golden-file-open-edit-save`、`golden-source-control-commit`）承载「关键用户流程」，而不是把 UI 行为塞进单测。CI 里 `layout-owner-e2e.yml`、`e2e.yml` 跑这些。

**外加：评审格式标准化**

`docs/styleguide/ux-review-rubric.md` 把「评审一个屏幕」的输出格式定死：

1. **Top fixes** —— 最能改善该屏幕的 3 处改动
2. **Friction notes** —— 具体到元素的杂乱/对齐/文案/焦点/流程问题
3. **Suggested changes** —— 布局、层级、控件、文案、空/错态、展开收起的**具体改动**
4. **Keyboard and speed check** —— 主流程能否 1–2 步完成，默认焦点与 Enter/Esc 是否正确
5. **Follow-up links or states** —— 缺失的外链、获取动作、需恢复的持久错误

评审清单覆盖 17 项：渐进披露、动作层级、点击数、默认焦点、键盘导航、快捷键标签、对齐、文案质量、设置副文本（每节/行/卡最多一行，≤80 字符，**说它是什么而不是怎么工作**）、对话框与浮层、空/错态、外链、可供性、布局密度、卡片容器、并排布局、动画、SSH 延迟。

### 1.3 是否出现过不统一——以及怎么修

下载快照没有 `.git`，**无法查证规范首次建立的时间与历史修复记录**（诚实声明：这是推断，不是事实）。

但从文档结构能确定三件事：

1. **规范是持续演化的活文档，不是一次性交付**。依据：`STYLEGUIDE.md` 末尾有 `## When this guide is silent` 升级路径；深钻文档标注「只在任务触及该主题时读」；存在 `oxlint-dead-classes.json` 说明做过 CSS 债务清理。
2. **「sibling 不一致」被当作需要修的问题，且有明确裁定规则**。`docs/styleguide/ux-rules.md` 第 2 节：

   > Diverging from a sibling needs a reason: either **the sibling is wrong (fix both)** or the new component has a real difference in role (commit to it).

   并且明确警告：**不要照抄「仓库里已有的坏模式」**——`Some repo patterns are debt and copying them spreads the debt.` 限定范围是「相邻组件」而非「全仓统一」。
3. **有专门的布局 owner E2E 与「切换时」工作流**（`layout-owner-e2e.yml`、`layout-owner-switch-on.yml`），说明布局回归被当作独立风险持续盯。

「When this guide is silent」的升级路径（`STYLEGUIDE.md` 末）本身也值得抄：

1. 先看 `src/renderer/src/components/` 里最接近的**相邻代码**，跟随它
2. 查 `src/renderer/src/components/ui/` 有没有已编码该模式的 primitive
3. 是 token 问题 → `main.css` 是 canonical，用现成的，或在 light/dark 两侧新增
4. 以上都不解决 → **问用户，不要自己发明**

### 1.4 对标月可借鉴（按投入产出排序）

| # | 借鉴 | Orca 依据 | 标月落点建议 |
|---|---|---|---|
| U1 | **AGENTS.md 加硬性 UI 条款** | `AGENTS.md` `## Design System` | 在标月 agent 契约里写死「UI 工作必须遵循 `docs/design/system/spec.md`；视觉数值只引用 spec 条款号；不存在的角色先查相邻代码与既有 primitive，再问用户」。**成本最低，先做** |
| U2 | **规范拆成「规则总纲 + 按需深钻」** | `docs/STYLEGUIDE.md` + `styleguide/*` | 标月已有 spec.md（数值），建议补一层「角色/规则总纲」+ 按主题深钻（color/components/ux-rubric），并给每份深钻标注「何时读」 |
| U3 | **把规范变成 lint 可拒绝的规则** | `.oxlintrc.json` restricted 规则 + `oxlint-dead-classes.json` | 需要核实标月 lint 栈（是否 oxlint/eslint）与现有规则；把「禁止硬编码色值/字号/阴影层级」「禁止引用已废弃类」做成规则 + 死类清单。**这是治标月「严重问题」最直接的一条** |
| U4 | **秒级截图验证循环** | `component-fixtures.md` + `config/scripts/component-fixtures/` + MCP | 标月是 Tauri，不能照搬 Electron fixtures；但模式可迁：给展示型组件写 fixture → web 侧 headless 截图（~100ms 级）→ 失败非零退出 → 给 agent 一个 MCP/CLI 入口 |
| U5 | **评审格式标准化** | `ux-review-rubric.md` | 把「评审 UI」的输出格式定死（Top 3 fixes → friction → 具体改动 → 键盘速度 → 缺失状态），让 agent 的评审可比较、可累积 |
| U6 | **「未覆盖时怎么办」升级路径** | `STYLEGUIDE.md` 末 | 写进规范总纲，明确「相邻代码 → 既有 primitive → canonical 数值源 → 问用户」四级 |
| U7 | **sibling 裁定规则** | `ux-rules.md` §2 | 写进规范：偏离相邻组件必须给出理由（对方错就一起修 / 新组件角色确实不同），并禁止照抄已知的坏模式 |
| U8 | **关键流程 golden E2E，而非 UI 单测** | `tests/e2e/golden-journeys/` | 标月已有 e2e 目录（`e2e/settings-*.spec.ts` 等）；建议把「UI 行为不进单测」的纪律与 golden journey 分层写进测试规范 |

### 1.5 图标管理：功能图标用库，品牌与产品字形才自绘

**直接回答**：Orca 的功能图标（按钮、菜单、状态、文件类型）**全部来自已有图标库**，**不是 agent 自己画的**。自绘只发生在三类需要「品牌识别」或「产品独有字形」的地方，且自绘件都收在两个显式目录里。

**分层清单（已逐层核实）**：

| 层 | 来源 | 位置 | 说明 |
|---|---|---|---|
| 功能图标（按钮/菜单/状态） | **库** | desktop `lucide-react`（全仓 1766 个文件引用）；mobile `@hugeicons/core-free-icons` 的 **52 picks 白名单** | `docs/STYLEGUIDE.md:72` 明令 `Don't import a second icon library`；mobile 不暴露整包，只 re-export 设计挑选的 52 个 deep path |
| 品牌图标 | **自绘** | `src/renderer/src/components/icons/`（14 个：GitHub / Slack / Discord / Google / Linear / Jira / Gmail / Warp / Hanger / MarkUnread / SidebarToggle / GaugeMax / LinuxPenguin 等） | 品牌 logo 无法从通用库获得，必须自绘；统一收在 `icons/` 目录 |
| agent 字形 / 产品标 | **自绘** | `src/renderer/src/components/agent/icons/`（`AgentIcon`、`AgentVariantIcon`、`agent-icon-glyphs.tsx`） | pi 字形源自 `pi.dev/favicon.svg` 自绘；favicon 资产 |
| 文件类型图标 | **映射到库** | `src/renderer/src/lib/file-icons/` | 按扩展名/文件名的映射表指向 Lucide 图标，不是每个文件类型画一个 |
| 插件图标 | **净化** | `src/renderer/src/lib/plugin-icons/plugin-icon-svg.ts` | 白名单净化（`ALLOWED_ELEMENTS` / `ATTRIBUTES`），拒绝任意 SVG 注入 |

> 判据：**通用语义的图形用库，独有识别性的图形才自绘**。这条判据同时管住「agent 乱画」和「到处引第二图标库」两个风险。

**美观与统一怎么保证——四个变量全部收口**（`docs/styleguide/components.md:74-83`）：

1. **尺寸分档**：desktop `size-4` 默认 / `size-3`、`size-3.5` 给元信息与密集行 / `size-7+` 仅限空态 hero；mobile `Icon.tsx` 把尺寸做成**枚举** `16 | 20 | 24 | 32`，32 仅空态
2. **描边统一**：lucide 默认，**不许逐图标覆盖**；mobile 选中态统一 stroke 2
3. **颜色继承文字**：不许直接给 SVG 上 token（次级 `text-muted-foreground`、破坏性 `text-destructive`）；mobile 用 `IconTone` 枚举（default / secondary / destructive / disabled）
4. **加载态唯一**：`<Loader2 className="size-4 animate-spin" />`

**组件层收口**：desktop `Button` 自动给内部 `<svg>` 加 `size-4`；mobile `Icon.tsx` 是唯一渲染入口，size/tone 都是枚举——调用方无法传任意值。

**持续交付中怎么管理——四道闸**：

| 闸 | 机制 | 位置 |
|---|---|---|
| 规范 | STYLEGUIDE Icons 条款 + components.md 深钻 | `docs/STYLEGUIDE.md:72`、`docs/styleguide/components.md:74` |
| 会话注入 | AGENTS.md `## Design System` 硬条款，每次 agent 会话生效 | `AGENTS.md` |
| lint 拒绝 | oxlint `no-restricted-imports` 禁止 import hugeicons **包根**（message 明确指路 `icon-set.ts`，理由是包根 7MB 进 bundle） | `.oxlintrc.json`（mobile override） |
| 棘轮（ratchet） | `config/scripts/static-analysis/ratchets/` 7 个域，**baseline 计数只许降**，修完 `--prune` 收基线——债务只能减少不能反弹 | `config/scripts/static-analysis/ratchets/` |
| 验证 | `pnpm fixtures:shot` 秒级截图 + golden E2E | 见 §1.2 |
| 交付 | PR 模板强制 UI 变更附 before/after（可 tab 切换），截图只能用 seeded data/fixtures/mockups | `.github/pull_request_template.md:23,74,75` |

> 另有一条性能向 CSS 作用域检查：`config/scripts/renderer-styles/check-has-restyle-scope.mjs`（禁 `:has()` 全子树失效、禁全局兄弟选择器），保证 UI 改动不污染全局渲染——属于「持续交付中 UI 规范执行」的基础设施，不是图标专属。

**对标月可借鉴（U9–U11）**：

- **U9 单一事实源 + 白名单**：标月若有多端或未来多端，学 mobile `icon-set.ts` 白名单模式，把「允许用的图标」变成一份显式清单；桌面端同样只引一个库，自绘件收在单一 `icons/` 目录
- **U10 三变量枚举化**：尺寸 / 描边 / 颜色收口成枚举（`IconSize`、`IconTone`），调用方不能传任意值——这是防「每个 agent 各画一套」最有效的一招
- **U11 建图标/死类棘轮**：把当前漂移的图标用法（自定义 SVG、硬编码尺寸、直接上色、第二图标库）扫出 baseline，只许降

---

## 第二部分：开发工作流与 skill 体系

### 2.1 AGENTS.md 是 agent 的启动契约（52 行）

`AGENTS.md` 全文很短，但结构是「给 agent 的硬约束」：

- **Never steal focus** —— 测试与 agent 启动的 app 用 `ORCA_BACKGROUND_LAUNCH=1`，用 CDP 截隐藏 renderer，不得在用户桌面显示/聚焦窗口
- **Checks** —— 门禁是 `pnpm check:changed`（format + lint + typecheck + 受影响测试）；迭代期只跑改动相关（`pnpm test <file> --maxWorkers=2` / `pnpm tc:node|web|cli` / `pnpm exec oxlint <files>`）；**禁止 `--no-verify`**
- **Repo Rules —— 测试是例外**：`Prove a change by running it, not by committing a test.` 只有「静默回归代价高」的逻辑才写测试（parsers/codecs/round-trips、安全边界、持久化/迁移/数据丢失、并发/状态机不变量、跨平台路径）；**绝不测 UI 行为、wiring/IPC、mock 调用、文案、常量、时序**；低价值测试**删掉**而不是更新
- **Design System** —— 见 §1.2 第一层
- **Electron UI Validation** —— 见 §1.2 第三层
- **Code Style** —— `Avoid Comments`：只在代码本身说明不了时写，尽量 1 行（说 why 不说 how）
- **First Class Citizens** —— 每次改动必须考虑：跨平台（mac/linux/windows）、远程主机、移动端、Folder Workspaces（不要假设每个工作区都是 git worktree）
- **Footguns** —— 动 git/gh/source-control/review 相关代码前先读 `docs/agents-md-refs/git-workflow.md`

**给标月的启示**：AGENTS.md 不是「团队文化说明」，而是**每次会话都生效的可执行约束**，且条款都指向具体文档与命令。标月已有 AGENTS.md 传统（此前会话反复引用），可对照补齐「测试例外清单」「UI 硬条款」「footguns 指向」三块。

### 2.2 PR 与交付模板（CONTRIBUTING.md，73 行）

- **分支命名具体化**：`feat/shift-enter-newline`、`fix/ctrl-backspace-delete-word`、`chore/update-contributor-guide`；明确禁止 `test` / `misc` / `changes` 这类含糊名
- **PR 模板每节必填**：ELI5、改了什么与为什么、关联 issue（外部贡献必需）、**任何 UI 或行为变更必须有 before/after 截图或视频**（确实无视觉/交互变化就写 `N/A` 并简述原因）、如何测试的、风险、性能影响（一行，如 `None, because …`）、**Review 一节要附 AI coding agent 的简短摘要**，覆盖六个维度：跨平台、SSH/远程、agent 与集成兼容性、性能、UI 质量、安全
- **改动范围收敛**：`Keep changes scoped to a clear user-facing improvement, bug fix, or refactor.`
- **类型声明纪律**：项目自有类型放 `.ts`，`.d.ts` 只留给 ambient shim（`skipLibCheck` 会让 `.d.ts` 里的未解析引用静默变 `any`），CI 对 `src/preload/`、`src/shared/` 强制

### 2.3 skill 体系：discovery stub → 版本匹配指南

Orca 的 skill 分三层目录：

- `skills/`（12 个）：`orchestration`、`orca-cli`、`orca-computer-use`、`orca-emulator`、`orca-emulator-android`、`jira-tickets`、`linear-tickets`、`orca-jira`、`orca-linear`、`orca-per-workspace-env`、`orca-plugin-authoring`
- `skill-guides/`：同名 `.md`（如 `orchestration.md`），**版本匹配的完整指南**
- `skill-stubs/`：stub 层

**机制（值得抄）**：`skills/orchestration/SKILL.md` 是一个 **discovery stub**，正文只有一句关键动作：

> `ORCA skills get orchestration` —— That prints the compact, version-matched guide for the exact binary that will handle your next commands.

即：stub 只负责「告诉 agent 怎么拿指南」，真正的指南由**可执行文件按当前会话解析出的 CLI** 动态打印，保证指南与二进制版本一致。stub 里还固化了 CLI 解析规则（`ORCA_CLI_COMMAND` → `ORCA_DEV_REPO_ROOT` 则 `orca-dev` → Linux 上 `orca-ide`（**绝不用裸 `orca`，那会解析到 GNOME 屏幕阅读器**）→ 否则 `orca`），并规定「解析失败就报精确错误并停止，不要 fall through 到另一个可执行文件」。

**orchestration skill 的语义边界写得很清**（description 字段本身就是触发条件）：

- 用户点名要 Orca workers / 监督（monitor、task DAG、ask/reply、decision gates）/ 拆分并行 fan-out → 用 Orca worker
- 用户要**另一个 agent**（如「让 Codex 从 Claude 那边审一下」）→ 也是 Orca worker，用 `--agent <agent>`
- 只有读/搜/调研 → **留在自己的 subagent**，即使并行
- 只需交出、不期待回报 → 用 `orca-cli`（hand off / handover）
- prompt 带 Task/Dispatch ID 前缀 → 我就是被派发的 worker，按 preamble 行事；问协调者用 `ask` 然后结束回合，等唤醒

**worker 派发配方**（`skill-guides/orchestration.md`）：

```
ORCA orchestration worker-start --environment local --spec "<task>" --worktree current --agent <agent>
```

纪律：多行文本先写文件再 `--body-file` / `--spec-file`，**绝不用 heredoc/here-string**（会挂 shell）；`send`/`reply`/`worker-start` 失败就只做 CLI 打印的事，**绝不自己重试或换 ID**。

### 2.4 自动化：本地门禁 + CI 48 个 workflow

**本地**：
- `pnpm check:changed` —— 一次跑 format/lint/typecheck/受影响测试，作为完成门禁
- `pnpm test:changed` / `pnpm test --changed=origin/main` —— 受影响测试选择（Vitest 静态导入图）
- `pnpm fixtures:shot` —— 展示型组件秒级截图
- `pnpm dev:fixtures` —— 人工 explorer
- worktree 隔离：`pnpm dev` 在 linked worktree 用自己的 profile / renderer 端口（15200 起）/ CDP 端口（9333 起），多 worktree 并行不打架

**CI（`.github/workflows/` 48 个）**，按类归：
- 质量门禁：`pr.yml`、`main-push-lint.yml`、`unit-tests.yml`、`unit-plan.yml`、`unit-selection-evidence.yml`、`node-server-tests.yml`、`node-next-compat.yml`
- E2E：`e2e.yml`、`layout-owner-e2e.yml`、`layout-owner-switch-on.yml`、`computer-e2e.yml`、`windows-wsl-e2e.yml`、`win-orcad-serve-switch-e2e.yml`
- 性能契约：`performance-contracts.yml`
- 跨平台：`windows-typecheck-parity.yml`、`windows-signing-rehearsal.yml`、`macos-daemon-tcc-attribution.yml`
- 发布：`release-cut.yml`、`release-mac-build.yml`、`release-policy.yml`、`dev-channel-{linux,win}-{build,publish}.yml`、`homebrew-bump.yml`
- 依赖与安全：`dependency-security.yml`、`ci-*.yml`（缓存）
- 专项：`agent-state-rules-publish.yml`、`journal-file-lock.yml`、`bot-app-catalog-smoke.yml`、`pullfrog.yml`、`qualified-orcad-template.yml`

**给标月的启示**：Orca 的自动化不是「堆 workflow」，而是**每个风险面有一个专门的守门 workflow**（布局、性能契约、Windows 签名、跨平台 typecheck 一致性）。标月可对照自己的风险面（UI 规范执行、数据面机检、跨平台）决定是否值得加专项门禁。

### 2.5 需求到交付的 agent 管理

综合 `AGENTS.md` + orchestration skill + 11-30 评审与此前 agent 能力分析，Orca 的需求→交付链路是：

1. **需求/任务** → GitHub tasks（`golden-github-tasks-clear-search`、github-tasks 相关 workflow）
2. **拆解与派发** → coordinator agent 按**版本匹配 skill guide** 自行拆 task DAG（`run-create` → `task-create --deps` → `task-list --ready` → `worker-start`）；**内置 planner 已退役**，只提供持久化原语（见 `docs/research/competitors/orca-agent能力迁移分析.md`）
3. **执行** → worker agent 在独立 worktree/profile 中跑，遵守 AGENTS.md 契约
4. **中间决策** → `ask` / reply / decision gate（`first answer wins`，重放存储答案为 no-op）
5. **验证** → 本地 `check:changed` + fixtures 截图 + CI 门禁
6. **交付** → PR 模板（含 AI 摘要六维度）→ 评审 → 合并 → 发布流水线

---

## 第三部分：给标月的落地建议（汇总）

**针对「UI 规范执行差」这个具体痛点，优先级排序：**

1. **U1（AGENTS.md 硬条款）** —— 半天内可完成，覆盖所有 agent 会话，收益最大
2. **U3（lint 可拒绝规则 + 死类清单）** —— 治本，但需先核实标月 lint 栈与现有 UI 债务清单；建议先做一次 UI 债务盘点（哪些类/硬编码值已漂移）
3. **U5（评审格式标准化）** —— 成本低，让 agent 评审产出可比较
4. **U2（规则总纲 + 按需深钻）** —— 标月已有 spec.md 数值层，补规则层；可与 U1 同窗
5. **U4（截图验证循环）** —— 需要为 Tauri/web 侧设计等效设施，成本中等，建议在 U1/U3 之后
6. **U6/U7（升级路径 + sibling 裁定）** —— 随 U2 一起写进规范总纲
7. **U8（golden E2E 分层）** —— 标月已有 e2e，属纪律明确化

**针对工作流：**

- AGENTS.md 对照补齐「测试例外清单」「UI 硬条款」「footguns 指向」三块
- PR/交付模板加入「UI 变更必须 before/after」「AI 摘要六维度」
- skill 的 discovery stub → 版本匹配指南机制，可迁到标月 `.agents/skills/`（需先想清楚标月 skill 的「版本匹配」对应物是什么——是仓库版本还是宿主版本）

**需要标月自行判断的取舍（不替用户决定）：**
- lint 规则会增加 agent 每次改动的摩擦，规则粒度要克制（只拒「明确坏」的）
- 截图验证循环在 Tauri 下的等效实现成本，需实测后再承诺
- 是否值得为标月当前阶段加专项 CI 门禁，取决于发布节奏

---

## 未检查/风险声明

- **Orca 快照无 `.git`**，`git log` 对 `docs/STYLEGUIDE.md` 的历史查询失败（`fatal: not a git repository`）。因此「规范何时确定」「历史上是否出现过不统一问题及修复记录」**无法证实**，§1.3 的三条结论均标注为**基于文档结构的推断**，非历史事实。
- 所有 `path:line` 引用对应 **Orca 1.4.214 下载快照**，Orca 迭代很快，落地引用时需按目标版本复核。
- **标月侧建议均为推断**：本文未核实标月的 lint 栈、现有 UI 债务规模、e2e 分层现状、skill 版本管理机制。执行 U1–U8 前需逐条核实标月现状。
- **图标节（§1.5）的限制**：desktop 侧 oxlintrc 里**没有**「禁止第二图标库」的显式规则（只有 mobile hugeicons 包根那条 bundle 规则），desktop 的统一主要靠规范 + AGENTS.md 注入 + review 兜底；`1766` 是 `rg -l` 统计的**引用文件数**，不是图标种类数；自绘件清单来自 `rg`/`find` 扫描，可能不全。
- 本次为静态源码与文档阅读，未运行 Orca、未做 UI 实测。
