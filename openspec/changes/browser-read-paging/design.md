# Design — browser-read-paging

## 背景与根因

`browser_read(mode=page)` 的三段链路各自有上限，叠加后长页只能读到头部：

| 层 | 上限 | 位置 | 现状 |
|---|---|---|---|
| guest 提取 | `PAYLOAD_LIMIT = 60000` 字符 | `src-tauri/src/commands/browser_cmd.rs` `EXTRACT_JS` | 全页块序列化超限后 `capPayload` 从尾部丢块，747 块页只剩 ~113 块 |
| host 回复 | `BROWSER_READ_MAX_BLOCKS = 12` | `src-tauri/src/ai_agent.rs` | 只取前 12 块，`gaps` 记「已丢弃 N 块」 |
| 工具结果 | `BROWSER_READ_MAX_REPLY_BYTES = 7500` | `src-tauri/src/ai_agent.rs` | 12 个含 sourceRef 的证据单元超限，`fit_browser_read_result` 丢尾单元 → 实际 ~6–7 块 |

`browser_read` schema 只有 `{tabId?, mode}`；`browser_extract(tabId, mode)` 无窗口参数；6b 的 `browser_action(find)` 只高亮不回传文本、`scroll` 不改变 page 全文提取范围。

**结论**：只在 Rust 层分页无法到达 guest 已截掉的块（`offset ≥ 113` 会落到 guest 截断之后），必须 guest 侧先按窗口切块再回传；Rust 层的 12 块 / 7500 字节预算保持不变，靠 `nextOffset` 游标让模型逐窗读取全文。

## 决策

### D1 — 工具参数：`offset` / `limit`（page 模式）

- `browser_read` 新增 `offset`（integer ≥ 0，默认 0；0 基起始块下标）与 `limit`（integer，默认 12，钳制 1..=12）。
- `selection` 模式忽略 `offset` / `limit`（不报错，避免模型惯性传参导致失败）；`path` / `url` 仍校验拒绝；非法类型（非整数 / 负数 / 字符串）返回 `validation` 结构化错误且读取页面数 = 0。
- 为什么选 `offset`/`limit` 而不是 `startBlock`/`endBlock`：与响应 `nextOffset` 游标同构，模型按 `offset = nextOffset` 直接续读；块 id 仍为全局 `b-<n>`，与页面内段落一一对应。
- 为什么 `limit` 上限 12：沿用 `BROWSER_READ_MAX_BLOCKS`，防单次窗口把 7500 字节预算一次性挤爆。

### D2 — guest 侧按窗切块

- `browser_extract(tabId, mode, offset?, limit?)` 新增可选参数：`page` 模式透传 `offset`（默认 0）与 `limit`（默认 12，clamp 1..=12）；`selection` 模式忽略。
- `EXTRACT_JS.extractPage(requestId, opts)`：照旧走完 `article`/`main`/`body` 的 DOM 遍历得到全量 `blocks`，计算 `totalBlocks = blocks.length` 与全量 `quality`；随后 `start = min(requestedOffset, totalBlocks)`，只把 `blocks.slice(start, start + limit)` 作为 `blocks` 回传，并带 `totalBlocks` / `offset`（= start）/ `returned`（= 窗口块数）。
- 块 id 仍为遍历时的全局序号 `b-<n>`（从 1 起），跨窗口稳定可定位。
- 为什么不改 `capPayload` 的 64KB 上限：窗口化后单次回传只含 ≤12 块，负载远低于上限；上限继续兜底极端大段落（如单块 60KB）。
- `gaps` 的 iframe / Shadow DOM 诊断沿用 `collectGaps(全量 blocks)`；当 `requestedOffset ≥ totalBlocks && requestedOffset > 0` 时追加 `offset: 起始块 K 超过正文总数 T`。

### D3 — 响应分页字段与续读缺口

