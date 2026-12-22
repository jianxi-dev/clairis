/* App 层键位派发：键位从 `keybindings` 面取，构建 chord → 项映射。
 *
 * 唯一真相源是数据面（DS-12）。本模块只负责「构建完整绑定表 → 全量校验 →
 * 原子替换 → 回读比对」，不派发动作（派发在 `App.tsx` 的命令处理器表）。
 *
 * 原子性（D4）：先构建完整 Map，全量校验通过才 swap；swap 后回读映射并与
 * 预期逐项比对，任何一条不一致就恢复旧映射并告警——绝不留半生效状态。
 * 面未加载 / 非法时回落 `FALLBACK_SHORTCUTS` + `APP_FALLBACK_COMMANDS`，
 * 保证纯浏览器与老版本下快捷键仍可用。
 */

import type { KeybindingSpec } from "../dataSurfaces/loader";
import { FALLBACK_SHORTCUTS, type ShortcutDef } from "../shortcuts";
import {
  chordFromEvent,
  chordsOf,
  parseChordSet,
  usesThreeModifiers,
} from "./resolver";

/** 面未加载时的命令映射：与 `FALLBACK_SHORTCUTS` 同 id 顺序一一对应。 */
export const APP_FALLBACK_COMMANDS: Record<string, string> = {
  "global-quick-open": "quick-open",
  "global-reading-rail": "toggle-reading-rail",
  "global-rail-pin": "toggle-rail-pin",
  "global-grid": "open-grid",
  "global-ai-overlay": "toggle-ai-overlay",
  "global-agent-sidebar": "toggle-agent-sidebar",
  "global-settings": "open-settings",
  "global-preview-toggle": "toggle-preview",
  "global-doc-property-toggle": "toggle-property-bar",
  "global-shortcuts": "toggle-shortcuts",
  "global-escape": "dismiss-layer",
  "global-browser-history": "open-browser-history",
  "type-filter-markdown": "filter-type",
  "type-filter-html": "filter-type",
  "type-filter-text": "filter-type",
  "type-filter-pdf": "filter-type",
  "type-filter-video": "filter-type",
  "type-filter-image": "filter-type",
  "type-filter-code": "filter-type",
  "type-filter-audio": "filter-type",
  "type-filter-all": "filter-type",
  "mode-cycle": "cycle-editor-mode",
  "mode-pdf-toolbar-pin": "toggle-pdf-toolbar",
  "mode-presentation": "presentation",
  "file-open": "open-file",
  "file-save": "save-file",
  "file-new": "new-file",
  "file-new-tab": "new-tab",
  "file-new-browser-tab": "new-browser-tab",
  "file-close-tab": "closeTab",
  "file-pin": "toggle-pin-file",
  "workspace-open-selected": "open-selected",
  "workspace-split-right": "splitRight",
  "workspace-split-down": "splitDown",
  "workspace-fullscreen": "toggle-fullscreen-pane",
  "workspace-immersive": "toggle-reading-mode",
  "nav-vertical": "grid-move-vertical",
  "nav-horizontal": "grid-move-horizontal",
  "nav-page": "grid-page",
  "nav-edge": "grid-edge",
  "nav-open": "grid-open",
  "nav-search": "grid-search",
  "card-show-numbers": "show-card-numbers",
  "card-open": "open-card",
  "card-split-right": "split-card-right",
  "card-split-down": "split-card-down",
  "ai-study-page": "ai-study-page",
  "ai-translate": "ai-translate",
  "ai-quick-capture": "ai-quick-capture",
  "media-play-pause": "media-toggle-play",
  "media-seek-back": "media-seek-back",
  "media-seek-forward": "media-seek-forward",
  "media-volume-up": "media-volume-up",
  "media-volume-down": "media-volume-down",
  "media-fullscreen": "media-toggle-fullscreen",
  "media-mute": "media-toggle-mute",
  "media-prev-next": "media-prev-next",
  "media-loop": "media-cycle-loop",
  "media-subtitle-track": "media-next-subtitle",
  "media-subtitle-position": "media-toggle-subtitle-position",
  "media-timestamp-note": "media-timestamp-note",
  "local-doc-menu-pick": "doc-menu-pick",
  "local-tag-menu-pick": "tag-menu-pick",
  "local-search-row-pick": "search-row-pick",
  "local-search-arrow": "search-arrow",
};

