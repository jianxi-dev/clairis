# document-service Specification

## Purpose
TBD - created by archiving change viewer-document-foundations. Update Purpose after archive.
## Requirements
### Requirement: 临时文档句柄与只读边界

系统 SHALL 在用户经界面打开任意文件时，由宿主签发**临时文档句柄**（canonical 路径 + 文件身份 + 内容 sha256 revision）；句柄 SHALL 只读、只对当前这一份文档生效。后续文档智能功能 SHALL 只接受该句柄或 `source_id` + `docKey` 等内部引用，SHALL NOT 接受模型生成的绝对路径。

#### Scenario: 句柄只对当前文档

- **WHEN** 用户经界面打开一份文件获得临时句柄，随后智能功能请求读取另一路径
- **THEN** 系统 SHALL 拒绝（非该句柄所属文档）并返回结构化错误

#### Scenario: 新代码不复用任意路径命令

- **WHEN** 审计本 change 新增或修改的代码
- **THEN** 新智能代码 SHALL NOT 调用 `open_file_direct` / `save_file` / `read_file_base64` 这类接受任意绝对路径的命令

### Requirement: 文档读取路径安全

文档服务 SHALL 对路径做 realpath 归一，SHALL 拒绝符号链接逃逸与父目录穿越（越界）；SHALL 在打开后按文件身份（设备号 / inode + mtime + size）复核以避免 TOCTOU；越权读 / 写 SHALL 被拒并返回可读错误。

#### Scenario: 符号链接逃逸被拒

- **WHEN** 请求路径经 realpath 后落到允许根之外，或经符号链接指向外部
- **THEN** 系统 SHALL 拒绝读取并返回可读错误

### Requirement: 派生索引与用户状态分层

系统 SHALL 将可重建的**派生索引**（`index/`，含 `index.sqlite` 及其 WAL/SHM）与不可重建的**用户状态**（建议 / 证据卡 / 会话 / 数据源配置）分离存储；「清数据」入口 SHALL 区分作用域（派生索引 / 用户状态 / 数据源配置）；清理派生索引 SHALL NOT 删除用户状态与 `user/sources.json`。

#### Scenario: 清索引不删用户状态

- **WHEN** 用户触发「清派生索引」
- **THEN** 用户状态（建议 / 证据卡 / 会话 / 数据源配置）与 `user/sources.json` SHALL 保持不变，`index/` SHALL 被删

#### Scenario: 用户状态子目录与清数据作用域

- **WHEN** 写入建议 / 证据卡 / 会话后分别触发「清派生索引」与「清用户状态」
- **THEN** 清「清派生索引」后 `user-state/suggestions/`、`user-state/evidence/`、`user-state/sessions/` SHALL 保持不变且 `index/` 下无建议 / 证据 / 会话文件；清「用户状态」时三者 SHALL 一并清除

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

用户状态 SHALL 落 `user-state/` 下的固定子目录：`suggestions/<turnId>.json`（建议 + 状态机）、`suggestions/audit.jsonl`（append-only 审计）、`evidence/<evidenceId>.json`（证据卡）、`sessions/<sessionId>.json`（会话历史）、`browser-tasks/<id>.json`（浏览器任务记录）、`browser-actions/<id>.json`（浏览器待确认动作记录）与 `browser-actions/audit.jsonl`（append-only 浏览器动作审计）。文件写入 SHALL 原子（临时文件 + rename）；标识（`turnId` / `evidenceId` / `sessionId` / 任务 `id` / 待确认动作 `id`）SHALL 校验为 `[A-Za-z0-9._-]+`；SHALL NOT 写入 `index.sqlite` / `index/` / `state/state.json`。

#### Scenario: 原子写与非法 id 拒绝

- **WHEN** 以合法 id 与会话写入用户状态，再以含 `/` 或 `..` 的 id 调用
- **THEN** 合法写入 SHALL 产生对应 JSON 文件且无半成品临时文件；非法 id SHALL 返回结构化校验错误且磁盘文件数变化 = 0

#### Scenario: 审计 append-only

- **WHEN** 连续记录两条建议审计事件
- **THEN** `user-state/suggestions/audit.jsonl` SHALL 行数 = 2 且首行内容逐字不变（只追加）

