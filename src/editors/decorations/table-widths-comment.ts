import {
  Annotation,
  EditorState,
  Transaction,
  type TransactionSpec,
  type ChangeSpec,
} from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";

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
 * 注释行独占一行的字符区间：`[line.from - 1, line.to + 1)`——含前置换行
 * （删掉它会把注释并入上一行）与后置换行（删掉它会把下一行并入注释）。
 * 末行没有后置换行，区间到 `line.to` 为止。
 */
function widthsCommentSpan(state: EditorState, lineIndex: number) {
  const line = state.doc.line(lineIndex);
  return {
    from: line.from > 0 ? line.from - 1 : 0,
    to: lineIndex < state.doc.lines ? line.to + 1 : line.to,
  };
}

/** 注释行独占区间列表（按行号升序）。 */
function commentSpans(state: EditorState): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  for (let n = 1; n <= state.doc.lines; n += 1) {
    if (isTableWidthsLine(state.doc.line(n).text)) {
      spans.push(widthsCommentSpan(state, n));
    }
  }
  return spans;
}

/**
 * 把一次变更的「原文删除区间」挖掉所有注释行独占区间，返回剩余删除段。
 * 插入文本（`fromB..toB`）保持不变——守卫只删注释行之外的部分，插入内容
 * 原样保留，因此不需要重新映射插入文本。
 */
function subtractCommentSpans(
  spans: { from: number; to: number }[],
  fromA: number,
  toA: number,
): { from: number; to: number }[] {
  let segments = [{ from: fromA, to: toA }];
  for (const span of spans) {
    const next: { from: number; to: number }[] = [];
    for (const seg of segments) {
      if (seg.to <= span.from || seg.from >= span.to) {
        next.push(seg);
        continue;
      }
      if (seg.from < span.from) next.push({ from: seg.from, to: span.from });
      if (seg.to > span.to) next.push({ from: span.to, to: seg.to });
    }
    segments = next;
  }
  return segments;
}

/**
 * 注释前置换行上的一次「正向删除」（Delete 键）应当等价于删掉空行自身，而
 * 不是被守卫吞成空操作。返回重定向目标（上一行行尾换行），否则 null。
 *
 * 判据用 `userEvent === "delete.forward"` 区分两种手势：Delete 键的变更区
 * 间是注释前置换行 `[span.from, span.from + 1)` 且 userEvent 为
 * `delete.forward`；Backspace 删上一行行尾 `[span.from - 1, span.from)` 且
 * userEvent 为 `delete.backward`。后者是「把注释并入上一行」的手势，必须
 * 保持空操作（注释独占），不走重定向。
 */
function redirectForwardDeleteAtCommentNewline(
  spans: { from: number; to: number }[],
  fromA: number,
  toA: number,
  userEvent: string | undefined,
): { from: number; to: number } | null {
  if (userEvent !== "delete.forward") return null;
  const span = spans.find((s) => fromA === s.from && toA === s.from + 1);
  if (!span || span.from === 0) return null;
  return { from: span.from - 1, to: span.from };
}

/**
 * 列宽注释行守卫（#2726）：任何文档变更事务只要触及「独占一行的列宽注释」
 * 就把删除范围收窄到注释行之外，注释行因此永远保持独占一行。
 *
 * 为什么按事务而不是按手势：删除注释行的路径不止智能退格一条——默认
 * Backspace / Delete、选区删除、`Mod-Backspace` 词删、`Shift-Mod-K` 删行、
 * 连按退格都会产生「合并 / 删除注释行」的变更，逐个 keymap 打补丁必然漏。
 * `EditorState.transactionFilter` 在事务落地前统一拦截，覆盖全部手势。
 *
 * 为什么是收窄而不是整条取消：整条取消会连带挡掉「删注释上方的空行」——
 * 空行行首退格的变更区间天然含注释行的前置换行，于是连按删空行时「紧邻
 * 注释的那一行」永远删不掉（#2726 第三轮真机复测）。收窄只切掉会破坏注释
 * 行独占性的那一段，空行照常删除。
 *
 * 表格自身的整表重写（`TABLE_REWRITE` 注解）是唯一的例外：那是列宽注释的
 * 合法改写路径（增删行列、拖拽列宽），放行。
 */
export function guardTableWidthsCommentTransaction() {
  return EditorState.transactionFilter.of((tr) => {
    if (isTableRewrite(tr)) return tr;
    if (!tr.docChanged) return tr;
    // 程序化内容同步（打开文件 / 切页签 / store → 视图回灌）不是用户编辑：
    // 若把它当成普通事务过滤，旧文档里的列宽注释会被「保护」进新文档（新建
    // 文档被塞入旧文档注释，首行被占位不可编辑），并且重建事务会丢掉
    // addToHistory:false，让整篇同步进入撤销历史（Ctrl+Z 回到旧/空内容）。
    if (tr.annotation(Transaction.addToHistory) === false) return tr;
    // 撤销 / 重做必须原样回放：历史记录的是当时的完整状态，若按当前注释
    // 再过滤一次会破坏历史事件映射（光标跳到文末、重复注释甚至正文被清空）。
    if (tr.isUserEvent("undo") || tr.isUserEvent("redo")) return tr;

    const state = tr.startState;
    const spans = commentSpans(state);
    let touched = false;
    const changes: ChangeSpec[] = [];
    tr.changes.iterChanges((fromA, toA, fromB, toB) => {
      const segments = subtractCommentSpans(spans, fromA, toA);
      if (
        segments.length === 1 &&
        segments[0].from === fromA &&
        segments[0].to === toA
      )
        return;
      touched = true;
      if (segments.length === 0) {
        const redirected = redirectForwardDeleteAtCommentNewline(
          spans,
          fromA,
          toA,
          tr.annotation(Transaction.userEvent),
        );
        if (redirected) {
          changes.push({
            from: redirected.from,
            to: redirected.to,
            insert: "",
          });
        }
      } else {
        // 插入文本原样保留在 fromA；只把「原文删除区间」挖成注释行之外的剩余段。
        if (fromB !== toB) {
          changes.push({ from: fromA, insert: tr.state.sliceDoc(fromB, toB) });
        }
        for (const seg of segments) {
          changes.push({ from: seg.from, to: seg.to, insert: "" });
        }
      }
    });
    if (!touched) return tr;

    const spec: TransactionSpec = {
      changes,
      selection: tr.selection,
      scrollIntoView: tr.scrollIntoView,
      effects: tr.effects,
    };
    const annotations: Annotation<unknown>[] = [];
    const addToHistory = tr.annotation(Transaction.addToHistory);
    if (addToHistory !== undefined) {
      annotations.push(Transaction.addToHistory.of(addToHistory));
    }
    const isolate = tr.annotation(isolateHistory);
    if (isolate !== undefined) annotations.push(isolateHistory.of(isolate));
    if (annotations.length > 0) spec.annotations = annotations;
    const userEvent = tr.annotation(Transaction.userEvent);
    if (userEvent !== undefined) spec.userEvent = userEvent;
    return state.update(spec);
  });
}
