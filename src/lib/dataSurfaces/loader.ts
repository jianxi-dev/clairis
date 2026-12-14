/* 数据面加载：一次 `load_surfaces` 调用拿回全部已登记面的有效集合与告警。
 *
 * 与 `src/lib/extensions/bundle.ts` 同款纪律：任何调用异常或返回形状不对都静默
 * 降级（空集合 / 空告警），不抛错——`load_surfaces` 在纯浏览器或老版本里不存在。
 *
 * 有效集合 = 默认 ← 用户覆盖：未知 id 过滤并聚合为一条告警；覆盖为空或全部
 * 非法时回落默认（DS-1）。默认的唯一来源是仓库内 JSON 文件（Rust 侧内嵌），
 * 前端不再保留任何兜底常量。
 *
 * 形状（DS-4）：`html-toolbar` 项为 `ToolbarSlotItem`；`menus` 项为 `MenuItem`
 * （含 group / order / action / enabled）；`icons` 项为 `IconSpec`（概念键 /
 * label / path 组）；`capsules` 项为 `CapsuleItemSpec`（id / label / icon /
 * order）。归一化按面 id 分派。
 */

import type { ToolbarSlotItem } from "../../editors/orchestration/slots";
import type { IconName } from "../../ui/icons";

/** Rust `load_surfaces` 返回的单面形状（items 为原始 JSON，按面分派解析）。 */
export interface SurfacePayload {
  id: string;
  items: unknown[];
  warnings: string[];
}

/** 菜单项（design D2）：action 是代码侧动作 id，数据声明顺序/可见性/文案。 */
export interface MenuItem {
  id: string;
  group: string;
  order: number;
  label: string;
  icon: IconName;
  action: string;
  enabled: boolean;
}

/** 图标多段中的一段（与 `IconPart` 对齐）。 */
export interface IconPart {
  d?: string;
  s?: string;
  dash?: string;
}

/** 图标项（design D2）：`key` 是概念键，`label` 是显示名称，path 组可选。 */
export interface IconSpec {
  key: string;
  label: string;
  d?: string;
  s?: string;
  dash?: string;
  parts?: IconPart[];
}

/** 胶囊项（design D2）：`id` 对应代码侧动作，`label`/`icon`/`order`/`row` 由面数据提供。 */
export interface CapsuleItemSpec {
  id: string;
  label: string;
  icon: IconName;
  order: number;
  /** 所在行：top 上层 / bottom 下层；缺省 / 未知值回落 top（向后兼容）。 */
  row?: "top" | "bottom";
}

/** 键位作用域表：`global` / `local` 至少其一；局部键带 `context`。 */
export interface KeybindingKeys {
  global?: string;
  local?: string;
}

/** 键位项（DS-12）：`command` 引用命令目录，`kind` 区分 `chord` / `hold`。 */
export interface KeybindingSpec {
  id: string;
  keys: KeybindingKeys;
  command: string;
  kind: "chord" | "hold";
  family: string;
  label: string;
  context?: string;
  core: boolean;
  decision?: string;
  implemented: boolean;
  remappable: boolean;
}

/** 归一化后的面：items 为原始项（消费端按面 id 解释）。 */
export interface NormalizedSurface {
  id: string;
  items: unknown[];
  warnings: string[];
}

/**
 * 前端已知面清单。必须与 Rust `src-tauri/src/surfaces.rs` 的 `SURFACES` 表
 * 逐值一致——由 `src/__tests__/lib/dataSurfacesParity.test.ts` 对账锁定。
 */
export const SUPPORTED_SURFACES = [
  "html-toolbar",
  "menus",
  "icons",
  "capsules",
  "reader-presets",
  "care-scale",
  "pane-modes",
  "keybindings",
  "new-doc",
  "underline-styles",
  "festival-calendar",
] as const;

/** 菜单六处消费端分组（与 Rust `MENU_GROUPS` 对账）。 */
export const MENU_GROUPS = [
  "pane-header",
  "ai-pane",
  "export-submenu",
  "tab-context",
  "tab-move-submenu",
  "preview-context",
  "ai-float-presets",
] as const;

export type MenuGroup = (typeof MENU_GROUPS)[number];

/** 新建默认面（C-4/D8）：文件名模式 / 模板 id / 初始内容。 */
export interface NewDocSpec {
  filenamePattern: string;
  templateId: string;
  initialContent: string;
}