/** 由 `FALLBACK_SHORTCUTS` + 静态命令映射构造键位项（纯浏览器回落用）。 */
function fallbackSpecs(): KeybindingSpec[] {
  return FALLBACK_SHORTCUTS.map((shortcut: ShortcutDef) => ({
    id: shortcut.id,
    keys:
      shortcut.scope === "local"
        ? { local: shortcut.keys }
        : { global: shortcut.keys },
    command: APP_FALLBACK_COMMANDS[shortcut.id] ?? "",
    kind: shortcut.kind ?? "chord",
    family: shortcut.family,
    label: shortcut.label,
    ...(shortcut.context !== undefined ? { context: shortcut.context } : {}),
    core: shortcut.core ?? false,
    ...(shortcut.decision !== undefined ? { decision: shortcut.decision } : {}),
    implemented: shortcut.implemented,
    remappable: true,
  }));
}

export interface BuildResult {
  map: Map<string, KeybindingSpec> | null;
  warnings: string[];
}

/**
 * 构建全局 chord → 键位项映射。
 *
 * 只收 `kind !== "hold"` 且带 `keys.global` 的项；区间/备选由 `chordsOf`
 * 展开。同一 chord 被多个全局项占用即冲突：返回 `map: null` + 含双方 id
 * 与 chord 的告警。无法解析的键位串同样判非法。
 */
export function buildAppBindingMap(
  items: KeybindingSpec[],
  enabledPluginCommands?: ReadonlySet<string>,
): BuildResult {
  const warnings: string[] = [];
  const byChord = new Map<string, KeybindingSpec>();
  for (const spec of items) {
    if (spec.kind === "hold") continue;
    if (
      spec.command.startsWith("plugin:") &&
      enabledPluginCommands &&
      !enabledPluginCommands.has(spec.command)
    ) {
      warnings.push(`${spec.id}: 插件命令已失效（${spec.command}）`);
      continue;
    }
    const raw = spec.keys.global;
    if (raw === undefined) continue;
    const chords = chordsOf(spec);
    if (chords.length === 0) {
      warnings.push(`${spec.id}: 键位串无法解析（${raw}）`);
      return { map: null, warnings };
    }
    for (const chord of chords) {
      if (usesThreeModifiers(chord)) {
        warnings.push(`${spec.id}: 三修饰键非法（${chord}）`);
        return { map: null, warnings };
      }
      const owner = byChord.get(chord);
      if (owner !== undefined) {
        warnings.push(`键位冲突: ${owner.id} 与 ${spec.id} 同占 ${chord}`);
        return { map: null, warnings };
      }
      byChord.set(chord, spec);
    }
  }
  if (byChord.size === 0) {
    return { map: null, warnings };
  }
  return { map: byChord, warnings };
}

/// 当前生效映射与其对应的面版本：模块级原子状态，不进 zustand。
let currentMap: Map<string, KeybindingSpec> = buildFallbackMap();
let currentVersion = -1;
let lastNotifiedVersion = -1;

function buildFallbackMap(): Map<string, KeybindingSpec> {
  const { map } = buildAppBindingMap(fallbackSpecs());
  // 回落集由代码常量构造，必然合法；若真非法则退到空表（不抛错）。
  return map ?? new Map<string, KeybindingSpec>();
}

function sameMap(
  a: Map<string, KeybindingSpec>,
  b: Map<string, KeybindingSpec>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [chord, spec] of a) {
    const other = b.get(chord);
    if (other === undefined || other.id !== spec.id) return false;
  }
  return true;
}

