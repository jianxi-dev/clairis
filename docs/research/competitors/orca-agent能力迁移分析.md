---
title: "orca-agent能力迁移分析"
type: research
source_of_truth: historical
status: draft
last_updated: 2026-12-13
---

# Orca agent 能力迁移分析 —— 对标月（Biaoyue）的借鉴与差异化建议

> 2026-12-13。对照对象：Orca（stablyai/orca，MIT，Electron + React，checkout 版本 `1.4.214`，源码位于 `/Users/mason/ToHighs/AI-doc/竞品分析学习/orca-main`）。
>
> 方法：Orca 源码与随仓库分发的 skill guide 静态阅读；标月（本仓）源码级取证；两个只读调研委托交叉验证；**终稿经 OpenAI Codex CLI 独立评审**（read-only 沙箱、`model_reasoning_effort=high`、2,058,247 tokens），评审结论已并入本文并标注修正。
>
> 证据约定：`路径:行号` 为静态阅读所得，Orca 侧行号对应 `1.4.214`。凡「推断」而非「核实」的判断句末标注 `[推断]`。**§11 记录了初稿被评审推翻的 6 处事实错误**，那个版本的结论不可再引用。

## 0. 六条定性结论

1. **底座同构、内核不同。** 两家都是「桌面壳 + 集成第三方 CLI agent」。Orca 的业务原子是 `project / worktree / PR / task`；标月的原子是 `document / 知识块 / Markdown`。策略是**搬 agent 运行时，丢掉代码交付业务层，再补文档原语**。
2. **Orca 移除了自动 planner，但保留了编排器。** `decompose()` 不生成 DAG（`coordinator.ts:150`）；`coordinator-start/stop` 与 `orchestration.run/runStop` 标 Retired；然而 `Coordinator` 仍消费预建 DAG、派发 Task、回收状态（`gates.ts:17`）。**正确读法：没有自动任务分解，不是没有编排。**
3. **标月的 agent 能力必须分两层看。** 产品运行时已有单 agent 工具循环但工具面窄（7 个配置/数据面工具）；开发流程层（G0–G4、ticket DAG、自动接力）比 Orca 对应物更深，**不需迁移**。
4. **评论 s/「集成 agent 窗口」：标月当前没有可承载它的窗口形态。** 编辑态 AI 三动作由**选区轮盘**承载（`src/lib/selectionPillMode.ts:8`，`SelectionPillMode = "preview"`，胶囊只在阅读态出现，2026-11-09 维护者裁决）；编辑态点 AI 动作是 `floating-toolbar.ts:717` 拼一段 prompt 后打开 AI 浮层。**这里既没有文档 ID，也没有范围或基础内容**——这是本轮最关键的落点修正。
5. **本轮真正该做的只有一件事的闭环：文档 suggestion 事务。** 评审推翻的正是「七批平台扩张路线」——`tasks/dispatch/messages/调度器/双轨记忆/多 agent` 与 suggestion 不属同一依赖链，会把文档事务问题扩成 agent 平台问题。
6. **MCP 不能暴露 `apply_suggestion`。** 同一 server 同时提供 propose 与 apply，等于让 agent 自证接受，直接击穿「owner 显式接受」。**首批 MCP 只读，提案也只是生成 suggestion 数据，接受只存在于 Biaoyue UI。**

## 1. 分析对象与方法

### 1.1 Orca 是什么

- 定位（`README.md:18`）：`Bots inside your agent IDE.`
- 技术栈（`package.json`）：Electron 45 / React 19 / TypeScript 7 / Vite 8；同时提供 Electron main 入口与 `orca` CLI bin（`package.json:2-11`）。
- 支持任意 CLI agent（`README.md:235`），README 列出 40+ 家。
- 与传统 IDE 的差别：第一等资源不是文件，而是 **agent 会话**。

### 1.2 标月现状基线

**A. 产品运行时（应用内）**

