# 验收锚点 — agent-citations-suggestions

锚点来源：spec issue #2855（需求定义面 + `## 输入对账` 14 条，用户确认「全按默认」）、总方案 §7.1 / §7.2 / §5.1.2 / §5.3 / §8.3 / §9-6、现行 `ai-agent` / `ai-entry` / `navigation` / `document-service` 规格、`docs/requirements/agent-citations-suggestions/input-package.md` 的一手证据（file:line）、design.md D1–D11。R-1…R-9 对应锚点主题组。

本 change 无原型（无 `baseline/*.png`），锚点全部走 `exact` / `state-machine`，无 `perceptual` 锚点（故不建 `baseline/` 目录）。`A-9.3` 的宽度数值由 1.2 落 `docs/design/system/spec.md` §7.9。

## R-1 兼容先行 spike（§9-6）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 兼容 spike 产出真实 provider 对 `[[ev:ID]]` 的遵循率与失败模式结论 | 记录含 follow 率数值（0–100%）与 3 类失败模式计数，原始统计落 `.artifacts/agent-citations-suggestions/agent-compat-spike.md`；不可用时记录 blocker 且离线解析回归通过数 ≥ 1 | #2855 对账 #13 / §9-6 |
| A-1.2 | state-machine | spike 结论转成引用校验默认策略 | 未知 ID → 剥离并记 warning；无引用结论 → warning 不阻断；策略与 spike 记录一致 | #2855 对账 #2 / #13 / §7.1 |

## R-2 AgentReply 结构化引用与引用 chip

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | `AgentReply` 序列化键集 | 键集严格等于 `citations` / `text` / `toolCalls` / `turns` / `warnings` / `turnId`（6 键，camelCase） | #2855 对账 #2 / §7.1 |
| A-2.2 | exact | 合法 `[[ev:ID]]` 进 citations | 输入 `[[ev:ev-1]]` 且 `ev-1` 在本次证据包 → `citations.length = 1` 且 `citations[0].evidenceId = "ev-1"` | §7.1 / §8.3 |
| A-2.3 | exact | 非法引用剥离并告警 | 输入 `[[ev:ev-9]]`（不在证据包）→ 文本残留 `[[ev:ev-9]]` 数 = 0，`warnings.length ≥ 1`，citations 不含 `ev-9` | #2855 对账 #2 / §8.3 |
| A-2.4 | exact | 无合法引用结论记 warning 不阻断 | 答案无任何合法引用 → `warnings` 含 `no-citation`，回答仍返回（`text` 非空） | #2855 对账 #2 / §7.1 |
| A-2.5 | state-machine | 点击引用 chip 定位锚点；未知锚点降级 | 点击合法 chip → 目标节点可见（滚动后节点与视口顶部偏差 ≤ 2px）；未知 anchor → 打开文档顶部且提示出现数 = 1 | §7.1 / §8.3 |

## R-3 工具治理（turnId / 取消 / 超时 / 裁剪 / 进度）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | `turnId` + `agent_cancel` 生效 | 调用 `agent_cancel(turnId)` 后 → 返回 `cancelled`，后续工具调用次数 = 0 | #2855 对账 #4 / §8.3 |
| A-3.2 | exact | 单工具超时 15s 且不中止整轮 | 某工具超时 → 工具结果 `ok=false` 且 `timeoutMs = 15000`，整轮 `turns ≥ 1` 并继续 | #2855 对账 #4 / §7.1 |
| A-3.3 | exact | 工具结果裁剪上限 | 单结果超 8192 字节 → `keptBytes ≤ 8192` 且 `truncated = true`；每轮累计 ≤ 40960 字节 | #2855 对账 #4 / §7.1 |
| A-3.4 | exact | 并发上限 = 1（顺序执行） | 同轮 2 个 tool_calls → 同时执行数最大 = 1（按序完成） | #2855 对账 #4 |
| A-3.5 | exact | 进度事件序列 | 回合运行期间 `agent_turn_progress` 事件 ≥ 2 条且含 phase `"tool"` 与 `"done"`，均带同一 `turnId` | #2855 对账 #5 / §7.1 |

