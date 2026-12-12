import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../stores/index";
import { isTauriEnv } from "../utils/tauri";
import type { IconName } from "../ui/icons";
import Icon from "./Icon";

/**
 * 全局历史对话框（BR-8，browser-history-session 票 2）。
 *
 * ⌘Y 唤起：按 URL / 标题搜索、点击或回车在新建浏览器页签打开、
 * 删除单条、清空全部。浮层范式与 QuickOpen 一致（window capture 拦键、
 * Esc 关闭、点遮罩关闭）。
 */

interface HistoryEntry {
  url: string;
  title: string;
  visitedAt: string;
}

export interface BrowserHistoryDialogProps {
  open: boolean;
  onClose: () => void;
  /** 独立原生小窗模式（?window=history）：无遮罩、条目跨窗口广播打开。 */
  standalone?: boolean;
}

/** RFC3339（秒级）→ `MM-DD HH:mm` 展示；解析失败原样返回。 */
function formatTime(rfc3339: string): string {
  const date = new Date(rfc3339);
  if (Number.isNaN(date.getTime())) return rfc3339;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function BrowserHistoryDialog({
  open,
  onClose,
  standalone = false,
}: BrowserHistoryDialogProps) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState({ query: "", index: 0 });

  const reload = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      const list = await invoke<HistoryEntry[]>("browser_history_list");
      // 磁盘序为最旧在前，展示最新在前
      setEntries([...list].reverse());
    } catch (e) {
      console.error("[browser] history load failed", e);
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter(
      (e) =>
        e.url.toLowerCase().includes(needle) ||
        e.title.toLowerCase().includes(needle),
    );
  }, [entries, query]);

  const active =
    selection.query === query
      ? Math.min(selection.index, Math.max(0, filtered.length - 1))
      : 0;

  const openEntry = useCallback(
    (entry: HistoryEntry) => {
      if (standalone) {
        // 独立历史小窗：跨窗口广播，由主窗口新建浏览器页签。
        void import("@tauri-apps/api/event").then(({ emit }) => {
          void emit("browser-history-open-url", entry.url);
        });
        onClose();
        return;
      }
      useStore.getState().newBrowserTab(entry.url);
      onClose();
    },
    [onClose, standalone],
  );

  const removeEntry = useCallback(async (entry: HistoryEntry) => {
    if (!isTauriEnv()) return;
    try {
      await invoke("browser_history_remove", {
        url: entry.url,
        visitedAt: entry.visitedAt,
      });
      setEntries((list) =>
        list.filter(
          (e) => !(e.url === entry.url && e.visitedAt === entry.visitedAt),
        ),
      );
    } catch (e) {
      console.error("[browser] history remove failed", e);
    }
  }, []);

  const clearAll = useCallback(async () => {
    if (!isTauriEnv()) return;
    try {
      await invoke("browser_history_clear");
      setEntries([]);
    } catch (e) {
      console.error("[browser] history clear failed", e);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelection((s) => ({
          query,
          index: Math.min(s.index + 1, filtered.length - 1),
        }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelection((s) => ({ query, index: Math.max(s.index - 1, 0) }));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const item = filtered[active];
        if (item) openEntry(item);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open, filtered, active, query, onClose, openEntry]);

  if (!open) return null;

  return (
    <div
      data-testid="browser-history"
      role="dialog"
      aria-label="全局历史"
      className={
        standalone
          ? // DOM 圆角裁剪（WKWebView 跨进程合成层不吃宿主 masksToBounds，
            // 圆角只能由 DOM 自裁）+ 透明 webview 底透出窗口透明背景
            "flex h-screen w-screen flex-col overflow-hidden rounded-[var(--radius-12)] bg-[var(--app-bg)]"
          : "fixed inset-0 z-[70] flex items-start justify-center bg-black/30 p-4 pt-[12vh]"
      }
      onMouseDown={(e) => {
        if (!standalone && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={
          standalone
            ? "flex min-h-0 flex-1 flex-col overflow-hidden border-[var(--app-border)] bg-[var(--app-bg)]"
            : "w-[560px] max-w-full overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] shadow-2xl"
        }
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--app-border)] px-3 py-2.5">
          <Icon name="clock" size={18} className="text-[var(--app-text-3)]" />
          <input
            ref={inputRef}
            data-testid="browser-history-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索访问过的网址与标题…"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--app-text)] outline-none placeholder:text-[var(--app-text-3)]"
          />
          <button
            type="button"
            data-testid="browser-history-clear"
            title="清空全部历史"
            aria-label="清空全部历史"
            onClick={() => void clearAll()}
            disabled={entries.length === 0}
            className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-[11px] text-[var(--app-text-2)] hover:text-[var(--app-chrome-hover)] disabled:opacity-40 disabled:pointer-events-none"
          >
            清空
          </button>
          <kbd className="shrink-0 rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-[11px] text-[var(--app-text-3)]">
            Esc
          </kbd>
        </div>

        <div
          className={
            standalone
              ? "min-h-0 flex-1 overflow-y-auto py-1"
              : "max-h-[52vh] overflow-y-auto py-1"
          }
          aria-label="全局历史列表"
        >
          {filtered.length === 0 && (
            <div
              data-testid="browser-history-empty"
              className="px-3 py-6 text-center text-sm text-[var(--app-text-3)]"
            >
              {query ? "没有匹配的历史" : "暂无访问历史"}
            </div>
          )}

          {filtered.map((entry, i) => {
            const isActive = i === active;
            return (
              <div
                key={`${entry.url}\u0000${entry.visitedAt}`}
                data-testid="browser-history-row"
                data-active={isActive ? "true" : "false"}
                className={`group flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${
                  isActive ? "bg-[var(--app-accent-soft)]" : ""
                }`}
                onMouseEnter={() => setSelection({ query, index: i })}
                onClick={() => openEntry(entry)}
                role="button"
                tabIndex={-1}
              >
                <Icon
                  name="globe"
                  size={14}
                  className="shrink-0 text-[var(--app-accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--app-text)]">
                    {entry.title || entry.url}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--app-text-3)]">
                    {entry.title ? entry.url : ""}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] text-[var(--app-text-3)]">
                  {formatTime(entry.visitedAt)}
                </span>
                <button
                  type="button"
                  data-testid="browser-history-remove"
                  title="删除该条"
                  aria-label={`删除 ${entry.url}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeEntry(entry);
                  }}
                  className="shrink-0 rounded p-0.5 text-[var(--app-text-3)] opacity-0 hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] group-hover:opacity-100"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
