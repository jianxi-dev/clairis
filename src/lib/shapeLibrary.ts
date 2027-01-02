/**
 * 用户图形库桥（user-shape-library change / design D1–D5）。
 *
 * 数据落盘在 Rust `<app_config>/user/shape-library.json`；本模块只做 IPC 包装
 * 与窗口级变更通知（`biaoyue:shape-library-changed`）。DrawioEditor 监听该事件
 * 重新读取并热刷新编辑 iframe 的两个品牌 palette；设置页直接调用变异命令。
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauriEnv } from "../utils/tauri";

export type ShapePalette = "logos" | "icons";

export interface ShapeLibraryItem {
  id: string;
  label: string;
  palettes: ShapePalette[];
  svg: string;
}

export interface ShapeLibraryDoc {
  schemaVersion: number;
  items: ShapeLibraryItem[];
  hiddenBuiltins: string[];
}

export interface ShapeLibraryBuiltin {
  id: string;
  label: string;
}

export interface ShapeLibraryLoad {
  library: ShapeLibraryDoc;
  builtins: ShapeLibraryBuiltin[];
  snapshots: string[];
  warnings: string[];
}

export interface PickedShapeSvg {
  fileName: string;
  svg: string;
}

export const EMPTY_SHAPE_LIBRARY: ShapeLibraryDoc = {
  schemaVersion: 1,
  items: [],
  hiddenBuiltins: [],
};

const EMPTY_LOAD: ShapeLibraryLoad = {
  library: EMPTY_SHAPE_LIBRARY,
  builtins: [],
  snapshots: [],
  warnings: [],
};

export const SHAPE_LIBRARY_EVENT = "biaoyue:shape-library-changed";

function normalizeDoc(raw: unknown): ShapeLibraryDoc {
  if (!raw || typeof raw !== "object") return EMPTY_SHAPE_LIBRARY;
  const rec = raw as Record<string, unknown>;
  const items = Array.isArray(rec.items)
    ? rec.items
        .filter(
          (item): item is Record<string, unknown> =>
            !!item && typeof item === "object",
        )
        .map((item) => ({
          id: typeof item.id === "string" ? item.id : "",
          label: typeof item.label === "string" ? item.label : "",
          palettes: Array.isArray(item.palettes)
            ? item.palettes.filter(
                (p): p is ShapePalette => p === "logos" || p === "icons",
              )
            : [],
          svg: typeof item.svg === "string" ? item.svg : "",
        }))
        .filter(
          (item) => item.id !== "" && item.label !== "" && item.svg !== "",
        )
    : [];
  return {
    schemaVersion:
      typeof rec.schemaVersion === "number" ? rec.schemaVersion : 1,
    items,
    hiddenBuiltins: Array.isArray(rec.hiddenBuiltins)
      ? rec.hiddenBuiltins.filter((x): x is string => typeof x === "string")
      : [],
  };
}

function normalizeLoad(raw: unknown): ShapeLibraryLoad {
  if (!raw || typeof raw !== "object") return EMPTY_LOAD;
  const rec = raw as Record<string, unknown>;
  return {
    library: normalizeDoc(rec.library),
    builtins: Array.isArray(rec.builtins)
      ? rec.builtins
          .filter(
            (b): b is { id: string; label: string } =>
              !!b &&
              typeof b === "object" &&
              typeof (b as { id?: unknown }).id === "string" &&
              typeof (b as { label?: unknown }).label === "string",
          )
          .map((b) => ({ id: b.id, label: b.label }))
      : [],
    snapshots: Array.isArray(rec.snapshots)
      ? rec.snapshots.filter((x): x is string => typeof x === "string")
      : [],
    warnings: Array.isArray(rec.warnings)
      ? rec.warnings.filter((x): x is string => typeof x === "string")
      : [],
  };
}

/** 读取用户图形库；非桌面环境 / 失败降级空库（不阻塞编辑器与设置页）。 */
export async function loadShapeLibrary(): Promise<ShapeLibraryLoad> {
  if (!isTauriEnv()) return EMPTY_LOAD;
  try {
    return normalizeLoad(await invoke<unknown>("load_shape_library"));
  } catch {
    return EMPTY_LOAD;
  }
}

function notifyChanged(): void {
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(SHAPE_LIBRARY_EVENT));
    }
  } catch {
    /* 忽略 */
  }
}

/** 订阅图形库变更（设置页 / AI 写入后）。返回取消订阅函数。 */
export function onShapeLibraryChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(SHAPE_LIBRARY_EVENT, handler);
  return () => window.removeEventListener(SHAPE_LIBRARY_EVENT, handler);
}

export function notifyShapeLibraryChanged(): void {
  notifyChanged();
}

export async function addShapeLibraryItem(
  item: ShapeLibraryItem,
): Promise<ShapeLibraryLoad> {
  const load = normalizeLoad(
    await invoke<unknown>("add_shape_library_item", { item }),
  );
  notifyChanged();
  return load;
}

export async function removeShapeLibraryItem(
  id: string,
): Promise<ShapeLibraryLoad> {
  const load = normalizeLoad(
    await invoke<unknown>("remove_shape_library_item", { id }),
  );
  notifyChanged();
  return load;
}

export async function restoreShapeLibrary(options?: {
  id?: string;
  snapshot?: string;
}): Promise<ShapeLibraryLoad> {
  const load = normalizeLoad(
    await invoke<unknown>("restore_shape_library", {
      id: options?.id ?? null,
      snapshot: options?.snapshot ?? null,
    }),
  );
  notifyChanged();
  return load;
}

export async function pickShapeLibrarySvg(): Promise<PickedShapeSvg | null> {
  if (!isTauriEnv()) return null;
  const raw = await invoke<unknown>("pick_shape_library_svg");
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as { fileName?: unknown; svg?: unknown };
  if (typeof rec.fileName !== "string" || typeof rec.svg !== "string") {
    return null;
  }
  return { fileName: rec.fileName, svg: rec.svg };
}