/** 校验/归一新建默认面；缺 filenamePattern 返回 null。 */
export function toNewDocSpec(raw: unknown): NewDocSpec | null {
  if (!isRecord(raw)) return null;
  const pattern =
    typeof raw.filenamePattern === "string" ? raw.filenamePattern.trim() : "";
  if (pattern === "") return null;
  return {
    filenamePattern: pattern,
    templateId: typeof raw.templateId === "string" ? raw.templateId : "",
    initialContent:
      typeof raw.initialContent === "string" ? raw.initialContent : "",
  };
}

/** 下划线合法线型（与 Rust `UNDERLINE_STYLES` 对账）。 */
const UNDERLINE_STYLES = [
  "solid",
  "dashed",
  "dotted",
  "wavy",
  "double",
  "hollow-dot",
  "filled-dot",
  "sketch-pencil",
  "sketch-marker",
] as const;

/** 节日历法闭集（与 Rust `FESTIVAL_CALENDARS` 对账）。 */
const FESTIVAL_CALENDARS = ["solar", "lunar"] as const;

/** 节日活动闭集（与 Rust `FESTIVAL_ACTIVITIES` 对账）。 */
const FESTIVAL_ACTIVITIES = ["lantern", "couplet", "riddle"] as const;

/** 节日规则项（设计 D3 / D5）：`themeId` 指向已安装主题包，`activity` 缺省无活动。 */
export interface FestivalRuleSpec {
  id: string;
  label: string;
  calendar: string;
  month: number;
  day: number;
  themeId: string;
  activity?: string;
}

/** 宽松解析单个节日规则；缺字段、类型错、未知 calendar / activity 返回 null。 */
export function toFestivalRule(raw: unknown): FestivalRuleSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, calendar, month, day, themeId } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (
    typeof calendar !== "string" ||
    !(FESTIVAL_CALENDARS as readonly string[]).includes(calendar)
  ) {
    return null;
  }
  if (
    typeof month !== "number" ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    return null;
  }
  if (
    typeof day !== "number" ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  if (typeof themeId !== "string" || themeId === "") return null;
  const activity =
    typeof raw.activity === "string" && raw.activity !== ""
      ? raw.activity
      : undefined;
  if (
    activity !== undefined &&
    !(FESTIVAL_ACTIVITIES as readonly string[]).includes(activity)
  ) {
    return null;
  }
  return {
    id,
    label,
    calendar,
    month,
    day,
    themeId,
    ...(activity !== undefined ? { activity } : {}),
  };
}

/** 下划线预设项（DS-19 / D5）：`style` 取受控线型值域，`color` 为 `#hex` 或空串。 */
export interface UnderlineStyleSpec {
  id: string;
  label: string;
  style: string;
  color: string;
}

/** `#hex` 3–8 位（与 `cell-text.ts` 的 `U_STYLE_PART_RE` 同域）。 */
function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{3,8}$/.test(value);
}

/** 宽松解析单个下划线预设；缺 id / label、未知 style、非法 color 返回 null（DS-19）。 */
export function toUnderlineStyle(raw: unknown): UnderlineStyleSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, style } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (
    typeof style !== "string" ||
    !(UNDERLINE_STYLES as readonly string[]).includes(style)
  ) {
    return null;
  }
  const color = typeof raw.color === "string" ? raw.color : "";
  if (color !== "" && !isHexColor(color)) return null;
  return { id, label, style, color };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TOOLBAR_GROUPS = new Set(["ai", "format", "align"]);

/** 宽松解析单个工具条 item；缺字段或类型不对返回 null。 */
function toToolbarItem(raw: unknown): ToolbarSlotItem | null {
  if (!isRecord(raw)) return null;
  const { id, label, icon, group } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string") return null;
  if (typeof icon !== "string") return null;
  if (typeof group !== "string" || !TOOLBAR_GROUPS.has(group)) return null;
  return {
    id,
    label,
    icon: icon as ToolbarSlotItem["icon"],
    group: group as ToolbarSlotItem["group"],
  };
}

/** 宽松解析单个菜单项；缺字段、类型错、未知 group 返回 null（DS-4）。 */
export function toMenuItem(raw: unknown): MenuItem | null {
  if (!isRecord(raw)) return null;
  const { id, group, order, label, icon, action, enabled } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof group !== "string" || !MENU_GROUPS.includes(group as MenuGroup)) {
    return null;
  }
  if (typeof order !== "number" || !Number.isFinite(order)) return null;
  if (typeof label !== "string" || label === "") return null;
  if (typeof icon !== "string" || icon === "") return null;
  if (typeof action !== "string" || action === "") return null;
  if (typeof enabled !== "boolean") return null;
  return {
    id,
    group,
    order,
    label,
    icon: icon as IconName,
    action,
    enabled,
  };
}

