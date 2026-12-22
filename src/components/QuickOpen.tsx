import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../stores/index";
import { invoke } from "@tauri-apps/api/core";
import { closeBrowser, setSinkPopupExempt } from "../lib/browserHost";
import { notifyApp } from "../lib/appNotice";
import { fileTypeOf, iconOfType, colorOfType } from "../lib/fileType";
import {
  buildQuickItems,
  type QuickItem,
  type QuickCommandSpec,
} from "../lib/quickOpen";
import { useShortcuts, type ShortcutDef } from "../lib/shortcuts";
import { getSurfaceItems } from "../lib/dataSurfaces/store";
import { executeCommand, hasCommand } from "../lib/commands/registry";
import type { IconName } from "../ui/icons";
import Icon from "./Icon";

/** BR-19：清站点数据命令键（固定 commands 面，两步确认）。 */
const CLEAR_DATA_KEY = "cmd:browser-clear-data";

/** 内置命令目录条目（`list_extensions` 快照 `commands[]` 元素，camelCase）。 */
interface CatalogCommand {
  id: string;
  label: string;
  icon: string;
  description: string;
  keywords: string[];
}

interface KeybindingRow {
  id?: unknown;
  command?: unknown;
}

/**
 * 键位提示从键位面派生（设计 D6）：按命令 id 经键位面 `command` 映射找到
 * keybinding 项，再从 `useShortcuts` 派生表取 chord；面未加载（回落默认表）
 * 时按展示名查默认表；无键位显示「未分配」。
 */
function shortcutForCommand(
  id: string,
  label: string,
  shortcuts: readonly ShortcutDef[],
): string {
  const bindings = getSurfaceItems<KeybindingRow>("keybindings");
  if (bindings.length > 0) {
    const binding = bindings.find((item) => item && item.command === id);
    if (binding && typeof binding.id === "string") {
      const derived = shortcuts.find((shortcut) => shortcut.id === binding.id);
      if (derived?.keys) return derived.keys;
    }
    return "未分配";
  }
  return (
    shortcuts.find((shortcut) => shortcut.label === label)?.keys || "未分配"
  );
}

interface CommandSpecContext {
  onOpenGrid: () => void;
  onOpenSettings: () => void;
  onOpenBrowser?: () => void;
  onOpenHistory?: () => void;
  onOpenBrowserSettings?: () => void;
  onRunCatalog: (id: string) => void;
  shortcuts: readonly ShortcutDef[];
}

/**
 * 命令分组数据源（票 1.1 / 设计 D4/D6）：快照目录条目优先，执行体仍走既有
 * App 回调（行为不变）；目录未覆盖的旧硬编码入口保留为回退。
 */
function buildCommandSpecs(
  catalog: CatalogCommand[],
  ctx: CommandSpecContext,
): QuickCommandSpec[] {
  const runners: Record<string, () => void> = {
    "open-grid": ctx.onOpenGrid,
    "open-settings": ctx.onOpenSettings,
    "new-browser-tab": () => ctx.onOpenBrowser?.(),
    "open-browser-history": () => ctx.onOpenHistory?.(),
  };
  const specs: QuickCommandSpec[] = catalog.map((command) => {
    const run = runners[command.id];
    return {
      key: command.id,
      label: command.label,
      description: command.description,
      keywords: command.keywords,
      hint: shortcutForCommand(command.id, command.label, ctx.shortcuts),
      icon: (command.icon || "sparkle") as IconName,
      run: run ?? (() => ctx.onRunCatalog(command.id)),
    };
  });
  const covered = new Set(catalog.map((command) => command.id));
  if (!covered.has("open-browser-history")) {
    specs.push({
      key: "cmd:history-fallback",
      label: "全局历史",
      hint: shortcutForCommand(
        "open-browser-history",
        "全局历史",
        ctx.shortcuts,
      ),
      icon: "clock",
      run: () => ctx.onOpenHistory?.(),
    });
  }
  specs.push(
    {
      key: CLEAR_DATA_KEY,
      label: "清空浏览器站点数据…",
      hint: shortcutForCommand(
        CLEAR_DATA_KEY,
        "清空浏览器站点数据…",
        ctx.shortcuts,
      ),
      icon: "refresh",
      run: () => {},
    },
    {
      key: "cmd:browser-settings",
      label: "浏览器设置",
      hint: shortcutForCommand("browser-settings", "浏览器设置", ctx.shortcuts),
      icon: "settings",
      run: () => ctx.onOpenBrowserSettings?.(),
    },
  );
  return specs;
}

