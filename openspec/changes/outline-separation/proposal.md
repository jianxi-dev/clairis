## Why

用户实测反馈（原话）：「大纲或加强边框线深度，降低窗口内容的颜色深度，能与正文颜色有区分就好，不要调整其他的」。当前大纲浮层与正文纸面同为 `--app-surface` 底色，未钉住态 `border:0`，仅靠 `--shadow-panel` 阴影分层；条目文字直接取 `--app-text-2`，与正文 `--app-text` 拉不开层次，浮层读起来像正文的一部分。本 change 只调整大纲浮层的对比度：边框加深一档、内容色阶降一档，其余（阴影 / 尺寸 / 交互 / 层级）一律不动。

## What Changes

- **边框加深**：浮层未钉住态由 `border:0` 改为 1px `--app-border-strong`；钉住态由 `--app-border` 改为同一 `--app-border-strong`。按钮钉住态边框同步取 `--app-border-strong`，与浮层一致。
- **内容色阶降级**：条目默认文字由 `--app-text-2` 降为 `--app-text-3`；面板容器、标题 / 提示 / 空态保持既有档（`--app-text-3` / `--app-text-2`）不变。悬停 / 当前项仍提亮到 `--app-text`，状态层次不丢。
- **BREAKING**：无。仅视觉令牌取值变化，不动尺寸、阴影、层级、拖拽与折叠行为。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：E-10 编辑器大纲浮层——新增「浮层以边框与正文区分、内容色阶不高于次级文字」条款，并修订「浮层分层」中未钉住态不绘边框的旧表述。

## Impact

- 样式：`src/styles/editor.css`（`.biaoyue-outline-panel` / `-button[data-pinned]` / `-item` 三处取值）。
- 台账：`docs/design/system/decisions.md` 追加一行（append-only）。
- 测试：`e2e/outline-border.spec.ts`（既有断言「未钉住 0px」需随新语义更新）；新增 `e2e/outline-separation.spec.ts`（computed-style 断言 + 状态覆盖）。
- 无新增外部依赖；无配置字段变更（不触及数据面）；无令牌表取值改动。