/**
 * 用面集合重建映射（幂等：同版本不重建）。
 *
 * 构建完整表 → 全量校验 → 原子替换 → 回读比对；任何失败恢复旧表并返回告警。
 * 面为空 / 非法时回落代码默认集（保证快捷键仍可用）。
 */
export function syncAppBindings(
  items: KeybindingSpec[],
  version: number,
  enabledPluginCommands?: ReadonlySet<string>,
  force = false,
): { warnings: string[] } {
  if (version === currentVersion && !force) return { warnings: [] };
  const previous = currentMap;
  // 空面视为「面未加载」：回落代码默认集，保证纯浏览器下快捷键可用。
  if (items.length === 0) {
    currentMap = buildFallbackMap();
    currentVersion = version;
    return { warnings: [] };
  }
  const built = buildAppBindingMap(items, enabledPluginCommands);
  if (built.map === null) {
    // 非法面：保留旧表（D4：失败不留下任何改动），告警由调用方推给 UI。
    currentVersion = version;
    return { warnings: built.warnings };
  }
  // 原子替换后回读比对（D4）。
  currentMap = built.map;
  if (!sameMap(currentMap, built.map)) {
    currentMap = previous;
    return {
      warnings: ["键位表回读比对失败，已恢复上一份绑定"],
    };
  }
  currentVersion = version;
  return { warnings: [] };
}

/** 由键盘事件取规范化 chord 并查表；未命中返回 null。 */
export function matchAppBinding(
  event: Pick<
    KeyboardEvent,
    "key" | "metaKey" | "altKey" | "ctrlKey" | "shiftKey"
  >,
): KeybindingSpec | null {
  const chord = chordFromEvent(event);
  // 裸字母：事件统一大写（`j` → `J`），面里可能写小写；无 Shift 时优先小写项。
  // 顺序必须先小写后原样：面里同时有 `n`（导航）与 `N`（媒体）时，无 Shift 的
  // 物理键是 `n`，不能被大写媒体项先截走。
  if (!event.shiftKey && /^[A-Z]$/.test(chord)) {
    const lower = currentMap.get(chord.toLowerCase());
    if (lower !== undefined) return lower;
  }
  const hit = currentMap.get(chord);
  if (hit !== undefined) return hit;
  // Shift+\ 在部分布局下事件 key 是 `|`；注册表展示形是 `\`，归一后重查。
  if (chord.includes("|")) {
    const normalized = chord.replace(/\|/g, "\\");
    const alt = currentMap.get(normalized);
    if (alt !== undefined) return alt;
  }
  // Control 与 Command 在注册表里同义（⌘ 是 mac 展示形，⌃ 是非 mac 兼容）：
  // 事件带 ctrl 而注册表是 ⌘ 时，把 ⌃ 归一为 ⌘ 再查一次。
  if (!chord.includes("⌃")) return null;
  const alias = parseChordSet(chord.replace(/⌃/g, "⌘"))?.[0];
  return alias !== undefined ? (currentMap.get(alias) ?? null) : null;
}

/** 当前映射只读视图（测试用）。 */
export function getAppBindings(): ReadonlyMap<string, KeybindingSpec> {
  return currentMap;
}

/** 测试隔离：重置到回落集。 */
export function resetAppBindings(): void {
  currentMap = buildFallbackMap();
  currentVersion = -1;
  lastNotifiedVersion = -1;
}

/**
 * 把同步告警推给 UI（每次重建最多一条，同版本去重）。
 * 由 `App.tsx` 在 keydown 里调用；告警文本经 `notifyApp` 再去重一次。
 */
export function reportBindingWarnings(
  warnings: string[],
  version: number,
  notify: (text: string) => void,
): void {
  if (warnings.length === 0) return;
  if (lastNotifiedVersion === version) return;
  lastNotifiedVersion = version;
  notify(warnings.join("；"));
}
