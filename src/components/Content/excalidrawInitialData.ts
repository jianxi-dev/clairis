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
 *  官方 `fontFamily` 是数字常量。空 / 未知 → 默认 Excalifont（5）。 */
function fontFamilyOf(el: ExcalidrawElement): number {
  const raw = el.fontFamily;
  if (raw == null || raw === "") return FONT_FAMILY.Excalifont;
  if (/^[1-9]$/.test(raw)) {
    const mapped: Record<string, number> = {
      "1": FONT_FAMILY.Virgil,
      "2": FONT_FAMILY.Helvetica,
      "3": FONT_FAMILY.Cascadia,
    };
    return mapped[raw] ?? FONT_FAMILY.Excalifont;
  }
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
  serializeAsJSON: (
    elements: readonly ExcalidrawElementData[],
    appState: Record<string, unknown>,
    files: Record<string, unknown>,
    type: "local" | "database",
  ) => string;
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