#### Scenario: 浏览器任务落用户状态且不进索引

- **WHEN** 写入一个浏览器任务 `user-state/browser-tasks/<id>.json` 后检查索引与 id 校验
- **THEN** 任务文件 SHALL 存在于 `user-state/browser-tasks/<id>.json`，`index/` 下新增文件数 SHALL 为 0；非法任务 id（含 `/` 或 `..`）SHALL 返回校验错误且磁盘文件数变化 = 0

#### Scenario: 待确认动作与动作审计落用户状态

- **WHEN** 写入一个待确认动作 `user-state/browser-actions/<id>.json` 并追加两条动作审计
- **THEN** 待确认动作文件 SHALL 存在于 `user-state/browser-actions/<id>.json`、`browser-actions/audit.jsonl` 行数 = 2 且首行字节不变；`index/` 下新增文件数 = 0；含 `/` 的动作 id SHALL 返回校验错误且磁盘文件数变化 = 0

### Requirement: 数据源模型与 sources.json 存储

系统 SHALL 在 `user/sources.json` 维护数据源配置，schema SHALL 为 `{schemaVersion: 1, sources: [{id, name, roots, excludeGlobs, default?, archivedAt?, createdAt}]}`（camelCase）。`id` SHALL 匹配 `[a-z0-9][a-z0-9-]{0,63}` 且唯一；`name` SHALL 为 1..=100 字符；`roots` SHALL 至少 1 条且每条经 `fs::canonicalize` 后存在并为目录；`excludeGlobs` SHALL 为非空字符串数组；至多一个 `default: true`。首个 active source SHALL 自动成为 default；设置 default SHALL 清除其他源的 default。每次变更前 SHALL 写前快照 `snapshots/sources-<timestamp>.json`（保留最近 10 份，前缀与 `settings-` / `migration-` 分离）并原子写（临时文件 + rename）。损坏文件（JSON 解析失败 / schema 不符）SHALL 返回结构化错误且 SHALL NOT 覆盖。

#### Scenario: 合法写入与快照

- **WHEN** 用户添加一个根目录合法的数据源
- **THEN** `user/sources.json` SHALL 原子更新，`snapshots/` 下 SHALL 出现一份 `sources-` 前缀快照，保留份数 SHALL ≤ 10

#### Scenario: 非法 id 被拒

- **WHEN** 添加 id 含大写或长度 > 63 的源
- **THEN** 系统 SHALL 返回结构化校验错误，磁盘文件数变化 SHALL 为 0

#### Scenario: 损坏文件不覆盖

- **WHEN** `user/sources.json` 内容损坏时触发读取
- **THEN** 系统 SHALL 返回 `source_config_corrupt` 结构化错误，SHALL NOT 用默认值覆盖该文件

### Requirement: 源命令与路径安全

系统 SHALL 提供 `source_list` / `source_add(path, name?)` / `source_update(id, ...)` / `source_archive(id)` / `source_remove(id)` / `source_list_dir(sourceId, relPath?)` / `document_open_view(sourceId, relPath)`。`source_add` 的 `path` SHALL 只来自 UI 系统目录对话框，SHALL NOT 暴露给 Agent。`source_update` SHALL NOT 修改 `roots` 且 SHALL 重新校验。`source_archive` SHALL 置 `archivedAt`、停止索引并删除该源索引行，SHALL NOT 触碰源文件，且 SHALL 幂等。`source_remove` SHALL 删除配置与索引行，SHALL NOT 触碰源文件，且 SHALL 经 UI 确认。`source_list_dir` SHALL 拒绝遍历与 symlink 逃逸。`document_open_view` SHALL 在源 root 内 realpath 并经 `issue_handle(path, Some(root))` 签发 TOCTOU 安全句柄，返回 handle / path / format；新 UI 打开流程 SHALL 改用此命令。源命令 SHALL NOT 修改或删除源文件；仅 `source_list` SHALL 暴露给 Agent。

#### Scenario: 归档不动文件

- **WHEN** 用户归档一个数据源
- **THEN** `archivedAt` SHALL 非空，索引停止且该源索引行 SHALL 被删，源目录文件数变化 SHALL 为 0

