/** `scripts/excalidraw-patches.mjs` 的类型声明（tsconfig 含 vite.config.ts，需显式声明）。 */

export const ROOT: string;
export const LOCAL_FONT_FAMILIES: string[];

export interface PatchReport {
  version: string;
  fontRewrites: number;
  cdnFallbacks: number;
  localMetadataPatched: number;
  evalFreeApplied: number[];
  picaWorkerRewrites: number;
  ibrWorkerRewrites: number;
  changedFiles: string[];
}

export interface AssertReport {
  version: string;
  localFontRefs: number;
  cdnFallbackResidual: number;
  residualEvalFiles: number;
  dataWorkerResidual: number;
  blobWorkerRefs: number;
  xiaolaiMetaLocal: number;
  liberationMetaLocal: number;
}

export function applyPatches(options?: { write?: boolean }): PatchReport;
export function assertPatched(): AssertReport;
export function main(argv?: string[]): PatchReport | AssertReport;
