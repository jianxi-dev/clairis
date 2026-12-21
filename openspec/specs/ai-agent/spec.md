# ai-agent Specification

## Purpose
TBD - created by archiving change ai-agent-loop. Update Purpose after archive.
## Requirements
### Requirement: AI-1 三工具与多轮循环

agent SHALL 以 OpenAI 兼容 `chat/completions` 调用，携带 14 个工具的 schema：既有 7 个配置 / 数据面工具（`read_config` / `patch_config` / `list_snapshots` / `restore_surface_snapshot` / `read_data_surface` / `list_data_surfaces` / `patch_data_surface`）、文档 / 建议工具（`doc_outline` / `doc_read_units` / `suggestion_create` / `suggestion_list`）与新增 3 个数据源工具（`source_list` / `workspace_search` / `table_query`）。工具参数 SHALL 只接受内部引用（`handleId` / `sourceId` / `sourceIds` / `docKey` / `unitId` / `anchor` / `sheet` / `range`），SHALL NOT 接受路径参数（出现 `path` 字段即参数校验错误，不读取文件）。收到 `tool_calls` 时 SHALL 按序执行对应工具（并发上限 = 1）并把结果作为 `tool` 消息回灌，重复直到模型不再请求工具；单工具 SHALL 有 15 秒超时（返回结构化超时工具错误，不中止整轮）；工具结果 SHALL 按 8KB/次、40KB/轮裁剪，超限返回结构化截断标识与摘要；每次回合 SHALL 携带 `turnId` 并支持 `agent_cancel(turnId)` 取消；回合 SHALL 推送阶段 / 工具调用进度事件；轮次 SHALL 上限为 8，超过 SHALL 返回 `TurnLimit` 错误。

#### Scenario: 工具调用后收敛

- **WHEN** 模型第一轮请求 `read_config`，第二轮给出文本结论
- **THEN** 循环 SHALL 执行一次 `read_config`、把结果回灌，并返回第二轮的文本

#### Scenario: 轮次上限

- **WHEN** 模型连续 8 轮都请求工具
- **THEN** 循环 SHALL 以 `TurnLimit` 错误终止，SHALL NOT 继续第 9 轮

#### Scenario: 工具清单与实现一致

- **WHEN** 校验本文列出的工具集与 `tool_schemas()` 的实现
- **THEN** 二者 SHALL 同为十四项，含 `source_list` / `workspace_search` / `table_query`，SHALL NOT 出现「七个工具」或「十一个工具」这类陈旧计数

#### Scenario: 取消在工具执行前生效

- **WHEN** 回合运行中调用 `agent_cancel(turnId)`
- **THEN** 回合 SHALL 返回 cancelled 结构化错误，后续工具调用次数 SHALL 为 0

#### Scenario: 单工具超时

- **WHEN** 某工具执行超过 15 秒
- **THEN** 该工具结果 SHALL 为结构化超时错误（`timeoutMs = 15000`），整轮 SHALL 继续

#### Scenario: 工具结果裁剪

- **WHEN** 单次工具结果超过 8192 字节或一轮累计结果超过 40960 字节
- **THEN** 回灌结果 SHALL 为 `{truncated:true, originalBytes, keptBytes}` 结构化截断标识 + 摘要，单次保留字节数 SHALL ≤ 8192、整轮 SHALL ≤ 40960

#### Scenario: 拒绝路径参数

- **WHEN** 模型给 `doc_outline` / `doc_read_units` / `workspace_search` / `table_query` 传入 `path` 字段
- **THEN** 工具 SHALL 返回参数校验错误，SHALL NOT 读取任何文件

### Requirement: AI-2 patch_config 可逆写入

`patch_config` SHALL 把补丁合并进 user 层，并复用配置层的校验、快照与原子写：非法值、未知键与 state 专属键 SHALL 返回结构化错误且磁盘不变；补丁 SHALL NOT 清空 state 层；合法值 SHALL 在写入前生成快照，返回值 SHALL 为真实有效配置。

#### Scenario: 非法字号被拒

- **WHEN** 模型调用 `patch_config` 传 `{"fontSize": 200}`
- **THEN** 工具 SHALL 返回校验错误，`user/settings.json` SHALL 保持原内容

