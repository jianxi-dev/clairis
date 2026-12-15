import { Annotation, EditorState, type Transaction } from "@codemirror/state";

/** 列宽注释行：`<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100）。 */
export const TABLE_WIDTHS_RE = /^<!--\s*table-widths:\s*([0-9,\s]+?)\s*-->$/;

/** 该行是否独占一行的列宽注释（允许首尾空白）。 */
export function isTableWidthsLine(text: string): boolean {
  return TABLE_WIDTHS_RE.test(text.trim());
}

/**
 * 表格自身重写（`TableWidget.rewrite` 的整表替换）用的注解。
 *
 * 列宽注释行是表格块的一部分（`findTables` 把 `from` 上移到注释行），表格的
 * 增删行列 / 列宽拖拽会整块替换、重写注释行。这条路径必须放行，否则表格再也
 * 改不动。普通编辑手势（退格 / Delete / 选区删除 / 块删除）不带此注解。
 */
export const TABLE_REWRITE = Annotation.define<boolean>();

/** 带 `TABLE_REWRITE` 注解的事务：表格自身的整表重写，注释行允许被改写。 */
export function isTableRewrite(tr: Transaction): boolean {
  return tr.annotation(TABLE_REWRITE) === true;
}

/**
 * 事务是否把某个「独占一行的列宽注释」卷入变更。
 *
 * 命中条件：变更区间 `[fromA, toA)` 与注释行的字符区间（含其独占的换行）有
 * 任何重叠。删除跨行边界时（如空行行首退格把上一行并进来）`fromA..toA` 会
 * 覆盖注释行尾部换行，同样算命中。
 */
export function transactionTouchesWidthsComment(
  state: EditorState,
  tr: Transaction,
): boolean {
  if (!tr.docChanged) return false;
  const doc = state.doc;
  const ranges: { from: number; to: number }[] = [];
  tr.changes.iterChanges((fromA, toA) => {
    ranges.push({ from: fromA, to: toA });
  });
  if (ranges.length === 0) return false;

  for (let n = 1; n <= doc.lines; n += 1) {
    const line = doc.line(n);
    if (!isTableWidthsLine(line.text)) continue;
    // 独占行区间含前置换行：删掉它会把注释并入上一行（「合并后才显示」）。
    const from = line.from > 0 ? line.from - 1 : 0;
    const to = n < doc.lines ? line.to + 1 : line.to;
    if (ranges.some((r) => r.from < to && r.to > from)) return true;
  }
  return false;
}

/**
 * 列宽注释行守卫（#2726）：任何文档变更事务只要触及「独占一行的列宽注释」
 * 就整条取消，注释行因此永远保持独占一行。
 *
 * 为什么按事务而不是按手势：删除注释行的路径不止智能退格一条——默认
 * Backspace / Delete、选区删除、`Mod-Backspace` 词删、`Shift-Mod-K` 删行、
 * 连按退格都会产生「合并 / 删除注释行」的变更，逐个 keymap 打补丁必然漏。
 * `EditorState.transactionFilter` 在事务落地前统一拦截，覆盖全部手势。
 *
 * 表格自身的整表重写（`TABLE_REWRITE` 注解）是唯一的例外：那是列宽注释的
 * 合法改写路径（增删行列、拖拽列宽），放行。
 */
export function guardTableWidthsCommentTransaction() {
  return EditorState.transactionFilter.of((tr) => {
    if (isTableRewrite(tr)) return tr;
    if (!transactionTouchesWidthsComment(tr.startState, tr)) return tr;
    return [];
  });
}