#### Scenario: 目录列举拒越界

- **WHEN** `source_list_dir` 收到 `../` 或指向源 root 外的 symlink
- **THEN** 系统 SHALL 拒绝并返回结构化错误，读取文件数 SHALL 为 0

#### Scenario: 源文档打开走受控通路

- **WHEN** 用户从资料树打开一份源文档
- **THEN** 系统 SHALL 经 `document_open_view` 签发句柄，SHALL NOT 调用 `open_file_direct`

### Requirement: 同源唯一性与 fail-closed 解析链

同一 canonical root SHALL NOT 属于两个 active source。注册 / 更新时若 roots 与任何未归档 source 重叠（相等或嵌套父子），系统 SHALL 拒绝并返回 `source_overlap`（点名冲突 source id）；归档 source SHALL NOT 阻塞。文档归属 SHALL 为 active source roots 的最长前缀匹配。解析链顺序 SHALL 为：显式 `source_id` / `source_ids` → 当前文档句柄所属 source（最长前缀，仅当前文档动作）→ 会话所选 source → 配置默认 source → 唯一可用 active source → `source_required`。未知显式 id SHALL 返回 `source_missing`；归档 source SHALL 返回 `source_archived`；系统 SHALL NOT 扫描 home，SHALL NOT 回退到不存在的 `default`。全源 SHALL 仅在 UI 显式选「全部数据源」或调用方显式传 `sourceIds`（≤8、去重、>8 校验错误）时生效；跨源结果 SHALL 带 sourceId + sourceName 并按源分组 / 标注。

#### Scenario: 重叠被拒

- **WHEN** 注册新源时其 root 与某未归档源 root 相等或嵌套
- **THEN** 系统 SHALL 返回 `source_overlap` 并含冲突 source id，磁盘配置变化数 SHALL 为 0

#### Scenario: 无源且无默认时报错

- **WHEN** 存在多个 active source 且无默认、无会话选择、无显式 id
- **THEN** 系统 SHALL 返回 `source_required`，SHALL NOT 扫描 home

#### Scenario: 归档源显式报错

- **WHEN** 显式请求一个已归档 source
- **THEN** 系统 SHALL 返回 `source_archived`，SHALL NOT 静默换源

#### Scenario: 全源显式且上限

- **WHEN** 显式传 9 个 `sourceIds`
- **THEN** 系统 SHALL 返回校验错误；传 8 个不重复 id SHALL 生效且结果按源分组

### Requirement: SQLite 单写者索引与 CJK FTS5

系统 SHALL 使用 `rusqlite`（bundled，含 FTS5）在 `index/index.sqlite` 维护派生索引。DB SHALL 设 `PRAGMA journal_mode=WAL`、`busy_timeout=5000`、`user_version=1`；版本不符或损坏 SHALL 建临时新库并原子替换（删旧 WAL/SHM）。单个 Rust worker 线程 SHALL 独占写连接并经通道队列服务命令。schema v1 SHALL 含 `sources_state` / `documents` / `units` / `chunks` 与 FTS5 预分词表；`docKey` SHALL 为 `"<source_id>:<normalized_rel_path>"`；`unit_id` SHALL 由 docKey + revision + anchor + order 确定性派生（hash 前缀，非裸自增）。`clear_data(derivedIndex)` SHALL 删 `index/`，SHALL NOT 删 `user-state/` 或 `sources.json`。

#### Scenario: 单写者与并发

- **WHEN** 多个命令并发到达索引 worker
- **THEN** 写事务 SHALL 串行执行，`busy_timeout` 内未获锁 SHALL 重试而非损坏

#### Scenario: 损坏重建

- **WHEN** `index.sqlite` 损坏或 `user_version` 不符
- **THEN** 系统 SHALL 建临时新库并原子替换，旧 WAL/SHM SHALL 被清理

#### Scenario: 清索引作用域

- **WHEN** 用户触发「清派生索引」
- **THEN** `index/` SHALL 被删，`user-state/` 与 `user/sources.json` SHALL 保持不变

### Requirement: 索引同步与提取

