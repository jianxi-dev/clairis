# delta — browser-tab（browser-agent-actions-6b）

> 变更性质：ADDED `浏览器动作桥与分级执行` / `浏览器动作下载目的地与 inbox staging`。依据：定稿方案 §6.2 / §4.1 / §8.2 / §8.3，`docs/requirements/browser-agent-actions-6b/{requirements,input-package}.md`，`design.md` D1 / D2 / D5 / D8。

## ADDED Requirements

### Requirement: 浏览器动作桥与分级执行

浏览器页签 SHALL 提供 host↔guest 动作桥：注入脚本 `ACTION_JS` 暴露 `window.__biaoyueAction.run(op, requestId, payload)`，执行结果经 `window.__biaoyueBridge.post('action', {requestId, ok, ...})` 回传，Rust 侧按 `requestId` 关联 pending 表并有 5 秒超时（`ACTION_TIMEOUT_SECS = 5`）。命令 `browser_action_probe(tabId, selector)` SHALL 返回 `{found, targetText, targetUrl, fieldType, pageUrl}`（`targetText` ≤80 字符；`fieldType` ∈ `input|textarea|contenteditable|tag|none`）；`browser_action_exec(tabId, action, selector?, text?, direction?, amount?, query?)` SHALL 校验动作白名单并执行：`click` 调用目标元素 `el.click()`、`type` 聚焦目标写入文本并派发 `input` 与 `change` 事件、`scroll` 按 `direction ∈ up|down|top|bottom` 滚动（`amount` 钳制 ≤2000）、`find` 调用页内查找高亮；未知动作 / 非法 selector / 目标不存在 / 超时 SHALL 返回结构化错误且执行次数 = 0。动作桥 SHALL NOT 读取 cookie / 密码 / keyring，SHALL NOT 访问 `file://`，SHALL NOT 发起跨源网络请求。

#### Scenario: probe 返回目标摘要

- **WHEN** 对一个存在的链接元素调用 `browser_action_probe(tabId, "#buy")`
- **THEN** 结果 SHALL 含 `found` / `targetText` / `targetUrl` / `fieldType` / `pageUrl` 5 键，`targetUrl` 为链接 `href` 或当前页 URL，`targetText` 长度 ≤80 字符

#### Scenario: 确认后 click 执行一次

- **WHEN** 用户在确认卡确认一个 `click`（`selector = "#buy"`）动作
- **THEN** 动作桥 SHALL 对匹配元素调用 `el.click()` 1 次并返回 `ok:true`；目标页实际点击次数 = 1

#### Scenario: 确认后 type 写入并派发事件

- **WHEN** 用户在确认卡确认一个 `type`（`selector = "#email"`，文本 = `me@example.com`）动作
- **THEN** 动作桥 SHALL 聚焦目标、写入该文本 1 次并派发 `input` 与 `change` 事件各 1 次

#### Scenario: 目标不存在与超时零执行

- **WHEN** 传入不存在的 selector 或页面 5 秒内未回传动作结果
- **THEN** 命令 SHALL 返回结构化错误 1 条、执行次数 = 0，且不产生任何点击 / 输入副作用

### Requirement: 浏览器动作下载目的地与 inbox staging

浏览器 Agent 的 `download` 动作 SHALL 经用户确认并在确认卡选择目的地：`downloads`（默认，系统下载目录 `dirs::download_dir()`，回退临时目录）或 `inbox`（`<app_config_dir>/inbox/` 独立显式可写 staging）。目的地 SHALL NOT 位于任何已登记数据源 root 内（否则返回 `destination_forbidden` 且落盘文件数 = 0）。文件名 SHALL 从 URL 路径末段百分号解码并净化（剥除 `/`、`\`、`..` 与控制字符，空回落 `download`），重名 SHALL 自增（`name (1).ext`）不覆盖既有文件。`inbox/` SHALL NOT 自动成为或移入数据源；下载 SHALL NOT 修改 `sources.json` 或写 `index/`；命令 `browser_action_download(tabId?, url, destination)` 的 `destination` 仅接受 `downloads` / `inbox`，其它值 SHALL 返回校验错误 1 条且落盘文件数 = 0。

#### Scenario: 默认下载目录

- **WHEN** 用户在确认卡不修改目的地（默认 `downloads`）并确认 `download`
- **THEN** 文件 SHALL 落系统下载目录（回退临时目录），返回 `path` 位于该目录内，`sources.json` 字节变化数 = 0

#### Scenario: inbox staging 路径且不写 source root

- **WHEN** 用户在确认卡选择 `inbox` 并确认 `download`
- **THEN** 返回 `path` 前缀 SHALL 严格等于 `<app_config_dir>/inbox/`，且不在任何已登记 source root 内；`index/` 新增文件数 = 0

#### Scenario: 非法目的地与文件名净化

- **WHEN** 调用下载命令传入 `destination = "source-root"`，或 URL 路径末段为 `..%2F..%2Fevil.xlsx`
- **THEN** 非法目的地 SHALL 返回校验错误 1 条且落盘文件数 = 0；文件名 SHALL 被净化为不含 `/` 与 `..` 的名称；重名文件 SHALL 自增为 `name (1).ext` 而不覆盖
