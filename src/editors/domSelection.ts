/**
 * 结构命令 / 新文档聚焦后，把浏览器原生 DOM 选区重新对齐到 CodeMirror 状态选区。
 *
 * WebKit（含 Tauri WKWebView）在隐藏 widget 所在空行上改动行装饰或聚焦后，
 * 偶尔出现 anchor 仍报旧偏移、`getRangeAt(0)` 却落在行首的撕裂状态；下一次
 * 键入/回车会按错误的原生 range 插入。CM 状态选区本身正确，用 `domAtPos`
 * 显式写回可恢复一致。
 */
import type { EditorView } from "@codemirror/view";

export function syncDomSelection(view: EditorView): void {
  if (typeof window === "undefined") return;
  const sel = window.getSelection();
  if (!sel) return;
  const main = view.state.selection.main;
  if (!main.empty) return;
  try {
    const target = view.domAtPos(main.head);
    if (sel.rangeCount === 1) {
      const current = sel.getRangeAt(0);
      if (
        current.collapsed &&
        current.startContainer === target.node &&
        current.startOffset === target.offset
      ) {
        return;
      }
    }
    const range = document.createRange();
    range.setStart(target.node, target.offset);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // jsdom / 尚未测量的视图缺少坐标映射时保持原选区。
  }
}
