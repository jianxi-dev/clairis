# AGENTS.md

## 项目

Biaoyue（标月）— Tauri 2 + React 18 + TypeScript 桌面 Markdown 阅读/编辑器。前端 Vite + CodeMirror 6 + Zustand，Rust 后端在 `src-tauri/`。文档入口见 `docs/README.md`，架构现状见 `docs/architecture/overview.md`（中文）。旧名 Folio/MDWRT/Jianming（渐明）仍出现在脚本注释和文档中，是同一项目。

## 语言约定（中文优先）

Biaoyue 面向中文用户，维护者母语为中文。以下为**硬约定**，不是建议：

- **反馈与协作**：用户反馈、issue、PR 描述、commit message、评审意见默认中文。
- **文档**：设计文档、需求文档、架构文档、CHANGELOG 用中文 + 保留 markdown 格式。
- **用户可见文案**：UI 文案、提示、错误信息默认中文。
- **Agent 回复**：与用户对话用中文。
- **OpenSpec 产物**：proposal / spec / tasks 一律中文。
- **英文仅限**：代码标识符、变量名、API/字段名、i18n key、命令、日志输出、引用外部英文资料。

## 视觉输入（硬约定）

截图 / 图片一律先 `read` 直读：本会话模型支持图像输入，`read` 会把图作为附件返回，可直接读像素与文字。

- `look_at` 报「当前模型不支持图像输入」只代表**该工具自己的媒体管线**，不得据此断言模型无视觉能力（其工具说明本就写明：精确读图用 Read）。
- 需要结构化 / 像素级复核时用 `./scripts/cw-vision.sh describe|analyze`，原始输出贴票（`docs/agents/evidence-capture.md` §3.6）。
- 禁止在回复或票面写「当前模型无视觉输入」；任何「能力不存在」的结论必须先跑 10 秒探针（`read` 一张小图 / `cw-vision.sh doctor`）并附输出。

## 项目上下文路由

> 本文件是"地图"。各工具内容在各自的文件里，此处只标位置。

