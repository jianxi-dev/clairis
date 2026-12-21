# delta — browser-tab（browser-agent-evidence-6a）

> 变更性质：ADDED `浏览器只读提取桥（browser_extract）` / `浏览器选区捕获与页面证据卡入口`。依据：定稿方案 §6.2 / §4.1 / §4.2 / §7.1 / §9-3，`docs/requirements/browser-agent-evidence-6a/{requirements,input-package}.md`，`design.md` D1 / D2 / D5 / D7 / D9。

## ADDED Requirements

### Requirement: 浏览器只读提取桥（browser_extract）

浏览器页签 SHALL 提供 host↔guest 请求-响应提取桥：宿主经 `webview.eval` 下发带 `requestId` 的提取脚本，guest 经 `window.__biaoyueBridge.post('extract', {requestId, ok, ...})` 回传，Rust 侧按 `requestId` 关联 pending 表并做超时；命令 `browser_extract(tabId, mode)` SHALL 支持 `selection` 与 `page` 两模式并校验 `tabId` / `mode`：`selection` SHALL 返回 `{text, rect:{x,y,w,h}, title, url}`；`page` SHALL 返回 Readability 风格正文块 `{blocks:[{id, kind, text, headingPath?}], quality:0..1, gaps:[...]}`（跳过 `script` / `style` / `noscript` / `nav` / `footer` 与隐藏节点；块 id 为 `b-<n>`，从 1 起），`gaps` SHALL 显式诊断 iframe / Shadow DOM / CSP 限制。提取负载 SHALL ≤ `BRIDGE_PAYLOAD_MAX`（64KB = 65536 字节），超限 SHALL 按 UTF-8 边界截断并在 `gaps` 记 `truncated`；未知 `mode` 或未知 / 未授权 `tabId` SHALL 返回结构化校验错误且读取页面数 = 0。首版 SHALL NOT 提供 `source` 源码模式、无障碍树与截图 OCR；提取 SHALL NOT 读取 cookie / keyring、SHALL NOT 写入源目录或索引。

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

### Requirement: 浏览器选区捕获与页面证据卡入口

浏览器页签存在非空选区时 SHALL 显示存为证据卡入口 `[data-browser-evidence-save]`（复用既有 sink 弹层豁免保持可交互）；点击 SHALL 把选区存为页面证据卡：`sourceRef.kind = "web"`、`docKey = "web:<url 去 fragment>"`、`sourceId` = 当前数据源 id（无当前数据源时 `"web"`）、`locator.unitId` = 选区锚点 `sel` 或正文块 id `b-<n>`、`quote` ≤200 字符、`revision = "sha256:<提取文本哈希>"`、`capturedAt` 为 ISO 时间；卡片额外可选字段 `url` 与 `extraction`（`selection` | `page`）SHALL 被保留。选区清空、切换页签或关闭页签后入口与浮层 SHALL 无残留。卡片 SHALL 落 `user-state/evidence/<evidenceId>.json`，SHALL NOT 写 `index/` 或 `sources.json`；系统 SHALL 支持生成 Markdown 引用块（含 `> ` 引用行与 URL 1 条）与证据卡列表关键词过滤。

#### Scenario: 选区出现保存入口并可保存

- **WHEN** 在浏览器页签选中文本
- **THEN** `[data-browser-evidence-save]` 可见数 SHALL 为 1；点击后 `user-state/evidence/<evidenceId>.json` SHALL 存在且含 `url` / `title` / `capturedAt` / `text` / `revision` / `extraction` 6 字段，`extraction` SHALL 为 `"selection"`

#### Scenario: 取消选区后无残留

- **WHEN** 用户清空选区、切换页签或关闭页签
- **THEN** `[data-browser-evidence-save]` 数 SHALL 为 0，浮层节点残留数 = 0

#### Scenario: 源联动与索引隔离

- **WHEN** 在已选当前数据源时保存页面证据卡
- **THEN** `sourceRef.sourceId` SHALL 等于当前源 id（无源时严格等于 `"web"`）；`index/` 下新增文件数 SHALL 为 0，`sources.json` 字节变化数 = 0

#### Scenario: Markdown 引用块与过滤

- **WHEN** 对已存页面证据卡生成引用块并在证据卡列表输入关键词
- **THEN** 引用块 SHALL 含 `> ` 引用行与 URL 各 1 条；过滤后命中卡片数 SHALL ≥1
