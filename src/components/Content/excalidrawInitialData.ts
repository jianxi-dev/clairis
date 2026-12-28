/**
 * 只读场景 → Excalidraw 官方 `initialData` 的纯映射（excalidraw-editor 1.1 / 2.1）。
 *
 * 输入是后端 `read_excalidraw_document` 返回的受控静态场景（`ExcalidrawScene`，
 * 见 `ExcalidrawViewer.tsx` 的类型），输出是官方 `Excalidraw` 组件的
 * `initialData`（`ImportedDataState`）。只读预览与编辑态共用同一份映射：
 * - 只读预览（2.1）：官方引擎 `viewModeEnabled` 挂载，背景强制应用主题色；
 * - 编辑态（1.1）：同一映射喂给官方编辑器。
 *
 * 纯函数、无 React / 无副作用，单测直接覆盖（`excalidrawInitialData.test.ts`）。
 * 映射原则：
 * - 保留 x / y / width / height / angle / 颜色 / strokeStyle / text / fontSize /
 *   points / 箭头 / 圆角 / 透明度 / 种子 / 压感；
 * - `id` 缺失时生成稳定 id（`scene-<index>`），避免官方 restore 丢弃无 id 元素；
 * - 省略 null / undefined，不写进产物；
 * - 只映射受控类型（rectangle / ellipse / diamond / text / arrow / line /
 *   freedraw / image），其余（未知 / frame）不进官方视图。
 */

import type { ComponentProps, ComponentType } from "react";
import type { ExcalidrawElement, ExcalidrawScene } from "./ExcalidrawViewer";

/** 官方 `FontFamilyValues`（数字常量）。 */
export const FONT_FAMILY = {
  Virgil: 1,
  Helvetica: 2,
  Cascadia: 3,
  Excalifont: 5,
  Nunito: 6,
  "Lilita One": 7,
  "Comic Shanns": 8,
  "Liberation Sans": 9,
} as const;

/**
 * 本地系统字体 id 段起始（1.9 / A-9.2）：宿主把 `list_system_fonts` 的结果按
 * 稳定键（族名字典序）映射到 `LOCAL_FONT_ID_BASE + index` 注入官方注册表，
 * 避免与内置常量冲突。官方 `Un["Segoe UI Emoji"] = 1000`，故从 2000 起避开该 id 段。
 *
 * 1.2 / A-2.2：id 不再取枚举顺序（Rust 返回序会随本机字体集变化），改为按
 * 族名排序后的下标，保证「重开 / 换机重枚举」后同一族名仍拿到同一 id，
 * 保存的 `fontFamily` 数字才能稳定回显到同一字族。
 */
export const LOCAL_FONT_ID_BASE = 2000;

/**
 * 族名 → 本地字体 id 的稳定映射（1.2 / A-2.2）。
 *
 * 官方注册表按数字 id 收录，但 id 是枚举顺序的函数；直接保存数字在字体集
 * 变化后会指向别的族。这里额外记「族名 → id」，只读映射 / 保存回显按族名
 * 反查，重开时先用已注册族名还原 id，再落盘数字。
 */
const LOCAL_FONT_IDS = new Map<string, number>();

/** 本地字体 id → 族名（宿主注入，供只读映射 / 保存回显查名）。 */
const LOCAL_FONT_NAMES = new Map<number, string>();

/** 稳定排序键：族名（大小写不敏感）字典序；同族名只保留首个。 */
function sortLocalFonts(
  fonts: readonly { family: string; localized: string }[],
): { family: string; localized: string }[] {
  const seen = new Set<string>();
  return fonts
    .filter((font) => font.family && !seen.has(font.family) && seen.add(font.family))
    .sort((a, b) =>
      a.family.toLowerCase() < b.family.toLowerCase()
        ? -1
        : a.family.toLowerCase() > b.family.toLowerCase()
          ? 1
          : 0,
    );
}

/**
 * 注册本机字体 id → 族名（宿主在挂载编辑引擎前调用；只读映射也读它）。
 * 幂等：同 id 覆盖为最新族名。
 */
export function registerLocalFontFamilies(
  fonts: readonly { id: number; family: string }[],
): void {
  for (const font of fonts) {
    if (Number.isFinite(font.id) && font.family) {
      LOCAL_FONT_NAMES.set(font.id, font.family);
      LOCAL_FONT_IDS.set(font.family, font.id);
    }
  }
}

/** 本地字体 id → 族名（未注册返回 null）。 */
export function localFontNameOf(id: number): string | null {
  return LOCAL_FONT_NAMES.get(id) ?? null;
}

/** 本地字体族名 → id（未注册返回 null）。 */
export function localFontIdOf(family: string): number | null {
  return LOCAL_FONT_IDS.get(family) ?? null;
}

