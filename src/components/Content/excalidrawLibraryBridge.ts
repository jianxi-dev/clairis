/**
 * 素材库导入桥（excalidraw-editor-4 1.7 / D7b）。
 *
 * addLibrary 深链在应用内浏览器页签（guest）里被 `LIBRARY_JS` 拦截，经既有桥
 * 上报主 webview；主 webview 侧把「待导入素材库 URL」按当前编辑中的页签交给
 * 对应编辑器的 `importLibrary(url)`。与 `excalidrawSaveBridge` 同构：store 只存
 * 纯状态，命令式导入函数放模块级 Map（按 tabId）。
 */

import { useStore } from "../../stores/index";

export type ExcalidrawLibraryImportFn = (libraryUrl: string) => Promise<void>;

const importFns = new Map<string, ExcalidrawLibraryImportFn>();

export function registerExcalidrawLibraryImport(
  tabId: string,
  fn: ExcalidrawLibraryImportFn,
) {
  importFns.set(tabId, fn);
}

export function unregisterExcalidrawLibraryImport(tabId: string) {
  importFns.delete(tabId);
}

export function getExcalidrawLibraryImport(
  tabId: string,
): ExcalidrawLibraryImportFn | null {
  return importFns.get(tabId) ?? null;
}

/**
 * addLibrary 深链路由（1.7 / D7b）：guest 拦截到 `#addLibrary=<url>` 后经桥上报，
 * 这里把 URL 导入「当前编辑中的白板」——优先活动页签，其次任一编辑会话中的
 * 白板页签；都没有则存 store 待进入编辑态后消费。
 */
export function routeAddLibrary(payload: unknown): void {
  const store = useStore.getState();
  const url = readLibraryUrl(payload);
  if (!url) return;
  const idToken = readIdToken(payload);
  const candidates = Object.values(store.tabs).filter(
    (t) => t.fileKind === "excalidraw" && store.excalidrawEditSessions[t.id],
  );
  const target =
    candidates.find((t) => t.id === store.activeTabId) ?? candidates[0];
  const importFn = target ? getExcalidrawLibraryImport(target.id) : null;
  if (importFn) {
    void importFn(url);
    return;
  }
  store.setPendingLibraryImport({ libraryUrl: url, idToken });
}

function readLibraryUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const url = (payload as Record<string, unknown>).libraryUrl;
  return typeof url === "string" && url !== "" ? url : null;
}

function readIdToken(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const token = (payload as Record<string, unknown>).idToken;
  return typeof token === "string" && token !== "" ? token : null;
}
