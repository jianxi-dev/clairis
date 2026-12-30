# 任务：browser-read-paging

> 1 任务 = 1 票；票标题前缀 `[change=browser-read-paging/<任务号>]`。
> 验收锚点：见各任务内「锚点：design D*」。
> 依赖：无（单票全链路）。

## P1 长页分段读取

- [ ] 1.1 `browser_read(page)` 分段读取全链路：`EXTRACT_JS.extractPage` 接收 `offset`/`limit` 窗口，遍历全文得 `totalBlocks` 后只回传窗口内块（块 id 保持全局 `b-<n>`）并带 `totalBlocks`/`offset`/`returned`；`browser_extract(tabId, mode, offset?, limit?)` 新增可选窗口参数（page 默认 0/12，limit clamp 1..=12，selection 忽略）；`ai_agent.rs` 的 `browser_read` schema 新增 `offset`/`limit`，`reject_forbidden_browser_args` 校验类型，`dispatch_browser_read` 透传窗口，`build_browser_read_reply` 输出 `offset`/`limit`/`totalBlocks`/`returned`/`nextOffset` 与 `truncated: 已返回第 a–b 块，共 T 块；可用 offset=K 继续读取` 缺口，`finalize_browser_read_paging` 在 `fit_browser_read_result` 之后按实际证据单元数重算游标；`offset ≥ totalBlocks` 返回空 evidence + `offset` 缺口说明。**做什么**：让长页任意块（如第 297 段 / 末段标记块）可通过 `nextOffset` 链式翻页读取，同时保持 64KB 桥负载、8KB/次工具结果、path/url 拒绝与未授权零读取不变。**为什么**：#3400 真机反馈——当前 `browser_read(page)` 受 guest 60KB 截断 + host 12 块 + 7500B 回复三重叠限制，只回 ~6–7 块且无续读入口，第 297 段不可达。**验收**：Rust 单测全绿——schema 仅新增 `offset`/`limit` 且仍拒 path/url；`reject_forbidden_browser_args` 拒非法 offset/limit；`build_browser_read_reply` + `finalize_browser_read_paging` 覆盖默认窗口、`offset=10,limit=5` 得 `b-11`…`b-15`/`nextOffset=15`、按 `nextOffset` 链式翻页覆盖至末块（含第 297 块）、末窗 `nextOffset=null`、超界 offset 空 evidence + gap、7500B 裁剪后 `nextOffset = offset + 实际证据数`；`build_extract_eval`/`EXTRACT_JS` 断言窗口参数与 `totalBlocks`；`cargo test` 相关测试与 `npx tsc --noEmit` 通过。锚点：design D1–D5。**粒度**：用户可见交付物（Agent 对长页的分段读取回答）。
