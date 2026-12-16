/**
 * 浏览器设置面板（BR-22，browser-batch7）：模态 + 抑制子 webview（显性模态，
 * 页面暂隐可接受——BR-15 教训注记：被动遮挡不可接受，主动模态可用）。
 * 首版设置项：默认主页（空 = 初始页 / 合法 http(s) URL；非法行内提示不写）。
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { isWebUrlPath } from "../lib/browserHost";
import { setSinkPopupExempt } from "../lib/browserHost";
import Icon from "./Icon";

interface BrowserSettingsPanelProps {
  /** 当前默认主页（config.browserHome ?? ""）。 */
  home: string;
  onSave: (home: string) => void;
  onClose: () => void;
}

export default function BrowserSettingsPanel({
  home,
  onSave,
  onClose,
}: BrowserSettingsPanelProps) {
  const [value, setValue] = useState(home);
  const [hint, setHint] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 下沉弹层豁免：模态打开期间停用 hitTest 挖除，保证面板可点击
  // （面板自带抑制子 webview，双保险覆盖两种层级形态）。
  useEffect(() => {
    setSinkPopupExempt("browser-settings", true);
    return () => setSinkPopupExempt("browser-settings", false);
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onEsc, { capture: true });
    return () => document.removeEventListener("keydown", onEsc, { capture: true });
  }, [onClose]);

  const invalid =
    value.trim() !== "" && !isWebUrlPath(value.trim()) ? "无效：须为合法 http(s) URL 或留空" : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed !== "" && !isWebUrlPath(trimmed)) {
      setHint(invalid ?? "无效");
      return;
    }
    onSave(trimmed);
  };

  return createPortal(
    <div
      data-testid="browser-settings-overlay"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="browser-settings-panel"
        className="w-[420px] max-w-full overflow-hidden rounded-lg border border-[var(--app-border)] bg-[var(--app-bg)] shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-[var(--app-border)] px-4 py-3">
          <Icon name="settings" size={14} className="text-[var(--app-text-3)]" />
          <span className="text-[14px] font-medium text-[var(--app-text)]">
            浏览器设置
          </span>
        </div>
        <form onSubmit={onSubmit} className="px-4 py-3">
          <label className="mb-1 block text-[12px] text-[var(--app-text-2)]">
            默认主页（留空显示初始页）
          </label>
          <input
            ref={inputRef}
            data-testid="browser-settings-input"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setHint(null);
            }}
            placeholder="https://example.com"
            className="w-full rounded-md border border-[var(--app-border)] bg-[var(--app-sunken)] px-2.5 py-1.5 text-[13px] text-[var(--app-text)] outline-none focus:border-[var(--app-accent)]"
          />
          {invalid && (
            <div
              data-testid="browser-settings-hint"
              className="mt-1 text-[12px] text-[var(--app-danger)]"
            >
              {invalid}
            </div>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              data-testid="browser-settings-cancel"
              onClick={onClose}
              className="rounded border border-[var(--app-border)] px-3 py-1 text-[13px] text-[var(--app-text-2)] hover:text-[var(--app-chrome-hover)]"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="browser-settings-save"
              className="rounded bg-[var(--app-accent-fill)] px-3 py-1 text-[13px] text-[var(--app-on-accent)] hover:opacity-90"
            >
              保存
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
