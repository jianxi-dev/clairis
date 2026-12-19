## MODIFIED Requirements

### Requirement: 派生索引与用户状态分层

系统 SHALL 将可重建的**派生索引**与不可重建的**用户状态**（建议 / 证据卡 / 会话 / 数据源配置）分离存储；「清数据」入口 SHALL 区分作用域（派生索引 / 用户状态 / 数据源配置）；清理派生索引 SHALL NOT 删除用户状态。

#### Scenario: 清索引不删用户状态

- **WHEN** 用户触发「清派生索引」
- **THEN** 用户状态（建议 / 证据卡 / 会话 / 数据源配置）SHALL 保持不变

#### Scenario: 用户状态子目录与清数据作用域

- **WHEN** 写入建议 / 证据卡 / 会话后分别触发「清派生索引」与「清用户状态」
- **THEN** 清「清派生索引」后 `user-state/suggestions/`、`user-state/evidence/`、`user-state/sessions/` SHALL 保持不变且 `index/` 下无建议 / 证据 / 会话文件；清「用户状态」时三者 SHALL 一并清除

## ADDED Requirements

### Requirement: 用户状态文件布局

用户状态 SHALL 落 `user-state/` 下的固定子目录：`suggestions/<turnId>.json`（建议 + 状态机）、`suggestions/audit.jsonl`（append-only 审计）、`evidence/<evidenceId>.json`（证据卡）、`sessions/<sessionId>.json`（会话历史）。文件写入 SHALL 原子（临时文件 + rename）；标识（`turnId` / `evidenceId` / `sessionId`）SHALL 校验为 `[A-Za-z0-9._-]+`；SHALL NOT 写入 `index.sqlite` / `index/` / `state/state.json`。

#### Scenario: 原子写与非法 id 拒绝

- **WHEN** 以合法 id 与会话写入用户状态，再以含 `/` 或 `..` 的 id 调用
- **THEN** 合法写入 SHALL 产生对应 JSON 文件且无半成品临时文件；非法 id SHALL 返回结构化校验错误且磁盘文件数变化 = 0

#### Scenario: 审计 append-only

- **WHEN** 连续记录两条建议审计事件
- **THEN** `user-state/suggestions/audit.jsonl` SHALL 行数 = 2 且首行内容逐字不变（只追加）
