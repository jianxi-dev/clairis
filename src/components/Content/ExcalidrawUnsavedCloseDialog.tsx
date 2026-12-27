import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../../stores/index";

/**
 * excalidraw 编辑态未保存关闭拦截（excalidraw-editor 1.3 / A-3.1）。
 *
 * store 的 `closeTab` 在 excalidraw 脏页签上不改关闭、改置 `blockedCloseTabId`；
 * 本浮层渲染在该页签上：取消 → 留在编辑态；仍然关闭 → `forceCloseTab` 绕过拦截。
 * Esc / 点遮罩 = 取消。挂在 App 根，任意关闭路径（TabBar ×、右键、⌘W、分栏）都命中。
 */
export default function ExcalidrawUnsavedCloseDialog() {
  const blockedCloseTabId = useStore((s) => s.blockedCloseTabId);
  const dismiss = useStore((s) => s.dismissBlockedClose);
  const forceClose = useStore((s) => s.forceCloseTab);

  useEffect(() => {
    if (!blockedCloseTabId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }
    };
    // 捕获阶段：模态浮层开着时 Esc 先被这里消费，不落到画布 / 全局快捷键。
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [blockedCloseTabId, dismiss]);

  if (!blockedCloseTabId) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/40"
      onClick={dismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="未保存改动"
        data-testid="excalidraw-unsaved-close"
        className="w-80 rounded-lg border p-4 text-sm shadow-xl"
        style={{
          background: "var(--app-surface)",
          borderColor: "var(--app-border)",
          color: "var(--app-text)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 font-medium">此白板有未保存改动</div>
        <div className="mb-4" style={{ color: "var(--app-text-2)" }}>
          关闭页签将丢失尚未保存的画布改动。
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-testid="excalidraw-unsaved-close-cancel"
            className="rounded border px-3 py-1.5"
            style={{ borderColor: "var(--app-border)" }}
            onClick={dismiss}
          >
            取消
          </button>
          <button
            type="button"
            data-testid="excalidraw-unsaved-close-discard"
            className="rounded border px-3 py-1.5"
            style={{
              background: "var(--app-accent-soft)",
              borderColor: "var(--app-accent)",
              color: "var(--app-accent)",
            }}
            onClick={() => forceClose(blockedCloseTabId)}
          >
            仍然关闭
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