| 项 | 现状 | 证据 |
|---|---|---|
| agent 循环 | 已跑通：tool_calls → `Message::tool_result` 回灌，上限 8 轮 | `src-tauri/src/ai_agent.rs:877` `run_loop_with_limit(...)`；`MAX_TURNS = 8`、`MAX_REPEATED_TOOL_ERRORS = 3` |
| 工具面 | 7 个，全部配置/数据面 | `read_config` / `patch_config` / `list_snapshots` / `restore_surface_snapshot` / `read_data_surface` / `list_data_surfaces` / `patch_data_surface`（`src-tauri/src/ai_agent.rs:232`） |
| Tauri 命令面 | **56 个**注册命令 | `src-tauri/src/lib.rs:323` `invoke_handler(generate_handler![...])` |
| provider | OpenAI 兼容 HTTP，8 个预设 | `src/lib/providers.ts:9-62`；`src-tauri/src/commands/ai_agent_cmd.rs:35-83` |
| system context 注入 | 三条真实路径：`SKILL_MAP` 常量 + `SKILL.local.md` + 已启用扩展的 `SKILL.md` | `commands/ai_agent_cmd.rs:12` `build_system_context()`；`src-tauri/src/extension_packages.rs:1201` `enabled_skill_context_at` |
| `$APPCONFIG/skills/biaoyue/SKILL.md` | **仅首次生成，运行时不读取**（参考副本，用户改它不影响 AI） | `src-tauri/src/config.rs:1297-1298` `seed_skill_map()`；调用点 `lib.rs:319` |
| AI 窗口 | bubble / docked 两形态共享 store | `src/hooks/useAiEntry.ts`；`src/stores/index.ts:1721-1746` |
| 终端 / PTY | **无** | `src/`、`src-tauri/src/`、`package.json:16`、`src-tauri/Cargo.toml:15` 均无 PTY/xterm/MCP 依赖 |
| MCP | **无** | 同上；仓库脚本里出现的 MCP 不构成产品能力 |
| 文档检索 | 纯文本扫描，无 AI 无索引 | `src/lib/searchScan.ts:1-4` |
| 文件读写安全 | **无 workspace allowlist / canonical 校验 / symlink 防护** | `src-tauri/src/commands/file.rs:346` `open_file_direct` 接受任意路径；`:384` `save_file` 可写任意路径 |

**B. 开发流程层（仓库维护，非产品能力）**

`change-workflow` G0–G4（`.opencode/skills/change-workflow/SKILL.md:13`）、ticket DAG 环检测（`scripts/cw-tickets-check.sh:757-762`）、自动接力（`scripts/cw-next-change.sh:1-27`）、PR 自动化（`scripts/pr-automation.sh:13-19`）、夜跑晨验（`docs/agents/feedback-alignment.md:119-126`）、证据门禁（`.github/workflows/evidence-check.yml`）。

> 这一层比 Orca 的对应物更深，**差距为零，不需迁移**。

### 1.3 一个必须记住的坑

`src/editors/orchestration/` 是**编辑器交互编排**（块菜单、工具条、锚点、轮盘），不是 agent 编排。目录名会骗人。

## 2. Orca 的 agent 能力全景

| # | 维度 | Orca 做到了什么 | 关键证据 |
|---|---|---|---|
| 1 | 编排 | Run/Task/Dispatch/Worker 四层持久化；Coordinator 消费预建 DAG（**无自动 planner**） | `src/cli/orchestration/`、`gates.ts:17` |
| 2 | agent 通信 | mailbox：`send`/`ask`/`reply`/`--interrupt`/`inbox`；**事件唤醒，禁止轮询** | `src/shared/orchestration/mailbox/`、`skill-guides/orchestration.md:105-112` |
| 3 | 自动化 | 60s tick + cron/RRULE + 事件触发 + `--once --by` + `--precheck` | `src/main/automations/`、`src/cli/specs/automations.ts:64-80` |
| 4 | Bots | Slack/Linear/GitHub 触发；记忆是纯 Markdown（`SOUL.md`/`MEMORY.md`/`memory/*.md`） | `src/main/bots/bot-preamble.ts:29-193` |
| 5 | 会话记忆/检索 | multi-agent transcript 建 FTS5 索引，返回证据片段 + resume 命令 | `src/main/ai-vault-search/`（`SESSION_SEARCH_SCHEMA_VERSION = 8`） |
| 6 | 文档提案 | `docs replace --suggest` **只是调用 Google Docs API `writeMode: SUGGEST`**，接受/拒绝/冲突 UI 由 Google 提供 | `src/cli/specs/google-files.ts:101-164`、`src/main/google/google-docs.ts:134` |
| 7 | 窗口/CLI 集成 | 任意 CLI agent 作 chat/terminal pane；Chat ↔ Terminal 同会话 | `src/main/agent-launch/`、`AGENT_LAUNCH_SURFACES = ['chat','terminal']` |
| 8 | CLI 优先 | 40+ 命令域，UI 能做的 agent 都能做 | `src/cli/` |
| 9 | Skills | stub/guide 分离 + 版本匹配分发 + reference 分片 + host-capability 裁剪 | `src/cli/skills/skill-guide-get.ts`、`skill-guide-host-gate.ts` |
| 10 | 可靠性 | 三层存活分离、熔断、幂等重放、fencing | `src/cli/orchestration/recovery/`、`worker-teardown.md` |