- `browser_read` page 结果顶层新增：`offset`、`limit`、`totalBlocks`、`returned`、`nextOffset`（`offset + 实际返回块数`；`< totalBlocks` 时非空，否则 `null`）。
- 有剩余块（`offset + returned < totalBlocks`，无论来自窗口未覆盖完还是被 7500 字节裁剪）时，在顶层 `gaps` 追加：`truncated: 已返回第 a–b 块，共 T 块；可用 offset=K 继续读取`（a = offset+1，b = offset+returned，K = nextOffset）。保留 `truncated` 前缀兼容既有缺口语义与测试断言。
- `offset` 超界（`offset ≥ totalBlocks` 且 >0）：返回空 `evidence` 数组 + gaps 保留 guest 的 `offset:` 说明，`returned = 0`、`nextOffset = null`，不静默空返回。
- 不改变证据单元结构（`evidenceId` / `sourceRef` / `unitKind` / `text` / `score` / `gaps` 原样）；单元级 `gaps` 沿用既有 `unit_gaps` 复制约定。

### D4 — 7500 字节裁剪后游标按实际单元重算

`fit_browser_read_result` 会按字节预算丢尾单元或截短末单元文本，构建期算出的 `returned` / `nextOffset` 会失真（正是 #3400 里「声称 12 块只剩 6 块」的坑）。因此新增纯函数 `finalize_browser_read_paging`，在 `fit_browser_read_result` 之后按实际 `evidence.len()` 重算 `returned`、`nextOffset` 与续读 gap；`dispatch_browser_read` 调用顺序：`build_browser_read_reply` → `fit_browser_read_result` → `finalize_browser_read_paging`。

### D5 — 兼容性与安全边界

- `browser_extract` 可选参数缺省 → `offset=0, limit=12`，旧调用（前端 `browserExtract(tabId, mode)`、e2e mock）行为不变。
- 64KB 桥负载上限、8KB/次工具结果预算（AI-1）、`path` / `url` 拒绝、未授权 `tabId` 结构化错误且零读取，全部不变。
- `browser_action(find)` 回传命中文本/计数、iframe / Shadow DOM 正文提取明确不在本 change 范围（见 spec issue #3409 输入对账第 3、4 行）。
- 已知漂移：`ai-agent` 规格「浏览器只读工具」条目仍带 6b 前的「不提供任何浏览器动作工具 / 无动作工具」旧句，与本 change 无关，本 change 不改动那两句（避免夹带 6b 的规格漂移修正）。

## 数据面

无（本 change 不涉及数据面落点）。

## 风险与回退

- 风险：guest 侧对 747 块长页仍走完整 DOM 遍历（与旧行为一致），无新增遍历成本；窗口化只减回传负载。
- 风险：模型不按 `nextOffset` 续读 → 由结果字段与 `truncated` 续读文案双重提示；系统提示不改。
- 回退：逻辑集中在 `EXTRACT_JS.extractPage` 窗口切片 + `ai_agent.rs` 的窗口参数/字段；缺省参数即等价旧行为（`offset=0, limit=12`），可快速回退 `limit` 参数化。

## 验证口径

- 纯函数单测：`build_extract_eval` 透传窗口；`EXTRACT_JS` 含 `totalBlocks` / 窗口切片；`browser_read_window` 默认与 clamp；`reject_forbidden_browser_args` 拒非法 offset/limit；`build_browser_read_reply` 窗口字段/gaps/超界；`finalize_browser_read_paging` 裁剪后重算。
- 契约单测：20 块 extract 按 `offset=10, limit=5` → `b-11`…`b-15`、`nextOffset=15`；连续按 `nextOffset` 翻页可覆盖全部块（等价第 297 块 / 末块可达）；`nextOffset=null` 于末窗；7500 字节裁剪后 `nextOffset = offset + 证据数`。
- 真机（由维护者按清单复测）：长文测试页 A 上按 `nextOffset` 翻页读取中段与末段标记块。
