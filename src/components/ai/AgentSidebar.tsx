import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  browserTaskStatusLabel,
  selectActiveSession,
  useAiEntryStore,
  type AgentTurnProgress,
  type BrowserTaskRecord,
} from "../../hooks/useAiEntry";
import { findLeaf } from "../../lib/paneTree";
import { isBrowserKind, useStore } from "../../stores/index";
import type { Tab } from "../../types";
import { useDataSourceScope } from "../../hooks/useDataSourceScope";
import {
  makeEvidenceUnit,
  makeSourceRef,
  filterEvidenceCards,
  makeEvidenceQuote,
  type EvidenceUnit,
} from "../../lib/agent/evidence";
import {
  suggestionStatusLabel,
  type SuggestionRecord,
} from "../../lib/agent/suggestions";
import AiConversation from "./AiConversation";
import Icon from "../Icon";

const WIDTH_STORAGE_KEY = "biaoyue.agentSidebar.width";

function progressHint(progress: AgentTurnProgress): string {
  switch (progress.phase) {
    case "tool":
      return progress.toolName ? `工具 ${progress.toolName}` : "执行工具";
    case "tool_done":
      return "工具完成";
    case "model":
      return "等待模型";
    case "done":
      return "生成回答…";
    case "cancelled":
      return "已取消";
    default:
      return "处理中…";
  }
}

function readStoredWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** 会话条单项：选中 / 双击重命名 / 关闭；运行中显示进度提示。 */
function SessionItem({
  id,
  title,
  active,
  running,
  progress,
}: {
  id: string;
  title: string;
  active: boolean;
  running: boolean;
  progress: AgentTurnProgress | null;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const cancelledRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const startEdit = () => {
    cancelledRef.current = false;
    setDraft(title);
    setEditing(true);
  };

  const commit = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    const next = draft.trim();
    setEditing(false);
    if (next && next !== title) {
      useAiEntryStore.getState().renameSession(id, next);
    } else {
      setDraft(title);
    }
  };

  return (
    <div
      data-session-item
      data-session-id={id}
      data-active={active ? "true" : "false"}
      {...(running ? { "data-session-running": "true" } : {})}
      className={`group flex items-center gap-1 rounded px-1.5 py-1 text-xs ${
        active
          ? "bg-[var(--app-sunken)] text-[var(--app-text)]"
          : "text-[var(--app-text-3)] hover:bg-[var(--app-sunken)]"
      }`}
    >
      {editing ? (
        <input
          ref={inputRef}
          data-session-rename-input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelledRef.current = true;
              setEditing(false);
              setDraft(title);
            }
          }}
          className="min-w-0 flex-1 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-1 py-0.5 text-xs text-[var(--app-text)] outline-none"
        />
      ) : (
        <button
          type="button"
          data-session-title
          onClick={() => useAiEntryStore.getState().switchSession(id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          className="min-w-0 flex-1 truncate text-left"
          title={title}
        >
          {title}
        </button>
      )}
      {running && !editing && (
        <span
          data-session-progress
          className="ml-1 min-w-0 flex-1 truncate text-[10px] text-[var(--app-text-3)]"
        >
          {progress ? progressHint(progress) : "处理中…"}
        </span>
      )}
      {!editing && (
        <button
          type="button"
          data-session-rename
          aria-label="重命名会话"
          title="重命名会话"
          onClick={startEdit}
          className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="edit" size={12} />
        </button>
      )}
      <button
        type="button"
        data-session-close
        aria-label="关闭会话"
        onClick={() => useAiEntryStore.getState().deleteSession(id)}
        className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
      >
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/** 上下文 chips：当前文档 / 选区 / 附加浏览器页签（只读快照来源）。 */
export function ContextChips() {
  const activeTabId = useStore(
    (s) => findLeaf(s.paneRoot, s.focusedPaneId)?.activeTabId ?? null,
  );
  const tabs = useStore((s) => s.tabs);
  const sources = useStore((s) => s.sources);
  const currentSourceId = useStore((s) => s.currentSourceId);
  const attachedBrowserTabIds = useAiEntryStore((s) => s.attachedBrowserTabIds);
  const [selectionCount, setSelectionCount] = useState(0);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachHint, setAttachHint] = useState<string | null>(null);

  useDataSourceScope();

  const sourceLabel =
    currentSourceId === "all"
      ? "全部数据源"
      : (sources.find((s) => s.id === currentSourceId)?.name ?? null);

  useEffect(() => {
    const read = () => {
      const text = window.getSelection()?.toString().trim() ?? "";
      setSelectionCount(text.length);
    };
    read();
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);

  const activeTab = activeTabId ? tabs[activeTabId] : undefined;
  const currentBrowserTab =
    activeTab && isBrowserKind(activeTab.fileKind) ? activeTab : undefined;
  const browserTabs = Object.values(tabs).filter((t) =>
    isBrowserKind(t.fileKind),
  );
  const attachedBrowserTabs = attachedBrowserTabIds
    .filter((id) => id !== currentBrowserTab?.id)
    .map((id) => tabs[id])
    .filter((t): t is Tab => !!t && isBrowserKind(t.fileKind));
  const attachedSet = new Set(attachedBrowserTabs.map((t) => t.id));
  const attachCandidates = browserTabs.filter(
    (t) => t.id !== currentBrowserTab?.id && !attachedSet.has(t.id),
  );

  useEffect(() => {
    const aliveIds = Object.values(tabs)
      .filter((t) => isBrowserKind(t.fileKind))
      .map((t) => t.id);
    useAiEntryStore.getState().pruneAttachedBrowserTabs(aliveIds);
  }, [tabs, attachedBrowserTabIds]);

  const saveSelection = () => {
    const store = useStore.getState();
    const panelId = store.focusedPaneId;
    const leaf = findLeaf(store.paneRoot, panelId);
    const tabId = leaf?.activeTabId ?? null;
    const tab = tabId ? store.tabs[tabId] : undefined;
    const ai = useAiEntryStore.getState();
    const snapshot = ai.captureSnapshot();
    const domText = window.getSelection()?.toString() ?? "";
    const hasSnapshotSelection =
      snapshot !== null && snapshot.selection.to > snapshot.selection.from;
    const selectionText = domText.trim()
      ? domText
      : hasSnapshotSelection
        ? snapshot.beforeText
        : "";
    if (!tab || !selectionText.trim()) return;
    const path =
      snapshot?.path || tab.documentHandle?.canonicalPath || tab.path || "";
    const revision =
      snapshot?.baseRevision ||
      tab.documentHandle?.revision ||
      String(tab.contentRevision ?? 0);
    const existing = new Set(ai.evidenceCards.map((c) => c.evidenceId));
    let seq = Date.now();
    while (existing.has(`ev-${seq}`)) seq += 1;
    const unit: EvidenceUnit = makeEvidenceUnit({
      evidenceId: `ev-${seq}`,
      sourceRef: makeSourceRef({
        path,
        title: tab.title,
        kind: tab.fileKind,
        revision,
        quote: selectionText.slice(0, 200),
        ...(snapshot?.sourceId ? { sourceId: snapshot.sourceId } : {}),
        ...(snapshot?.docKey ? { docKey: snapshot.docKey } : {}),
      }),
      unitKind: "selection",
      text: selectionText,
      score: 1,
      gaps: [],
    });
    void ai.saveEvidenceCard(unit);
  };

  return (
    <div
      data-agent-chips
      className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--app-border)] px-2 py-1"
    >
      {sourceLabel && (
        <span
          data-agent-chip="source"
          data-testid="agent-source-chip"
          className="max-w-full truncate rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
          title={sourceLabel}
        >
          {sourceLabel}
        </span>
      )}
      {activeTab && !currentBrowserTab && (
        <span
          data-agent-chip="doc"
          className="max-w-full truncate rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
          title={activeTab.title}
        >
          {activeTab.title}
        </span>
      )}
      {selectionCount > 0 && (
        <span
          data-agent-chip="selection"
          className="rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
        >
          选区 {selectionCount} 字
        </span>
      )}
      {selectionCount > 0 && (
        <button
          type="button"
          data-evidence-save
          onClick={saveSelection}
          className="rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text)]"
        >
          存为证据卡
        </button>
      )}
      {currentBrowserTab && (
        <span
          data-agent-chip="browser-tab"
          data-browser-tab-current="true"
          className="max-w-full truncate rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
          title={currentBrowserTab.browserState?.title || currentBrowserTab.title}
        >
          {currentBrowserTab.browserState?.title || currentBrowserTab.title}
        </span>
      )}
      {attachedBrowserTabs.map((t) => (
        <span
          key={t.id}
          data-agent-chip="browser-tab"
          data-browser-tab-attached="true"
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
          title={t.browserState?.title || t.title}
        >
          <span className="truncate">
            {t.browserState?.title || t.title}
          </span>
          <button
            type="button"
            data-browser-tab-detach={t.id}
            aria-label="取消附加"
            title="取消附加"
            onClick={() => {
              useAiEntryStore.getState().detachBrowserTab(t.id);
              setAttachHint(null);
            }}
            className="shrink-0 rounded-full px-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text)]"
          >
            ×
          </button>
        </span>
      ))}
      {attachCandidates.length > 0 && (
        <button
          type="button"
          data-browser-tab-attach-toggle
          aria-expanded={attachOpen}
          onClick={() => setAttachOpen((v) => !v)}
          className="rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text)]"
        >
          附加页签
        </button>
      )}
      {attachOpen && attachCandidates.length > 0 && (
        <div
          data-browser-tab-attach-list
          className="flex max-w-full flex-wrap items-center gap-1"
        >
          {attachCandidates.map((t) => (
            <button
              key={t.id}
              type="button"
              data-browser-tab-attach={t.id}
              title={t.browserState?.title || t.title}
              onClick={() => {
                const result = useAiEntryStore
                  .getState()
                  .attachBrowserTab(t.id);
                setAttachHint(result.ok ? null : (result.reason ?? "无法附加该页签"));
              }}
              className="max-w-full truncate rounded-full border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text)]"
            >
              {t.browserState?.title || t.title}
            </button>
          ))}
        </div>
      )}
      {attachHint && (
        <span
          data-browser-tab-attach-hint
          className="text-xs text-[var(--app-text-3)]"
        >
          {attachHint}
        </span>
      )}
    </div>
  );
}

