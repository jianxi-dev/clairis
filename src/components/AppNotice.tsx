import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { clearAppNotice, useAppNotice } from "../lib/appNotice";
import { useStore } from "../stores";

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

  // 「用标月打开」（browser-agent-actions-6b D6 / 票 3.2）：下载完成的
  // docx / xlsx / pptx 通知带打开按钮；打开后清除通知。
  const openInApp = () => {
    const path = notice.action?.path;
    if (!path) return;
    void invoke<{ path: string; content: string }>("open_file_direct", { path })
      .then((result) => {
        useStore.getState().openFile(result.path, result.content);
      })
      .catch(() => {
        // 打开失败保留通知（用户可重试或忽略，自动消失计时不变）。
      })
      .finally(() => clearAppNotice());
  };

  return (
    <div
      data-testid="app-notice"
      role="status"
      className="app-notice fixed left-1/2 top-4 z-[2147483001] -translate-x-1/2 rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-surface)] px-4 py-2 text-sm text-[var(--app-text-2)] shadow-lg"
    >
      {notice.text}
      {notice.action && (
        <button
          type="button"
          data-app-notice-action
          onClick={openInApp}
          className="ml-2 rounded-[var(--radius-8)] bg-[var(--app-accent-fill)] px-2 py-0.5 text-xs font-medium text-[var(--app-on-accent)]"
        >
          {notice.action.label}
        </button>
      )}
    </div>
  );
}
