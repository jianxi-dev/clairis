/**
 * `browser-fs-access` 的主机适配 shim（excalidraw-editor 1.1 / D2）。
 *
 * `@excalidraw/excalidraw` 内部用 `browser-fs-access` 的 `fileOpen` / `fileSave` /
 * `supported` 做「打开 / 另存」的系统文件选择（File System Access API）。标月走
 * Tauri：编辑态 1.1 只读、不保存，因此这里**不实现**任何系统对话框，任何调用都
 * 抛可读错误（1.2 会扩展为走 Tauri 对话框 / 命令）。
 *
 * 由 `vite.config.ts` 的 `resolve.alias` 把 `browser-fs-access` 指到本模块，
 * 使官方包不会把浏览器 File System Access UI 打进包，也不会在编辑态误触系统
 * 文件选择。
 */

/** 1.1：编辑态不落地保存；调用即拒，给可读原因。 */
export const NOT_SUPPORTED_MESSAGE =
  "标月编辑态暂不支持该文件操作（1.1 只读接入，保存将在后续版本提供）";

function notSupported(): never {
  throw new Error(NOT_SUPPORTED_MESSAGE);
}

export const fileOpen = notSupported as (...args: unknown[]) => never;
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
