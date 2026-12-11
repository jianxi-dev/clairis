/* 键位串解析：展示串 → 规范化 chord 集合，供显示与派发共用。
 *
 * 唯一真相源是 `keybindings` 数据面（DS-12）。本模块只做解析与匹配，
 * 不注册任何绑定、不派发动作——派发接线由 2.1–2.4 各自负责。
 *
 * 支持：修饰键 ⌘⌥⌃⇧（任意顺序，规范展示序 ⌘⌥⌃⇧）、字母、数字、命名键
 * （Enter / Esc / Tab / Space / 方向 / PageUp / PageDown / Home / End /
 * `/` / `\` / `,` / `.` / `[` / `]`）、区间 `1–9`、备选 `A / B`。
 * `kind: "hold"` 的条目只暴露修饰键本身，不产生 chord 触发。
 */

import type { KeybindingSpec } from "../dataSurfaces/loader";

const MODIFIER_ORDER = ["⌘", "⌥", "⌃", "⇧"] as const;

/** 规范修饰键顺序 `⌘⌥⌃⇧`。 */
export function canonicalModifierOrder(modifiers: Iterable<string>): string {
  const present = new Set(modifiers);
  return MODIFIER_ORDER.filter((symbol) => present.has(symbol)).join("");
}

/** 规范化单个 chord：剥掉 `按住 ` 前缀，修饰键收敛到规范顺序。 */
function canonicalChord(raw: string): string | null {
  let rest = raw.trim();
  if (rest === "") return null;
  rest = rest.replace(/^按住\s*/, "");
  if (rest === "") return null;
  let modifiers = "";
  for (;;) {
    const head = rest[0];
    const symbol = MODIFIER_ORDER.find((candidate) => candidate === head);
    if (symbol === undefined) break;
    if (!modifiers.includes(symbol)) modifiers += symbol;
    rest = rest.slice(head.length);
  }
  const body = rest.trim();
  if (body === "") {
    return modifiers === "" ? null : modifiers;
  }
  return `${canonicalModifierOrder(modifiers)}${body}`;
}

/** 数字区间 `N–M` / `N-M` 展开为具体 chord（`⌘1–9` → `⌘1..⌘9`）。 */
export function expandNumericRange(chord: string): string[] {
  const match = chord.match(/^(.*?)(\d+)([–-])(\d+)$/);
  if (match === null) return [chord];
  const [, prefix, startText, , endText] = match;
  const start = Number(startText);
  const end = Number(endText);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return [chord];
  if (start > end || end - start > 32) return [chord];
  const out: string[] = [];
  for (let digit = start; digit <= end; digit += 1) {
    out.push(`${prefix}${digit}`);
  }
  return out;
}

/**
 * 键位串 → 规范化 chord 集合。裸 `/`（搜索键）是合法单键，不当备选分隔符。
 * 返回 `null` 表示无法解析。
 */
export function parseChordSet(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed === "/") return ["/"];
  const out: string[] = [];
  for (const alternative of trimmed.split("/")) {
    const chord = canonicalChord(alternative);
    if (chord === null) return null;
    for (const expanded of expandNumericRange(chord)) {
      if (!out.includes(expanded)) out.push(expanded);
    }
  }
  return out.length === 0 ? null : out;
}

/** 冲突键：`(scope, context, chord)` 三元组。 */
export function conflictKey(
  scope: string,
  context: string,
  chord: string,
): string {
  return `${scope}\u0000${context}\u0000${chord}`;
}

/** 三修饰键 ⌘⌥⇧ 同时出现即违规（设计规则 §11）。 */
export function usesThreeModifiers(chord: string): boolean {
  return chord.includes("⌘") && chord.includes("⌥") && chord.includes("⇧");
}

/**
 * 键位项的全部 chord（global + local，区间/备选展开）。
 *
 * 单字母键体统一大写，与 `chordFromEvent` 的展示形对齐（事件侧 `j` → `J`）；
 * 否则按面派发时备选下标恒为 -1。键位串本身保持原大小写（`j/k` 仍读作 `j/k`）。
 */
export function chordsOf(spec: KeybindingSpec): string[] {
  const out: string[] = [];
  for (const raw of [spec.keys.global, spec.keys.local]) {
    if (raw === undefined) continue;
    const chords = parseChordSet(raw);
    if (chords === null) continue;
    for (const chord of chords) {
      if (!out.includes(chord)) out.push(chord);
    }
  }
  return out;
}

/** 展示串：把 `keys` 里实际存在的作用域拼成显示形式。 */
export function displayKeys(spec: KeybindingSpec): string {
  const parts: string[] = [];
  if (spec.keys.global !== undefined) parts.push(spec.keys.global);
  if (spec.keys.local !== undefined) parts.push(spec.keys.local);
  return parts.join(" / ");
}