## 3. 三个关键架构发现（含评审修正）

### 3.1 移除自动 planner，保留 DAG dispatcher

```
src/main/runtime/orchestration/coordinator/coordinator.ts:150-159
  decompose() 只检查已有 Task、不生成 DAG（"Tasks must be pre-created until decomposition is implemented"）
src/cli/specs/orchestration.ts:238-260   coordinator-start / coordinator-stop → Retired
src/shared/orchestration/orchestration-rpc-contract.ts:50-53   run / runStop → retired methods
但：src/main/runtime/rpc/methods/orchestration/gates/gates.ts:17  Coordinator 仍可消费预建 DAG、派发、回收
```

**可迁移的教训**：确定性交工程（状态机、持久化、回收），语义判断交 agent。标月 `scripts/cw-next-change.sh` 已在同一条路上。

### 3.2 编排原语 = 四张表 + 三层存活语义

| 表 | 关键约束 |
|---|---|
| `tasks`（`create-graph-tables-sql.ts:152-168`） | `status CHECK IN ('pending','ready','dispatched','completed','failed','blocked')`、`deps` JSON、`parent_id` |
| `dispatch_contexts`（`:178-214`） | `status CHECK IN ('pending','dispatched','completed','failed','circuit_broken')`、`failure_count`、`retry_of_dispatch_id`、`depth` |
| `messages`（`create-core-tables-sql.ts:23-32`） | `type CHECK IN ('status','dispatch','worker_done','merge_ready','escalation','handoff','decision_gate','question','heartbeat')` |
| `decision_gates`（`:240-248`） | `status CHECK IN ('pending','resolved','timeout')`；创建 gate 把 Task 转 `blocked`；"First answer wins"（`decision-gate-store.ts:112-115`） |

配套：三层存活分离（`settled` / `ended` / `destroyed`，"Silence, a timeout, or `unverifiable` liveness supplies no proof of exit"）、连续 3 次失败熔断、幂等 request id 重放。

> **本轮不迁移**（评审裁定）：这套与文档 suggestion 不属同一依赖链，见 §6.1。

### 3.3 Google Docs `--suggest` 的思想可借，状态机不可借

Orca 的三条规则（`google-files.ts:101-164`）值得借：Markdown 结构保真；未接受的修改内联显示为 `[+added+]` / `[-removed-]`；每处修改是独立 suggestion 由 owner 接受或拒绝。

**但评审指出**：Orca 自身**没有** suggestion 的存储、冲突解决、接受/拒绝状态机——那是 Google Docs 服务端的 `writeMode: SUGGEST`。所以「可复用成本」不能按 Orca 的调用量估算。标月要自己做这套状态机，净成本明显高于初稿判断。

## 4. 能力对照与差距

| 能力 | 标月 | Orca |
|---|---|---|
| agent 循环 | ✅ 8 轮 + 工具回灌 | ✅ 更强（多 agent） |
| 工具面 | ❌ 7 个配置/数据面 | ✅ 40+ 工具 + CLI + MCP |
| 文档检索 | ❌ 纯文本扫描 | ✅ AI Vault 全量 FTS5 |
| skill 形态 | ⚠️ 三条 system-context 注入路径（`SKILL_MAP` / `SKILL.local.md` / 扩展） | ✅ 可分发包 + 分片 + 门控 |
| 外部 agent 接入 | ❌ 无 MCP / 无 CLI / 无 pane | ✅ 40+ CLI agent |
| 文档 suggestion | ❌ **无**（编辑态无胶囊、无文档 ID 上下文） | 借 Google Docs（非自有） |
| 调度器 | ❌ 产品内无 | ✅ 60s tick + cron + 事件 |
| HITL 决策门 | ⚠️ 内存态一次性确认卡 | ✅ 持久化 `decision_gates` |