#### Scenario: 补丁不清空 state

- **WHEN** `state/state.json` 含 `recentFiles`，模型调用 `patch_config` 改 `theme`
- **THEN** `state/state.json` SHALL 逐字节不变

#### Scenario: 合法补丁可回滚

- **WHEN** 模型把 `theme` 改为 `dark`
- **THEN** user 层 SHALL 更新且写入前产生一份快照，`list_snapshots` SHALL 能看到它

### Requirement: AI-3 provider 预设与 key 隔离

内置预设 SHALL 覆盖 DeepSeek / 通义 / Kimi / GLM / WorkBuddy / OpenCode / Pi / 自定义，每条含 endpoint 与默认模型。API key SHALL 只从 keyring 读取，SHALL NOT 写入配置文件、日志或 SKILL.md。

#### Scenario: 预设完整

- **WHEN** 读取 `src/lib/providers.ts` 的预设表
- **THEN** SHALL 恰好包含上述八条，且每条都有 `id` / `label` / `endpoint` / `defaultModel`

#### Scenario: key 不进配置

- **WHEN** 任一次 agent 调用完成
- **THEN** `user/settings.json` 与 SKILL.md SHALL NOT 含 API key

### Requirement: AI-4 SKILL.md 心智地图

首次启动 SHALL 在 `$APPCONFIG/skills/biaoyue/SKILL.md` 写一份配置地图（三层目录、可改键与范围、快照位置、key 禁止项）。文件已存在时 SHALL NOT 覆盖。

#### Scenario: 首次生成、再次保留

- **WHEN** 应用第一次启动后用户改了 SKILL.md 再启动
- **THEN** 文件 SHALL 保留用户的修改，不被重新写入覆盖

### Requirement: AI-5 数据面读写工具

agent SHALL 提供 `read_data_surface(id)`（返回 `{effective, defaults, warnings}`）与 `patch_data_surface(id, patch)`（面白名单、写边界校验、写前快照、原子写，返回新有效值）。`id` 未登记 SHALL 返回结构化错误。本变更登记面为 `html-toolbar` / `menus` / `icons` / `capsules`。`patch_data_surface` 的补丁形状 SHALL 按面 shape 分派：`html-toolbar` / `menus` / `capsules` 为 `{"items":[...]}`（完整项 id 或项对象数组，整体替换语义），`icons` 为 `{"items":[...]}`（概念键定义对象数组，逐键合并语义）。对任一面的补丁 SHALL 只作用于用户覆盖层，SHALL NOT 修改 defaults 物化文件。

#### Scenario: 读面返回三段

- **WHEN** 模型调用 `read_data_surface("menus")`
- **THEN** SHALL 返回有效集合、默认集合与告警列表

#### Scenario: 改面生效可回滚

- **WHEN** 模型调用 `patch_data_surface("capsules", {"items":[...]})`
- **THEN** 用户覆盖 SHALL 更新、有效集合 SHALL 变化、写前 SHALL 产生快照

#### Scenario: 未登记 id 被拒

- **WHEN** 模型调用 `read_data_surface("keybindings")`
- **THEN** SHALL 返回结构化错误（面未登记），SHALL NOT 产生任何写入

### Requirement: AgentReply 结构化引用

`AgentReply` SHALL 序列化字段 `text` / `turns` / `toolCalls` / `citations` / `warnings` / `turnId`（camelCase）；`citations` 元素 SHALL 为 `{evidenceId, sourceRef}`，`toolCalls` 元素 SHALL 为 `{name, argsSummary, durationMs, resultBytes, truncated}`。模型回答 SHALL 以 `[[ev:<evidenceId>]]` 标注引用；后端 SHALL 仅保留本次证据包合法 `evidenceId` 的引用，无法匹配的引用 SHALL 从展示文本剥离并记入 `warnings`；无任何合法引用却给出结论的回答 SHALL 记 `warnings`（不阻断）。

#### Scenario: 合法引用进入 citations

- **WHEN** 模型回答含 `[[ev:ev-1]]` 且 `ev-1` 在本次证据包
- **THEN** `citations` SHALL 含 `{evidenceId: "ev-1", sourceRef}`（长度 = 1），文本引用占位可渲染为 chip

