/**
 * excalidraw 图片容器（`.excalidraw.svg` / `.excalidraw.png`）导出（excalidraw-editor 2.2 / D4）。
 *
 * 官方 `exportToSvg` / `exportToBlob` 在 `appState.exportEmbedScene: true` 时把场景
 * 内嵌进产物（SVG metadata 注释 / PNG tEXt chunk），与 Excalidraw「Embed scene」一致。
 * 这里只做一层薄封装：把编辑态的 elements / appState / files 转成带内嵌 scene 的
 * 图片字节，供保存（2.2）与「导出另存」（2.3）共用。
 *
 * 纯函数 + 动态 import 官方引擎（与 ExcalidrawEditor 的 `loadExcalidraw` 同 chunk，
 * 不额外拉依赖）。
 */

import type { ExcalidrawElementData } from "./excalidrawInitialData";

export type ExcalidrawImageFormat = "svg" | "png";

/** 官方导出需要的场景三件套（元素 / 应用状态 / 嵌入文件）。 */
export interface ExcalidrawExportScene {
  elements: readonly ExcalidrawElementData[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

export interface ExcalidrawExportModule {
  exportToSvg: (opts: {
    elements: readonly ExcalidrawElementData[];
    appState: Record<string, unknown>;
    files: Record<string, unknown>;
    exportPadding?: number;
  }) => Promise<SVGSVGElement>;
  exportToBlob: (opts: {
    elements: readonly ExcalidrawElementData[];
    appState: Record<string, unknown>;
    files: Record<string, unknown>;
    mimeType?: string;
    exportPadding?: number;
  }) => Promise<Blob>;
}

let cached: ExcalidrawExportModule | null = null;

async function loadExportModule(): Promise<ExcalidrawExportModule> {
  if (cached) return cached;
  const mod = (await import("@excalidraw/excalidraw")) as unknown as ExcalidrawExportModule;
  cached = mod;
  return mod;
}

/** 导出带内嵌 scene 的 SVG 文本。 */
export async function exportExcalidrawSvg(
  scene: ExcalidrawExportScene,
): Promise<string> {
  const mod = await loadExportModule();
  const svg = await mod.exportToSvg({
    elements: scene.elements,
    appState: {
      ...scene.appState,
      exportEmbedScene: true,
      exportBackground: true,
    },
    files: scene.files,
  });
  return svg.outerHTML;
}

/** 导出带内嵌 scene 的 PNG 字节。 */
export async function exportExcalidrawPng(
  scene: ExcalidrawExportScene,
): Promise<Uint8Array> {
  const mod = await loadExportModule();
  const blob = await mod.exportToBlob({
    elements: scene.elements,
    appState: {
      ...scene.appState,
      exportEmbedScene: true,
      exportBackground: true,
    },
    files: scene.files,
    mimeType: "image/png",
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/** 按容器格式导出图片字节（SVG 为 UTF-8 文本，PNG 为二进制）。 */
export async function exportExcalidrawImage(
  format: ExcalidrawImageFormat,
  scene: ExcalidrawExportScene,
): Promise<Uint8Array> {
  if (format === "svg") {
    return new TextEncoder().encode(await exportExcalidrawSvg(scene));
  }
  return exportExcalidrawPng(scene);
}
