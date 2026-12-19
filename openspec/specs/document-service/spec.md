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

系统 SHALL 将可重建的**派生索引**与不可重建的**用户状态**（建议 / 证据卡 / 会话 / 数据源配置）分离存储；「清数据」入口 SHALL 区分作用域（派生索引 / 用户状态 / 数据源配置）；清理派生索引 SHALL NOT 删除用户状态。

#### Scenario: 清索引不删用户状态

- **WHEN** 用户触发「清派生索引」
- **THEN** 用户状态（建议 / 证据卡 / 会话 / 数据源配置）SHALL 保持不变

#### Scenario: 用户状态子目录与清数据作用域

- **WHEN** 写入建议 / 证据卡 / 会话后分别触发「清派生索引」与「清用户状态」
- **THEN** 清「清派生索引」后 `user-state/suggestions/`、`user-state/evidence/`、`user-state/sessions/` SHALL 保持不变且 `index/` 下无建议 / 证据 / 会话文件；清「用户状态」时三者 SHALL 一并清除

### Requirement: SourceRef 统一结构契约

系统 SHALL 定义统一的 `SourceRef` 结构，字段 SHALL 为 `sourceId` / `docKey` / `kind` / `title` / `locator`（含 `sheet` / `range` / `headingPath` / `slide` / `shapeId` / `unitId`）/ `quote` / `revision` / `capturedAt`；`docKey` SHALL 为持久身份（source + 归一化相对路径），`revision` SHALL 单独记录用于 stale 检测；Rust 序列化 SHALL 用 camelCase，字段名 SHALL 与前端 TS 接口逐一对齐。

#### Scenario: 字段名前后端一致

- **WHEN** 对 `SourceRef` 的 Rust 结构做序列化
- **THEN** 输出字段名 SHALL 与前端 TS 接口字段名逐一相同（camelCase）

### Requirement: 用户状态文件布局

用户状态 SHALL 落 `user-state/` 下的固定子目录：`suggestions/<turnId>.json`（建议 + 状态机）、`suggestions/audit.jsonl`（append-only 审计）、`evidence/<evidenceId>.json`（证据卡）、`sessions/<sessionId>.json`（会话历史）。文件写入 SHALL 原子（临时文件 + rename）；标识（`turnId` / `evidenceId` / `sessionId`）SHALL 校验为 `[A-Za-z0-9._-]+`；SHALL NOT 写入 `index.sqlite` / `index/` / `state/state.json`。

#### Scenario: 原子写与非法 id 拒绝

- **WHEN** 以合法 id 与会话写入用户状态，再以含 `/` 或 `..` 的 id 调用
- **THEN** 合法写入 SHALL 产生对应 JSON 文件且无半成品临时文件；非法 id SHALL 返回结构化校验错误且磁盘文件数变化 = 0

#### Scenario: 审计 append-only

- **WHEN** 连续记录两条建议审计事件
- **THEN** `user-state/suggestions/audit.jsonl` SHALL 行数 = 2 且首行内容逐字不变（只追加）

