import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import AiConversation from "./AiConversation";
import Icon from "../Icon";

const WIDTH_STORAGE_KEY = "biaoyue.agentSidebar.width";

function readStoredWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * 右侧 Agent 边栏（design-system §7.9）：全局列，与 pane 根并列，不进分栏树。
 * 宽度默认 --agent-sidebar-width，拖拽钳制在 [min, max] 并写入 localStorage。
 */
export default function AgentSidebar() {
  const open = useAiEntryStore((s) => s.agentSidebarOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !open) return;
    const stored = readStoredWidth();
    if (stored !== null) el.style.width = `${stored}px`;
    return () => {
      el.style.width = "";
    };
  }, [open]);

  const onPointerDown = useCallback((e: ReactPointerEvent) => {
    const el = rootRef.current;
    if (!el) return;
    e.preventDefault();
    dragState.current = {
      startX: e.clientX,
      startWidth: el.getBoundingClientRect().width,
    };
    const move = (ev: PointerEvent) => {
      const state = dragState.current;
      if (!state) return;
      const style = getComputedStyle(el);
      const rawMin = style.getPropertyValue("--agent-sidebar-min-width");
      const rawMax = style.getPropertyValue("--agent-sidebar-max-width");
      const min = rawMin ? Number(rawMin.replace("px", "")) : NaN;
      const max = rawMax ? Number(rawMax.replace("px", "")) : NaN;
      const delta = state.startX - ev.clientX;
      const lower = Number.isFinite(min) && min > 0 ? min : 0;
      const upper = Number.isFinite(max) && max > 0 ? max : Infinity;
      const next = Math.min(upper, Math.max(lower, state.startWidth + delta));
      el.style.width = `${Math.round(next)}px`;
    };
    const up = () => {
      dragState.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const width = rootRef.current?.getBoundingClientRect().width;
      if (width) {
        try {
          window.localStorage.setItem(
            WIDTH_STORAGE_KEY,
            String(Math.round(width)),
          );
        } catch {
          // localStorage 不可用时宽度仅在会话内保留。
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  if (!open) return null;

  return (
    <div
      ref={rootRef}
      data-agent-sidebar
      data-testid="agent-sidebar"
      className="agent-sidebar"
      style={{ width: "var(--agent-sidebar-width)" }}
    >
      <div
        data-agent-sidebar-resize
        onPointerDown={onPointerDown}
        className="agent-sidebar-resize"
      />
      <div className="agent-sidebar-header flex shrink-0 items-center gap-1 border-b border-[var(--app-border)] px-2 py-1">
        <span className="text-xs font-medium text-[var(--app-text)]">AI</span>
        <button
          type="button"
          data-agent-sidebar-close
          aria-label="收起右侧 Agent 边栏"
          title="收起（⌘⇧A）"
          onClick={() => useAiEntryStore.getState().closeAgentSidebar()}
          className="ml-auto rounded p-0.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <AiConversation />
      </div>
    </div>
  );
}