/**
 * 快速打开（reading-surface-refine 6.1）。
 *
 * ⌘P / Ctrl+P 唤起，跨三类联合过滤：当前页签、最近文件、命令（网格概览 / 设置）。
 * Esc 关闭、↑↓ 选择、Enter 执行、点击执行、点遮罩（mousedown）关闭。
 *
 * 键盘在 window capture 阶段拦截并 stopPropagation，避免与 App 全局层、
 * 设置/AI 的 Esc 分层逻辑抢键（与 ShortcutOverlay 同一范式）。
 */

export interface QuickOpenProps {
  open: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onClose: () => void;
  onOpenTab: (tabId: string) => void;
  onOpenPath: (path: string) => void;
  onOpenGrid: () => void;
  onOpenSettings: () => void;
  onOpenBrowser?: () => void;
  onOpenBrowserSettings?: () => void;
  onOpenHistory?: () => void;
}

const GROUPS: Array<{ kind: QuickItem["kind"]; label: string }> = [
  { kind: "tab", label: "页签" },
  { kind: "recent", label: "最近文件" },
  { kind: "command", label: "命令" },
];

/** 命中片段高亮：查询为空时原样返回，避免无意义切分。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  if (!needle) return <>{text}</>;
  const lower = text.toLowerCase();
  const parts: Array<{ text: string; hit: boolean }> = [];
  let i = 0;
  while (i < text.length) {
    const idx = lower.indexOf(needle, i);
    if (idx === -1) {
      parts.push({ text: text.slice(i), hit: false });
      break;
    }
    if (idx > i) parts.push({ text: text.slice(i, idx), hit: false });
    parts.push({ text: text.slice(idx, idx + needle.length), hit: true });
    i = idx + needle.length;
  }
  return (
    <>
      {parts.map((p, n) =>
        p.hit ? (
          <mark
            key={n}
            className="bg-transparent font-medium text-[var(--app-accent)]"
          >
            {p.text}
          </mark>
        ) : (
          <span key={n}>{p.text}</span>
        ),
      )}
    </>
  );
}

export default function QuickOpen({
  open,
  query,
  onQueryChange,
  onClose,
  onOpenTab,
  onOpenPath,
  onOpenGrid,
  onOpenSettings,
  onOpenBrowser,
  onOpenBrowserSettings,
  onOpenHistory,
}: QuickOpenProps) {
  const tabs = useStore((s) => s.tabs);
  // 下沉弹层豁免：QuickOpen 面板悬浮于内容区之上，打开期间停用 hitTest
  // 挖除（全局失效式），否则面板在浏览器页签里点不动（晨测同因）。
  useEffect(() => {
    setSinkPopupExempt("quick-open", open);
    return () => setSinkPopupExempt("quick-open", false);
  }, [open]);
  // BR-19：清站点数据命令两步确认态。
  const [confirming, setConfirming] = useState(false);
  const recentFiles = useStore((s) => s.recentFiles);
  const inputRef = useRef<HTMLInputElement>(null);
  // 选中项与查询绑定：查询一变即回到首项，避免依赖 effect 重置。
  const [selection, setSelection] = useState({ query: "", index: 0 });

  // 内置命令目录投影（票 1.1 / 设计 D4）：⌘P 命令分组的数据源。
  // 拉一次 `list_extensions`，失败静默降级空目录（面板仍有回退硬编码入口）。
  const [catalog, setCatalog] = useState<CatalogCommand[]>([]);
  useEffect(() => {
    let cancelled = false;
    void invoke<Record<string, unknown>>("list_extensions")
      .then((result) => {
        if (cancelled || !result || !Array.isArray(result.commands)) return;
        const next: CatalogCommand[] = [];
        for (const raw of result.commands) {
          if (!raw || typeof raw !== "object") continue;
          const item = raw as Record<string, unknown>;
          if (typeof item.id !== "string" || typeof item.label !== "string") {
            continue;
          }
          next.push({
            id: item.id,
            label: item.label,
            icon: typeof item.icon === "string" ? item.icon : "",
            description:
              typeof item.description === "string" ? item.description : "",
            keywords: Array.isArray(item.keywords)
              ? item.keywords.filter((k): k is string => typeof k === "string")
              : [],
          });
        }
        setCatalog(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const shortcuts = useShortcuts();

  // 目录未覆盖时的回退：旧硬编码 6 条命令（浏览器设置 / 清站点数据保留在此）。
  const fallbackSpecs = useMemo<QuickCommandSpec[]>(
    () => [
      {
        key: "cmd:grid",
        label: "网格概览",
        hint: shortcutForCommand("open-grid", "网格概览", shortcuts),
        icon: "grid",
        run: onOpenGrid,
      },
      {
        key: "cmd:settings",
        label: "设置",
        hint: shortcutForCommand("open-settings", "设置", shortcuts),
        icon: "settings",
        run: onOpenSettings,
      },
      {
        key: "cmd:browser",
        label: "新建浏览器页签",
        hint: shortcutForCommand(
          "new-browser-tab",
          "新建浏览器页签",
          shortcuts,
        ),
        icon: "globe",
        run: () => onOpenBrowser?.(),
      },
      {
        key: CLEAR_DATA_KEY,
        label: "清空浏览器站点数据…",
        hint: shortcutForCommand(
          CLEAR_DATA_KEY,
          "清空浏览器站点数据…",
          shortcuts,
        ),
        icon: "refresh",
        run: () => {},
      },
      {
        key: "cmd:browser-settings",
        label: "浏览器设置",
        hint: shortcutForCommand("browser-settings", "浏览器设置", shortcuts),
        icon: "settings",
        run: () => onOpenBrowserSettings?.(),
      },
      {
        key: "cmd:history",
        label: "全局历史",
        hint: shortcutForCommand("open-browser-history", "全局历史", shortcuts),
        icon: "clock",
        run: () => onOpenHistory?.(),
      },
    ],
    [
      shortcuts,
      onOpenGrid,
      onOpenSettings,
      onOpenBrowser,
      onOpenHistory,
      onOpenBrowserSettings,
    ],
  );

  // 目录命令执行（票 1.1 最小路径）：id 在既有注册表已登记则 executeCommand，
  // 否则维持展示（统一执行归票 1.2，不新建 App 级分发）。
  const runCatalogCommand = useCallback((id: string) => {
    if (!hasCommand(id)) return;
    executeCommand(id, {});
  }, []);

  const allCommands = useMemo(
    () =>
      catalog.length > 0
        ? buildCommandSpecs(catalog, {
            onOpenGrid,
            onOpenSettings,
            onOpenBrowser,
            onOpenHistory,
            onOpenBrowserSettings,
            onRunCatalog: runCatalogCommand,
            shortcuts,
          })
        : fallbackSpecs,
    [
      catalog,
      fallbackSpecs,
      runCatalogCommand,
      shortcuts,
      onOpenGrid,
      onOpenSettings,
      onOpenBrowser,
      onOpenHistory,
      onOpenBrowserSettings,
    ],
  );

  const items = useMemo(
    () => buildQuickItems(tabs, recentFiles, allCommands, query),
    [tabs, recentFiles, allCommands, query],
  );

  const { groups, indexByKey } = useMemo(() => {
    const groups = GROUPS.map((g) => ({
      ...g,
      items: items.filter((it) => it.kind === g.kind),
    })).filter((g) => g.items.length > 0);
    const indexByKey = new Map<string, number>();
    let i = 0;
    for (const g of groups) {
      for (const item of g.items) indexByKey.set(item.key, i++);
    }
    return { groups, indexByKey };
  }, [items]);

  const active =
    selection.query === query
      ? Math.min(selection.index, Math.max(0, items.length - 1))
      : 0;

  const prevOpenRef = useRef(open);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setSelection({ query, index: 0 });
    }
    prevOpenRef.current = open;
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const runItem = useCallback(
    (item: QuickItem | undefined) => {
      if (!item) return;
      // BR-19：清站点数据命令两步确认——第一次 Enter 只进确认态不执行。
      if (item.key === CLEAR_DATA_KEY) {
        setConfirming(true);
        return;
      }
      if (item.kind === "tab") onOpenTab(item.tabId);
      else if (item.kind === "recent") onOpenPath(item.path);
      else item.run();
      onClose();
    },
    [onOpenTab, onOpenPath, onClose],
  );

  // BR-19 确认态执行：清数据 → 已创建 browser 页签销毁（切回自动重建）→ 提示。
  const confirmClearSiteData = useCallback(() => {
    setConfirming(false);
    void (async () => {
      try {
        await invoke("browser_clear_site_data");
        const st = useStore.getState();
        for (const t of Object.values(st.tabs)) {
          if (t.fileKind === "browser") void closeBrowser(t.id);
        }
        notifyApp("浏览器站点数据已清空，页签将在切回时重载");
      } catch (e) {
        notifyApp("清空浏览器站点数据失败");
        console.error("[quick-open] clear site data failed", e);
      }
      onClose();
    })();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (confirming) {
          setConfirming(false);
          return;
        }
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelection((s) => ({
          query,
          index: Math.min(s.index + 1, items.length - 1),
        }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelection((s) => ({ query, index: Math.max(s.index - 1, 0) }));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (confirming) {
          // 确认态：仍停在清数据命令上再按 Enter 才执行；移开则回到普通执行。
          if (items[active]?.key === CLEAR_DATA_KEY) confirmClearSiteData();
          else {
            setConfirming(false);
            runItem(items[active]);
          }
        } else {
          runItem(items[active]);
        }
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [
    open,
    items,
    active,
    query,
    confirming,
    confirmClearSiteData,
    onClose,
    onOpenTab,
    onOpenPath,
    runItem,
  ]);

  if (!open) return null;

  return (
    <div
      data-testid="quick-open"
      role="dialog"
      aria-label="快速打开"
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 p-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-[560px] max-w-full overflow-hidden rounded-[var(--radius-12)] border border-[var(--app-border)] bg-[var(--app-bg)] [box-shadow:var(--shadow-panel)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--app-border)] px-3 py-2.5">
          <Icon name="search" size={18} className="text-[var(--app-text-3)]" />
          <input
            ref={inputRef}
            data-testid="quick-open-input"
            value={query}
            onChange={(e) => {
              setConfirming(false);
              onQueryChange(e.target.value);
            }}
            placeholder="搜索页签、最近文件与命令…"
            className="min-w-0 flex-1 bg-transparent text-sm text-[var(--app-text)] outline-none placeholder:text-[var(--app-text-3)]"
          />
          <kbd className="shrink-0 rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-[11px] text-[var(--app-text-2)]">
            Esc
          </kbd>
        </div>

        <div
          className="max-h-[52vh] overflow-y-auto py-1"
          aria-label="快速打开结果"
        >
          {items.length === 0 && (
            <div
              data-testid="quick-open-empty"
              className="px-3 py-6 text-center text-sm text-[var(--app-text-3)]"
            >
              没有匹配的结果
            </div>
          )}

          {groups.map((group) => (
            <section
              key={group.kind}
              data-quick-group={group.kind}
              className="mb-1 last:mb-0"
            >
              <h3 className="px-3 py-1 text-[11px] font-medium text-[var(--app-text-3)]">
                {group.label}
              </h3>
              {group.items.map((item) => {
                const index = indexByKey.get(item.key) ?? 0;
                const isActive = index === active;
                const icon =
                  item.kind === "command"
                    ? item.icon
                    : iconOfType(fileTypeOf(item.path));
                const color =
                  item.kind === "command"
                    ? "var(--app-accent)"
                    : colorOfType(fileTypeOf(item.path));
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid="quick-open-row"
                    data-quick-kind={item.kind}
                    data-quick-id={item.key}
                    data-active={isActive ? "true" : "false"}
                    aria-current={isActive ? "true" : undefined}
                    onMouseEnter={() => setSelection({ query, index })}
                    onClick={() => runItem(item)}
                    className={`flex w-full items-center gap-2 rounded-[var(--radius-6)] px-3 py-1.5 text-left text-sm text-[var(--app-text)] ${
                      isActive ? "bg-[var(--app-accent-soft)]" : ""
                    }`}
                  >
                    <Icon name={icon} size={18} color={color} />
                    <span className="min-w-0 flex-1 truncate">
                      <Highlight
                        text={item.kind === "command" ? item.label : item.title}
                        query={query}
                      />
                      {item.kind === "command" && (
                        <span
                          data-testid="quick-open-subtitle"
                          className="ml-2 text-[11px] text-[var(--app-text-3)]"
                        >
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.kind === "command" && (
                      <kbd className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-[11px] text-[var(--app-text-3)]">
                        {item.hint}
                      </kbd>
                    )}
                    {item.kind !== "command" && item.path && (
                      <span className="shrink-0 text-[11px] text-[var(--app-text-3)]">
                        {item.path}
                      </span>
                    )}
                  </button>
                );
              })}
            </section>
          ))}
        </div>
        {confirming && (
          <div
            data-testid="quick-open-confirm-clear"
            className="border-t border-[var(--app-border)] px-4 py-2 text-[12px] text-[var(--app-danger)]"
          >
            再按 Enter 确认清空浏览器站点数据（Esc 取消）
          </div>
        )}
      </div>
    </div>
  );
}
