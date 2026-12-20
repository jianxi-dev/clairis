import { keymap, type EditorView, type KeyBinding } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";

/**
 * CM6 markdown formatting keybindings: Cmd+B (bold), Cmd+I (italic).
 */
export function formattingKeymap() {
  return keymap.of([
    {
      key: "Mod-b",
      run: toggleBold,
    },
    {
      key: "Mod-i",
      run: toggleItalic,
    },
  ]);
}

/**
 * historyKeymap 只绑定 `Mod-`（macOS 上是 Command）。这里补 Control 变体，
 * 让习惯 Ctrl 的用户不必去够 Command；两者指向同一组 undo/redo 命令。
 */
export const ctrlHistoryBindings: KeyBinding[] = [
  { key: "Ctrl-z", run: undo, preventDefault: true },
  { key: "Ctrl-Shift-z", run: redo, preventDefault: true },
  { key: "Ctrl-y", run: redo, preventDefault: true },
];

/**
 * 保存/恢复视口后再跑历史命令：表格改写/单元格提交会把恢复选区锚到表内，
 * 焦点不在编辑器时由 App 转交的全局撤销/重做不应顺带把滚动条拉去揭示选区
 * （真机：表格下划线后恢复快捷键视口/光标跳到文档别处）。
 */
function runHistoryKeepingScroll(
  view: EditorView,
  run: (view: EditorView) => boolean,
): boolean {
  const scroller = view.scrollDOM;
  const top = scroller.scrollTop;
  const ok = run(view);
  if (ok) {
    const restore = (): void => {
      if (
        view.scrollDOM.isConnected &&
        Math.abs(scroller.scrollTop - top) > 0.5
      ) {
        scroller.scrollTop = top;
      }
    };
    restore();
    // CM6 在 update/focus 后的测量帧可能再次揭示恢复的选区；下一帧再钉一次。
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        restore();
        requestAnimationFrame(restore);
      });
    }
    window.setTimeout(restore, 80);
  }
  return ok;
}

/** 全局撤销：焦点不在编辑器时由 App 转交。 */
export function undoOnce(view: EditorView): boolean {
  return runHistoryKeepingScroll(view, undo);
}

/** 全局重做：焦点不在编辑器时由 App 转交。 */
export function redoOnce(view: EditorView): boolean {
  return runHistoryKeepingScroll(view, redo);
}

export function toggleBold(view: EditorView): boolean {
  toggleFormatting(view, "**");
  return true;
}

export function toggleItalic(view: EditorView): boolean {
  toggleFormatting(view, "*");
  return true;
}

function toggleFormatting(view: EditorView, delimiter: string) {
  const { from, to, empty } = view.state.selection.main;
  const doc = view.state.doc.toString();

  if (empty) {
    // No selection: insert delimiter pair, cursor in middle
    view.dispatch({
      changes: { from, to, insert: delimiter + delimiter },
      selection: {
        anchor: from + delimiter.length,
        head: from + delimiter.length,
      },
    });
    return;
  }

  const selected = doc.slice(from, to);
  const len = delimiter.length;

  // Check if already wrapped
  if (
    selected.startsWith(delimiter) &&
    selected.endsWith(delimiter) &&
    selected.length >= len * 2
  ) {
    const inner = selected.slice(len, -len);
    view.dispatch({
      changes: { from, to, insert: inner },
      selection: { anchor: from, head: from + inner.length },
    });
  } else {
    view.dispatch({
      changes: { from, to, insert: delimiter + selected + delimiter },
      selection: { anchor: from + len, head: from + len + selected.length },
    });
  }
}