- **规范与变更（OpenSpec）**：功能规格真相源 `openspec/specs/`，进行中变更 `openspec/changes/`（活跃变更 = 正在实现的需求）；配置 `openspec/config.yaml`；`openspec list` 查看状态，`openspec view` 交互式 dashboard；需求×实现状态一览见 `docs/delivery/requirements-status.md`
- **变更收尾**：合并后本地工作区停留在 main（详见 `docs/agents/incident-merge-local-workspace.md`）
- **共享词汇与架构决策（Real Engineers）**：词汇表 `CONTEXT.md`；架构现状 `docs/architecture/overview.md`，架构决策 `docs/architecture/decisions/`
- **项目结构与模块地图（OmO init-deep）**：`.opencode/project-tree.md`；OmO 命令与技能在 `.opencode/`
- **架构/产品/设计文档**：`docs/`（索引 `docs/README.md`）：产品 `docs/product/`、批准设计 `docs/design/approved/`、探索 `docs/design/explorations/`、研究 `docs/research/`、交付 `docs/delivery/`、历史 `docs/archive/`；总纲由 `docs/README.md` + `docs/architecture/overview.md` 承担
- **设计系统（视觉数值唯一来源）**：`docs/design/system/spec.md`（图标/间距/字号/圆角/语义色/判据）、`docs/design/system/decisions.md`（append-only 部件决案台账）；单 feature 设计在 `docs/design/approved/`，只引用条款号不复制数值
- **数据面（可配置面的落点契约）**：`docs/agents/data-surface.md`（触发信号 / 六栏表 / 票面第 8 字段 / C10 机检）；脚本 `scripts/cw-data-surface.sh`，识别信号配在 `.change-workflow.conf` 的 `DATA_SURFACE_*`
- **反馈对齐（对账表）**：用户反馈→实现的对称确认协议与写法指南 `docs/agents/feedback-alignment.md`（batch 级反馈与高不确定性单条需求/优化在 G0-PRE 1a 强制对账，C11 机检 spec issue 的 `## 输入对账` 段（七列按表头名定位）；每条反馈必须有处置、禁止静默丢弃；grill-me 仅作开放需求升级路径；2026-11-18 裁定、2026-11-22 扩至新需求线；夜跑晨验：总量不设上限（2026-11-29 取消 ≤8 票）、语义风险倒序、未确认降级诊断之夜、晨报验收卡；开发后 §九 交付对账表逐条写明功能点：每次交付即在回合回复里列出清单（不等用户问）、G3 回填 spec issue、G4 关闭 spec issue 前定稿（C12 机检 `./scripts/cw-tickets-check.sh --change <名> --live`：表头四列、状态三值、功能点列不得含引用、表内禁空行、有合并票后豁免失效；无代码合并的阶段走 §八 三列进度表，不得借用交付对账表）
- **知识检索（GBrain）**：agent 通过 MCP 工具 `search` / `query` / `get_page` / `code_def` / `code_refs`（共享 HTTP owner，`http://127.0.0.1:3131/mcp`）；CLI 同功能命令（`gbrain search/query/status`）在 **postgres** 引擎下可直接跑（无单写者锁）。**无常驻 autopilot**，索引刷新用 `/sync-gbrain`。文档源同步用 `gbrain sync --source default --no-pull`（`gbrain sync --repo .` 只刷代码源与 change-workflow 源，不刷 `default`）。配置 `~/.gbrain/config.json`。
- **需求基线与跟踪**：产品愿景/原则/范围 `docs/product/`，交付路线图 `docs/delivery/roadmap.md`，功能规格 `openspec/specs/`，需求×实现状态一览 `docs/delivery/requirements-status.md`（旧 `CORE-REQUIREMENTS-clairis.md`/`PLAN.md`/`MVP-需求跟踪表.md` 等已 superseded/归档，不作活入口）
- **软著资料准备**：`docs/delivery/softcopyright/`（台账/开发流程证据链规范/申请操作手册）

## Skill 路由（gstack）

请求命中以下场景时调用对应 skill：

- 产品想法/头脑风暴 → /office-hours；战略/范围 → /plan-ceo-review
- 架构评审 → /plan-eng-review；设计系统 → /design-consultation 或 /plan-design-review
- Bug/报错 → /investigate；站点行为 QA → /qa 或 /qa-only
- 代码评审/diff → /review；视觉打磨 → /design-review
- 发布/部署/PR → /ship 或 /land-and-deploy
- 保存/恢复上下文 → /context-save / /context-restore
- 写 backlog-ready spec → /spec

## 命令

- `npm run dev` — Vite dev server，端口固定 1420（strictPort；可用 `VITE_DEV_PORT` 覆盖）。
- `npm run tauri dev` — 完整桌面应用（真实 Rust 后端）。UI 验收必须用它。
- `bash scripts/session-worktree.sh` — 开新并行会话前运行：主工作区忙（dev server/近期改动）时自动创建独立 worktree（含 node_modules 软链与空闲 `VITE_DEV_PORT`），避免两会话互踩（learnings 2026-11-16）。
- `npm test` — vitest run（jsdom）。**只收集 `src/__tests__/**/*.test.{ts,tsx}`**——测试写在源码旁不会被执行。
- 单个测试：`npx vitest run src/__tests__/editorStore.test.ts`。
- `npx tsc --noEmit` — 类型检查（CI 跑这条）。没有 `npm run lint`，ESLint 用 `npx eslint src/`。
- `bash scripts/verify.sh` — 交付前完整验证：tsc → eslint → vitest → CSS manifest → cargo check → 两套 Playwright。全绿才交付。
- `cargo test --manifest-path src-tauri/Cargo.toml` — Rust 单测。

## E2E（Playwright）

