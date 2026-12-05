# 设计 — table-interaction-v2

## D1 单元格 WYSIWYG 编辑

- 编辑态用 `contenteditable` 单元格编辑层，`innerHTML = renderCellText(raw)`（与显示同一渲染源），CSS `white-space: normal` 保留换行；不再用单行 `<input>`。
- 提交时把 DOM 序列化回受支持的 markdown：`strong→**`、`em→*`、`del→~~`、`u→<u>`、`code→````、`mdb-color-*`/`mdb-bg-*→span`、`.katex→$tex$`（原子，编辑中不可拆分）、`a→[text](href)`。
- 序列化只产出受控子集；未知节点降级为纯文本。原文仍是 truth；提交仍走 `markDirty/flushDirtyTables`。
- 编辑中保留背景/文字色/公式；IME/撤销/选区走 contenteditable 原生能力。
- 换行：单元格 markdown 仍不能含真换行（GFM），但**视觉**上按列宽换行并保持多行编辑（提交时 `sanitizeCellText` 压平，除非用户主动输入换行——见问题 2 的诉求，视觉换行不落盘为换行）。

## D2 工具条复用

- 表格工具条样式复用正文文字工具条（horizontal）的按钮尺寸/间距/图标；功能复用 `toolbar-shared.ts`：`toggleWrap`、`spanPairs`、`toggleRangeSpan`、对齐、清除格式；单元格上下文用单元格文本域替代 CM6 selection。
- 按钮集：B/I/S/U/代码/链接/文字色/背景色/对齐/公式/清除格式/删除（删除仍仅整行/整列）。
- 正文轮盘（MD 编辑态）不直接复用为表格条：表格是矩形控件，横条更合适；仅复用其能力与视觉 token。

## D3 纵向居中 + 整表宽度

- `.cm-table th, td { vertical-align: middle; }`。
- `.cm-table-wrap` 水平 padding → 0（保留顶部 28px 给 pin、底部 12px）；`table width:100%`，使表格左右缘 = 正文 `.cm-line` 的 `--type-measure` 宽度。
- pin/选区条绝对定位可溢出 wrap（`overflow: visible`），不产生滚动条；预览表格本就 `width:100%`，与正文列一致，无需改。

## D4 插入 pin（Quiet）

- pin 20×20 圆形，`background: var(--app-accent)`，白色 `+`（`::before`），居中；hover 24×24，0.2s。
- 悬停时以 2px 主色线贯穿边界：列线高 = 表格高、行线宽 = 表格宽；由 pin 的 `::after` + 内联 `--line-length`（渲染时已知 totalHeight/totalWidth）或独立 line 元素实现。
- 指针悬停 pin 时 `cursor: +`? 浏览器无 `+` 光标；用 `cursor: copy` 或 `pointer` + 显式 `+` 图标（用户要的是图标效果）→ 采用显式 + 圆形（不做自定义光标）。
- 隐藏：指针离开表格隐藏（沿用 `data-pe-on`）。

## D5 列宽悬停

- `.cm-table-resize`（10px 热区，z-index 6）加 `::after`：2px 主色线、`height:100%`、居中、`opacity:0`；`:hover::after { opacity:1 }`；光标 `col-resize`。

## D6 背景色

- 工具条加背景色按钮，色板复用 `BACKGROUND_COLORS`（15 色）；写 `<span class="mdb-bg-*">`，`parseCellBackground`/`cellBackgroundClass` 已消费；空=无。

## D7 行列拖拽移动

- 列条/行条 pointerdown 记录起点；移动 >3–5px 才进入拖拽（否则仍是点击选中）；拖动中显示目标边界插入线/幽灵；松手按目标索引重排行列：列 = 每个 row 按索引重排 + widths/aligns 同步；行 = rows 重排。一步 undo（单事务）。

## D9 默认列宽按最少行数（#2176）

- 无注释时不再取「每列最宽单元格 → 48 上限 → 按比例分」，改为以最少行数为目标：`minRowsColumnWidths(header, rows, totalUnits=130)`。
- 计量按**可见文本**（`cellDisplayText` 剥 `mdb-bg-*` 与 markdown/HTML 标记；`$…$`→tex、`[t](url)`→label），CJK 2 / ASCII 1。
- 约束：每列 ≥ `minPct = min(12, floor(100/count))`，整数，和 = 100。
- 贪心（**连续**边际）：从 minPct 起，预算 `100 - minPct*count` 逐 1% 给「连续行数边际下降最多」的列。连续行数 `lines(units,pct) = units / max(1, pct*totalUnits/100)`（不取 ceil），总高 = 各行各列 max 连续行数之和。无 ceil 时，长列边际恒正、从不担当行最大的短列边际恰为 0，故短列被压到 minPct、预算只流向撑高的长列。
- 并列最大兜底：某行各列并列最大时单列加宽不降该行高度（边际 0），此时只在「关键列」（某行取得行最大的列）间均衡发放余量，绝不匀给可压缩的短列；整表无内容时才退化为全列均分。
- 用户已写的 `<!-- table-widths -->` 路径不变（注释优先）。

## D8 合并单元格（待决）

- GFM 管道表无 colspan/rowspan。选项 A（HTML 表格块）/ B（扩展语法）。需要产品决策；本 change 不实现，后续单独 change。

## 测试

- 单测：contenteditable 序列化（marks/颜色/公式/链接/未知节点降级）；行列重排纯函数。
- e2e：pin 圆形 + 插入线、resize hover 高亮、vertical-align、两态宽度、WYSIWYG 换行编辑、背景色、行列拖拽。
