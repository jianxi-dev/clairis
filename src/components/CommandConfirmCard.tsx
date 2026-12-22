import { useEffect } from "react";
import { useCommandConfirmStore } from "../stores/commandConfirm";

/**
 * 命令确认卡（票 1.4 / X-5）：QuickOpen 与键位派发共用。
 * 带 confirmation 的 host 命令执行前必须经此卡确认；取消不执行，Esc 先关卡。
 */
export default function CommandConfirmCard() {
  const pending = useCommandConfirmStore((s) => s.pending);
  const confirm = useCommandConfirmStore((s) => s.confirm);
  const cancel = useCommandConfirmStore((s) => s.cancel);

  useEffect(() => {
    if (!pending) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        confirm();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [pending, cancel, confirm]);

  if (!pending) return null;

  return (
    <div
      data-quick-confirm-card
      role="alertdialog"
      aria-modal="true"
      aria-label="命令确认"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div className="w-[420px] max-w-full rounded-[var(--radius-12)] border border-[var(--app-border)] bg-[var(--app-bg)] p-4 [box-shadow:var(--shadow-dialog)]">
        <div className="text-sm font-medium text-[var(--app-text)]">
          {pending.label}
        </div>
        <div className="mt-1 text-[12px] text-[var(--app-text-3)]">
          插件：{pending.pluginLabel}
        </div>
        <div className="mt-3 text-[13px] text-[var(--app-text-2)]">
          {pending.confirmation}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            data-quick-confirm-cancel
            onClick={cancel}
            className="rounded-[var(--radius-6)] border border-[var(--app-border)] px-3 py-1.5 text-[13px] text-[var(--app-text-2)]"
          >
            取消
          </button>
          <button
            type="button"
            data-quick-confirm-ok
            onClick={confirm}
            className="rounded-[var(--radius-6)] bg-[var(--app-accent-fill)] px-3 py-1.5 text-[13px] text-[var(--app-on-accent)]"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
}