/** 宽松解析单个图标项；缺 key / label / path 组返回 null（DS-4）。 */
export function toIconSpec(raw: unknown): IconSpec | null {
  if (!isRecord(raw)) return null;
  const { key, label, d, s, dash, parts } = raw;
  if (typeof key !== "string" || key === "") return null;
  if (typeof label !== "string" || label === "") return null;
  const str = (v: unknown): string | undefined =>
    typeof v === "string" && v !== "" ? v : undefined;
  const out: IconSpec = { key, label };
  const dd = str(d);
  const ss = str(s);
  const dashValue = str(dash);
  if (dd !== undefined) out.d = dd;
  if (ss !== undefined) out.s = ss;
  if (dashValue !== undefined) out.dash = dashValue;
  if (parts !== undefined) {
    if (!Array.isArray(parts)) return null;
    const parsed: IconPart[] = [];
    for (const part of parts) {
      if (!isRecord(part)) return null;
      const p: IconPart = {};
      const pd = str(part.d);
      const ps = str(part.s);
      const pdash = str(part.dash);
      if (pd !== undefined) p.d = pd;
      if (ps !== undefined) p.s = ps;
      if (pdash !== undefined) p.dash = pdash;
      parsed.push(p);
    }
    out.parts = parsed;
  }
  const hasPath =
    out.d !== undefined ||
    out.s !== undefined ||
    (out.parts ?? []).some((p) => p.d !== undefined || p.s !== undefined);
  if (!hasPath) return null;
  return out;
}

/** 阅读预设项（与 Rust `ReaderPresetSpec` 对账；边界同 `readerWidth.ts`）。 */
export interface ReaderPresetSpec {
  id: string;
  label: string;
  fontSize: number;
  width: number;
  skin: string;
}

const READER_PRESET_SKINS = ["paper", "indigo", "moss", "clay"] as const;
const READER_WIDTH_MIN = 480;
const READER_WIDTH_MAX = 1400;
const READER_WIDTH_STEP = 20;

/** 宽松解析单个阅读预设；缺字段 / 越界 / 未知皮肤返回 null（DS-9）。 */
export function toReaderPreset(raw: unknown): ReaderPresetSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, fontSize, width, skin } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (
    typeof fontSize !== "number" ||
    !Number.isInteger(fontSize) ||
    fontSize < 8 ||
    fontSize > 96
  ) {
    return null;
  }
  if (typeof width !== "number" || !Number.isFinite(width)) return null;
  const stepped = Math.round(width / READER_WIDTH_STEP) * READER_WIDTH_STEP;
  if (stepped < READER_WIDTH_MIN || stepped > READER_WIDTH_MAX) return null;
  if (
    typeof skin !== "string" ||
    !(READER_PRESET_SKINS as readonly string[]).includes(skin)
  ) {
    return null;
  }
  return { id, label, fontSize, width: stepped, skin };
}

/** 关爱缩放项（pane-tuning-values-v1 / DS-10）：`scale` 是 chrome 容器 zoom 倍率。 */
export interface CareScaleSpec {
  id: string;
  label: string;
  scale: number;
}

const CARE_SCALE_MIN = 0.8;
const CARE_SCALE_MAX = 1.5;
const CARE_SCALE_STEP = 0.05;

/** 宽松解析单个关爱缩放项；缺字段 / 越界返回 null（DS-10，边界同 §4.1）。 */
export function toCareScaleItem(raw: unknown): CareScaleSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, scale } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (typeof scale !== "number" || !Number.isFinite(scale)) return null;
  const steps = Math.round(scale / CARE_SCALE_STEP);
  const stepped = Math.round(steps * CARE_SCALE_STEP * 100) / 100;
  if (stepped < CARE_SCALE_MIN || stepped > CARE_SCALE_MAX) return null;
  return { id, label, scale: stepped };
}

/** 窗格模式项（pane-tuning-values-v1 / DS-11）：热区高度 / 临时显现时长 / 提示线厚度。 */
export interface PaneModeSpec {
  id: string;
  label: string;
  hotzonePx: number;
  revealMs: number;
  hintLinePx: number;
}

