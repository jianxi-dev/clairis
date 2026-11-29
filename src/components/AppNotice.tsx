import { useEffect, useRef } from "react";
import { clearAppNotice, useAppNotice } from "../lib/appNotice";

/** 自动消失时长（ms）。 */
const DISMISS_MS = 2600;

/**
 * 应用级轻提示：固定居中偏上，token 颜色，无交互。
 * 只渲染一条；由 store 去重，重复文本不重置计时。
 */
export default function AppNotice() {
  const notice = useAppNotice();
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!notice) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      clearAppNotice();
    }, DISMISS_MS);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [notice]);

  if (!notice) return null;
  return (
    <div
      data-testid="app-notice"
      role="status"
      className="app-notice fixed left-1/2 top-4 z-[2147483001] -translate-x-1/2 rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-surface)] px-4 py-2 text-sm text-[var(--app-text-2)] shadow-lg"
    >
      {notice.text}
    </div>
  );
}