#### Scenario: 非法引用剥离并告警

- **WHEN** 模型回答含 `[[ev:ev-9]]` 且 `ev-9` 不在本次证据包
- **THEN** 展示文本 SHALL NOT 残留 `[[ev:ev-9]]`，`warnings` SHALL 至少含 1 条，`citations` 中 SHALL NOT 出现 `ev-9`

#### Scenario: 无引用结论告警

- **WHEN** 模型给出结论文本且无任何合法引用
- **THEN** `warnings` SHALL 含 `no-citation` 告警，回答仍 SHALL 返回

#### Scenario: 引用 chip 定位锚点

- **WHEN** 用户点击合法引用 chip
- **THEN** 系统 SHALL 打开 / 聚焦来源文档并定位到 `sourceRef.locator` 锚点（DOCX `data-biaoyue-anchor` / XLSX `sheet+range` / DRAWIO 页 / Markdown 标题），目标节点 SHALL 可见

#### Scenario: 未知锚点降级

- **WHEN** 引用 chip 的锚点在来源文档中找不到
- **THEN** 系统 SHALL 打开来源文档顶部并显示提示（提示出现数 = 1），SHALL NOT 静默失败

### Requirement: 证据包（Context Capsule）与证据卡

每次问答 SHALL 构造证据包，证据单元字段 SHALL 为 `{evidenceId, sourceRef, unitKind, text, score, gaps}`；`evidenceId` SHALL 形如 `ev-<n>` 且仅本轮有效；`unitKind` SHALL 属于闭集 `heading` / `paragraph` / `table` / `list` / `sheet-range` / `page` / `selection`；`score` SHALL 为 0..1；`gaps` SHALL 为字符串数组。发给模型的 prompt SHALL 只包含系统上下文 + 证据包 + 问题，SHALL NOT 注入整篇文档；证据包 SHALL 受单次 8KB / 每轮 40KB 预算约束。用户 SHALL 可把选区或证据单元存为证据卡，写入 `user-state/evidence/<evidenceId>.json`，SHALL NOT 写入 `index.sqlite` 或 `index/`。

#### Scenario: 证据包字段形状

- **WHEN** 构造一次问答的证据包
- **THEN** 每个证据单元键集 SHALL 为 `evidenceId` / `gaps` / `score` / `sourceRef` / `text` / `unitKind`，`evidenceId` SHALL 以 `ev-` 开头

#### Scenario: 证据包预算

- **WHEN** 证据文本超过预算
- **THEN** 单证据 text SHALL ≤ 8192 字节，证据包总字节 SHALL ≤ 40960，超限处 SHALL 带截断标识

#### Scenario: 证据卡落用户状态

- **WHEN** 用户执行「存为证据卡」
- **THEN** `user-state/evidence/<evidenceId>.json` SHALL 存在且含 `sourceRef` / `text` / `revision`，`index/` 下新增文件数 SHALL 为 0

### Requirement: Markdown Pending Suggestion 事务

系统 SHALL 将 Pending Suggestion 存于 `user-state/suggestions/<turnId>.json`，字段 SHALL 含 `id` / `docKey` / `sourceId?` / `baseRevision` / `batchId` / `anchor` / `contextBefore` / `contextAfter` / `beforeText` / `afterText` / `status` / `createdAt` / `decidedAt?` / `undoRecord?`；`status` SHALL 取 `pending` / `accepted` / `rejected` / `stale` / `superseded`；SHALL NOT 写入 `index.sqlite` 或 `state/state.json`。接受 SHALL 先按发起快照的 `panelId + tabId` 定位目标 EditorView 并 flush，读取 live revision 与 anchor 校验：不一致或不唯一 SHALL 置 `stale` 且绝不覆盖当前编辑；一致 SHALL 以单次 CM6 transaction 应用。拒绝 SHALL 只改状态、不改文档。接受 / 拒绝 SHALL 向 `user-state/suggestions/audit.jsonl` 追加不可变事件。SHALL 支持按 batch / 单 hunk 接受（每 hunk 独立校验）。目标页签已关 SHALL 返回结构化 `targetClosed` 失败且不写其他页签。建议卡 SHALL 显式接受 / 拒绝，SHALL NOT 受 `aiConfirmDensity` 的 `session-silent` / `never` 沉默档影响。