/** 官方 `TEXT_ALIGN` / `VERTICAL_ALIGN` / `ROUNDNESS` 常量值。 */
export const TEXT_ALIGN = {
  LEFT: "left",
  CENTER: "center",
  RIGHT: "right",
} as const;
export const VERTICAL_ALIGN = {
  TOP: "top",
  MIDDLE: "middle",
  BOTTOM: "bottom",
} as const;
export const ROUNDNESS = {
  LEGACY: 1,
  PROPORTIONAL_RADIUS: 2,
  ADAPTIVE_RADIUS: 3,
} as const;

/** 文本行高（官方默认 1.25，单位无单位行高）。 */
const LINE_HEIGHT = 1.25;

/** 受控元素类型 → 官方 `type`。 */
const KIND_TO_TYPE: Record<string, string> = {
  rectangle: "rectangle",
  ellipse: "ellipse",
  diamond: "diamond",
  text: "text",
  arrow: "arrow",
  line: "line",
  freedraw: "freedraw",
  image: "image",
};

function num(value: number | null | undefined, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function pointsOf(el: ExcalidrawElement): [number, number][] {
  return (el.points ?? []).map(([x, y]) => [num(x), num(y)]);
}

/** 字体族：Rust 透传的是字符串（如 "1" / "2" / "3" / "Comic Shanns" / ""），
 *  官方 `fontFamily` 是数字常量。空 / 未知 → 默认 Excalifont（5）。
 *  Xiaolai（官方 100）是 Excalifont 的 CJK 回退，不是独立可选字族（1.3 起）。 */
function fontFamilyOf(el: ExcalidrawElement): number {
  const raw = el.fontFamily;
  if (raw == null || raw === "") return FONT_FAMILY.Excalifont;
  if (raw === "100" || raw === "Xiaolai") return FONT_FAMILY.Excalifont;
  if (/^[1-9]$/.test(raw)) {
    const mapped: Record<string, number> = {
      "1": FONT_FAMILY.Virgil,
      "2": FONT_FAMILY.Helvetica,
      "3": FONT_FAMILY.Cascadia,
    };
    return mapped[raw] ?? FONT_FAMILY.Excalifont;
  }
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber >= LOCAL_FONT_ID_BASE) {
    return localFontNameOf(asNumber) ? asNumber : FONT_FAMILY.Excalifont;
  }
  const localId = localFontIdOf(raw);
  if (localId != null) return localId;
  const byName = raw as keyof typeof FONT_FAMILY;
  return FONT_FAMILY[byName] ?? FONT_FAMILY.Excalifont;
}

function textAlignOf(el: ExcalidrawElement): "left" | "center" | "right" {
  const raw = el.textAlign;
  if (raw === "center" || raw === "left" || raw === "right") return raw;
  return "left";
}

function verticalAlignOf(el: ExcalidrawElement): "top" | "middle" | "bottom" {
  const raw = el.verticalAlign;
  if (raw === "top" || raw === "middle" || raw === "bottom") return raw;
  return "top";
}

function strokeStyleOf(el: ExcalidrawElement): "solid" | "dashed" | "dotted" {
  const raw = el.strokeStyle;
  if (raw === "dashed" || raw === "dotted" || raw === "solid") return raw;
  return "solid";
}

function fillStyleOf(el: ExcalidrawElement): "hachure" | "solid" {
  // 只读视图只渲染 solid / 无填充；hachure 等纹理在编辑态按 solid 呈现。
  return el.fillStyle && el.fillStyle !== "solid" ? "hachure" : "solid";
}

function arrowheadOf(value: string | null | undefined): string | null {
  if (value == null || value === "") return null;
  return value;
}

/** 元素公共字段（官方 `_ExcalidrawElementBase` 的子集；restore 会补默认值）。 */
function baseFields(el: ExcalidrawElement, index: number) {
  const id = el.id && el.id !== "" ? el.id : `scene-${index}`;
  return {
    id,
    type: KIND_TO_TYPE[el.kind],
    x: num(el.x),
    y: num(el.y),
    width: num(el.width),
    height: num(el.height),
    angle: num(el.angle),
    strokeColor: el.strokeColor || "black",
    backgroundColor:
      el.backgroundColor && el.backgroundColor !== "transparent"
        ? el.backgroundColor
        : "transparent",
    fillStyle: fillStyleOf(el),
    strokeWidth: num(el.strokeWidth, 2),
    strokeStyle: strokeStyleOf(el),
    roughness: num(el.roughness, 1),
    opacity: num(el.opacity, 100),
    seed: num(el.seed, index + 1),
    roundness: el.rounded ? { type: ROUNDNESS.ADAPTIVE_RADIUS } : null,
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    groupIds: [],
    frameId: null,
    index: null,
    version: 1,
    versionNonce: index + 1,
    customData: undefined,
  };
}

