## Why

选区工具条当前默认是径向轮盘（selection-roulette），横向胶囊能力零散：按钮不全、无选中态反馈、缺少下划线（线色/线型）、颜色、对齐等二级面板，且没有可直接复用到表格单元格工具条的统一形态。用户需要一套完整、状态化、两层排布的胶囊选区工具条，先用于 MD 文字选区，再复用到表格。

## What Changes

- **默认工具条改为胶囊**：`config.selectionToolbar` 默认由 `roulette` 改为 `capsule`（轮盘保留为可选）。
- **胶囊两层排布**：
  - **上层**：复制、粘贴、AI（改写 / 翻译 / 润色）、转换、行内代码、链接、对齐（左 / 中 / 右 / 两端对齐 / 分散对齐 + 增加缩进 / 减少缩进）。
  - **下层**：剪切、格式刷、粗体、斜体、下划线（含线颜色 + 线型 + 恢复默认）、删除线、颜色（字体色 / 背景色 / 恢复默认 / 复用已有色板）。
- **下划线二级面板**：颜色（默认 + 8 色）、线型（实线 / 虚线 / 点线 / 波浪）、恢复默认（行下显示一横条，参考颜色面板的「默认」样式）。见附图。
- **颜色二级面板**：字体色、背景色、恢复默认、复用已有色板（`FONT_COLORS` / `BACKGROUND_COLORS`）。
- **对齐二级面板**：左 / 中 / 右 / 两端对齐 / 分散对齐 + 增加 / 减少缩进。
- **图标状态化**：转换、对齐、字体（B/I/S/U/行内代码）按钮 SHALL 反映当前选区状态（激活高亮）。
- **表格复用**：表格单元格编辑工具条复用同一套胶囊组件与按钮/面板（后续票，本 change 末段）。

## Capabilities

### New Capabilities

- 无（复用既有能力域）。

### Modified Capabilities

- `editing`：选区工具条默认形态（胶囊）、两层排布、二级面板（下划线/颜色/对齐）、图标状态化。
- `data-surfaces`：胶囊按钮面 DS-7 项集与 `selectionToolbar` 默认值。

## Impact

- 前端：`src/editors/orchestration/capsule-toolbar.ts`（两层布局 + 二级面板）、`floating-toolbar.ts`（capsuleItems / 状态探测 / 动作分派）、`src/lib/dataSurfaces/store.ts`（DS-7 项集）、`src/types/index.ts` + `src/components/SettingsView.tsx`（默认值）、`src/styles/*`（胶囊/面板样式）、`src/editors/decorations/table.ts`（末段复用）。
- 新增动作：粘贴、两端对齐、分散对齐、下划线线型/线色（`text-decoration-style`/`-color`，需写回受控 markdown 或行内 HTML）。
- 无新外部依赖；无数据库迁移。
- **命中数据面**（DS-7 胶囊项集 + `selectionToolbar` 默认）→ 需在 design 写「## 数据面」六栏表。
- 视觉：数值引用 `docs/design/system/spec.md`（胶囊 `--radius-full`、`--shadow-panel`、图标 14/18 档），feature 稿只引条款号/ token 名。
