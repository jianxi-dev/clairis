/**
 * `browser-fs-access` 的主机适配 shim（excalidraw-editor 1.1 / D2；1.7 / D7c）。
 *
 * `@excalidraw/excalidraw` 内部用 `browser-fs-access` 的 `fileOpen` / `fileSave` /
 * `supported` 做「打开 / 另存」的系统文件选择（File System Access API）。标月走
 * Tauri：由 `vite.config.ts` 的 `resolve.alias` 把 `browser-fs-access` 指到本模块，
 * 使官方包不会把浏览器 File System Access UI 打进包。
 *
 * 1.7 / D7c：`fileOpen` 走系统本地文件选择（`tauri-plugin-dialog` 的 `open` +
 * `open_file_direct` 读文本），返回官方期望的 `Blob`——官方素材库「...」菜单的
 * 「打开 / 导入」据此把 `.excalidrawlib` 导入当前编辑器。取消选择抛 `AbortError`
 * （官方 `muteFSAbortError` / `onLibraryImport` 按取消静默处理）。非 Tauri 环境
 * 无系统对话框，抛可读错误。
 */

/** 用户取消文件选择（官方按 `AbortError` 静默处理，不再叠错误提示）。 */
export class AbortError extends Error {
  name = "AbortError";
  constructor(message = "已取消选择文件") {
    super(message);
  }
}

/** 非 Tauri 环境无系统文件选择能力，给可读原因。 */
export const NOT_SUPPORTED_MESSAGE =
  "标月编辑态暂不支持该文件操作（浏览器环境无系统文件选择）";

export interface FileOpenOptions {
  description?: string;
  extensions?: string[];
  mimeTypes?: string[];
  multiple?: boolean;
  // 官方包可能传 legacySetup 等浏览器专用选项，这里忽略。
  [key: string]: unknown;
}

async function pickAndReadBlob(
  options: FileOpenOptions | FileOpenOptions[],
): Promise<Blob> {
  const opts = (Array.isArray(options) ? options[0] : options) ?? {};
  const isTauri =
    typeof window !== "undefined" &&
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ !==
      undefined;
  if (!isTauri) {
    throw new Error(NOT_SUPPORTED_MESSAGE);
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { invoke } = await import("@tauri-apps/api/core");
  const picked = await open({
    multiple: false,
    directory: false,
    title: opts.description || "选择文件",
    filters:
      Array.isArray(opts.extensions) && opts.extensions.length > 0
        ? [
            {
              name: opts.description || "文件",
              extensions: opts.extensions.map((e) =>
                e.startsWith(".") ? e.slice(1) : e,
              ),
            },
          ]
        : undefined,
  });
  if (picked === null) throw new AbortError();
  const path = Array.isArray(picked) ? picked[0] : picked;
  if (typeof path !== "string" || path === "") throw new AbortError();
  const result = await invoke<{ content: string; path: string }>(
    "open_file_direct",
    { path },
  );
  return new Blob([result.content], { type: "application/json" });
}

export async function fileOpen(
  options?: FileOpenOptions | FileOpenOptions[],
): Promise<Blob> {
  return pickAndReadBlob(options ?? {});
}

/**
 * 素材库「...」菜单「打开 / 导入」专用：弹系统文件选择（限定 `.excalidrawlib` /
 * `.json`），读回文本 Blob 供官方 `updateLibrary` 导入。官方 `onLibraryImport`
 * 直接调 `fileOpen({ description })`，故 `fileOpen` 已覆盖该路径；此函数供
 * 需要显式限扩展名的场景（e2e / 未来的本地导入入口）复用。
 */
export async function fileOpenLibrary(): Promise<Blob> {
  return pickAndReadBlob({
    description: "Excalidraw library files",
    extensions: [".excalidrawlib", ".json"],
  });
}

/** 1.7：编辑态保存仍由应用自带保存按钮 / ⌘S 承担；官方 `fileSave` 调用即拒。 */
function notSupported(): never {
  throw new Error(NOT_SUPPORTED_MESSAGE);
}

export const fileSave = notSupported as (...args: unknown[]) => never;
export const open = notSupported as (...args: unknown[]) => never;
export const saveFile = notSupported as (...args: unknown[]) => never;
export const saveAs = notSupported as (...args: unknown[]) => never;
/** 官方包用 `supported` 判断能否走 File System Access；恒 false 走 legacy 分支。 */
export const supported = false;
export const defaultOpenOptions = {};
export const defaultSaveOptions = {};

export default {
  fileOpen,
  fileSave,
  open,
  saveFile,
  saveAs,
  supported,
  defaultOpenOptions,
  defaultSaveOptions,
};