- 用 **Playwright 自带 Chromium**（首次运行需 `npx playwright install chromium`；不用 `channel: "chrome"`——系统 Chrome 会 spawn GoogleUpdater 孤儿进程导致 worker teardown 偶发 300s 强杀）；webServer 自动起 dev server 并复用已运行的实例。
- 两套配置：
  - `npx playwright test` — `e2e/*.spec.ts`，浏览器层 UI 测试。
  - `npx playwright test --config=playwright.tauri.config.ts` — `e2e/tauri/`，通过 `addInitScript` 注入 `e2e/mocks/tauri-mock.js` 模拟 Tauri IPC。
- mock 桥：app 暴露 `window.__biaoyue_store__`（Zustand store），mock 提供 `__biaoyue_openFile__(path, content, title)`。新 e2e 用这两个桥驱动，不依赖真实文件系统。
- CI 不跑 E2E（只跑 tsc + `vitest --coverage` + css-manifest-check，macos-latest）。coverage 有阈值（lines/statements 30、branches/functions 20），删测试或不覆盖新代码会挂 CI。

## 仓库特有约束

- **CSS manifest 检查**：`src/editors/decorations/` 中声明的每个 `cm-*` class 必须在 `src/styles/` 有对应 CSS 规则，否则 pre-commit / CI / verify.sh 失败。新增 decoration 类名 = 同时新增 CSS 定义。
- **pre-commit**（husky + lint-staged）：ts/tsx 走 prettier + `eslint --fix --quiet`，css 走 prettier，rs 走 rustfmt，外加 CSS manifest 检查。
- **模式切换不 remount**：preview/edit/source 用 CSS display 切换，保留 CM6 的 undo/选区/编辑状态。不要改成条件渲染重建 EditorView。
- **三个 Zustand store**：`stores/index.ts`（`useStore`，tabs/文件）、`stores/editorStore.ts`（config/editorMode，注释标记 @deprecated 待合并）与 `stores/captureOverlay.ts`（快速捕获浮层状态，由 `stores/index.ts` 再导出）。EditorView 实例存在 `src/editors/editorRef.ts` 的模块级 Map（按 panelId），不进 store；store 只存纯文本。
- 大文件守卫（large file guard）：500KB 强制 source 的守卫仅存在于旧 `useFile` 流程，当前页签打开流程未接入，实际不生效。
- API key 只存 OS keyring（`get/set/delete_api_key` 命令），不要写进 config 文件。
- **事件拦截/门禁必须先证明被执行**：新增拦截、白名单、守卫时，落地前用 DEV 打点或一次性日志确认「代码真的会跑到」，再谈效果。放行列表中出现宽泛选择器（`[contenteditable]`、`body *`、过宽 `.cm-*`）视为高危——`[contenteditable='true']` 曾让裁剪态的点击拦截至死（CM6 正文本身就是 contenteditable），导致同一抖动修了约 40 轮。复盘见 `docs/agents/incident-crop-jump-1678.md`。
- **平台差异以真机日志为准**：WKWebView 特有的滚动锚定、光标揭示、字体度量差异在 headless 完全不复现。此类问题的 e2e 只能作防退化守卫，交付说明必须写明「需真机确认」，禁止用本地绿灯当验收证据。真机探针：`crop-debug.log`（`JUMP`/`MARK` 行，含 `sel`/`docH`/`inputs`）。
- **并行 worktree 测试纪律**：跑 Playwright 前确认 dev server 属于当前 worktree（`lsof -p $(lsof -ti:1424|head -1) | grep cwd`）；本仓支持 `PW_DEV_PORT=<port> npx playwright test` 覆盖端口（默认 1424）。出现「改了代码测试结果不变」「日志里没有新探针」时，第一怀疑是跑错了代码。

## UI 测试