**Skills 层对照**：Orca 六机制（stub/guide 分离、reference 分片、host-capability fail-closed 裁剪、frontmatter 索引契约、skill↔CLI 绑定、全生命周期）。标月三处并存——`.agents/skills/`（35）、`.opencode/skills/`（7）、`.pi/skills/`（6），openspec 系列 6 个在 `.opencode`/`.pi` 完全重复。**评审裁定：这是仓库维护问题，不得作为本路线批次**（见 §6.1）。需要时另立提案。

## 5. 缺口清单 G1–G8（评审修正后）

| ID | 缺口 | 状态 | 落点 |
|---|---|---|---|
| **G1** | 多轮上下文 | 真 bug：前端只传当前一句（`useAiEntry.ts:222`），后端 `messages: Vec<Value>` 已支持（`ai_agent_cmd.rs:35`） | `useAiEntry.ts`。**修正**：不是「一处改动」——须过滤 `isError` 历史、限制长度、不把 UI 元数据当 provider 消息；工具只留名字不足以让后续轮理解上次改了什么（`ai_agent.rs:870` 的 `AgentReply` 无参数/结果） |
| **G2** | 工具调用可见性 | `tool_calls` 仅内部用于算 `wrote`，UI 不展示 | 对话内展示步骤流 + 结果摘要 |
| **G3** | 流式 + 可中断 | `ai_agent.rs:1012` `"stream": false`；无停止 | SSE + cancellation |
| **G4** | 上下文注入 | 无（选区改写走旁路，不进对话） | 快照 `{tabId, documentId, path, baseContentHash, from, to, beforeText}` |
| **G5** | 文档 suggestion | **落点修正**：`SelectionPill` 编辑态不可达（`selectionPillMode.ts:8` 仅 `"preview"`）；真实入口是 `floating-toolbar.ts:717` 拼 prompt 开浮层 | 改 `floating-toolbar.ts` + `useAiEntry.ts` + **新增 suggestion store**；不是改 `SelectionPill.applyResult()` |
| **G6** | 持久化会话 | 内存态；「历史」按钮是配置快照面板 | 会话存储 + 续接 |
| **G7** | 外部 agent 互通 | 无 | 先 CLI 只读（§6.2 批次 4） |
| **G8** | 编排与自动化 | 无 | **本轮不做**；对齐 `roadmap.md:27,36` 阶段 4 |

### 5.1 G5 的真实成本（评审指出，初稿严重低估）

- CM6 decorations 只解决**显示**。suggestion 的核心是**持久状态 + 锚点 + 冲突 + 接受/拒绝 + 原子应用 + 撤销**，当前代码里没有可复用的状态机。
- **CM6 undo 不能承担持久撤销**：切换页签时历史被主动清空（`ContentArea.tsx:1129`）；配置快照只覆盖设置，不覆盖文档内容。接受 suggestion 必须记录操作并在 suggestion 层保存 `before_text`。
- **数据模型不能只有 `from/to`**：用户在 AI 生成期间编辑前文会让旧偏移覆盖错误位置。最少需要：文档 ID、基础内容哈希/修订号、原文、上下文锚点、`status`、幂等操作 ID。

## 6. 最终方案（采纳 Codex 收敛）

### 6.1 边界与非目标

**做**：会话历史闭环 → 单条 suggestion 事务闭环 → 对话可用性 → CLI 只读 → MCP 只读/仅提案。

**本轮明确不做**：PTY / 内嵌终端、自动 planner、任务 DAG / `dispatch` / `messages` / 调度器、双轨记忆库、多 agent 编排、外部**写**工具、任意路径读取、skill 包装化与 openspec 去重、多人评论式 suggestion 系统。

理由（评审原文要点）：这些与「文档 suggestion」不属同一依赖链，会把一个文档事务问题扩成 agent 平台问题，维护成本、失败面和产品叙事同时失控。

### 6.2 五个批次

**批次 1｜会话历史 + 选区上下文基础**