const PANE_MODE_HOTZONE_MIN = 12;
const PANE_MODE_HOTZONE_MAX = 24;
const PANE_MODE_HARDCORE_HOTZONE = 0;
const PANE_MODE_REVEAL_MIN = 1000;
const PANE_MODE_REVEAL_MAX = 10000;
const PANE_MODE_HINT_MIN = 0;
const PANE_MODE_HINT_MAX = 2;
const PANE_MODE_REVEAL_DISABLED_ID = "hardcore";

/** 宽松解析单个窗格模式项；缺字段 / 越界返回 null（DS-11，边界同 §7.7）。 */
export function toPaneModeItem(raw: unknown): PaneModeSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, hotzonePx, revealMs, hintLinePx } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (
    typeof hotzonePx !== "number" ||
    !Number.isInteger(hotzonePx) ||
    (hotzonePx !== PANE_MODE_HARDCORE_HOTZONE &&
      (hotzonePx < PANE_MODE_HOTZONE_MIN || hotzonePx > PANE_MODE_HOTZONE_MAX))
  ) {
    return null;
  }
  if (
    typeof revealMs !== "number" ||
    !Number.isInteger(revealMs) ||
    (revealMs !== 0 &&
      (revealMs < PANE_MODE_REVEAL_MIN || revealMs > PANE_MODE_REVEAL_MAX)) ||
    (id === PANE_MODE_REVEAL_DISABLED_ID && revealMs === 0)
  ) {
    return null;
  }
  if (
    typeof hintLinePx !== "number" ||
    !Number.isInteger(hintLinePx) ||
    hintLinePx < PANE_MODE_HINT_MIN ||
    hintLinePx > PANE_MODE_HINT_MAX
  ) {
    return null;
  }
  return { id, label, hotzonePx, revealMs, hintLinePx };
}

/** 胶囊合法动作 id（与 Rust `CAPSULE_ALLOWED_IDS` 对账）。 */
const CAPSULE_ALLOWED_IDS = [
  "painter",
  "history-copy",
  "ai-polish",
  "convert",
  "format-code",
  "format-link",
  "align",
  "clear-format",
  "history-cut",
  "format-bold",
  "format-italic",
  "format-underline",
  "format-strike",
  "capsule-font",
] as const;

/** 宽松解析单个胶囊项；缺字段、类型错、未知 id 返回 null（DS-4）。 */
export function toCapsuleItem(raw: unknown): CapsuleItemSpec | null {
  if (!isRecord(raw)) return null;
  const { id, label, icon, order } = raw;
  if (typeof id !== "string" || !CAPSULE_ALLOWED_IDS.includes(id as never)) {
    return null;
  }
  if (typeof label !== "string" || label === "") return null;
  if (typeof icon !== "string" || icon === "") return null;
  if (typeof order !== "number" || !Number.isFinite(order)) return null;
  const row = raw.row === "bottom" ? "bottom" : "top";
  return { id, label, icon: icon as IconName, order, row };
}

/** 宽松解析单个键位项；缺字段、类型错、未知 kind 返回 null（DS-12）。 */
export function toKeybindingSpec(raw: unknown): KeybindingSpec | null {
  if (!isRecord(raw)) return null;
  const { id, keys, command, kind, family, label } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (!isRecord(keys)) return null;
  const globalKeys = typeof keys.global === "string" ? keys.global : undefined;
  const localKeys = typeof keys.local === "string" ? keys.local : undefined;
  if (globalKeys === undefined && localKeys === undefined) return null;
  if (globalKeys !== undefined && globalKeys === "") return null;
  if (localKeys !== undefined && localKeys === "") return null;
  if (typeof command !== "string" || command === "") return null;
  if (kind !== undefined && kind !== "chord" && kind !== "hold") return null;
  if (typeof family !== "string" || family === "") return null;
  if (typeof label !== "string" || label === "") return null;
  const context =
    typeof raw.context === "string" && raw.context !== ""
      ? raw.context
      : undefined;
  if (localKeys !== undefined && context === undefined) return null;
  const core = raw.core === true;
  const decision =
    typeof raw.decision === "string" && raw.decision !== ""
      ? raw.decision
      : undefined;
  if (typeof raw.implemented !== "boolean") return null;
  if (typeof raw.remappable !== "boolean") return null;
  return {
    id,
    keys: {
      ...(globalKeys !== undefined ? { global: globalKeys } : {}),
      ...(localKeys !== undefined ? { local: localKeys } : {}),
    },
    command,
    kind: kind ?? "chord",
    family,
    label,
    ...(context !== undefined ? { context } : {}),
    core,
    ...(decision !== undefined ? { decision } : {}),
    implemented: raw.implemented,
    remappable: raw.remappable,
  };
}