- 涉及交互、布局、溢出的 UI 修复/功能，交付前必须用 headless 浏览器跑真实 UI。
- 推荐：Playwright（`npx playwright test`），不用 `browser_press` 模拟。
- 测试范围：hover、overflow、click outside、拖拽、focus、Alt-Tab 等真实浏览器事件。
- 只验证 build + test 通过不等于功能可用——视觉层 bug 只在真实渲染时显现。
- **每次修复后，真实跑一次 `npm run tauri dev` + 手动点一遍关键路径。** `npm run test` 和 `npm run build` 不验收 UI 行为。
- **测试结果用功能说明性语言汇报**：描述"能做什么/不能做什么"，不出现变量名、状态码、JSON。例：✓ 输入"-test"自动识别为待办 → 错误：禁止写 `prefix='-', content='test'`。

## 实现

- 先读代码再改，grep 全部调用方再动手。
- 最小 diff 优先。删除 > 新增。
- 实根因修复，不在每个调用点打补丁。
- 业务边界输入必须校验。
- **需求/功能变更必须先走 OpenSpec 闭环**（硬约束）：新增或变更需求 → `/opsx-propose` 建 change（proposal+design+tasks）；实现 → `/opsx-apply` 勾任务；完成后 → `/opsx-archive` 归档并更新 `docs/delivery/requirements-status.md`。**禁止**绕过 change 直接改 `openspec/specs/` 主规格，也禁止不归档就把需求标为已完成。
- **数据面（可配置面）必须走落点契约**：改动触及配置字段/主题/图标/菜单/轮盘/开关时，按 `docs/agents/data-surface.md` 在 design.md 写「## 数据面」六栏表，并在 G0 阶段二、G0-POST、G1 出口分别跑 `./scripts/cw-data-surface.sh new|tickets|diff <change>`。命中信号却无六栏表 = 不得拆票。

## UI 修复后必做检查清单

每次 UI 修复完成后，逐项确认（不跳过）：

1. **编译 ≠ 可用** — `cargo build` / `npx tsc` / `npm run build` 只验证编译，不验证行为。必须跑 `npm run tauri dev` + 手动点关键路径。
2. **数据流走查** — 修改后追踪完整路径：用户动作 → 事件处理 → state 变化 → 序列化/存储 → 渲染。每一步都验证。
3. **serde 兼容性** — 涉及 Rust ↔ TypeScript 数据传递时，对比 Rust `struct` 字段名与 TypeScript `interface` 字段名，确认序列化格式一致（`snake_case` vs `camelCase`）。
4. **CSS 层叠上下文** — `backdrop-blur`、`transform`、`z-index`、`opacity < 1` 会创建新层叠上下文，导致 `position: fixed/absolute` 的子元素被裁剪。`createPortal` 可逃逸。
5. **边界值走查** — 检查 0、空字符串、null、undefined 等 falsy 值在条件判断中的表现。特别是 `=== 0` 与 `> 0` 的区别。
6. **事件冒泡/默认行为** — 修改键盘快捷键时，确认是否覆盖了元素默认行为（如 textarea Enter 换行）。避免把不该拦截的键拦截了。
7. **拖拽阈值** — 拖拽和点击共用 mousedown/mouseup 时，必须设 3-5px 阈值区分意图，防止微小移动误触发拖拽。
8. **修复后自测** — 修完一个 bug 后，手动测试**该 bug 的完整复现路径**，而不是只看编译通过。
9. **浮层 / 二级菜单** — 所有浮层与二级菜单必须按 `docs/design/approved/popup-lifecycle/spec.md` 的 **R1–R6** 实现：**悬停 dwell 打开**（90ms，飞过不开）、点击作回退 toggle；离开触发∪面板并集按宽限关闭（≤150ms）；间隙用透明内边距桥接（不留空白死区）；外部点击 / Esc / 滚动 / resize 都关闭；卸载清 timer 与监听器；`aria-haspopup` / `aria-expanded` / `role=menu` / `menuitemradio` + 当前值 + 键盘通路（ArrowDown/Up 打开、Esc 归还焦点）。可复用契约见 `docs/agents/menu-hover-contract.md`。

## 设计