## R-4 上下文快照与 panelId + tabId 路由

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 发送瞬间冻结快照字段 | 快照含 `panelId` / `tabId` / `activeTabId` / `path` / `baseRevision`（键数 ≥ 5）；发送后编辑不改变该快照的 `baseRevision` | #2855 对账 #6 / §7.1 |
| A-4.2 | state-machine | 多 pane 建议只写回发起 panelId + tabId | 双 pane 在 A 格发起、焦点切到 B 格后接受 → A 格文本变化、B 格文本变化字符数 = 0 | §7.1 / §8.3 |
| A-4.3 | exact | 目标页签已关 → 结构化失败 `targetClosed` | 关闭目标页签后接受 → 返回 `kind = "targetClosed"`，其他页签文本变化数 = 0 | §7.2 / §8.3 |

## R-5 证据包（Context Capsule）与证据卡

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 证据单元字段形状 | 每个证据单元键集 = `evidenceId` / `gaps` / `score` / `sourceRef` / `text` / `unitKind`（6 键），`evidenceId` 以 `"ev-"` 开头 | #2855 对账 #7 / §7.1 |
| A-5.2 | exact | `unitKind` 闭集 | `unitKind` ∈ `heading` / `paragraph` / `table` / `list` / `sheet-range` / `page` / `selection`；越界值拒绝数 = 1 | #2855 对账 #7 |
| A-5.3 | exact | 证据包预算 | 单证据 `text` ≤ 8192 字节；证据包总字节 ≤ 40960；超限带 `truncated = true` | #2855 对账 #4 / #7 |
| A-5.4 | exact | 证据卡落用户状态、不进索引 | 存卡后 `user-state/evidence/<evidenceId>.json` 存在且含 `sourceRef` / `text` / `revision`；`index/` 新增文件数 = 0 | #2855 对账 #8 / foundations D2 |

## R-6 当前文档问答（DocumentHandle + 结构锚点）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 工具集共 11 个且四新工具无 path 参数 | `tool_schemas()` 名称数 = 11，含 `doc_outline` / `doc_read_units` / `suggestion_create` / `suggestion_list`；四工具 schema 含 `path` 字段数 = 0 | #2855 对账 #9 / §7.1 |
| A-6.2 | exact | 结构锚点进入证据单元 | DOCX 单元 `locator.unitId` = 对应 `blockKey`（数量 ≥ 1）；XLSX `locator.sheet` 与 `range` 非空；DRAWIO 页 `locator.unitId` 非空 | §8.1-3 / §5.3 |
| A-6.3 | exact | 无 source / 无索引也能问答 | 未注册任何 source 时对当前打开文档提问 → 返回 citations 长度 ≥ 1 且无 `source_required` 错误 | §4.1 临时句柄变体 / §8.3 |
| A-6.4 | exact | 传路径参数被拒 | `doc_read_units` 携带 `path` → 参数校验错误，文件读取次数 = 0 | #2855 对账 #9 / document-service |
| A-6.5 | exact | `workspace_search` 不启用 | 模型请求 `workspace_search` → 返回未知工具错误，搜索执行次数 = 0 | #2855 范围 / §7.1 |
| A-6.6 | exact | 非 Markdown 拒绝生成建议 | 对 DOCX / XLSX / DRAWIO 调 `suggestion_create` → `suggestion_markdown_only` 错误，磁盘文件变化数 = 0 | #2855 对账 #10 / §7.2 |

## R-7 Markdown Pending Suggestion 事务

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 建议文件字段与位置 | `user-state/suggestions/<turnId>.json` 含 `id` / `docKey` / `baseRevision` / `anchor` / `beforeText` / `afterText` / `status` / `createdAt`（键数 ≥ 8）；`index/` 内 suggestion 记录数 = 0 | #2855 对账 #10 / §7.2 |
| A-7.2 | state-machine | stale 不覆盖新编辑 | 接受前在目标文档插入文本 → 点击接受后 status 由 `pending` 变 `stale`，文档保持用户新编辑（被覆盖字符数 = 0） | §7.2 / §8.3 |
| A-7.3 | state-machine | 接受走单次 CM6 事务、一步 undo | 接受 → 文档文本严格等于 `afterText`；一次 undo → 回到 `beforeText`（undo 步数 = 1） | §7.2 / §8.3 |
| A-7.4 | exact | 拒绝只改状态 | 拒绝 → `status = "rejected"`，`decidedAt` 非空，文档内容变化字符数 = 0 | §7.2 |
| A-7.5 | exact | 多 hunk 独立接受 + append-only 审计 | batch 两 hunk 只接受第 2 个 → 第 1 hunk 文本残留数 = 0；`user-state/suggestions/audit.jsonl` 行数 ≥ 2 且首行逐字不变 | #2855 对账 #10 / §7.2 |
| A-7.6 | exact | 建议卡不受 `aiConfirmDensity` 静默档影响 | `aiConfirmDensity = "never"` 时建议卡出现数 = 1，需显式接受 / 拒绝 | #2855 对账 #10 / AE-4 修订 |
| A-7.7 | exact | anchor 形状与匹配 | anchor 含 `kind = "range"` / `from` / `to` / `headingPath` / `beforeHash`（键数 = 5）；anchor 不唯一 → 置 `stale` | §7.2 / design D6 |