/** 按面 id 解析 item；形状不对的项被丢弃（不整体失败）。 */
function parseItems(id: string, rawItems: unknown[]): unknown[] {
  if (id === "reader-presets") {
    const out: ReaderPresetSpec[] = [];
    for (const entry of rawItems) {
      const item = toReaderPreset(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "capsules") {
    const out: CapsuleItemSpec[] = [];
    for (const entry of rawItems) {
      const item = toCapsuleItem(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "care-scale") {
    const out: CareScaleSpec[] = [];
    for (const entry of rawItems) {
      const item = toCareScaleItem(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "pane-modes") {
    const out: PaneModeSpec[] = [];
    for (const entry of rawItems) {
      const item = toPaneModeItem(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "keybindings") {
    const out: KeybindingSpec[] = [];
    for (const entry of rawItems) {
      const item = toKeybindingSpec(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "new-doc") {
    const out: NewDocSpec[] = [];
    for (const entry of rawItems) {
      const item = toNewDocSpec(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "underline-styles") {
    const out: UnderlineStyleSpec[] = [];
    for (const entry of rawItems) {
      const item = toUnderlineStyle(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "festival-calendar") {
    const out: FestivalRuleSpec[] = [];
    for (const entry of rawItems) {
      const item = toFestivalRule(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "menus") {
    const out: MenuItem[] = [];
    for (const entry of rawItems) {
      const item = toMenuItem(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  if (id === "icons") {
    const out: IconSpec[] = [];
    for (const entry of rawItems) {
      const item = toIconSpec(entry);
      if (item !== null) out.push(item);
    }
    return out;
  }
  const out: ToolbarSlotItem[] = [];
  for (const entry of rawItems) {
    const item = toToolbarItem(entry);
    if (item !== null) out.push(item);
  }
  return out;
}

/** 从 `load_surfaces` 返回值里取单面；形状不对返回 null。 */
function toSurface(raw: unknown): SurfacePayload | null {
  if (!isRecord(raw)) return null;
  const { id, items, warnings } = raw;
  if (typeof id !== "string" || !Array.isArray(items)) return null;
  const warnList = Array.isArray(warnings)
    ? warnings.filter((w): w is string => typeof w === "string")
    : [];
  return { id, items: parseItems(id, items), warnings: warnList };
}

/**
 * 归一化单个面：默认 ← 用户覆盖。
 *
 * 覆盖为 null / 空 / 全非法时回落默认；覆盖内未知 id 过滤并聚合为一条告警；
 * 重复 id 去重保留首个。纯函数，供测试直接驱动。
 */
export function normalizeSurface(
  surface: SurfacePayload,
  override: string[] | null | undefined,
): NormalizedSurface {
  const defaults = surface.items;
  const known = new Set(
    defaults
      .map((item) => (isRecord(item) ? item.id : undefined))
      .filter((id): id is string => typeof id === "string"),
  );
  if (!Array.isArray(override) || override.length === 0) {
    return { id: surface.id, items: defaults, warnings: surface.warnings };
  }
  const out: unknown[] = [];
  const seen = new Set<string>();
  const unknown: string[] = [];
  for (const id of override) {
    if (!known.has(id)) {
      if (!unknown.includes(id)) unknown.push(id);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const item = defaults.find((entry) => isRecord(entry) && entry.id === id);
    if (item !== undefined) out.push(item);
  }
  const warnings = [...surface.warnings];
  if (unknown.length > 0) {
    warnings.push(`未知动作 id: ${unknown.join(", ")}`);
  }
  if (out.length === 0) {
    return { id: surface.id, items: defaults, warnings };
  }
  return { id: surface.id, items: out, warnings };
}

/** 一次 `load_surfaces` 调用解析出全部面；形状不对的字段各自降级。 */
export function parseSurfaces(result: unknown): SurfacePayload[] {
  if (!Array.isArray(result)) return [];
  const out: SurfacePayload[] = [];
  for (const entry of result) {
    const surface = toSurface(entry);
    if (surface !== null) out.push(surface);
  }
  return out;
}

/** 启动加载：调 `load_surfaces`，异常或形状不对静默返回空数组。 */
export async function loadSurfaces(
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>,
): Promise<SurfacePayload[]> {
  try {
    return parseSurfaces(await invoke("load_surfaces"));
  } catch {
    return [];
  }
}
