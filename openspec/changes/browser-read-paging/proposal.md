# Why

#3400 真机反馈（change `browser-agent-evidence-6a` 清单 5.6）：长文测试页 A（98,596 字符 / 257,980 字节 / 约 747 块）上 `browser_read(mode=page)` 只能拿到开头约 6–7 块（`b-1`…`b-7`），向模型要「第 297 段」不可达。三重上限叠加：

1. guest `EXTRACT_JS` 的 `PAYLOAD_LIMIT = 60000`（字符）先把全页截到约 113 块（`truncated: 提取负载超过上限，已截断`）；
2. Rust `BROWSER_READ_MAX_BLOCKS = 12` 只取前 12 块（`truncated: 正文块超过 12，已丢弃 107 块`）；
3. 12 个证据单元各带完整 `sourceRef`/quote，超 `BROWSER_READ_MAX_REPLY_BYTES = 7500`，`fit_browser_read_result` 再丢尾单元 → 实际 ~6–7 块。

`browser_read` 参数只有 `{tabId?, mode}`，`browser_extract(tabId, mode)` 无窗口参数，无分页游标；6b 的 `browser_action(find)` 只做高亮不回传文本、`scroll` 不改变 page 全文提取范围，无法绕行。

# What Changes

- **agent 工具面**：`browser_read` 的 `page` 模式新增可选整数参数 `offset`（0 基起始块下标，默认 0）与 `limit`（默认 12，钳制 1..=12）；`selection` 模式忽略两者；`path` / `url` 仍拒绝。
- **bridge / guest 面**：`browser_extract(tabId, mode, offset?, limit?)` 透传窗口；`EXTRACT_JS` 的 `extractPage` 走完 DOM 得到全量块与 `totalBlocks` 后只回传 `[offset, offset+limit)` 窗口内块（块 id 保持全局 `b-<n>`），输出 `totalBlocks` / `offset` / `returned`；窗口外块不占 64KB 负载。
- **续读游标与缺口**：`browser_read` page 结果新增 `offset` / `limit` / `totalBlocks` / `returned` / `nextOffset`；有剩余块（窗口未覆盖完或被 7500 字节预算裁剪）时 `gaps` 记 `truncated: 已返回第 a–b 块，共 T 块；可用 offset=K 继续读取`，裁剪后按实际保留单元数重算；`offset ≥ totalBlocks` 返回空 `evidence` + `offset` 缺口说明；读完时 `nextOffset = null`。
- **上限不变**：guest 负载 ≤ 64KB、工具结果 ≤ 8KB/次（AI-1）、`limit` 上限 12；不提高单次上限，改由分页按需读取。
- **不做**：iframe / Shadow DOM 正文提取（仍仅 `gaps` 告警）、`browser_action(find)` 回传命中文本/计数、其他真机反馈缺陷（另开 #3401–#3408）。

# Capabilities

## Modified Capabilities

- `browser-tab`：MODIFIED 浏览器只读提取桥（browser_extract）——新增可选窗口参数 `offset` / `limit` 与 `totalBlocks` / `offset` / `returned` 结果字段，窗口外块不占 64KB 负载。
- `ai-agent`：MODIFIED 浏览器只读工具（browser_tabs / browser_read）——`browser_read(page)` 分段窗口参数、分页字段与 `truncated` 续读缺口契约。

# Impact

- 后端：`src-tauri/src/commands/browser_cmd.rs`（`EXTRACT_JS` 按窗切块、`build_extract_eval`、`browser_extract` 签名与校验、单测）、`src-tauri/src/ai_agent.rs`（tool schema、参数校验、`build_browser_read_reply`、`fit_browser_read_result` 后游标重算、单测）。
- 前端：无 UI 改动；`src/lib/browserHost.ts` 的 `browserExtract(tabId, mode)` 不带窗口参数时保持默认窗口行为。
- 安全边界不变：64KB 桥负载、8KB/次工具结果、`path` / `url` 拒绝、未授权 `tabId` 零读取。
