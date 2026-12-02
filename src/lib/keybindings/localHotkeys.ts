/* 局部上下文键位读面：把 `keybindings` 面的局部条目（local id）解析成
 * 「按哪个数字」的判定。
 *
 * 唯一真相源是数据面（DS-12）。三处局部菜单（属性面板文档菜单 / 标签建议菜单 /
 * 搜索浮窗）此前硬编码 `meta + digitFromCode`，面里把 `⌘1–9` 改成 `⌥1–9`
 * 后不生效。此处按 local id 取面项，用 `chordIndexFor` 判定事件是否命中
 * 该 id 的某个 chord；命中则从 `event.code` 取 1–9。
 *
 * 面未加载 / 缺该 id 时回落 `FALLBACK_SHORTCUTS` 的局部条目（scope local），
 * 保证纯浏览器下局部菜单直选仍可用。
 */

import type { KeybindingSpec } from "../dataSurfaces/loader";
import { getSurfaceItems } from "../dataSurfaces/store";
import { FALLBACK_SHORTCUTS } from "../shortcuts";
import { digitFromCode } from "../gridKeyboard";
import { chordIndexFor, chordsOf, resolveShortcut } from "./resolver";

/** `FALLBACK_SHORTCUTS` 的局部条目 → 面项形状（回落用）。 */
function fallbackSpecs(): KeybindingSpec[] {
  return FALLBACK_SHORTCUTS.filter(
    (shortcut) => shortcut.scope === "local",
  ).map((shortcut) => ({
    id: shortcut.id,
    keys: { local: shortcut.keys },
    command: "",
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

/**
 * 按 local id 取键位项。
 *
 * 面非空但缺该 id（旧磁盘快照缺新条目）时按 id 回落代码默认——面是整体加载的，
 * 缺条目不代表用户重映射过该 id，只是快照陈旧；此时返回 null 会让徽标空白。
 */
export function getLocalSpec(
  id: string,
  items?: readonly KeybindingSpec[],
): KeybindingSpec | null {
  if (items !== undefined && items.length > 0) {
    return resolveShortcut(id, items);
  }
  const surface = getSurfaceItems<KeybindingSpec>("keybindings");
  const fromSurface = resolveShortcut(id, surface);
  if (fromSurface !== null) return fromSurface;
  return resolveShortcut(id, fallbackSpecs());
}

/**
 * 局部菜单直选：事件命中该 local id 的某个 chord 时返回 1–9 的数字，否则 null。
 *
 * 命中判定走 `chordIndexFor`（已处理默认 ⌘1–9、重映射修饰键与 Ctrl 别名）；
 * 数字只从 `event.code` 取（`DigitN` / `NumpadN`），非数字键体返回 null。
 */
export function localPickDigit(
  id: string,
  event: {
    key: string;
    code?: string;
    metaKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
  },
  items?: readonly KeybindingSpec[],
): number | null {
  const spec = getLocalSpec(id, items);
  if (spec === null) return null;
  if (chordIndexFor(event, spec) < 0) return null;
  return digitFromCode(event.code ?? "");
}

/** 行尾提示：第 `index` 项对应的 chord（默认 `⌘1–9` → `⌘2`）。 */
export function localDigitLabel(
  id: string,
  index: number,
  items?: readonly KeybindingSpec[],
): string {
  const spec = getLocalSpec(id, items);
  if (spec === null) return "";
  return chordsOf(spec)[index] ?? "";
}
