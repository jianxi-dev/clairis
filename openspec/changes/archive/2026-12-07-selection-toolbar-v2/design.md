## Context

当前选区工具条默认是径向轮盘（`selection-roulette`，`config.selectionToolbar` 默认 `roulette`），横向胶囊（`capsule-toolbar.ts`）能力零散：单行、按钮集由数据面 DS-7 `getCapsuleItems()` 提供、只有字体/背景色板一个二级面板、无选中态反馈、无下划线线型/线色、无两端/分散对齐。`floating-toolbar.ts` 已持有绝大部分动作（AI 改写/翻译/润色、转换组、align-left/center/right、indent-in/out、format-bold/italic/underline/strike/code、color(font/bg)、格式刷 painterState、history-copy/cut/undo/redo/delete、clear-format、format-link），胶囊通过 `capsuleItems()` + `createCapsuleToolbar` 复用这些动作。

附图（下划线二级面板）：胶囊含 B/I/U▾/格式刷/S/`<>`/⌨；U 面板 = 「颜色」行（黑/灰/红选中/橙/黄/绿/蓝/紫）+「线型」行（实线选中/虚线/点线/波浪，示例字「文字」）+ 恢复默认（行下横条）。

## Goals / Non-Goals

**Goals:**
- 默认选区工具条 = 胶囊；轮盘保留为可选。
- 胶囊两层排布，按钮集覆盖用户清单；下划线/颜色/对齐三个二级面板；图标反映选区状态。
- 组件可复用到表格单元格编辑工具条。

**Non-Goals:**
- 不改变轮盘（roulette）能力与代码，仅改默认与胶囊。
- 不实现真·块级内容进表格单元格（属 `table-interaction-v2/1.8` 待裁定）。
- 不新增 AI 后端能力，复用既有改写/翻译/润色。

## Decisions

- **D1 默认胶囊**：`config.selectionToolbar` 默认 `roulette` → `capsule`（`src/types/index.ts`、`SettingsView.tsx` 的 `?? "roulette"` 兜底改 `capsule`）。轮盘仍可在设置选回。
- **D2 两层布局**：`capsule-toolbar.ts` 由单 `capsule-row-single` 改两行 `capsule-row`：上层 primary、下层 secondary。胶囊容器沿用 `--radius-full`/`--shadow-panel`（design-system:§ tokens），图标取 18（常规）/14（密集）档。
- **D3 图标状态化**：打开胶囊时探测选区 marks（bold/italic/underline/strike/inline-code/link/color）与所在块状态（对齐/转换），给对应按钮加 `is-active`。状态探测复用 `floating-toolbar.ts` 既有 `marks`/`active` 计算。
- **D4 下划线二级面板**（附图）：颜色行（默认 + 8 色，复用 `FONT_COLORS` 口径）+ 线型行（实线/虚线/点线/波浪 → `text-decoration-style: solid/dashed/dotted/wavy`）+ 恢复默认（清 `text-decoration`，行下横条样式同颜色面板的「默认」）。线色写回：优先受控行内 HTML（`<span style="text-decoration-color">`），受控子集外的降级为默认色。
- **D5 颜色二级面板**：字体色 / 背景色 / 恢复默认 / 复用 `FONT_COLORS`、`BACKGROUND_COLORS`；沿用现有 `colorAction`（`mdb-color-*`/`mdb-bg-*`）。
- **D6 对齐二级面板**：左/中/右（既有 align-left/center/right）+ 两端对齐（justify）+ 分散对齐（distribute）+ 增加/减少缩进（既有 indent-in/out）。两端/分散为新动作，落点见数据面「消费」。
- **D7 AI**：上层 AI 按钮展开改写/翻译/润色，复用 `ai-rewrite/ai-translate/ai-polish`。
- **D8 转换**：复用既有 convert 组（heading/list/callout/code/table/quote/divider）。
- **D9 复制/粘贴/剪切/格式刷**：复制/剪切复用 `history-copy`/`history-cut`；**粘贴**为新增动作（读剪贴板纯文本写入选区，沿用受控行内序列化）；格式刷复用 `painterState`。
- **D10 表格复用**：`table.ts` 单元格编辑时以同一 `createCapsuleToolbar` 组件（同一按钮集/面板）挂在单元格选区，动作作用域改为单元格 `contenteditable` 选区与 `cellDomToMarkdown` 序列化（末段票）。
- **D11 数据面**：DS-7 胶囊项集与 `selectionToolbar` 默认值，见下表。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§5 | — | 胶囊/面板视觉先有 spec 条款（§5 圆角/阴影、§2.1 图标档）；无条款先补 |
| 存储 | src/types/index.ts（+ 若持久化则 src-tauri config） | `selectionToolbar` 枚举 `roulette\|capsule`；DS-7 胶囊项 id 列表 | 枚举白名单，未知值拒绝 |
| 校验 | 配置校验（Rust `validate_config` 或前端 config 校验） | `selectionToolbar` 合法值；胶囊项 id ⊆ 已知动作集 | 越界/未知 id 拒绝或忽略并告警 |
| 桥接 | src/hooks/useConfig.ts / useEditorStore.setConfig | applyRustConfig / setConfig | 未知 id 忽略并聚合告警 |
| 消费 | src/editors/orchestration/floating-toolbar.ts + capsule-toolbar.ts | `capsuleItems()` / `createCapsuleToolbar` | 项集数组顺序即显示顺序 |
| 回滚 | snapshots/ 或 config 快照 | restore_config_snapshot | 写前快照，一步恢复 |

## Risks / Trade-offs

- **默认切换影响存量用户**：默认从轮盘改胶囊会改变所有用户的选区工具条形态 → 设置里可切回轮盘；发布说明标注。
- **线型/线色写回**：`text-decoration-style/color` 不在 GFM 受控子集，需扩展受控行内序列化或降级；预览/导出需同步渲染，否则编辑态与预览不一致。
- **粘贴动作**：剪贴板权限（Tauri）与富文本降级（仅纯文本/受控行内）。
- **状态化探测**：选区跨多种 mark 时「部分激活」的视觉表达需定义（全有才激活 / 混合态）。
- **表格复用**：单元格是 `contenteditable`，与 CM6 选区模型不同，动作分派需双路径。