## R-8 右侧 Agent 边栏会话模型

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 唯一宿主且旧形态移除 | 打开页面：`[data-ai-bubble]` 数 = 0、`[data-ai-docked]` 数 = 0、`[data-ai-entry]` 数 = 0、窗格最右「右边栏」图标数 = 1；`⌘⇧A` 切换右栏开合 | #2855 对账 #12 / §5.1.2 |
| A-8.2 | state-machine | 多会话切换互不串上下文 | 会话 A 有 2 条消息 → 新建 B → 切回 A：A 消息数 = 2，B 初始消息数 = 0，上下文快照互相独立 | #2855 对账 #11 / §5.1.2 |
| A-8.3 | exact | 上下文 chips 可见并跟随更新 | 打开文档并选中文本 →「当前文档」与「选区」chip 各 ≥ 1；切换文档后当前文档 chip 文本 = 新标题 | #2855 对账 #11 / §5.1.2 |
| A-8.4 | exact | 会话持久化与恢复 | 发送消息后重载（保留 user-state）→ `user-state/sessions/<sessionId>.json` 存在且恢复消息数 ≥ 1 | #2855 对账 #11 / §5.1.2 |
| A-8.5 | state-machine | Esc 层级关闭顺序 | 连续 Esc 关闭序列 = `确认卡` → `⌘K 浮层` → `右侧栏收起`（会话数不变）→ `退出全屏` → `退出沉浸`（5 步） | #2855 对账 #12 / §5.1.2 |
| A-8.6 | exact | 右栏全局列、不参与分栏与页签 | 2 pane 布局下右栏出现数 = 1、分栏树 AI leaf 数 = 0；右栏打开时双击卡片 → 文件在内容 pane 打开，右栏页签数 = 0 | §5.1.2 / navigation delta |
| A-8.7 | exact | `⌘K` 在右侧继续 | `⌘K` 浮层结果点「在右侧继续」→ 右侧栏打开（`agentSidebarOpen = true`）、带入消息数 ≥ 1、浮层关闭 | #2855 对账 #11 / §5.1.2 |

## R-9 数据面与文档

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | keybindings / commands 数据面默认项更新 | `keybindings.default.json` 含 id `"global-agent-sidebar"`（keys `"⌘⇧A"`，command `"toggle-agent-sidebar"`）且不含 `"global-ai-bubble"`；`commands.default.json` 含 `"toggle-agent-sidebar"` | #2855 对账 #14 / DS-12 |
| A-9.2 | exact | 数据面六栏机检通过 | `cw-data-surface.sh new` 退 0（六栏齐全）；`tickets` 六落点均被票认领（6/6）；`diff` 四栏符号均落地 | #2855 对账 #14 / data-surface.md |
| A-9.3 | exact | 右栏宽度条款与视觉锚点 | `docs/design/system/spec.md` 含 `7.9 右侧 Agent 边栏尺寸` 条款（默认 360px、范围 280–560）；e2e 量测右栏宽度与条款值偏差 ≤ 1px | #2855 对账 #11 冲突 #8 / 1.2 |
| A-9.4 | exact | approved 设计勘误登记 | `docs/design/approved/README.md` 勘误索引含右侧 Agent 边栏一行（引用 layout-portal §9.1/§11 偏离） | #2855 对账 #12 / 1.2 |
