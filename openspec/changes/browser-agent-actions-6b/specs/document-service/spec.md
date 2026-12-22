# delta — document-service（browser-agent-actions-6b）

> 变更性质：MODIFIED `用户状态文件布局`（补 `browser-actions/` 子目录）；ADDED `浏览器动作审计与 inbox staging`。依据：定稿方案 §4.2 / §6.2 / §8.3，`docs/requirements/browser-agent-actions-6b/{requirements,input-package}.md`，`design.md` D3 / D5 / D9。

## MODIFIED Requirements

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

## ADDED Requirements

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