/** 证据卡列表（票 2.4 / 2.2）：展示已存证据卡，支持关键词过滤、Markdown 引用块与删除。 */
export function EvidenceCardList() {
  const cards = useAiEntryStore((s) => s.evidenceCards);
  const loading = useAiEntryStore((s) => s.evidenceLoading);
  const [filter, setFilter] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const filtered = filterEvidenceCards(cards, filter);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  const copyQuote = async (text: string, cardId: string) => {
    try {
      const clip = navigator.clipboard;
      if (!clip?.writeText) return;
      await clip.writeText(text);
    } catch {
      return;
    }
    setCopiedId(cardId);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedId(null);
    }, 1500);
  };

  if (cards.length === 0 && !loading) {
    return (
      <div
        data-evidence-list
        data-empty="true"
        className="shrink-0 border-b border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-3)]"
      >
        暂无证据卡
      </div>
    );
  }
  return (
    <div
      data-evidence-list
      className="shrink-0 border-b border-[var(--app-border)] px-2 py-1"
    >
      <div className="mb-0.5 flex items-center justify-between text-xs text-[var(--app-text-3)]">
        <span>证据卡</span>
        <span>{filtered.length}/{cards.length}</span>
      </div>
      <input
        data-evidence-filter
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="筛选证据卡…"
        className="mb-1 w-full rounded border border-[var(--app-border)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-xs text-[var(--app-text)] outline-none"
      />
      {filtered.length === 0 && (
        <div
          data-evidence-empty
          className="py-1 text-xs text-[var(--app-text-3)]"
        >
          无匹配
        </div>
      )}
      <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {filtered.map((card) => {
          const quote = makeEvidenceQuote(card);
          const subtitle = card.url ?? "";
          const copied = copiedId === card.evidenceId;
          return (
            <div
              key={card.evidenceId}
              data-evidence-card
              data-evidence-id={card.evidenceId}
              className="flex items-start gap-1 rounded border border-[var(--app-border)] px-1.5 py-1"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs text-[var(--app-text-2)]">
                  {card.text || card.sourceRef?.quote || "（空）"}
                </div>
                <div className="truncate text-[10px] text-[var(--app-text-3)]">
                  {card.extraction ?? card.unitKind} ·{" "}
                  {card.sourceRef?.title ?? ""}
                  {subtitle ? ` · ${subtitle}` : ""}
                </div>
                <div className="text-[10px] text-[var(--app-text-3)]">
                  {card.capturedAt}
                </div>
                <div className="mt-0.5 flex items-start gap-1">
                  <pre
                    data-evidence-quote
                    className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded bg-[var(--app-sunken)] px-1 py-0.5 text-[10px] text-[var(--app-text-2)]"
                  >
                    {quote}
                  </pre>
                  <span className="relative shrink-0">
                    <button
                      type="button"
                      data-evidence-copy-quote
                      data-copied={copied ? "true" : undefined}
                      aria-label={copied ? "已复制" : "复制引用块"}
                      title={copied ? "已复制" : "复制引用块"}
                      onClick={() => void copyQuote(quote, card.evidenceId)}
                      className={
                        copied
                          ? "shrink-0 rounded p-0.5 text-[var(--app-accent)]"
                          : "shrink-0 rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
                      }
                    >
                      <Icon name={copied ? "check" : "copy"} size={12} />
                    </button>
                    {copied && (
                      <span
                        data-evidence-copy-feedback
                        role="status"
                        style={{ position: "absolute", right: 0, top: "-1.25rem" }}
                        className="pointer-events-none whitespace-nowrap rounded bg-[var(--app-sunken)] px-1 text-[10px] leading-4 text-[var(--app-text-2)]"
                      >
                        已复制
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <button
                type="button"
                data-evidence-delete
                aria-label="删除证据卡"
                title="删除证据卡"
                onClick={() =>
                  void useAiEntryStore.getState().deleteEvidenceCard(card.evidenceId)
                }
                className="shrink-0 rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 浏览器动作中文标签（确认卡展示）。 */
const BROWSER_CONFIRM_ACTION_LABELS: Record<string, string> = {
  click: "点击",
  type: "输入",
  download: "下载",
};

/**
 * 待确认浏览器动作确认卡（票 2.2 / design D4）：
 * 展示目标 selector / 元素文本 / 目标 URL / 数据外发摘要；确认调
 * `browser_pending_action_confirm`，拒绝调 `browser_pending_action_reject`；
 * download 另含目的地选择（默认 downloads，可选 inbox）。
 * Esc：有确认卡时先拒绝 / 关闭最上方卡片（不继续触发 ⌘K 浮层 / 侧栏关闭）。
 */
function BrowserConfirmPanel() {
  const actions = useAiEntryStore((s) => s.pendingBrowserActions);
  const [destinations, setDestinations] = useState<Record<string, string>>({});

  useEffect(() => {
    void useAiEntryStore.getState().loadBrowserActions();
  }, []);

  useEffect(() => {
    if (actions.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const first = actions[0];
      if (!first) return;
      e.preventDefault();
      e.stopPropagation();
      void useAiEntryStore.getState().rejectBrowserAction(first.id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [actions]);

  if (actions.length === 0) return null;

  return (
    <div
      data-browser-confirm-list
      className="flex shrink-0 flex-col gap-1 border-b border-[var(--app-border)] px-2 py-1"
    >
      <div className="text-xs text-[var(--app-text-3)]">待确认浏览器动作</div>
      {actions.map((a) => {
        const destination = destinations[a.id] ?? "downloads";
        return (
          <div
            key={a.id}
            data-browser-confirm-card
            data-browser-confirm-id={a.id}
            data-browser-confirm-action={a.action}
            className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-2.5 py-1.5"
          >
            <div className="flex items-center gap-1">
              <span
                data-browser-confirm-action
                className="text-xs font-medium text-[var(--app-text)]"
              >
                {BROWSER_CONFIRM_ACTION_LABELS[a.action] ?? a.action}
              </span>
              <span className="truncate text-[10px] text-[var(--app-text-3)]">
                {a.id}
              </span>
            </div>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px] leading-snug">
              <dt className="text-[var(--app-text-3)]">目标</dt>
              <dd
                data-browser-confirm-selector
                className="min-w-0 break-all text-[var(--app-text-2)]"
              >
                {a.selector || "—"}
              </dd>
              <dt className="text-[var(--app-text-3)]">元素文本</dt>
              <dd
                data-browser-confirm-target-text
                className="min-w-0 break-words text-[var(--app-text-2)]"
              >
                {a.targetText || "—"}
              </dd>
              <dt className="text-[var(--app-text-3)]">目标 URL</dt>
              <dd
                data-browser-confirm-url
                className="min-w-0 break-all text-[var(--app-text-2)]"
              >
                {a.targetUrl || a.url || "—"}
              </dd>
              <dt className="text-[var(--app-text-3)]">数据外发</dt>
              <dd
                data-browser-confirm-payload
                className="min-w-0 break-words text-[var(--app-text-2)]"
              >
                {a.payloadSummary || "—"}
              </dd>
            </dl>
            {a.action === "download" && (
              <label className="mt-1 flex items-center gap-1 text-[11px] text-[var(--app-text-2)]">
                目的地
                <select
                  data-browser-confirm-destination
                  value={destination}
                  onChange={(e) =>
                    setDestinations((prev) => ({
                      ...prev,
                      [a.id]: e.target.value,
                    }))
                  }
                  className="rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-1 py-0.5 text-[11px] text-[var(--app-text)]"
                >
                  <option value="downloads">下载目录</option>
                  <option value="inbox">inbox 暂存</option>
                </select>
              </label>
            )}
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                data-browser-confirm-ok
                onClick={() =>
                  void useAiEntryStore
                    .getState()
                    .confirmBrowserAction(
                      a.id,
                      a.action === "download" ? destination : undefined,
                    )
                }
                className="rounded-md bg-[var(--app-accent-fill)] px-2.5 py-1 text-xs font-medium text-[var(--app-on-accent)]"
              >
                确认
              </button>
              <button
                type="button"
                data-browser-confirm-cancel
                onClick={() =>
                  void useAiEntryStore
                    .getState()
                    .rejectBrowserAction(a.id)
                }
                className="rounded-md bg-[var(--app-sunken)] px-2.5 py-1 text-xs text-[var(--app-text-2)]"
              >
                拒绝
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 浏览器任务面板（票 3.1 / design §D6）：列表 + 步骤日志展开 + 取消；无自动重放。 */
function BrowserTaskPanel() {
  const tasks = useAiEntryStore((s) => s.browserTasks);
  const loading = useAiEntryStore((s) => s.browserTasksLoading);
  const [expanded, setExpanded] = useState<string | null>(null);

  if (tasks.length === 0 && !loading) {
    return (
      <div
        data-browser-task-panel
        data-empty="true"
        className="shrink-0 border-b border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-3)]"
      >
        <div data-browser-task-empty>暂无浏览器任务</div>
      </div>
    );
  }

  return (
    <div
      data-browser-task-panel
      className="shrink-0 border-b border-[var(--app-border)] px-2 py-1"
    >
      <div className="mb-0.5 text-xs text-[var(--app-text-3)]">浏览器任务</div>
      <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {tasks.map((task: BrowserTaskRecord) => {
          const open = expanded === task.id;
          const running = task.status === "running";
          return (
            <div
              key={task.id}
              data-browser-task-item
              data-browser-task-id={task.id}
              data-browser-task-status={task.status}
              className="rounded border border-[var(--app-border)]"
            >
              <button
                type="button"
                data-browser-task-toggle
                aria-expanded={open}
                onClick={() => setExpanded(open ? null : task.id)}
                className="flex w-full items-center gap-1 px-1.5 py-1 text-left"
                title={task.goal || task.title}
              >
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--app-text-2)]">
                  {task.title || "浏览器任务"}
                </span>
                <span className="shrink-0 text-[10px] text-[var(--app-text-3)]">
                  {task.steps.length} 步
                </span>
                <span
                  data-browser-task-status-label
                  className="shrink-0 text-[10px] text-[var(--app-text-3)]"
                >
                  {browserTaskStatusLabel(task.status)}
                </span>
              </button>
              {(running || task.status === "paused") && (
                <div className="flex justify-end gap-1 px-1.5 pb-1">
                  {running && (
                    <button
                      type="button"
                      data-browser-task-pause
                      onClick={() =>
                        void useAiEntryStore.getState().pauseBrowserTask(task.id)
                      }
                      className="rounded px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      暂停
                    </button>
                  )}
                  {task.status === "paused" && (
                    <button
                      type="button"
                      data-browser-task-resume
                      onClick={() =>
                        void useAiEntryStore
                          .getState()
                          .resumeBrowserTask(task.id)
                      }
                      className="rounded px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                    >
                      继续
                    </button>
                  )}
                  <button
                    type="button"
                    data-browser-task-cancel
                    onClick={() =>
                      void useAiEntryStore.getState().cancelBrowserTask(task.id)
                    }
                    className="rounded px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                  >
                    取消
                  </button>
                </div>
              )}
              {open && (
                <div
                  data-browser-task-steps
                  className="flex flex-col gap-0.5 border-t border-[var(--app-border)] px-1.5 py-1"
                >
                  {task.steps.map((step) => (
                    <div
                      key={step.index}
                      data-browser-task-step
                      data-browser-task-step-tool={step.tool}
                      data-browser-task-step-status={step.status}
                      className="flex items-center gap-1 text-[10px]"
                    >
                      <span className="shrink-0 text-[var(--app-text-3)]">
                        #{step.index}
                      </span>
                      <span className="min-w-0 truncate text-[var(--app-text-2)]">
                        {step.tool}
                      </span>
                      {step.tabId && (
                        <span className="min-w-0 truncate text-[var(--app-text-3)]">
                          {step.tabId}
                        </span>
                      )}
                      <span
                        className={`shrink-0 ${
                          step.status === "ok"
                            ? "text-[var(--app-text-3)]"
                            : "text-[var(--app-danger)]"
                        }`}
                      >
                        {step.status}
                      </span>
                      <span className="ml-auto shrink-0 text-[var(--app-text-3)]">
                        {step.elapsedMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 修改建议卡（票 2.6/2.7）：before/after、接受 / 拒绝（batch 按 hunk 独立），不受确认密度影响。 */
function SuggestionCards() {
  const suggestions = useAiEntryStore((s) => s.suggestions);
  if (suggestions.length === 0) return null;
  return (
    <div
      data-suggestion-list
      className="shrink-0 border-b border-[var(--app-border)] px-2 py-1"
    >
      <div className="mb-0.5 text-xs text-[var(--app-text-3)]">修改建议</div>
      <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {suggestions.map((s: SuggestionRecord) => {
          const pending = s.status === "pending";
          const hunks = s.hunks ?? [];
          const isBatch = hunks.length > 1;
          return (
            <div
              key={s.turnId}
              data-suggestion-card
              data-suggestion-id={s.id}
              data-suggestion-turn={s.turnId}
              data-suggestion-status={s.status}
              className="rounded border border-[var(--app-border)] px-1.5 py-1 text-xs"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[var(--app-text-2)]">修改建议</span>
                <span
                  data-suggestion-status-label
                  className="text-[10px] text-[var(--app-text-3)]"
                >
                  {suggestionStatusLabel(s.status)}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--app-text-3)]">
                修改前
              </div>
              <div
                data-suggestion-before
                className="whitespace-pre-wrap break-words text-[var(--app-text-3)] line-through"
              >
                {s.beforeText}
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--app-text-3)]">
                修改后
              </div>
              <div
                data-suggestion-after
                className="whitespace-pre-wrap break-words text-[var(--app-text)]"
              >
                {s.afterText}
              </div>
              {isBatch ? (
                <div className="mt-1 flex flex-col gap-1">
                  {hunks.map((h) => (
                    <div
                      key={h.id}
                      data-suggestion-hunk
                      data-suggestion-hunk-id={h.id}
                      data-suggestion-hunk-status={h.status}
                      className="rounded border border-[var(--app-border)] px-1 py-0.5"
                    >
                      <div
                        data-suggestion-hunk-before
                        className="text-[10px] text-[var(--app-text-3)] line-through"
                      >
                        {h.beforeText}
                      </div>
                      <div
                        data-suggestion-hunk-after
                        className="text-[10px] text-[var(--app-text)]"
                      >
                        {h.afterText}
                      </div>
                      {h.status === "pending" && (
                        <div className="mt-0.5 flex gap-1">
                          <button
                            type="button"
                            data-suggestion-hunk-accept
                            onClick={() =>
                              void useAiEntryStore
                                .getState()
                                .acceptSuggestion(s.turnId, h.id)
                            }
                            className="rounded px-1 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                          >
                            接受此项
                          </button>
                          <button
                            type="button"
                            data-suggestion-hunk-reject
                            onClick={() =>
                              void useAiEntryStore
                                .getState()
                                .rejectSuggestion(s.turnId, h.id)
                            }
                            className="rounded px-1 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                          >
                            拒绝此项
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : pending ? (
                <div className="mt-1 flex gap-1">
                  <button
                    type="button"
                    data-suggestion-accept
                    onClick={() =>
                      void useAiEntryStore
                        .getState()
                        .acceptSuggestion(s.turnId)
                    }
                    className="rounded px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                  >
                    接受
                  </button>
                  <button
                    type="button"
                    data-suggestion-reject
                    onClick={() =>
                      void useAiEntryStore
                        .getState()
                        .rejectSuggestion(s.turnId)
                    }
                    className="rounded px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                  >
                    拒绝
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 右侧 Agent 边栏（design-system §7.9）：全局列，与 pane 根并列，不进分栏树。
 * 宽度默认 --agent-sidebar-width，拖拽钳制在 [min, max] 并写入 localStorage。
 */
export default function AgentSidebar() {
  const open = useAiEntryStore((s) => s.agentSidebarOpen);
  const sessions = useAiEntryStore((s) => s.sessions);
  const activeSessionId = useAiEntryStore((s) => s.activeSessionId);
  const runningSessionId = useAiEntryStore((s) => s.runningSessionId);
  const turnProgress = useAiEntryStore((s) => s.turnProgress);
  const activeTitle = useAiEntryStore((s) => selectActiveSession(s)?.title ?? "");
  const rootRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !open) return;
    const stored = readStoredWidth();
    if (stored !== null) el.style.width = `${stored}px`;
    return () => {
      el.style.width = "";
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    void useAiEntryStore.getState().loadEvidenceCards();
    void useAiEntryStore.getState().loadSuggestions();
    void useAiEntryStore.getState().loadBrowserTasks();
  }, [open]);

  const onPointerDown = useCallback((e: ReactPointerEvent) => {
    const el = rootRef.current;
    if (!el) return;
    e.preventDefault();
    dragState.current = {
      startX: e.clientX,
      startWidth: el.getBoundingClientRect().width,
    };
    const move = (ev: PointerEvent) => {
      const state = dragState.current;
      if (!state) return;
      const style = getComputedStyle(el);
      const rawMin = style.getPropertyValue("--agent-sidebar-min-width");
      const rawMax = style.getPropertyValue("--agent-sidebar-max-width");
      const min = rawMin ? Number(rawMin.replace("px", "")) : NaN;
      const max = rawMax ? Number(rawMax.replace("px", "")) : NaN;
      const delta = state.startX - ev.clientX;
      const lower = Number.isFinite(min) && min > 0 ? min : 0;
      const upper = Number.isFinite(max) && max > 0 ? max : Infinity;
      const next = Math.min(upper, Math.max(lower, state.startWidth + delta));
      el.style.width = `${Math.round(next)}px`;
    };
    const up = () => {
      dragState.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const width = rootRef.current?.getBoundingClientRect().width;
      if (width) {
        try {
          window.localStorage.setItem(
            WIDTH_STORAGE_KEY,
            String(Math.round(width)),
          );
        } catch {
          // localStorage 不可用时宽度仅在会话内保留。
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  if (!open) return null;

  const ordered = Object.values(sessions).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );

  return (
    <div
      ref={rootRef}
      data-agent-sidebar
      data-testid="agent-sidebar"
      className="agent-sidebar"
      style={{ width: "var(--agent-sidebar-width)" }}
    >
      <div
        data-agent-sidebar-resize
        onPointerDown={onPointerDown}
        className="agent-sidebar-resize"
      />
      <div className="agent-sidebar-header flex shrink-0 items-center gap-1 border-b border-[var(--app-border)] px-2 py-1">
        <span className="text-xs font-medium text-[var(--app-text)]">AI</span>
        <span
          className="ml-1 truncate text-xs text-[var(--app-text-3)]"
          title={activeTitle}
        >
          {activeTitle}
        </span>
        <button
          type="button"
          data-agent-sidebar-close
          aria-label="收起右侧 Agent 边栏"
          title="收起（⌘⇧A）"
          onClick={() => useAiEntryStore.getState().closeAgentSidebar()}
          className="ml-auto rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div
        data-agent-session-bar
        className="flex shrink-0 flex-col gap-0.5 border-b border-[var(--app-border)] px-1.5 py-1"
      >
        <button
          type="button"
          data-testid="agent-session-new"
          aria-label="新建会话"
          title="新建会话"
          onClick={() => useAiEntryStore.getState().createSession()}
          className="inline-flex items-center gap-1 self-start rounded px-1.5 py-0.5 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text)]"
        >
          <Icon name="plus" size={12} />
          新会话
        </button>
        {ordered.map((s) => (
          <SessionItem
            key={s.id}
            id={s.id}
            title={s.title}
            active={s.id === activeSessionId}
            running={s.id === runningSessionId}
            progress={s.id === runningSessionId ? turnProgress : null}
          />
        ))}
      </div>
      <ContextChips />
      <SuggestionCards />
      <BrowserConfirmPanel />
      <BrowserTaskPanel />
      <EvidenceCardList />
      <div className="min-h-0 flex-1">
        <AiConversation />
      </div>
    </div>
  );
}