- 不与用户确认不动文件、不动跟踪表。
- 设计文档中文 + 保留 markdown 格式。
- 评审先 /codex N 轮碰撞。
- 视觉数值只在 `docs/design/system/spec.md` 定义一次；feature 稿、票面、e2e 断言引用条款号或 token 名，不复制像素值。
- 实现可见 UI 前，票面须有第七字段 `**视觉锚点**:`，值为 `design-system:§N` 或 `ledger:<部件>`（多条用 `;` 分隔，锚点内不写像素值）。它与 change 的 conformance 验收锚点（`A-<n>.<m>`）是**两个东西**：前者指规范条款，后者指本次验收断言。spec 无对应条款 = 规范缺口，先补条款再写码。**已知弱点**：C9 机检随第二个 change 落地，在此之前由 code-review 执行。
- 单点视觉裁决落 `docs/design/system/decisions.md` 一行（append-only）；刻度级修订走 spec supersede。

## GBrain Configuration（由 /setup-gbrain 配置；2026-11-13 实测更新）

- Mode: local-shared-http（共享 HTTP owner）
- Engine: **postgres**（`postgresql://mason@127.0.0.1:5432/gbrain`；非 PGLite，无单写者锁）
- Schema pack: gbrain-base-v2 ｜ 嵌入 ollama:qwen3-embedding:0.6b（1024 维）｜ search.mode balanced
- 版本: 0.60.465.0（`UPGRADE_AVAILABLE 0.60.707.0`；self_upgrade.mode=notify）
- Config file: ~/.gbrain/config.json（mode 0600）
- MCP registered: yes —— launchd `com.gbrain.serve` 常驻 → `gbrain serve --http --port 3131 --surface full`，`http://127.0.0.1:3131/mcp`；opencode 与 pi 均以 HTTP + bearer token 连接，不每会话起 stdio serve
- **读命令可用**：postgres 引擎下 `gbrain search/query/status/sources` 直接跑（无 `pglite_busy`）
- **写页需 owner 动作**：`mode=classic`、`enabled=false`（managed persistence 未激活）——checkout 是唯一真相源，gbrain 只读。`gbrain capture` / `put_page` 会被拒（`owner_unavailable` / `unbound_source`）。落库两条路：① 写成 `<slug>.md` 进 checkout → commit → `gbrain sync --source default --no-pull`（推荐，无需授权）；② owner 在 brain 主机 `gbrain sources writer claim` + 激活 managed persistence
- Sources（2026-11-13）：`default`（本仓文档 884 页）、`gstack-code-clairis-0cb0a733`（本仓代码 622 页，worktree pin 见根 `.gbrain-source`）、`change-workflow`（65 页）、`gstack-code-{html,md-bundle,mdpkg}-*`（其他仓代码源）。`status` 里 html / md-bundle-4a61759a 两个源 SEVERE 陈旧（11-06），与本源无关
- **无常驻 autopilot**（`launchctl list` 无 `com.gbrain.autopilot`）；索引刷新用 `/sync-gbrain`
- 客户端 token 有效期 90 天（当前 token 至 2026-12-06，`~/.gbrain/private/local-agents.json` 的 `expires_at` 是首签时间、不随轮换更新）。到期后 agent 的 gbrain 工具返回 `invalid_token`，轮换：
  1. `gbrain connect http://127.0.0.1:3131/mcp --harness opencode --credentials-file ~/.gbrain/private/local-agents.json --install --fresh-token`
  2. 读出 `~/.config/opencode/opencode.json` 里 `mcp.gbrain.headers.Authorization` 的 token，然后 `pi mcp add gbrain --url http://127.0.0.1:3131/mcp --header "Authorization=Bearer <token>"`
  3. `pi mcp list` 应显示 `gbrain: connected`

## GBrain Search Guidance（configured by /sync-gbrain）
<!-- gstack-gbrain-search-guidance:start -->

GBrain 已在本机配置并同步。当问题偏语义、或尚不确定确切标识符时，agent 应优先用 `gbrain` 而非 Grep。

