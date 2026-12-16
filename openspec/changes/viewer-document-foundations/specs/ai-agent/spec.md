## MODIFIED Requirements

### Requirement: AI-1 三工具与多轮循环

agent SHALL 以 OpenAI 兼容 `chat/completions` 调用，携带 `read_config` / `patch_config` / `list_snapshots` / `restore_surface_snapshot` / `read_data_surface` / `list_data_surfaces` / `patch_data_surface` 七个工具的 schema。收到 `tool_calls` 时 SHALL 执行对应工具并把结果作为 `tool` 消息回灌，重复直到模型不再请求工具；轮次 SHALL 上限为 8，超过 SHALL 返回 `TurnLimit` 错误。

#### Scenario: 工具调用后收敛

- **WHEN** 模型第一轮请求 `read_config`，第二轮给出文本结论
- **THEN** 循环 SHALL 执行一次 `read_config`、把结果回灌，并返回第二轮的文本

#### Scenario: 轮次上限

- **WHEN** 模型连续 8 轮都请求工具
- **THEN** 循环 SHALL 以 `TurnLimit` 错误终止，SHALL NOT 继续第 9 轮

#### Scenario: 工具清单与实现一致

- **WHEN** 校验本文列出的工具集与 `tool_schemas()` 的实现
- **THEN** 二者 SHALL 同为七项，SHALL NOT 出现「五个工具」这类陈旧计数
