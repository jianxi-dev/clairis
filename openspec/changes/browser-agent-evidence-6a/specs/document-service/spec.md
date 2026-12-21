# delta — document-service（browser-agent-evidence-6a）

> 变更性质：MODIFIED `SourceRef 统一结构契约` / `用户状态文件布局`；ADDED `页面证据卡扩展字段`。依据：定稿方案 §4.2 / §5.3 / §6.2，`docs/requirements/browser-agent-evidence-6a/{requirements,input-package}.md`，`design.md` D5 / D6。

## MODIFIED Requirements

### Requirement: SourceRef 统一结构契约

系统 SHALL 定义统一的 `SourceRef` 结构，字段 SHALL 为 `sourceId` / `docKey` / `kind` / `title` / `locator`（含 `sheet` / `range` / `headingPath` / `slide` / `shapeId` / `unitId`）/ `quote` / `revision` / `capturedAt`；源文档的 `docKey` SHALL 为 `"<source_id>:<normalized_rel_path>"`（持久身份），临时句柄文档的 `docKey` SHALL 为 `doc:<canonicalPath>` 占位且 SHALL NOT 入索引；网页来源的 `kind` SHALL 为 `"web"`、`docKey` SHALL 为 `"web:<url 去 fragment>"`、`sourceId` SHALL 为当前数据源 id（无当前数据源时 `"web"`）、`locator.unitId` SHALL 为选区锚点 `sel` 或正文块 id `b-<n>`、`quote` SHALL 为选区 / 块节选（≤200 字符）、`revision` SHALL 为 `"sha256:<提取文本哈希>"`、`capturedAt` SHALL 为 ISO 时间；`revision` SHALL 单独记录用于 stale 检测；Rust 序列化 SHALL 用 camelCase，字段名 SHALL 与前端 TS 接口逐一对齐；网页来源 SHALL NOT 新增 `SourceRef` 字段。

#### Scenario: 字段名前后端一致

- **WHEN** 对 `SourceRef` 的 Rust 结构做序列化
- **THEN** 输出字段名 SHALL 与前端 TS 接口字段名逐一相同（camelCase），字段数 = 8

#### Scenario: 源文档 docKey 口径

- **WHEN** 构造一份已注册源文档的 `SourceRef`
- **THEN** `docKey` SHALL 等于 `"<source_id>:<normalized_rel_path>"`，`sourceId` SHALL 为真实源 id

#### Scenario: 临时句柄 docKey 口径

- **WHEN** 构造一份临时句柄文档的 `SourceRef`
- **THEN** `docKey` SHALL 为 `doc:<canonicalPath>`，`sourceId` SHALL 为 `local-doc` 占位，该引用 SHALL NOT 出现在索引中

#### Scenario: 网页来源 docKey 口径

- **WHEN** 构造一份网页选区的 `SourceRef`（URL 为 `https://example.com/a#frag`）
- **THEN** `kind` 严格等于 `"web"`，`docKey` SHALL 为 `"web:https://example.com/a"`（fragment 被去除），`sourceId` SHALL 为当前数据源 id 或 `"web"`，`locator.unitId` SHALL 为 `sel` 或 `b-<n>`，`revision` SHALL 形如 `sha256:<64位hex>`

### Requirement: 用户状态文件布局

用户状态 SHALL 落 `user-state/` 下的固定子目录：`suggestions/<turnId>.json`（建议 + 状态机）、`suggestions/audit.jsonl`（append-only 审计）、`evidence/<evidenceId>.json`（证据卡）、`sessions/<sessionId>.json`（会话历史）、`browser-tasks/<id>.json`（浏览器任务记录）。文件写入 SHALL 原子（临时文件 + rename）；标识（`turnId` / `evidenceId` / `sessionId` / 任务 `id`）SHALL 校验为 `[A-Za-z0-9._-]+`；SHALL NOT 写入 `index.sqlite` / `index/` / `state/state.json`。

#### Scenario: 原子写与非法 id 拒绝

- **WHEN** 以合法 id 与会话写入用户状态，再以含 `/` 或 `..` 的 id 调用
- **THEN** 合法写入 SHALL 产生对应 JSON 文件且无半成品临时文件；非法 id SHALL 返回结构化校验错误且磁盘文件数变化 = 0

#### Scenario: 审计 append-only

- **WHEN** 连续记录两条建议审计事件
- **THEN** `user-state/suggestions/audit.jsonl` SHALL 行数 = 2 且首行内容逐字不变（只追加）

#### Scenario: 浏览器任务落用户状态且不进索引

- **WHEN** 写入一个浏览器任务 `user-state/browser-tasks/<id>.json` 后检查索引与 id 校验
- **THEN** 任务文件 SHALL 存在于 `user-state/browser-tasks/<id>.json`，`index/` 下新增文件数 SHALL 为 0；非法任务 id（含 `/` 或 `..`）SHALL 返回校验错误且磁盘文件数变化 = 0

## ADDED Requirements

### Requirement: 页面证据卡扩展字段

`EvidenceCard` SHALL 支持可选扩展字段 `url`（http(s) URL）与 `extraction`（`selection` | `page`）；`evidence_save`（`normalize_card`）SHALL 校验并保留这两个字段：合法值原样落盘，`extraction` 取非法值或 `url` 非 http(s) 时 SHALL 拒绝写入且既有卡片文件不变；未提供时 SHALL 不补齐（保持既有证据卡形状）。页面证据卡 SHALL 落 `user-state/evidence/<evidenceId>.json`，SHALL NOT 写入 `index.sqlite` / `index/`。

#### Scenario: 可选字段落盘并保留

- **WHEN** 保存含 `url = "https://example.com/page"` 与 `extraction = "selection"` 的页面证据卡
- **THEN** `user-state/evidence/<evidenceId>.json` SHALL 存在且上述 2 字段逐字保留，同时含既有必填字段 `sourceRef` / `text` / `revision`

#### Scenario: 非法 extraction 拒绝且文件不变

- **WHEN** 以 `extraction = "screenshot"` 调用 `evidence_save`
- **THEN** 系统 SHALL 返回结构化校验错误，目标 `evidenceId` 的既有文件字节变化数 = 0，新增文件数 = 0

#### Scenario: 不写索引

- **WHEN** 保存页面证据卡后检查 `index/`
- **THEN** `index/` 下新增文件数 SHALL 为 0，`sources.json` 字节变化数 = 0