- 修 `run_agent_turn` 调用：只发送成功的 user/assistant 历史，过滤错误消息，加长度上限。
- 用户点改写/翻译/润色时**立即**快照 `{tabId, documentId, path, baseContentHash, from, to, beforeText}`——不能等 AI 返回时再读当前选区。
- 首版只传选区及邻近块，不默认上传整篇文档或项目文件。
- 验收：「换成深色」→「标题栏也换一下」能接上；AI 生成期间移动光标不改变建议目标。

**批次 2｜单条 suggestion 纵向闭环**

- AI 结果绑定批次 1 的不可变上下文。
- UI 显示内联范围高亮或现有 diff 卡，提供接受 / 拒绝。
- 接受时校验基础内容与锚点：不一致 → 拒绝应用并提示重新生成。
- 接受用**一次 CM6 transaction** 完成并记录 before/after；拒绝必须逐字不改。
- 首版状态可只在当前会话保存；明确不支持重启后继续审阅。
- 首版**单范围单次替换**（一个 before、一个 after、一个接受、一个拒绝），不做多编辑、评论线程、跨文档批处理。

**批次 3｜对话可用性与状态**

- 展示工具名与结果摘要；增加取消与阶段进度。
- 若需跨重启恢复，再设计结构化 turn artifact 与会话存储。

**批次 4｜CLI 只读**

- `biaoyue doc list/read/search/structure`，限定授权根目录。
- 成功证明外部 agent 的真实使用需求后，再进入 MCP。

**批次 5｜MCP 只读，随后仅提案**

- 只提供文档 ID、读取、搜索、结构查询。
- 提案阶段也只生成带基础修订与锚点的 suggestion；**没有外部 `apply`**。
- 应用未运行、文档 dirty、版本无法验证 → 返回明确错误，**不写盘**。

### 6.3 suggestion 事务模型（核心，新）

```
Suggestion {
  id            幂等操作 ID
  documentId    不透明 ID（外部不接触绝对路径）
  baseRevision  基础内容哈希 / 修订号
  anchor        {from, to, beforeText, contextBefore, contextAfter}
  afterText     提议内容
  status        pending | accepted | rejected | conflicted | stale
}
```

- **接受 = compare-and-swap**：以当前缓冲区内容比对 `baseRevision`；一致才应用。
- 锚点漂移但可**唯一**重定位 → 重映射；重叠或歧义 → 标记 `conflicted`，交用户处理。
- 应用走一次 CM6 transaction，同时在 suggestion 层记 `before_text`，撤销走 suggestion 层而不是编辑器 undo 历史。

### 6.4 安全边界（评审 P0）

1. **`commands/file.rs` 无路径校验**（`open_file_direct` 任意路径、`save_file` 任意写）。**禁止** MCP/CLI 直接包装这些命令；先建窄 `DocumentService`。
2. CLI/MCP 共享一个 `DocumentService`，外部只见不透明 `documentId` + 授权根目录，**不接受任意绝对路径**。
3. **文档双真相**：磁盘文件与编辑器 dirty buffer 可能不一致。CLI/MCP 直接读盘会看到旧内容，直接写盘会被下一次保存覆盖。首批必须通过**运行中的文档会话**读写；应用未运行或文档不可见 → 拒绝提案，不猜。

## 7. 形态选型：A / B / C（降级为实验）

| 形态 | 做法 | 成本 | 裁定 |
|---|---|---|---|
| **A** | 标月出 MCP server | 中 | ⚠️ 降级：先做**只读 / 仅提案**实验，不先承诺为产品形态 |
| **C** | 标月出 CLI `biaoyue` | 低 | ✅ 先做**只读**版（批次 4） |
| **B** | 内嵌 agent 窗口（PTY + 终端） | 高（PTY + xterm + 进程生命周期 + 状态观测 + 跨平台） | ❌ 本轮不做 |

**为什么 A+C 先做只读**：评审指出，定位风险本身不足以否决 A+C；真正该否决的是「七批合并路线」。把 A+C 限制为可选、只读、最终只提案，不会明显稀释「文档阅读/编辑 + AI」的叙事。**先要求外部 agent 的使用证据，再决定是否扩大。**

**MCP 最小集（首批）**：

```
read_document(documentId, range?)       读内容（保留 Markdown 结构）
get_document_structure(documentId)      块树 / 标题大纲（editors/block-model.ts）
list_documents(scope?)                  列文档
search_documents(query)                 检索（产品内现为无索引纯文本扫描）
propose_suggestion(documentId, edits[]) ★ 只生成 suggestion 数据，不写入
```