/** 把受控场景元素映射为官方元素（含类型专属字段）。 */
export function mapElement(
  el: ExcalidrawElement,
  index: number,
): Record<string, unknown> | null {
  const type = KIND_TO_TYPE[el.kind];
  if (!type) return null;

  const base = baseFields(el, index);

  switch (type) {
    case "rectangle":
    case "ellipse":
    case "diamond":
      return base;
    case "text": {
      const fontSize = num(el.fontSize, 20);
      return {
        ...base,
        fontSize,
        fontFamily: fontFamilyOf(el),
        text: el.text ?? "",
        textAlign: textAlignOf(el),
        verticalAlign: verticalAlignOf(el),
        containerId: el.containerId ?? null,
        originalText: el.text ?? "",
        autoResize: true,
        lineHeight: LINE_HEIGHT,
        width: num(el.width, 100),
        height: num(el.height, fontSize * LINE_HEIGHT),
      };
    }
    case "arrow":
    case "line": {
      const pts = pointsOf(el);
      return {
        ...base,
        points: pts,
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead:
          type === "arrow" ? arrowheadOf(el.arrowheadStart) : null,
        // Rust 已按官方 restore 语义归一化：箭头缺 endArrowhead 键时为 "arrow"，
        // 显式 null 表示无箭头。这里只在完全缺失时补默认。
        endArrowhead:
          type === "arrow"
            ? el.arrowheadEnd === undefined
              ? "arrow"
              : arrowheadOf(el.arrowheadEnd)
            : null,
        elbowed: false,
      };
    }
    case "freedraw": {
      const pts = pointsOf(el);
      return {
        ...base,
        points: pts,
        pressures: el.pressures ?? [],
        simulatePressure: false,
        lastCommittedPoint: null,
      };
    }
    case "image": {
      const fileId = el.imageId ?? null;
      return {
        ...base,
        fileId,
        status: fileId ? "saved" : "error",
        scale: [1, 1],
        crop: null,
      };
    }
    default:
      return null;
  }
}

/** 官方元素的最小结构类型（序列化 / 读取场景元素用）。 */
export type ExcalidrawElementData = Record<string, unknown>;

/** 官方引擎模块的最小面（只读视图与编辑态共用同一 chunk 加载器）。 */
export interface ExcalidrawModule {
  Excalidraw: ComponentType<ComponentProps<typeof import("@excalidraw/excalidraw").Excalidraw>>;
  /** 官方主菜单（只读视图自定义菜单项用；0.18.1 导出，type-only 引用不拉 chunk）。 */
  MainMenu: typeof import("@excalidraw/excalidraw").MainMenu;
  serializeAsJSON: (
    elements: readonly ExcalidrawElementData[],
    appState: Record<string, unknown>,
    files: Record<string, unknown>,
    type: "local" | "database",
  ) => string;
  /** 构建期补丁注入的本地字体注册器（1.9 / A-9.2）。 */
  registerLocalFont?: (font: {
    id: number;
    name: string;
    localized?: string;
  }) => unknown;
}

const MODULE_CACHE: { current: ExcalidrawModule | null } = { current: null };

/**
 * 动态加载官方引擎（`@excalidraw/excalidraw` + 其 CSS）。只读预览与编辑态
 * 共用：同一 chunk，缓存命中后不再重复 import。
 */
export async function loadExcalidraw(): Promise<ExcalidrawModule> {
  if (MODULE_CACHE.current) return MODULE_CACHE.current;
  const mod =
    (await import("@excalidraw/excalidraw")) as unknown as ExcalidrawModule;
  await import("@excalidraw/excalidraw/index.css");
  MODULE_CACHE.current = mod;
  return mod;
}

export interface LocalFontRegistration {
  id: number;
  family: string;
  localized: string;
}

/**
 * 把本机已安装字体注入官方字体注册表（1.9 / A-9.2）。
 *
 * 宿主在挂载编辑引擎前调用：先 `list_system_fonts`（Rust 枚举，macOS 走
 * NSFontManager），再按 `LOCAL_FONT_ID_BASE + index` 调官方补丁注入的
 * `registerLocalFont`。本地字体走系统已安装字族渲染，无网络请求。
 *
 * 返回成功注入的字体列表（供只读映射 / 保存回显查名）。枚举失败或空数组时
 * 返回空列表，不抛错（编辑引擎仍可用内置字族）。
 */
