/* 媒体热键读面：把 `keybindings` 面的媒体条目解析成 Artplayer `hotkey.add`
 * 需要的 `event.code`。
 *
 * 唯一真相源是数据面（DS-12）。Artplayer 的 `hotkey` 插件只认 `event.code`
 * （`Space` / `ArrowLeft` / `KeyF`…），而面里书写的是展示形（`空格` / `←` /
 * `F`…），故此处做一次展示形 → code 的收敛。面未加载 / 条目为空时回落
 * `FALLBACK_SHORTCUTS` 的媒体条目，保证纯浏览器下播放器热键仍可用。
 *
 * 备选键（`N / P`）按书写顺序展开：第一个 code 对应「下一集」，第二个对应
 * 「上一集」，与 `chordIndexFor` 的顺序契约一致。
 */

import type { KeybindingSpec } from "../dataSurfaces/loader";
import { APP_FALLBACK_COMMANDS } from "./appDispatch";
import { FALLBACK_SHORTCUTS, type ShortcutDef } from "../shortcuts";

/** 媒体键位 id（顺序即注册顺序；`media-prev-next` 占两个 code）。 */
export const MEDIA_HOTKEY_IDS = [
  "media-play-pause",
  "media-seek-back",
  "media-seek-forward",
  "media-volume-up",
  "media-volume-down",
  "media-fullscreen",
  "media-mute",
  "media-prev-next",
  "media-loop",
  "media-subtitle-track",
  "media-subtitle-position",
  "media-timestamp-note",
] as const;

/** 展示形 → `event.code`；无法识别返回 null。 */
const CHORD_TO_CODE: Record<string, string> = {
  空格: "Space",
  " ": "Space",
  Space: "Space",
  Spacebar: "Space",
  "←": "ArrowLeft",
  ArrowLeft: "ArrowLeft",
  "→": "ArrowRight",
  ArrowRight: "ArrowRight",
  "↑": "ArrowUp",
  ArrowUp: "ArrowUp",
  "↓": "ArrowDown",
  ArrowDown: "ArrowDown",
  Enter: "Enter",
  Esc: "Escape",
  Escape: "Escape",
  Tab: "Tab",
};

/** 单字母键体 → `KeyXxx`；非字母返回 null。 */
function letterCode(chord: string): string | null {
  if (!/^[A-Za-z]$/.test(chord)) return null;
  return `Key${chord.toUpperCase()}`;
}

/** 单个数字 → `DigitN`；非数字返回 null。 */
function digitCode(chord: string): string | null {
  if (!/^[0-9]$/.test(chord)) return null;
  return `Digit${chord}`;
}

/**
 * 展示形 chord → `event.code`。
 *
 * 支持：命名键（空格 / 方向 / Enter / Esc / Tab）、单字母（`F` → `KeyF`）、
 * 单个数字（`1` → `Digit1`）、备选串（`"N / P"` → 首项 `KeyN`）。
 * 无法识别返回 null。
 */
export function chordToCode(chord: string): string | null {
  const trimmed = chord.trim();
  if (trimmed === "") return null;
  const [first] = trimmed.split("/");
  const head = first?.trim() ?? "";
  if (head === "") return null;
  return CHORD_TO_CODE[head] ?? letterCode(head) ?? digitCode(head);
}

/** 一条媒体热键绑定：面 id + 命令 + 展开后的 code 列表。 */
export interface MediaHotkeyBinding {
  id: string;
  command: string;
  codes: string[];
}

/** 面项 → 媒体绑定；非媒体 id / 无法解析的键位跳过。 */
function bindingFromSpec(spec: KeybindingSpec): MediaHotkeyBinding | null {
  if (
    !MEDIA_HOTKEY_IDS.includes(spec.id as (typeof MEDIA_HOTKEY_IDS)[number])
  ) {
    return null;
  }
  const raw = spec.keys.global ?? spec.keys.local ?? "";
  const codes: string[] = [];
  for (const alternative of raw.split("/")) {
    const code = chordToCode(alternative);
    if (code === null) continue;
    if (!codes.includes(code)) codes.push(code);
  }
  if (codes.length === 0) return null;
  return { id: spec.id, command: spec.command, codes };
}

/** `FALLBACK_SHORTCUTS` 的媒体条目 → 面项形状（回落用，命令取自 APP_FALLBACK_COMMANDS）。 */
function fallbackSpecs(): KeybindingSpec[] {
  return FALLBACK_SHORTCUTS.filter(
    (shortcut: ShortcutDef) =>
      shortcut.family === "media" &&
      MEDIA_HOTKEY_IDS.includes(
        shortcut.id as (typeof MEDIA_HOTKEY_IDS)[number],
      ),
  ).map((shortcut) => ({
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

/**
 * 媒体热键绑定表：`items` 非空时从面取，否则回落代码默认集。
 *
 * 每个媒体 id 至多一行；`codes` 为展开去重后的 `event.code` 列表
 * （`media-prev-next` 默认 `[KeyN, KeyP]`）。面里缺某 id 时该 id 不出现。
 */
export function mediaHotkeyBindings(
  items?: KeybindingSpec[],
): MediaHotkeyBinding[] {
  const source =
    items !== undefined && items.length > 0 ? items : fallbackSpecs();
  const out: MediaHotkeyBinding[] = [];
  for (const spec of source) {
    const binding = bindingFromSpec(spec);
    if (binding === null) continue;
    if (out.some((row) => row.id === binding.id)) continue;
    out.push(binding);
  }
  return out;
}