**已从最小集删除**（评审）：`apply_suggestion`（击穿 owner 接受）、`read_skill` / `read_project_context` / `get_data_surface`（扩大权限与注入面，且不服务 suggestion 闭环）、web、`mcp exec`。

## 8. 差异化定位

> **Orca 让 agent 更好地交付代码；标月应让 agent 更好地读懂、改写、记住文档。**

修正后的表述（评审要求）：文档 suggestion 闭环**尚未实现**，是一个**可能**形成差异化的产品方向，不是既成事实；Orca 虽无自有 suggestion 状态机，但已有 Google Docs 的 suggestion 接入体验可参考。

## 9. 风险与未决问题

1. **定位风险**：形态 A+C 会让标月多一层「文档的 agent 集成层」身份。评审判定这不构成否决理由，但须先验证外部 agent 的真实需求。
2. **安全面（P0）**：MCP/CLI 是新的对外接口面，而标月现有文件命令**完全没有路径校验**。建 `DocumentService` 是前置于所有集成工作的硬依赖。
3. **双真相（P0）**：dirty buffer 与磁盘内容的不一致必须在协议层显式处理，不能靠猜测。
4. **成本未量化**：全文成本等级（极小/小/中/大）是相对复杂度粗估，**不是人天估算**。
5. **Orca 版本漂移**：所有 Orca 行号对应 `1.4.214`。
6. **未验证运行时行为**：全部结论来自静态阅读，未运行 Orca、未做 UI 验证。

## 10. 评审记录（Codex 逐条核实）

**逐条结论表**

| 论断 | 成立性 | 关键证据 |
|---|---|---|
| `run_agent_turn` 收 `messages: Vec<Value>`、前端只传一句 → G1 是前端单点 bug | 成立，但只限**文本连续性** | `ai_agent_cmd.rs:35`、`useAiEntry.ts:222`、`ai_agent.rs:123`；`AgentReply`（`ai_agent.rs:870`）无工具参数与结果 |
| 标月产品内零 PTY、零 MCP | 成立 | `package.json:16`、`Cargo.toml:15` 无相关依赖 |
| Orca 内置 planner 已退役 | 成立，但**不能说编排器消失** | `coordinator.ts:150`、`orchestration.ts:238`、`orchestration-rpc-contract.ts:50`；但 `gates.ts:17` |
| 标月产品侧已有 skill 注入机制 | 成立，但**载体说法错误** | `ai_agent_cmd.rs:12`、`extension_packages.rs:1201`；`config.rs:1297` 只生成不读取 |
| G5 可复用 CM6 decorations、改造 `SelectionPill.applyResult()` | **不成立** | `selectionPillMode.ts:8` 仅 `"preview"`；`floating-toolbar.ts:717`；`AiConversation.tsx:61` |
| 标月 Tauri 命令只有 9 个 | **不成立** | `lib.rs:323` 注册 **56** 个 |

**初稿被推翻的 6 处事实错误（本文件已修正）**

| 初稿说法 | 代码事实 | 已修正为 |
|---|---|---|
| 「coordinator 拆 task」 | `decompose()` 不拆 Task；CLI coordinator retired，但 Coordinator 仍消费预建 DAG | 移除自动 planner、保留 DAG dispatcher |
| G5 改 `SelectionPill.applyResult()` | 编辑态胶囊被禁用，真实入口是 floating toolbar 开 AI 浮层 | 改 `floating-toolbar.ts` + `useAiEntry.ts` + 新 suggestion store |
| `$APPCONFIG/skills/biaoyue/SKILL.md` 是 skill 运行时载体 | 该文件只生成不读取；实际注入 `SKILL_MAP` + `SKILL.local.md` + 扩展 `SKILL.md` | 改用三条真实注入路径 |
| 「Tauri 命令仅 9 个」 | 注册 56 个命令 | 56 |
| 可复用 `src-tauri/src/file.rs` 路径校验 | 文件在 `commands/file.rs`，且无 allowlist / canonical / symlink 校验 | 先建 scoped `DocumentService`，禁止包装现有文件命令 |
| Orca `--suggest` 是现成文档审阅范式 | Orca 只调 Google Docs `writeMode: SUGGEST`，状态机在 Google 侧 | 借思想、不借状态机；成本重估 |

