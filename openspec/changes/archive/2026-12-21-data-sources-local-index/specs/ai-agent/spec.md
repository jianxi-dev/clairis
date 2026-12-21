## MODIFIED Requirements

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


## ADDED Requirements

### Requirement: 工作区搜索工具

系统 SHALL 提供 `workspace_search` 工具，参数 SHALL 为 `{query, sourceId?, sourceIds?, allSources?, kinds?, limit?}`，SHALL NOT 接受路径。作用域 SHALL 走 fail-closed 解析链（单源默认；`allSources` / `sourceIds` 显式；`sourceIds` ≤8，超出返回校验错误）；有索引 SHALL 走 FTS5 BM25，无索引 SHALL 回退有界源内扫描；SHALL NOT 扫描 home。结果元素 SHALL 含 `{sourceId, sourceName, docKey, kind, title, relPath, folderPath, excerpt, matchedIn, score}`，并按 score / mtime 排序；`limit` 默认 30、最大 100；归档 / 缺失 source SHALL 返回结构化错误。结果 SHALL 包装 `evidenceId` + `sourceRef` 以供 `[[ev:ID]]` 引用校验。

#### Scenario: 单源默认

- **WHEN** 模型只传 `query` 且存在默认源
- **THEN** 搜索 SHALL 限定该默认源，结果 `sourceId` 均等于该源

#### Scenario: 显式全源分组

- **WHEN** 模型传 `allSources: true`
- **THEN** 结果 SHALL 跨全部 active 源且每条带 `sourceId` / `sourceName`，按源分组 / 标注

#### Scenario: sourceIds 上限

- **WHEN** 模型传 9 个 `sourceIds`
- **THEN** 工具 SHALL 返回校验错误，搜索执行次数 SHALL 为 0

#### Scenario: 无索引回退

- **WHEN** 目标源尚未建立索引
- **THEN** 工具 SHALL 在源 roots 内有界扫描并返回结果，SHALL NOT 扫描 home

#### Scenario: 归档源报错

- **WHEN** 模型传一个已归档 `sourceId`
- **THEN** 工具 SHALL 返回 `source_archived` 结构化错误

### Requirement: 数据源列举与表格查询工具

系统 SHALL 提供 `source_list` 工具（返回 id / name / status / default / archived，SHALL NOT 返回路径）与 `table_query` 工具（参数 `{sourceId, docKey, sheet, range?, maxRows?}`，SHALL NOT 接受路径）。`table_query` SHALL 仅对已索引的 xlsx 文档生效，读取缓存值，SHALL NOT 跑公式引擎；区间单元格数 > 100k SHALL 返回 `range_too_large`；返回行数 > 256 SHALL 截断并置 `truncated: true`；非 xlsx 文档 SHALL 返回 `table_query_xlsx_only`。两工具结果 SHALL 包装 `evidenceId` + `sourceRef`（`table_query` 的 `locator` 含 `{sheet, range}`）以供引用校验。

#### Scenario: source_list 无路径

- **WHEN** 模型调用 `source_list`
- **THEN** 返回项 SHALL 含 id / name / status / default / archived，SHALL NOT 含 roots 或任何路径

#### Scenario: table_query 正常

- **WHEN** 对已索引 xlsx 传 `sourceId` + `docKey` + `sheet` + 小区间
- **THEN** 工具 SHALL 返回缓存值与 `locator.sheet` / `locator.range`，行数 ≤ 256

#### Scenario: table_query 区间超限

- **WHEN** 请求区间单元格数 > 100k
- **THEN** 工具 SHALL 返回 `range_too_large`，读取单元格数 SHALL 为 0

#### Scenario: table_query 行截断

- **WHEN** 请求区间行数 > 256
- **THEN** 返回行数 SHALL ≤ 256 且 `truncated` SHALL 为 true

#### Scenario: 非 xlsx 拒绝

- **WHEN** 对 Markdown 文档调用 `table_query`
- **THEN** 工具 SHALL 返回 `table_query_xlsx_only`，磁盘文件数变化 SHALL 为 0

## REMOVED Requirements

### Requirement: 当前文档结构与证据卡工具

- **Reason**: 本 change 将其扩为「当前文档与源文档结构与证据卡工具」（句柄模式 + 源模式）；原「workspace_search / table_query 本 change 不启用」为时序约束，随 14 工具启用废止（新约束见 ADDED「工作区搜索工具」「表格查询工具」）。

## ADDED Requirements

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
