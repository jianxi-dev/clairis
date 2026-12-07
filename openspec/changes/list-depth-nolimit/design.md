## Context

当前深度判定有两条路径：

- 主装饰：`decorations/index.ts` 传 `listLineDepths(state)`（块树深度，`list-number.ts` 的 `collectListDepths`）。
- 标注 / 容器显示态：`decorations/list.ts` 的 `createContentLineElement` 用 `classifyListLine(line).depth`，即 `Math.floor(indentLen/2)` 行启发。

两者在 2 空格缩进下一致，在 4 空格缩进下分叉（实测 4 空格 3 层：树深 `[0,1,2]`，行启发 `[0,2,4]`）。同时 `LIST_DEPTH_CAP=6` 在三处封顶：`listLineDepths` 的 `Math.min`、`smart-input.ts` 的 Tab 守卫、`computeOrderedNumbers` 的定长计数器表。

## Goals / Non-Goals

**Goals:**

- 单一深度来源：所有消费方都取块树深度，行启发只作树缺位时的回落。
- 层级不限制：任意深度都能续写、Tab 递进、编号、渲染；视觉缩进在可读范围内饱和。
- 标注 / 容器 DOM 孪生与主装饰同深度、同缩进、同圆点。

**Non-Goals:**

- 不改预览态（`reader.css`）的嵌套缩进规则。
- 不改 2 空格规范缩进下的既有行为。
- 不引入可配置项（非数据面）。

## Decisions

### 深度载体：行内自定义属性而非定档 class

`cm-list-depth-1..6` 是定档机制，天然无法表达第 7 层以上。改为行装饰写内联 `--list-depth: N`（`Decoration.line({ attributes: { style } })`），CSS 用：

```css
padding-inline-start: calc(
  var(--list-indent-base, 1.5em) +
    var(--list-indent-step, 1.5em) * min(var(--list-depth, 0), 8)
);
```

- 首层 1.5em、每深一层 +1.5em，与原 `.cm-list-depth-N` 的 3em/4.5em/… 序列在 1–6 层完全一致（回归零差异）。
- `min(..., 8)` 让视觉在约 8 层饱和（8 × 1.5em = 12em 已接近正文列宽一半），逻辑深度不设限。
- 饱和常量走 CSS 变量默认值，不新增裸 px（px 栅栏只计 px 字面量，`em` 与 `calc` 不计数）。

### 标注 / 容器 DOM 孪生取树深

`renderBlockDom` 逐行渲染容器内容，无 CM state。新增 `listDepthsOfLines(lines)`：用同一 `markdown` 解析器对行段建一次性 `EditorState`，调 `listLineDepths` 后按行下标取回，传给 `createContentLineElement` 的 `depth` 入参。这样标注内的 `- ` 前缀剥离按树的 marker 位置走，4 空格缩进不再残留 `-`。

### 上限删除而非放宽

删除 `LIST_DEPTH_CAP` 的三处作用：

- `listLineDepths` 直接写 `item.depth`。
- `indentList` 移除 `depth >= CAP` 提前返回（顶层列表项仍消费按键，不下探默认 `indentWithTab`）。
- `computeOrderedNumbers` 的定长 `COUNTERS` 数组改为 `Map<depth, count>`，深层不再被丢弃。

### 内嵌编辑器不另立口径

标注 / 分栏内嵌编辑器复用 `smartInput()`，与主编辑器同一函数；深度口径统一后无需在嵌套侧再按 `markerLen` 叠加修正。

## Risks / Trade-offs

- **视觉饱和**：深度 >8 的行缩进不再增加，极端深层（如 >20）可读性下降。这是刻意的取舍——逻辑不限制，视觉在可读范围内饱和；病态输入（如深度 >1000）由 `min` 兜住，不会撑破布局。
- **DOM 孪生多一次解析**：`renderBlockDom` 每次渲染多建一个短 `EditorState`。容器内容通常只有几行，成本可忽略；且与主装饰同口径，避免两套解析漂移。
- **旧 class 退役**：`cm-list-depth-1..6` 从 CSS 与 TS 同时删除，CSS manifest 检查仍绿（无声明即无缺失）。