同步 SHALL 扫描 active source roots，跳过 hidden / heavy 目录与 excludeGlobs，SHALL NOT 允许 symlink 逃逸；变更检测 SHALL 按 `(realpath, mtime, size)`，变更时计算 sha256 revision；跳过 / 错误 SHALL 记录 `unsupported` / `too_large` / `corrupt` / `unreadable`。提取 SHALL 覆盖文本类（md/markdown/html/txt/code）全文、DOCX 结构单元、XLSX 有界模型（继承 §16.2 界约束与取消语义）、DRAWIO 页；不支持格式 SHALL 记为 failed / skipped。文本单文件读上限 SHALL 为 2 MiB。目录变更 SHALL debounce 合批。系统 SHALL 提供 `index_status(sourceId?)`（含状态、计数、lastSyncedAt、≤20 条错误摘要）与 `index_rebuild(sourceId?)` / `index_rescan(sourceId?)`。

#### Scenario: 变更检测与 revision

- **WHEN** 某源文件 mtime 与 size 不变
- **THEN** 同步 SHALL跳过内容重算；mtime 或 size 变化 SHALL 重算 sha256 revision

#### Scenario: 跳过原因可见

- **WHEN** 源内含不支持或超大文件
- **THEN** `index_status` 的失败计数与错误摘要 SHALL 含对应原因

#### Scenario: 文本读取上限

- **WHEN** 单个文本文件 > 2 MiB
- **THEN** 系统 SHALL 按上限读取或记 `too_large`，SHALL NOT 整读入内存

### Requirement: 索引状态与健康

`index_status(sourceId?)` SHALL 返回每个源的状态（`unindexed` / `indexing` / `ready` / `partial_failed` / `archived`）、已索引数、失败数、待处理数、lastSyncedAt 与 ≤20 条错误摘要。状态 SHALL 由同步 / 重建过程更新；`archived` 源 SHALL 显示为已归档且不再计数。

#### Scenario: 状态计数一致

- **WHEN** 同步完成
- **THEN** `indexed_count + failed_count + pending_count` SHALL 与扫描文件总数一致（去重后）

#### Scenario: 错误摘要上限

- **WHEN** 失败文件 > 20
- **THEN** 错误摘要条数 SHALL ≤ 20，失败计数 SHALL 为真实总数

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

### Requirement: 浏览器动作审计与 inbox staging

浏览器动作审计 SHALL 落 `user-state/browser-actions/audit.jsonl`（append-only JSONL），每条动作决策一行 `{ts, action, tabId, tier, decision, status, selector?, url?, confirmationId?}`，`decision` SHALL 取 `executed` / `confirmation_required` / `confirmed` / `rejected` / `denied` 五值之一；写入失败 SHALL NOT 中止动作但 SHALL 记开发日志。下载 staging 目录 `inbox/` SHALL 位于 `<app_config_dir>/inbox/`（独立显式可写，SHALL NOT 自动成为或移入数据源，SHALL NOT 位于任何 source root 内）；清派生索引（`derivedIndex`）SHALL NOT 删除 `user-state/` 与既有用户文件（作用域保持：`derivedIndex` 只删 `index/`，`userState` 删 `user-state/`）。

#### Scenario: 每条决策追加一行且首行不变

- **WHEN** 依次记录 `executed` / `confirmation_required` / `confirmed` / `rejected` / `denied` 5 条动作决策
- **THEN** `user-state/browser-actions/audit.jsonl` SHALL 行数 = 5，每行含 `ts` / `action` / `tier` / `decision` / `status` 5 键，首行字节 SHALL 与写入后二次检查逐字相同

#### Scenario: inbox 位于配置目录且不等于 source root

- **WHEN** 解析 `download` 目的地 `inbox`
- **THEN** 返回目录前缀 SHALL 严格等于 `<app_config_dir>/inbox/`，且与该路径前缀匹配的已登记 source root 数 = 0

#### Scenario: 清派生索引不影响动作状态

- **WHEN** 存在 `user-state/browser-actions/` 记录后执行清派生索引（`derivedIndex`）
- **THEN** `user-state/browser-actions/` 文件数 SHALL 不变、`index/` 下文件数 = 0

