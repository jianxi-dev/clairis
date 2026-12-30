## MODIFIED Requirements

### Requirement: 浏览器只读提取桥（browser_extract）

浏览器页签 SHALL 提供 host↔guest 请求-响应提取桥：宿主经 `webview.eval` 下发带 `requestId` 的提取脚本，guest 经 `window.__biaoyueBridge.post('extract', {requestId, ok, ...})` 回传，Rust 侧按 `requestId` 关联 pending 表并做超时；命令 `browser_extract(tabId, mode, offset?, limit?)` SHALL 支持 `selection` 与 `page` 两模式并校验 `tabId` / `mode`：`selection` SHALL 返回 `{text, rect:{x,y,w,h}, title, url}`；`page` SHALL 返回 Readability 风格正文块 `{blocks:[{id, kind, text, headingPath?}], quality:0..1, gaps:[...], totalBlocks, offset, returned}`（跳过 `script` / `style` / `noscript` / `nav` / `footer` 与隐藏节点；块 id 为全页全局序号 `b-<n>`，从 1 起；`offset` 为 0 基起始块下标、缺省 0 且 SHALL 钳制到 `[0, totalBlocks]`；`limit` 缺省 12 且 SHALL 钳制到 1..=12；`blocks` SHALL 为全量块 `[offset, offset+limit)` 窗口，`totalBlocks` 为窗口前全量块数，`returned` 为窗口内块数；窗口外块 SHALL NOT 进入 guest 回传负载；`selection` 模式 SHALL 忽略 `offset` / `limit`），`gaps` SHALL 显式诊断 iframe / Shadow DOM / CSP 限制，且当请求 `offset` 大于 0 且 `offset ≥ totalBlocks` 时 SHALL 追加 `offset:` 缺口说明。提取负载 SHALL ≤ `BRIDGE_PAYLOAD_MAX`（64KB = 65536 字节）——约束对象为窗口化后的回传负载；超限 SHALL 按 UTF-8 边界截断并在 `gaps` 记 `truncated`；未知 `mode` 或未知 / 未授权 `tabId` SHALL 返回结构化校验错误且读取页面数 = 0。首版 SHALL NOT 提供 `source` 源码模式、无障碍树与截图 OCR；提取 SHALL NOT 读取 cookie / keyring、SHALL NOT 写入源目录或索引。

#### Scenario: selection 返回选区与几何

- **WHEN** 在浏览器页签选中一段文本并调用 `browser_extract(tabId, "selection")`
- **THEN** 结果 SHALL 含 `text` / `rect` / `title` / `url` 4 项，`rect` SHALL 含 `x` / `y` / `w` / `h` 4 键；选区为空时 SHALL 返回 `ok:false` 结构化错误

#### Scenario: page 返回正文块与缺口

- **WHEN** 对含正文段落、导航栏与 `script` 的页面调用 `browser_extract(tabId, "page")`
- **THEN** 结果 SHALL 含 `blocks` / `quality` / `gaps`，`blocks` 数组长度 ≥1 且块 id 形如 `b-<n>`，`quality` ∈ [0, 1]；页面含 iframe 时 `gaps` 数组长度 ≥1 且含 iframe 诊断

#### Scenario: 未知模式与页签被拒

- **WHEN** 调用 `browser_extract(tabId, "source")` 或传入未知 / 未授权 `tabId`
- **THEN** 系统 SHALL 返回校验错误 1 条，读取页面数 = 0，且不发起任何 guest 提取脚本

#### Scenario: 负载超限截断

- **WHEN** 提取结果序列化字节数超过 65536
- **THEN** 返回负载字节数 SHALL ≤ 65536，`gaps` SHALL 含 `truncated` 且截断标识数 ≥1，前缀文本按 UTF-8 边界保留

#### Scenario: page 按窗口切块

- **WHEN** 对含 20 个正文块的页面调用 `browser_extract(tabId, "page", 10, 5)`
- **THEN** `blocks` SHALL 长度 = 5、id 依序为 `b-11`…`b-15`，`totalBlocks` = 20、`offset` = 10、`returned` = 5，且 guest 回传负载只含该窗口块（序列化 ≤ 65536 字节）

#### Scenario: 窗口越界与 selection 忽略窗口参数

- **WHEN** 调用 `browser_extract(tabId, "page", 20, 5)`（页面共 20 块）与 `browser_extract(tabId, "selection", 5, 5)`
- **THEN** 前者 `blocks` 为空、`totalBlocks` = 20、`offset` = 20、`returned` = 0 且 `gaps` 含 `offset` 说明；后者 SHALL 返回选区形状且不含 `totalBlocks` / `offset` / `returned` 字段
