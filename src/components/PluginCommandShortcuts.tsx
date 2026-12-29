import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getSurfaceItems, reloadSurface } from "../lib/dataSurfaces/store";
import type { KeybindingSpec } from "../lib/dataSurfaces/loader";
import { useCommandCatalogStore } from "../stores/commandCatalog";
import Icon from "./Icon";

/**
 * 把 Tauri invoke rejection 归一为可读中文文案：`AppError` 是 externally-tagged
 * 序列化枚举（`{ Validation: { message } }`），直接 `String(e)` 只会得到
 * `[object Object]`；同时兼容纯字符串 / Error / JSON 字符串。
 */
export function shortcutErrorMessage(
  raw: unknown,
  fallback = "保存快捷键失败，请重试",
): string {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text) {
      if (text.startsWith("{")) {
        try {
          return shortcutErrorMessage(JSON.parse(text), fallback);
        } catch {
          /* */
        }
      }
      return text;
    }
  }
  if (raw instanceof Error && raw.message) return raw.message;
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    const validation = rec.Validation;
    if (validation && typeof validation === "object") {
      const message = (validation as Record<string, unknown>).message;
      if (typeof message === "string" && message) return message;
    }
    if (typeof rec.message === "string" && rec.message) return rec.message;
  }
  return fallback;
}

interface PluginRow {
  command: string;
  label: string;
  pluginId: string;
  keys: string;
}

function readRows(): PluginRow[] {
  return getSurfaceItems<KeybindingSpec>("keybindings")
    .filter((spec) => spec.command.startsWith("plugin:"))
    .map((spec) => ({
      command: spec.command,
      label: spec.label,
      pluginId: spec.command.split(":")[1] ?? "",
      keys: spec.keys.global ?? spec.keys.local ?? "",
    }));
}

/**
 * 构造 keybindings 用户覆盖：写全量有效集合（保留内置行，避免覆盖写清掉既有
 * 内置用户重映射），插件行按 command 更新（chord 为 null 则移除）。
 */
function buildOverrideItems(
  command: string,
  chord: string | null,
  fallbackLabel: string,
): KeybindingSpec[] {
  return getSurfaceItems<KeybindingSpec>("keybindings")
    .map((spec) => {
      if (spec.command !== command) return spec;
      return chord === null ? null : { ...spec, keys: { global: chord } };
    })
    .filter((spec): spec is KeybindingSpec => spec !== null)
    .concat(
      chord === null
        ? []
        : [
            {
              id: command,
              keys: { global: chord },
              command,
              kind: "chord" as const,
              family: "plugin",
              label: fallbackLabel,
              core: false,
              implemented: true,
              remappable: true,
            },
          ],
    );
}

/**
 * 键位设置插件命令段（票 1.4）：列出已启用插件命令，可分配 / 清除快捷键。
 * 失效行（引用已停用插件命令）显示告警且不可分配。
 */
export default function PluginCommandShortcuts() {
  const catalog = useCommandCatalogStore((s) => s.catalog);
  const loadCatalog = useCommandCatalogStore((s) => s.load);
  const [rows, setRows] = useState<PluginRow[]>(readRows);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const refresh = useCallback(async () => {
    await reloadSurface("keybindings", invoke);
    setRows(readRows());
  }, []);

  const pluginCommands = catalog.filter((c) => c.source === "plugin");
  const enabledIds = new Set(pluginCommands.map((c) => c.id));
  const staleRows = rows.filter((row) => !enabledIds.has(row.command));

  const startEdit = (row: PluginRow) => {
    setEditing(row.command);
    setDraft(row.keys);
    setError(null);
  };

  const save = async (command: string) => {
    const chord = draft.trim();
    if (!chord) {
      setError("请输入快捷键");
      return;
    }
    const clash = rows.find(
      (row) => row.command !== command && row.keys === chord,
    );
    if (clash) {
      setError(`快捷键 ${chord} 已被「${clash.label}」占用`);
      return;
    }
    const items = buildOverrideItems(
      command,
      chord,
      pluginCommands.find((c) => c.id === command)?.label ?? command,
    );
    try {
      await invoke("save_surface_override", { id: "keybindings", items });
    } catch (e) {
      setError(shortcutErrorMessage(e));
      return;
    }
    setEditing(null);
    setError(null);
    await refresh();
  };

  const clear = async (command: string) => {
    const items = buildOverrideItems(command, null, command);
    try {
      await invoke("save_surface_override", { id: "keybindings", items });
    } catch (e) {
      setError(shortcutErrorMessage(e));
      return;
    }
    await refresh();
  };

  if (pluginCommands.length === 0 && staleRows.length === 0) {
    return (
      <section data-testid="plugin-shortcuts-empty" className="mt-4">
        <h3 className="mb-1 text-xs font-medium text-[var(--app-text-3)]">
          插件命令
        </h3>
        <p className="text-sm text-[var(--app-text-3)]">暂无已启用的插件命令</p>
      </section>
    );
  }

  return (
    <section data-testid="plugin-shortcuts" className="mt-4">
      <h3 className="mb-1 text-xs font-medium text-[var(--app-text-3)]">
        插件命令
      </h3>
      {staleRows.length > 0 && (
        <p
          data-testid="plugin-shortcuts-warning"
          className="mb-2 text-sm text-[var(--app-danger)]"
        >
          键位引用的插件命令已失效：
          {staleRows.map((row) => row.command).join("、")}
        </p>
      )}
      <ul className="divide-y divide-[var(--app-border)] border-y border-[var(--app-border)]">
        {pluginCommands.map((command) => {
          const bound = rows.find((row) => row.command === command.id);
          const isEditing = editing === command.id;
          return (
            <li
              key={command.id}
              data-testid="plugin-shortcut-row"
              data-command={command.id}
              className="flex items-center justify-between py-2"
            >
              <span className="min-w-0 text-sm text-[var(--app-text)]">
                {command.label}
                <span className="ml-2 text-xs text-[var(--app-text-3)]">
                  {command.pluginId}
                </span>
              </span>
              {isEditing ? (
                <span className="flex items-center gap-2">
                  <input
                    data-testid="plugin-shortcut-input"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="如 ⌘J"
                    className="w-24 rounded border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1 text-sm"
                  />
                  <button
                    type="button"
                    data-testid="plugin-shortcut-save"
                    onClick={() => void save(command.id)}
                    className="rounded bg-[var(--app-accent-fill)] px-2 py-1 text-xs text-[var(--app-on-accent)]"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="rounded border border-[var(--app-border)] px-2 py-1 text-xs"
                  >
                    取消
                  </button>
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <kbd className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-0.5 text-xs text-[var(--app-text-2)]">
                    {bound?.keys || "未分配"}
                  </kbd>
                  <button
                    type="button"
                    data-testid="plugin-shortcut-assign"
                    onClick={() =>
                      startEdit(
                        bound ?? {
                          command: command.id,
                          label: command.label,
                          pluginId: command.pluginId ?? "",
                          keys: "",
                        },
                      )
                    }
                    className="rounded border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-2)]"
                  >
                    {bound ? "更改" : "分配"}
                  </button>
                  {bound && (
                    <button
                      type="button"
                      data-testid="plugin-shortcut-clear"
                      onClick={() => void clear(command.id)}
                      className="rounded border border-[var(--app-border)] px-2 py-0.5 text-xs text-[var(--app-text-3)]"
                    >
                      清除
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p
          data-testid="plugin-shortcuts-error"
          className="mt-2 text-sm text-[var(--app-danger)]"
        >
          {error}
        </p>
      )}
    </section>
  );
}