/** 从面集合里按 id 取键位项；未加载 / 缺 id 返回 null。 */
export function resolveShortcut(
  id: string,
  items: readonly KeybindingSpec[] = [],
): KeybindingSpec | null {
  return items.find((spec) => spec.id === id) ?? null;
}

/** 键盘事件 → 规范化 chord（`⌘⇧P` 形式；单字母键统一大写）。 */
export function chordFromEvent(event: {
  key: string;
  code?: string;
  metaKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}): string {
  let modifiers = "";
  if (event.metaKey) modifiers += "⌘";
  if (event.altKey) modifiers += "⌥";
  if (event.ctrlKey) modifiers += "⌃";
  if (event.shiftKey) modifiers += "⇧";
  // mac 的 Option+数字会给出符号键（Option+2 → `™`），但 code 恒为 Digit2；
  // 注册表按数字书写，取 code 的数字才能命中 ⌥1–9 / ⌘⌥1–9。
  // Option+字母同理：真机 WKWebView 给替换字符（⌘⌥T → `†`），code 恒为 KeyT；
  // 取 code 字母才能命中 ⌘⌥T 等键位（2026-12-11 真机：⌘⌥T 不触发即此因）。
  const digitCode =
    event.code !== undefined
      ? /^(?:Digit|Numpad)([0-9])$/.exec(event.code)
      : null;
  const letterCode =
    event.code !== undefined ? /^Key([A-Z])$/.exec(event.code) : null;
  const key =
    event.altKey && digitCode !== null
      ? digitCode[1]
      : event.altKey && letterCode !== null
        ? letterCode[1]
        : event.key;
  const named = baseSymbol(namedKey(key), event.shiftKey);
  const body =
    named.length === 1 && /[a-z]/.test(named) ? named.toUpperCase() : named;
  return `${canonicalModifierOrder(modifiers)}${body}`;
}

/**
 *  shift 产生的符号键收敛到未 shift 的基键：`|` → `\`、`?` → `/`。
 *  注册表用基键书写（`⌘⇧\`、`?`），而浏览器对 Shift+符号键给的是 shift 后
 *  字符（`|`、`?`），不收敛则 `⌘⇧\` 之类的绑定永不命中。
 */
const SHIFTED_SYMBOL: Record<string, string> = {
  "!": "1",
  "|": "\\",
  "?": "/",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "{": "[",
  "}": "]",
  "~": "`",
  _: "-",
  "+": "=",
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  "*": "8",
  "(": "9",
  ")": "0",
};

function baseSymbol(named: string, shiftKey: boolean): string {
  if (!shiftKey) return named;
  return SHIFTED_SYMBOL[named] ?? named;
}

/**
 * 事件在键位项备选 chord 中的下标（0 起）；用于「第几个备选 = 哪个方向」。
 * 精确命中优先；裸字母事件是大写、面里可能写小写，再按小写重试；
 * Ctrl 作为 ⌘ 别名再试一次。未命中返回 -1。
 */
export function chordIndexFor(
  event: {
    key: string;
    code?: string;
    metaKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
  },
  spec: KeybindingSpec,
): number {
  const chord = chordFromEvent(event);
  const chords = chordsOf(spec);
  const exact = chords.indexOf(chord);
  if (exact >= 0) return exact;
  if (!event.shiftKey && /^[A-Z]$/.test(chord)) {
    const lower = chords.indexOf(chord.toLowerCase());
    if (lower >= 0) return lower;
  }
  if (event.ctrlKey && !event.metaKey) {
    const alias = parseChordSet(chord.replace(/⌃/g, "⌘"))?.[0];
    return alias !== undefined ? chords.indexOf(alias) : -1;
  }
  return -1;
}

/** 事件 key → 展示形（`Escape` → `Esc`，`Space` → `空格`，方向 → 箭头）。 */
export function namedKey(key: string): string {
  switch (key) {
    case "Escape":
      return "Esc";
    case " ":
    case "Space":
    case "Spacebar":
      return "空格";
    case "ArrowUp":
      return "↑";
    case "ArrowDown":
      return "↓";
    case "ArrowLeft":
      return "←";
    case "ArrowRight":
      return "→";
    default:
      return key;
  }
}

/** 事件是否匹配键位项的某个 chord（`kind: "hold"` 不产生触发）。 */
export function matchesChord(
  event: {
    key: string;
    metaKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
  },
  spec: KeybindingSpec,
): boolean {
  if (spec.kind === "hold") return false;
  const chords = chordsOf(spec);
  if (chords.length === 0) return false;
  const pressed = chordFromEvent(event);
  return chords.includes(pressed);
}
