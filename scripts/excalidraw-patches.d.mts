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
  boundTextReflowRewrites: number;
  boundTextAnchorRewrites: number;
  zhLocalePatched: boolean;
  enFontCategoryPatched: boolean;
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
  boundTextReflowResidual: number;
  boundTextAnchorResidual: number;
  zhLocaleMissing: number;
  fontCategoryResidual: number;
  enFontCategoryOk: boolean;
}

export interface ZhLocaleReport {
  missing: number;
  fontCategoryResidual: number;
  enFontCategoryOk: boolean;
}

export function applyPatches(options?: { write?: boolean }): PatchReport;
export function assertPatched(): AssertReport;
export function patchZhLocale(options?: { write?: boolean }): boolean;
export function assertZhLocale(): ZhLocaleReport;
export function patchBoundTextReflow(options?: { write?: boolean }): {
  rewrites: number;
};
export function assertBoundTextReflow(): { residual: number };
export function patchBoundTextAnchor(options?: { write?: boolean }): {
  rewrites: number;
};
export function assertBoundTextAnchor(): { residual: number };
export function main(argv?: string[]): PatchReport | AssertReport;