export async function registerSystemFontFamilies(
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>,
  loadModule: () => Promise<ExcalidrawModule> = loadExcalidraw,
): Promise<LocalFontRegistration[]> {
  let fonts: { family: string; localized: string }[];
  try {
    const raw = await invoke("list_system_fonts");
    if (!Array.isArray(raw)) return [];
    fonts = raw.map((item) => {
      if (typeof item === "string") return { family: item, localized: item };
      const rec = item as Record<string, unknown>;
      const family = typeof rec.family === "string" ? rec.family : "";
      const localized =
        typeof rec.localized === "string" && rec.localized
          ? rec.localized
          : family;
      return { family, localized };
    });
  } catch {
    return [];
  }
  const registered: LocalFontRegistration[] = [];
  if (fonts.length === 0) return registered;
  let mod: ExcalidrawModule | null = null;
  try {
    mod = await loadModule();
  } catch {
    return registered;
  }
  const registerLocalFont = mod.registerLocalFont;
  if (!registerLocalFont) return registered;
  const sorted = sortLocalFonts(fonts);
  sorted.forEach((font, index) => {
    if (!font.family) return;
    const id = LOCAL_FONT_ID_BASE + index;
    try {
      registerLocalFont({
        id,
        name: font.family,
        localized: font.localized,
      });
    } catch {
      return;
    }
    registered.push({ id, family: font.family, localized: font.localized });
  });
  registerLocalFontFamilies(
    registered.map((font) => ({ id: font.id, family: font.family })),
  );
  return registered;
}

/**
 * 剥离文件自带视口（scrollX / scrollY / zoom），并置 `scrollToContent: true`，
 * 供进入编辑时按内容适配居中（excalidraw-editor-3 1.2 / D2）。
 *
 * 旧文件可能带陈旧视口（如 zoom 0.2 / 偏移 scroll），直接喂给官方 restore
 * 会停在旧视野。官方 `initializeScene` 在 `scrollToContent` 为真时用内容
 * 中心覆盖 scrollX/scrollY，但**不重算 zoom**；zoom 由编辑宿主在 API ready
 * 后 `scrollToContent(elements, { fitToContent: true })` 重算。这里把 zoom
 * 归一到默认 1，避免 restore 阶段先套用旧缩放。
 *
 * 不改原对象（保存 merge 底 `originalScene` 仍是进入前的快照，见 ExcalidrawEditor
 * 的 clonePlain）；非对象输入原样返回。
 */
export function ignoreStoredViewport(initialData: unknown): unknown {
  if (typeof initialData !== "object" || initialData === null) return initialData;
  const source = initialData as Record<string, unknown>;
  const rawAppState = source.appState;
  const appState =
    typeof rawAppState === "object" && rawAppState !== null
      ? { ...(rawAppState as Record<string, unknown>) }
      : {};
  delete appState.scrollX;
  delete appState.scrollY;
  delete appState.zoom;
  return { ...source, appState, scrollToContent: true };
}

export interface MappedInitialData {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: Record<string, unknown>[];
  appState: {
    viewBackgroundColor: string;
    gridSize: null;
    gridStep: null;
    gridModeEnabled: boolean;
  };
  files: Record<string, unknown>;
}

/**
 * 把只读场景映射为官方 `initialData`。空画布返回空 elements。
 * `files` 从场景的 `files[]`（dataURL）转成官方 `BinaryFiles`。
 *
 * `viewBackgroundColor` 由调用方给：只读预览传当前应用主题背景色（`--app-bg`，
 * 不取 scene 里的自定义底色），编辑态沿用同一映射。默认 `"#ffffff"` 保持既有行为。
 */
export function mapSceneToInitialData(
  scene: ExcalidrawScene | null,
  viewBackgroundColor: string,
): MappedInitialData {
  const elements: Record<string, unknown>[] = [];
  const files: Record<string, unknown> = {};
  const seen = new Set<string>();

  (scene?.elements ?? []).forEach((el, index) => {
    if (el.isDeleted) return;
    const mapped = mapElement(el, index);
    if (!mapped) return;
    // id 冲突时退化为稳定合成 id，避免官方 restore 静默丢弃。
    let id = mapped.id as string;
    if (seen.has(id)) {
      id = `scene-${index}-${id}`;
      mapped.id = id;
    }
    seen.add(id);
    elements.push(mapped);
  });

  for (const file of scene?.files ?? []) {
    if (!file?.id) continue;
    files[file.id] = {
      id: file.id,
      mimeType: file.mimeType,
      dataURL: file.dataURL,
      created: Date.now(),
    };
  }

  return {
    type: "excalidraw",
    version: 2,
    source: "biaoyue",
    elements,
    appState: {
      viewBackgroundColor,
      gridSize: null,
      gridStep: null,
      gridModeEnabled: false,
    },
    files,
  };
}
