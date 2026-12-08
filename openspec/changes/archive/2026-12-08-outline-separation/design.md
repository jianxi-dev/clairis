## Context

现状（`src/styles/editor.css` 大纲块 ~4342-4575）：

- 浮层 `.biaoyue-outline-panel`：`border: 0`；仅 `[data-pinned="true"]` 覆写为 `1px solid var(--app-border)`。
- 按钮 `.biaoyue-outline-button[data-pinned="true"]`：`1px solid var(--app-border)`。
- 条目 `.biaoyue-outline-item`：`color: inherit`，继承面板的 `--app-text-2`；悬停 / 当前项才提亮到 `--app-text`。
- 面板容器与 ghost 已用 `--shadow-panel`（§5）与 `--app-border`（ghost）。

`src/styles/tokens.css` 已提供 `--app-border-strong`（亮 `#d8d3c8` / 暗 `#3d4149` / 暖 `#cdbca1`），比 `--app-border` 深一档，且仓库已有多处消费（editor.css:673 / 4744 等），无需新令牌、无需 `color-mix()`、无需改令牌表。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§6 | — | 边框 / 文字取既有语义色档，新增色先有 spec 条款 |
| 存储 | src/styles/tokens.css | app-border-strong | 只读既有令牌，不新增 / 不修改取值 |
| 校验 | src/styles/tokens.css | app-text-3 | 只读既有令牌，条目色不高于次级文字档 |
| 桥接 | src/styles/editor.css | biaoyue-outline-panel | 三处取值替换，无运行时桥接 |
| 消费 | src/styles/editor.css | biaoyue-outline-item | 条目默认 `--app-text-3`，悬停 / 当前项 `--app-text` |
| 回滚 | git | revert <PR> | 纯样式取值替换，无状态、无快照需求 |

用户指令（原话）：「大纲或加强边框线深度，降低窗口内容的颜色深度，能与正文颜色有区分就好，不要调整其他的」。

## Goals / Non-Goals

**Goals:**

- 浮层在亮 / 暗 / 暖三主题下都比正文纸面「更收边」：未钉住与钉住态都有可见 1px 边框，颜色取 `--app-border-strong`。
- 条目默认文字降到 `--app-text-3`，视觉上退到正文之后；悬停 / 当前项仍提亮到 `--app-text`，选中态可辨识。
- 严格最小 diff：只改三处取值，不动尺寸 / 阴影 / 层级 / 交互 / 指示条 / 拖拽。

**Non-Goals:**

- 不改 `--shadow-panel`、z-index、宽度、`max-height`、圆角。
- 不改按钮未钉住态（仍 `border:0`，E-10 既有条款）。
- 不改标题 / 提示 / 空态 / 层级标识的既有档位。
- 不引入可配置项（非数据面）、不动令牌表。

## Decisions

### 边框：`--app-border-strong` 而非 `color-mix()`

`src/styles/tokens.css` 已有 `--app-border-strong`，语义即「比 `--app-border` 深一档的边框」，三主题齐备且仓库已有消费。直接取用它，比 `color-mix(in srgb, var(--app-border) 70%, ...)` 更贴合令牌体系，也避免新增派生值。

- 未钉住态：`border: 1px solid var(--app-border-strong)`。
- 钉住态：由 `--app-border` 改为 `--app-border-strong`（保留 1px 与既有覆写结构）。
- 按钮钉住态：同步改 `--app-border-strong`，与浮层一致（用户感知为「同一个窗口」）。

### 内容色阶：条目降一档到 `--app-text-3`

条目当前 `color: inherit` → 面板 `--app-text-2`。改为 `.biaoyue-outline-item { color: var(--app-text-3) }`，与层级标识 / 标题同档，条目文字不再与正文纸面（`--app-text`）争眼。

- 悬停 / `[data-current="true"]` 仍 `color: var(--app-text)`（该规则已存在，优先级高于条目基色，无需改动即生效）。
- 面板容器 `color: var(--app-text-2)` 不动：标题 / 提示走 `--app-text-3`，空态 `--app-text-3`，均不受影响。

### 不动的部分

`--shadow-panel`（§5）、`z-index: 30`、`width: 240px`、`max-height`、`--radius-8`、指示条 2px、ghost 全部保留。E-10「按钮未钉住态 `border-width` 为 0」条款不变。

## Risks / Trade-offs

- **未钉住态从「无边框」变为「有边框」** → 与 E-10 旧表述「未钉住态 SHALL NOT 绘制边框」冲突。这是用户明确要的对比度提升，故以 MODIFIED 方式改写该条款（spec delta 已含），并在台账追加裁决行。既有 e2e `outline-border.spec.ts` / `outline-elevation-2233.spec.ts` 中断言「未钉住 0px」的用例需同步更新为新语义，属预期内修订，非弱化测试。
- **`--app-text-3` 在暖色主题下对比度** → 亮 `#96826a` 对 `#fbf4e8` 约 3.5:1，用于 12px 文字低于 AA 正文 4.5。但本浮层条目是导航辅助而非长读正文，且悬停 / 当前项会提亮到 `--app-text`；用户指令即「降低窗口内容的颜色深度」。接受该取舍。
- **暗色主题** → `--app-border-strong: #3d4149` 对 `--app-surface: #1a1b1e` 仍有可见差；条目 `--app-text-3: #75797f` 可读。

## Migration Plan

纯样式取值替换，无迁移。回滚 = 还原三处取值。

## Open Questions

无。