#### Scenario: 接受走单事务

- **WHEN** 用户接受一条 pending 建议且 live revision 与 anchor 一致
- **THEN** 文档文本 SHALL 严格等于 `afterText`，一次 undo SHALL 回到 `beforeText`（undo 步数 = 1），`status` SHALL 为 `accepted`

#### Scenario: stale 不覆盖新编辑

- **WHEN** 接受前用户在目标文档插入新文本（revision 变化）
- **THEN** 建议 `status` SHALL 变为 `stale`，文档文本 SHALL 保持用户新编辑（变化行数 = 0）

#### Scenario: 拒绝只改状态

- **WHEN** 用户拒绝一条 pending 建议
- **THEN** `status` SHALL 为 `rejected`，`decidedAt` SHALL 非空，文档内容变化字符数 SHALL 为 0

#### Scenario: 多 hunk 独立接受

- **WHEN** 同一 batch 含两个 hunk，用户只接受第 2 个
- **THEN** 第 2 个 hunk 应用生效，第 1 个 hunk 文本残留数 SHALL 为 0（未应用），`audit.jsonl` 行数 SHALL ≥ 2 且只追加

#### Scenario: 目标页签已关

- **WHEN** 目标页签关闭后用户接受建议
- **THEN** 系统 SHALL 返回结构化 `targetClosed` 失败，其他页签文本变化数 SHALL 为 0

#### Scenario: 用户状态不进索引

- **WHEN** 检查建议落盘位置
- **THEN** `user-state/suggestions/<turnId>.json` SHALL 存在，`index.sqlite` / `index/` 内 suggestion 记录数 SHALL 为 0

#### Scenario: 建议卡不受确认密度静默

- **WHEN** `aiConfirmDensity = "never"` 时模型产出文档修改建议
- **THEN** 建议卡 SHALL 显示（出现数 = 1）并等待用户显式接受或拒绝

### Requirement: 当前文档与源文档结构与证据卡工具

系统 SHALL 提供 `doc_outline` / `doc_read_units` 工具，接受 `handleId`（当前文档临时 `DocumentHandle` 句柄模式）**或** `sourceId` + `docKey`（已索引源文档源模式），经后端注册表 / 索引读取结构（DOCX 顶层结构单元 + `blockKey` / XLSX `sheet` 与 `range` / DRAWIO 页 / Markdown 标题结构），并产出带 `SourceRef` 的证据单元；句柄模式 SHALL NOT 要求先注册 source 或建立索引。工具 SHALL 仅接受 `handleId` / `sourceId` / `docKey` / `unitIds` / `anchor` 等内部引用，SHALL NOT 接受路径。`suggestion_create` / `suggestion_list` SHALL 仅对 Markdown 文档生效，对其他格式返回结构化错误。

#### Scenario: 不注册 source 也能读当前文档结构

- **WHEN** 未注册任何数据源，用户对当前打开的文档调用问答
- **THEN** 工具 SHALL 返回带证据单元的答案（citations 长度 ≥ 1），SHALL NOT 出现 `source_required` 错误

#### Scenario: 源模式读结构

- **WHEN** 模型传 `sourceId` + `docKey` 调用 `doc_outline`
- **THEN** 工具 SHALL 返回该源文档的结构单元，`sourceRef.sourceId` SHALL 等于传入的 `sourceId`

#### Scenario: DOCX/XLSX/DRAWIO 结构锚点进入证据单元

- **WHEN** 对当前打开的 DOCX / XLSX / DRAWIO 调用 `doc_outline`
- **THEN** DOCX 单元 `locator.unitId` SHALL 为对应 `blockKey`，XLSX 单元 `locator.sheet` 与 `locator.range` SHALL 非空，DRAWIO 页单元 `locator.unitId` SHALL 非空

#### Scenario: 非 Markdown 拒绝生成建议

- **WHEN** 对 DOCX / XLSX / DRAWIO 调用 `suggestion_create`
- **THEN** 工具 SHALL 返回结构化 `suggestion_markdown_only` 错误，SHALL NOT 写入任何文件

