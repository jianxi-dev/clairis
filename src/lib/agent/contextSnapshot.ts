import type { Tab } from "../../types";
import { getEditorView } from "../../editors/editorRef";
import { makeSourceRef, truncateUtf8 } from "./evidence";

export interface ContextSnapshotSelection {
  from: number;
  to: number;
}

export interface ContextSnapshot {
  panelId: string;
  tabId: string;
  activeTabId: string;
  sourceId?: string;
  docKey?: string;
  path: string;
  baseRevision: string;
  selection: ContextSnapshotSelection;
  beforeText: string;
}

export const MAX_BEFORE_TEXT_BYTES = 8192;

export function truncateUtf8Bytes(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  return truncateUtf8(text, maxBytes);
}

function freezeSnapshot(snapshot: ContextSnapshot): ContextSnapshot {
  Object.freeze(snapshot.selection);
  return Object.freeze(snapshot);
}

/** 快照路由：只按 panelId 取视图，绝不回退全局活动视图（design §D3）。 */
export function getEditorViewForSnapshot(panelId: string) {
  return getEditorView(panelId);
}

function snapshotPath(tab: Tab): string {
  return tab.documentHandle?.canonicalPath ?? tab.path ?? "";
}

function snapshotRevision(tab: Tab): string {
  return tab.documentHandle?.revision ?? String(tab.contentRevision ?? 0);
}

/** 取当前 DOM 选区文本（预览态）。 */
export function readDomSelectionText(): string {
  try {
    return window.getSelection()?.toString() ?? "";
  } catch {
    return "";
  }
}

/**
 * 在 docText 中定位 selectionText 的字符偏移（找不到时回落 0..len）。
 */
export function locateSelection(
  docText: string,
  selectionText: string,
): { from: number; to: number } {
  if (!selectionText) return { from: 0, to: 0 };
  const idx = docText.indexOf(selectionText);
  if (idx < 0) return { from: 0, to: selectionText.length };
  return { from: idx, to: idx + selectionText.length };
}

export function captureContextSnapshot(input: {
  panelId: string;
  tab: Tab | undefined;
  domSelectionText?: string;
}): ContextSnapshot | null {
  const { panelId, tab } = input;
  if (!panelId || !tab) return null;

  const domText = input.domSelectionText ?? "";
  const view = getEditorViewForSnapshot(panelId);
  const docText = view ? view.state.doc.toString() : tab.content ?? "";

  let selectionText = "";
  let selectionOffsets = { from: 0, to: 0 };

  if (domText.trim()) {
    selectionText = domText;
    selectionOffsets = locateSelection(docText, domText);
  } else if (view) {
    const sel = view.state.selection.main;
    const from = sel.from;
    const to = sel.to;
    selectionOffsets = { from, to };
    selectionText = from === to ? "" : docText.slice(from, to);
  }

  const beforeSource = selectionText || docText;
  const cut = truncateUtf8Bytes(beforeSource, MAX_BEFORE_TEXT_BYTES);

  const path = snapshotPath(tab);

  return freezeSnapshot({
    panelId,
    tabId: tab.id,
    activeTabId: tab.id,
    path,
    baseRevision: snapshotRevision(tab),
    selection: selectionOffsets,
    beforeText: cut.text,
    ...(path ? { docKey: `doc:${path}` } : {}),
    ...(tab.documentHandle?.id ? { sourceId: tab.documentHandle.id } : {}),
  });
}

/** 由快照构造证据单元的 sourceRef（quote 取 beforeText 前 200 字）。 */
export function snapshotSourceRef(
  snapshot: ContextSnapshot,
  tab: Tab | undefined,
) {
  return makeSourceRef({
    path: snapshot.path,
    title: tab?.title ?? snapshot.path.split("/").pop() ?? "",
    kind: tab?.fileKind ?? "markdown",
    revision: snapshot.baseRevision,
    quote: snapshot.beforeText.slice(0, 200),
    capturedAt: new Date().toISOString(),
  });
}
