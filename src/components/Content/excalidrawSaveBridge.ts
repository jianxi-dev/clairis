/**
 * excalidraw 编辑态手动保存桥（excalidraw-editor 1.2 / A-2.1）。
 *
 * ⌘S 走 App 的全局键位派发，而编辑画布是动态挂载的官方引擎（组件树深处），
 * App 拿不到它的 imperative 句柄。这里用模块级注册表按 tabId 暴露当前编辑态
 * 的 `save()`，App 的 `handleSaveFile` 在 excalidraw 编辑态时转调它。
 *
 * 与 `editors/editorRef.ts` 同构：store 只存纯状态，命令式句柄放模块级 Map。
 */

export type ExcalidrawSaveFn = () => Promise<void>;

const saveFns = new Map<string, ExcalidrawSaveFn>();

export function registerExcalidrawSave(tabId: string, fn: ExcalidrawSaveFn) {
  saveFns.set(tabId, fn);
}

export function unregisterExcalidrawSave(tabId: string) {
  saveFns.delete(tabId);
}

export function getExcalidrawSave(tabId: string): ExcalidrawSaveFn | null {
  return saveFns.get(tabId) ?? null;
}

/**
 * 把 Tauri 命令错误归一为可读中文文案。
 *
 * Rust `AppError` 是 externally-tagged 序列化枚举（`{ Validation: { message } }`），
 * 直接 `typeof e === "string"` 取不到消息；同时兼容字符串 / Error / 普通对象。
 */
export function excalidrawErrorMessage(e: unknown, fallback: string): string {
  if (typeof e === "string") return e || fallback;
  if (e instanceof Error && e.message) return e.message;
  if (e && typeof e === "object") {
    const rec = e as Record<string, unknown>;
    const validation = rec.Validation;
    if (validation && typeof validation === "object") {
      const message = (validation as Record<string, unknown>).message;
      if (typeof message === "string" && message) return message;
    }
    if (typeof rec.message === "string" && rec.message) return rec.message;
    if (typeof rec.error === "string" && rec.error) return rec.error;
  }
  return fallback;
}