**已采纳的删减**：批次 1 的「A-1..A-5 硬约定」（无代码验证、非真实依赖）；Planner / Task / Dispatch / Message / 调度器 / 双轨记忆 / 多 agent；MCP 最小集中的 `apply_suggestion` / `read_skill` / `read_project_context` / `get_data_surface`；skill 包化与 openspec 去重作为本路线批次；suggestion 首版的多编辑与评论线程。

## 11. 附录：证据索引

**Orca 侧（相对 `/Users/mason/ToHighs/AI-doc/竞品分析学习/orca-main`）**

| 主题 | 路径 |
|---|---|
| 定位与功能 | `README.md:18,50-52,64,176,235` |
| 编排协议 | `skill-guides/orchestration.md:39,54-59,90,105-112` |
| 分解循环 | `skill-guides/orchestration/references/coordinator-loop.md:3-15` |
| planner 退役 / dispatcher 保留 | `src/main/runtime/orchestration/coordinator/coordinator.ts:150-159`；`src/cli/specs/orchestration.ts:238-260`；`src/shared/orchestration/orchestration-rpc-contract.ts:50-53`；`src/main/runtime/rpc/methods/orchestration/gates/gates.ts:17` |
| 四张表 | `create-graph-tables-sql.ts:152-168,178-214,240-248`；`create-core-tables-sql.ts:23-32` |
| 存活语义 / 熔断 / 深度 | `references/worker-teardown.md`；`dispatch-circuit-breaker.ts:1`；`nested-worker-depth.ts:9,15` |
| 决策门 | `decision-gate-store.ts:83-91,112-115` |
| Google Docs suggest | `src/cli/specs/google-files.ts:101-164`；`src/main/google/google-docs.ts:134` |
| AI Vault | `src/main/ai-vault-search/storage/session-search-schema.ts:15,22-73` |
| Skills 分发 / 门控 | `src/cli/skills/skill-guide-get.ts`；`skill-guide-host-gate.ts` |
| 自动化 | `src/shared/automations/automation-definition.ts:45-100`；`automation-service.ts:51` |
| MCP | `src/main/mcp-servers/agent-configs/agent-mcp-config-locations.ts:11`；`session-mcp-tools.ts` |
| 状态观测 | `src/main/agent-hooks/README.md:3-11` |

**标月侧（相对仓库根）**

| 主题 | 路径 |
|---|---|
| agent 循环 / 工具面 / AgentReply | `src-tauri/src/ai_agent.rs:232,870,877,1012` |
| system context 组装 | `src-tauri/src/commands/ai_agent_cmd.rs:12,35-83` |
| skill 种子（只写不读） | `src-tauri/src/config.rs:1297-1298`；`src-tauri/src/lib.rs:319` |
| 扩展 skill 注入 | `src-tauri/src/extension_packages.rs:1201` |
| Tauri 命令注册（56 个） | `src-tauri/src/lib.rs:323` |
| 文件读写（无路径校验） | `src-tauri/src/commands/file.rs:346,384` |
| provider 预设 | `src/lib/providers.ts:9-62` |
| AI 窗口 store | `src/hooks/useAiEntry.ts`（`UNDO_VISIBLE_MS = 3000`、`SNAPSHOT_LIMIT = 10`、`shouldConfirm`） |
| 选区胶囊（仅阅读态） | `src/lib/selectionPillMode.ts:8`；`src/components/ai/SelectionPill.tsx:310-438` |
| 编辑态 AI 入口 | `src/editors/orchestration/floating-toolbar.ts:717` |
| 页签切换清空 undo | `src/components/Content/ContentArea.tsx:1129` |
| 对话 UI | `src/components/ai/AiConversation.tsx:61` |
| 数据面登记 | `src-tauri/src/surfaces.rs:152-235` |
| 文档搜索（无索引） | `src/lib/searchScan.ts:1-4` |
| pane 系统 | `src/stores/index.ts:1721-1746`；`src/components/Content/PaneTreeView.tsx:244-245` |
| spec | `openspec/specs/ai-agent/spec.md`（AI-1..AI-5）、`openspec/specs/ai-entry/spec.md`（AE-1..AE-5） |
| 阶段规划 | `docs/delivery/roadmap.md:27,36`；`docs/architecture/decisions/0008-ai-entry-phasing-voice.md:20-22` |
