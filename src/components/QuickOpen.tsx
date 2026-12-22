import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../stores/index";
import { invoke } from "@tauri-apps/api/core";
import { closeBrowser, setSinkPopupExempt } from "../lib/browserHost";
import { notifyApp } from "../lib/appNotice";
import { fileTypeOf, iconOfType, colorOfType } from "../lib/fileType";
import {
  buildQuickItems,
  evaluateContexts,
  needsConfirm,
  type QuickContextSnapshot,
  type QuickItem,
  type QuickCommandSpec,
} from "../lib/quickOpen";
import { useShortcuts, type ShortcutDef } from "../lib/shortcuts";
import { getActiveEditorView } from "../editors/editorRef";
import { getSurfaceItems } from "../lib/dataSurfaces/store";
import {
  executeCommand,
  listCommands,
  registerCommand,
  unregisterCommand,
  type CommandContextKind,
  type CommandDef,
} from "../lib/commands/registry";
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
  pluginId?: string;
  source?: "builtin" | "plugin";
  contexts?: CommandContextKind[];
  priority?: number;
  execution?: "host" | "skill";
  confirmation?: string;
  hostCommand?: string;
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
  shortcuts: readonly ShortcutDef[];
}

/**
 * 命令分组数据源（票 1.1 / 设计 D4/D6）：目录条目 + 回退硬编码入口统一注册进
 * registry（mount 注册、unmount 注销），执行统一走 executeCommand（票 1.2）。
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
    // host 型插件命令经 hostCommand 派发到宿主命令（X-5 / D3）：走统一注册表
    // 执行被引用的宿主命令（如 open-settings）；其余插件条目仍执行自身 id。
    const dispatchId =
      command.source === "plugin" &&
      command.execution === "host" &&
      command.hostCommand
        ? command.hostCommand
        : command.id;
    return {
      key: command.id,
      label: command.label,
      description: command.description,
      keywords: command.keywords,
      hint: shortcutForCommand(command.id, command.label, ctx.shortcuts),
      icon: (command.icon || "sparkle") as IconName,
      run: () => executeCommand(dispatchId, {}),
      source: command.source ?? "builtin",
      pluginId: command.pluginId,
      contexts: command.contexts,
      execution: command.execution,
      confirmation: command.confirmation,
      hostCommand: command.hostCommand,
    };
  });
  const covered = new Set(catalog.map((command) => command.id));
  // 回退去重按「目录命令 id」判重（显示 key 是 cmd:* 命名空间，与目录 id 永不相等）。
  const pushFallback = (spec: QuickCommandSpec, catalogId: string) => {
    if (!covered.has(catalogId)) specs.push(spec);
  };
  pushFallback(
    {
      key: "cmd:grid",
      label: "网格概览",
      hint: shortcutForCommand("open-grid", "网格概览", ctx.shortcuts),
      icon: "grid",
      run: () => executeCommand("open-grid", {}),
      source: "builtin",
    },
    "open-grid",
  );
  pushFallback(
    {
      key: "cmd:settings",
      label: "设置",
      hint: shortcutForCommand("open-settings", "设置", ctx.shortcuts),
      icon: "settings",
      run: () => executeCommand("open-settings", {}),
      source: "builtin",
    },
    "open-settings",
  );
  pushFallback(
    {
      key: "cmd:browser",
      label: "新建浏览器页签",
      hint: shortcutForCommand(
        "new-browser-tab",
        "新建浏览器页签",
        ctx.shortcuts,
      ),
      icon: "globe",
      run: () => executeCommand("new-browser-tab", {}),
      source: "builtin",
    },
    "new-browser-tab",
  );
  pushFallback(
    {
      key: "cmd:history-fallback",
      label: "全局历史",
      hint: shortcutForCommand(
        "open-browser-history",
        "全局历史",
        ctx.shortcuts,
      ),
      icon: "clock",
      run: () => executeCommand("open-browser-history", {}),
      source: "builtin",
    },
    "open-browser-history",
  );
  pushFallback(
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
      source: "builtin",
    },
    CLEAR_DATA_KEY,
  );
  pushFallback(
    {
      key: "cmd:browser-settings",
      label: "浏览器设置",
      hint: shortcutForCommand("browser-settings", "浏览器设置", ctx.shortcuts),
      icon: "settings",
      run: () => executeCommand("browser-settings", {}),
      source: "builtin",
    },
    "browser-settings",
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
  // 票 1.3 / A-2.8：host 命令确认卡态——记录待确认的命令项，确认后才执行。
  const [pendingCommand, setPendingCommand] = useState<QuickItem | null>(null);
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
            pluginId: typeof item.pluginId === "string" ? item.pluginId : undefined,
            source:
              item.source === "plugin" ? ("plugin" as const) : ("builtin" as const),
            contexts: Array.isArray(item.contexts)
              ? (item.contexts.filter((c): c is CommandContextKind => {
                  return (
                    c === "document" ||
                    c === "selection" ||
                    c === "editor" ||
                    c === "workspace" ||
                    c === "browser" ||
                    c === "always"
                  );
                }) as CommandContextKind[])
              : undefined,
            priority: typeof item.priority === "number" ? item.priority : undefined,
            execution:
              item.execution === "host" || item.execution === "skill"
                ? item.execution
                : undefined,
            confirmation:
              typeof item.confirmation === "string" && item.confirmation.trim()
                ? item.confirmation
                : undefined,
            hostCommand:
              typeof item.hostCommand === "string" && item.hostCommand.trim()
                ? item.hostCommand
                : undefined,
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

  // 既有 6 条命令的执行体（票 1.2 统一执行）：mount 注册进 registry、unmount
  // 注销，避免全局泄漏；目录命令与插件命令同表注册，执行统一走 executeCommand。
  useEffect(() => {
    const defs = [
      {
        id: "open-grid",
        label: "网格概览",
        icon: "grid",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => onOpenGrid(),
      },
      {
        id: "open-settings",
        label: "设置",
        icon: "settings",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => onOpenSettings(),
      },
      {
        id: "new-browser-tab",
        label: "新建浏览器页签",
        icon: "globe",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => onOpenBrowser?.(),
      },
      {
        id: "open-browser-history",
        label: "全局历史",
        icon: "clock",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => onOpenHistory?.(),
      },
      {
        id: "browser-settings",
        label: "浏览器设置",
        icon: "settings",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => onOpenBrowserSettings?.(),
      },
      {
        id: CLEAR_DATA_KEY,
        label: "清空浏览器站点数据…",
        icon: "refresh",
        scope: "global" as const,
        source: "builtin" as const,
        run: () => {},
      },
    ];
    for (const def of defs) registerCommand(def);
    return () => {
      for (const def of defs) unregisterCommand(def.id);
    };
  }, [
    onOpenGrid,
    onOpenSettings,
    onOpenBrowser,
    onOpenHistory,
    onOpenBrowserSettings,
  ]);

  // 目录命令（含插件命令）注册进统一注册表：同 id 冲突由 priority 裁决。
  // 内置目录条目与已注册的内置执行体是同一命令（投影），跳过不覆盖执行体；
  // 其余（含插件命令）全部进注册表，让冲突裁决与告警在注册表内完成。
  useEffect(() => {
    const owned = new Set<CommandDef>();
    const ids = new Set<string>();
    for (const command of catalog) {
      const source = command.source ?? "builtin";
      const existing = listCommands().find((c) => c.id === command.id);
      if (
        existing &&
        (existing.source ?? "builtin") === "builtin" &&
        source === "builtin"
      ) {
        continue;
      }
      const def: CommandDef = {
        id: command.id,
        label: command.label,
        icon: command.icon || "sparkle",
        scope: "global",
        source,
        pluginId: command.pluginId,
        description: command.description,
        keywords: command.keywords,
        contexts: command.contexts,
        priority: command.priority,
        run: () => {},
      };
      registerCommand(def);
      owned.add(def);
      ids.add(def.id);
    }
    return () => {
      for (const id of ids) {
        const current = listCommands().find((c) => c.id === id);
        if (current && owned.has(current)) unregisterCommand(id);
      }
    };
  }, [catalog]);

  // 面板条目同 id 冲突按 priority 裁决（与注册表同一规则：高者胜、同优先取先到者），
  // 避免落选者出现在面板（A-2.3 / 设计 D4）。
  const effectiveCatalog = useMemo(() => {
    const byId = new Map<string, CatalogCommand>();
    for (const command of catalog) {
      const existing = byId.get(command.id);
      if (
        !existing ||
        (command.priority ?? 0) > (existing.priority ?? 0)
      ) {
        byId.set(command.id, command);
      }
    }
    return Array.from(byId.values());
  }, [catalog]);

  const allCommands = useMemo(
    () =>
      buildCommandSpecs(effectiveCatalog, {
        onOpenGrid,
        onOpenSettings,
        onOpenBrowser,
        onOpenHistory,
        onOpenBrowserSettings,
        shortcuts,
      }),
    [
      effectiveCatalog,
      shortcuts,
      onOpenGrid,
      onOpenSettings,
      onOpenBrowser,
      onOpenHistory,
      onOpenBrowserSettings,
    ],
  );

  // when 求值快照（设计 D6）：场景 / 选区 / 活动页签类型。
  // 选区取 CM 状态而非 DOM selection：⌘P 打开后输入框聚焦会清空 DOM 选区，
  // 但编辑器选区仍在（用户先选中再唤起面板是常见路径）。
  const scene = useStore((s) => s.scene);
  const activeTabId = useStore((s) => s.activeTabId);
  const activeTab = activeTabId ? tabs[activeTabId] : undefined;
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    if (!open) return;
    const read = () => {
      const view = getActiveEditorView();
      const main = view?.state.selection.main;
      setHasSelection(!!main && !main.empty);
    };
    read();
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [open]);

  const contextSnapshot = useMemo<QuickContextSnapshot>(
    () => ({
      scene,
      hasSelection,
      activeTabKind: activeTab ? activeTab.fileKind : null,
      editorMode: activeTab?.editorMode ?? "preview",
    }),
    [scene, hasSelection, activeTab],
  );

  const items = useMemo(
    () => buildQuickItems(tabs, recentFiles, allCommands, query, contextSnapshot),
    [tabs, recentFiles, allCommands, query, contextSnapshot],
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
      // 上下文不满足的命令禁用：Enter / 点击都不执行（设计 D6）。
      if (item.kind === "command" && item.disabled) return;
      // BR-19：清站点数据命令两步确认——第一次 Enter 只进确认态不执行。
      if (item.key === CLEAR_DATA_KEY) {
        setConfirming(true);
        return;
      }
      // 票 1.3 / A-2.8：host 命令带 confirmation → 先弹确认卡，确认后才执行。
      if (needsConfirm(item)) {
        setPendingCommand(item);
        return;
      }
      if (item.kind === "tab") onOpenTab(item.tabId);
      else if (item.kind === "recent") onOpenPath(item.path);
      else item.run();
      onClose();
    },
    [onOpenTab, onOpenPath, onClose],
  );

  const confirmPendingCommand = useCallback(() => {
    const item = pendingCommand;
    setPendingCommand(null);
    if (!item) return;
    if (item.kind === "tab") onOpenTab(item.tabId);
    else if (item.kind === "recent") onOpenPath(item.path);
    else item.run();
    onClose();
  }, [pendingCommand, onOpenTab, onOpenPath, onClose]);

  const cancelPendingCommand = useCallback(() => {
    setPendingCommand(null);
  }, []);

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
        // 票 1.3 / A-2.8：确认卡最先关（先于面板）。
        if (pendingCommand) {
          setPendingCommand(null);
          return;
        }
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
        if (pendingCommand) {
          confirmPendingCommand();
          return;
        }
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
    pendingCommand,
    confirmPendingCommand,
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
                const disabled = item.kind === "command" && item.disabled;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid="quick-open-row"
                    data-quick-kind={item.kind}
                    data-quick-id={item.key}
                    data-active={isActive ? "true" : "false"}
                    data-disabled={disabled ? "true" : "false"}
                    aria-current={isActive ? "true" : undefined}
                    aria-disabled={disabled ? true : undefined}
                    onMouseEnter={() => setSelection({ query, index })}
                    onClick={() => runItem(item)}
                    className={`flex w-full items-center gap-2 rounded-[var(--radius-6)] px-3 py-1.5 text-left text-sm text-[var(--app-text)] ${
                      isActive ? "bg-[var(--app-accent-soft)]" : ""
                    } ${disabled ? "opacity-60" : ""}`}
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
                      <span
                        data-testid="quick-open-source-badge"
                        className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--app-text-2)]"
                      >
                        {item.sourceLabel}
                      </span>
                    )}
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
      {pendingCommand && pendingCommand.kind === "command" && (
        <div
          data-quick-confirm-card
          role="alertdialog"
          aria-label="命令确认"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) cancelPendingCommand();
          }}
        >
          <div className="w-[420px] max-w-full rounded-[var(--radius-12)] border border-[var(--app-border)] bg-[var(--app-bg)] p-4 [box-shadow:var(--shadow-dialog)]">
            <div className="text-sm font-medium text-[var(--app-text)]">
              {pendingCommand.label}
            </div>
            <div className="mt-1 text-[12px] text-[var(--app-text-3)]">
              插件：{pendingCommand.sourceLabel}
            </div>
            <div className="mt-3 text-[13px] text-[var(--app-text-2)]">
              {pendingCommand.confirmation}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                data-quick-confirm-cancel
                onClick={cancelPendingCommand}
                className="rounded-[var(--radius-6)] border border-[var(--app-border)] px-3 py-1.5 text-[13px] text-[var(--app-text-2)]"
              >
                取消
              </button>
              <button
                type="button"
                data-quick-confirm-ok
                onClick={confirmPendingCommand}
                className="rounded-[var(--radius-6)] bg-[var(--app-accent-fill)] px-3 py-1.5 text-[13px] text-[var(--app-on-accent)]"
              >
                确认
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