**本 worktree 已 pin 到 worktree 级代码源**（仓库根 `.gbrain-source` 文件，kubectl 风格上下文）：`gbrain code-def/code-refs/code-callers/code-callees/search/query` 在该 worktree 任意位置默认路由到该源，无需 `--source` 标志。同仓库的 Conductor 兄弟 worktree 各自有独立 pin 与独立索引页，语义结果与当前磁盘代码一致。

调用图查询（`code-callers`/`code-callees`）需要图已构建——若返回 `count: 0` 先跑 `/sync-gbrain --dream`（或 `--full`）。仅当该源的 gbrain schema pack 能提取代码符号时有效；非 code-aware pack 上 `--dream` 会完成但图保持为空并报 WARN。`code-def`/`code-refs` 同样依赖符号提取。

两个可检索语料库：
- 本 worktree 代码（经 `.gbrain-source` 自动 pin）。
- `~/.gstack/` 精选记忆（经现有 federation 管线注册为 `gstack-brain-<user>` 源）。

优先用 gbrain 的场景：
- "X 在哪里处理？" / 语义意图、尚无确切字符串：`gbrain search "<词>"` 或 `gbrain query "<问题>"`
- "符号 Y 定义在哪？" / 符号级代码问题：`gbrain code-def <符号>` 或 `gbrain code-refs <符号>`
- "什么调用了 Y？" / "Y 依赖什么？"：`gbrain code-callers <符号>` / `gbrain code-callees <符号>`
- "上次我们决定了什么？" / 过往计划、retro、learnings：`gbrain search "<词>" --source gstack-brain-<user>`

已知确切字符串、正则、多行、glob 时仍用 Grep。代码有意义变更后跑 `/sync-gbrain` 刷新。**本机无常驻 autopilot**；引擎已是 postgres（无 PGLite 单写者限制），如要装 `gbrain autopilot --install` 与共享 serve 并存的可行性按当时版本确认。

安全注意：`gbrain autopilot` 运行期间不要跑 `/sync-gbrain`（orchestrator 检测到活动 autopilot 会拒绝破坏性源操作，避免竞态 #1734）。注册用户仓库优先 `gbrain sources add --path <dir>`（不带 `--url`：URL 管理源可能自动 re-clone，其同步需要显式 `--allow-reclone` 选入）。

<!-- gstack-gbrain-search-guidance:end -->

## Agent skills

### Issue tracker

本仓库的 issue 与 PRD 存放于 GitHub Issues，用 `gh` CLI 操作。详见 `docs/agents/issue-tracker.md`。

### Triage labels

使用默认标签词汇：`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`。详见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文（single-context）——词汇表 `CONTEXT.md` 在仓库根，架构决策 ADR 在 `docs/architecture/decisions/`。详见 `docs/agents/domain.md`。

### Change workflow（变更流程 gate）

启动新 change、接手进行中 change、拆票、提交/PR、收尾与归档，一律经 `.opencode/skills/change-workflow/`（G0-G4 五 gate + fix-first 自愈回路）。拆票/commit/闭环规范见 `docs/agents/task-tracking.md`（1 task = 1 ticket，1 issue = 1 PR）；看板入列 API 见 `docs/agents/project-board.md`。缺陷流程见 `docs/agents/defect-workflow.md`。

**跨 change 自动接力（维护者 2026-11-01 裁定，覆盖 change-workflow 的「跨 change 停点」）**：G4 收口后直接盘点并启动下一张可开工票 / 下一 change，不等人工确认；`risk-medium` PR 在 CI 全绿后由执行 agent 直接 `gh pr merge --squash`。仅两类仍需人工：`risk-high` 合并前评审、不可逆/破坏性操作。


> 配置：`.change-workflow.conf`（看板 ID / 标签 / 门禁命令 / 目录约定）

### 更新 change-workflow 工具包

```bash
# 检查是否有新版本（不落盘）
./scripts/cw-update.sh --check

# 执行更新（有冲突会写 .new 旁路文件，退 1 是正常语义）
./scripts/cw-update.sh

# 快捷方式（如已安装 Makefile）
make cw-update
```
