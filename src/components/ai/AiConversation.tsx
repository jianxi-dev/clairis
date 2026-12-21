import { useEffect, useRef, useState } from "react";
import {
  selectActiveSessionMessages,
  useAiEntryStore,
  type AgentCitation,
  type AgentTurnProgress,
} from "../../hooks/useAiEntry";
import { getMenuItems } from "../../lib/dataSurfaces/store";
import { splitCitations } from "../../lib/agent/citations";
import { locateCitation } from "../../lib/agent/citationLocate";

function describeProgress(progress: AgentTurnProgress | null): string {
  if (!progress) return "准备中…";
  switch (progress.phase) {
    case "prepare":
      return "准备中…";
    case "model":
      return "等待模型…";
    case "tool":
      return progress.toolName
        ? `执行工具 ${progress.toolName}…`
        : "执行工具…";
    case "tool_done":
      return progress.toolName
        ? `工具 ${progress.toolName} 完成`
        : "工具完成";
    case "done":
      return "生成回答…";
    case "cancelled":
      return "已取消";
    case "error":
      return "出了点问题";
    default:
      return "处理中…";
  }
}

/**
 * AI 对话正文（layout-portal 9.1）——右侧 Agent 边栏内唯一宿主。
 *
 * 唯一真相是活动会话的 messages：本组件不持任何本地消息状态，
 * 边栏收起 / 重开、切换会话都不丢对话。
 */
export default function AiConversation() {
  const messages = useAiEntryStore(selectActiveSessionMessages);
  const input = useAiEntryStore((s) => s.input);
  const submitting = useAiEntryStore((s) => s.submitting);
  const turnProgress = useAiEntryStore((s) => s.turnProgress);
  const pendingConfirm = useAiEntryStore((s) => s.pendingConfirm);
  const [citationNotice, setCitationNotice] = useState<string | null>(null);
  const locatingRef = useRef(false);

  const handleCitationClick = async (citation: AgentCitation) => {
    if (locatingRef.current) return;
    locatingRef.current = true;
    try {
      const found = await locateCitation(citation.sourceRef);
      setCitationNotice(
        found ? null : "未找到引用锚点，已回到文档顶部",
      );
    } catch {
      setCitationNotice("未找到引用锚点，已回到文档顶部");
    } finally {
      locatingRef.current = false;
    }
  };

  const [presetOpen, setPresetOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const submit = () => {
    useAiEntryStore.getState().requestSubmit(useAiEntryStore.getState().input);
  };

  const progressText = describeProgress(turnProgress);

  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      {citationNotice && (
        <div
          data-citation-notice
          role="status"
          className="mx-2 mb-1 flex items-center justify-between gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-200"
        >
          <span>{citationNotice}</span>
          <button
            type="button"
            data-citation-notice-close
            aria-label="关闭提示"
            onClick={() => setCitationNotice(null)}
            className="rounded px-1.5 py-0.5 text-[10px] hover:bg-[var(--app-sunken)]"
          >
            关闭
          </button>
        </div>
      )}

      <div
        ref={listRef}
        data-ai-thread
        className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2"
      >
        {messages.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            用一句话让 AI 帮你调整标月，改动可随时撤销。
          </p>
        ) : (
          <ul className="space-y-1.5">
            {messages.map((m) => (
              <li
                key={m.id}
                data-ai-message
                data-role={m.role}
                className={
                  m.role === "user"
                    ? "text-gray-800 dark:text-gray-100 font-medium"
                    : `whitespace-pre-wrap ${
                        m.isError
                          ? "text-red-600 dark:text-red-400"
                          : "text-gray-600 dark:text-gray-300"
                      }`
                }
              >
                {m.role === "assistant" ? (
                  <span>
                    {splitCitations(m.content, m.citations ?? []).map((seg, i) =>
                      seg.kind === "text" ? (
                        <span key={i}>{seg.text}</span>
                      ) : (
                        <button
                          key={i}
                          type="button"
                          data-citation-chip={seg.citation.evidenceId}
                          data-citation-source-id={seg.citation.sourceRef.sourceId}
                          title={seg.citation.sourceRef.title}
                          onClick={() => void handleCitationClick(seg.citation)}
                          className="mx-0.5 inline-flex items-center rounded-full border border-[var(--app-border)] px-1.5 text-[10px] leading-4 text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
                        >
                          {seg.index}
                        </button>
                      ),
                    )}
                    {(m.warnings ?? []).length > 0 && (
                      <span
                        data-ai-warnings
                        className="mt-1 block text-[10px] text-[var(--app-text-3)]"
                      >
                        {(m.warnings ?? []).map((w, i) => (
                          <span key={i} data-ai-warning className="block">
                            {w}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                ) : (
                  m.content
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {submitting && (
        <div className="flex items-center justify-start gap-1.5 px-2.5 pb-1.5 text-xs text-[var(--app-text-3)]">
          <span
            data-agent-progress
            className="min-w-0 max-w-[70%] truncate"
            aria-live="polite"
          >
            {progressText}
          </span>
          <button
            type="button"
            data-testid="agent-cancel"
            aria-label="取消"
            onClick={() => useAiEntryStore.getState().cancelTurn()}
            className="shrink-0 rounded px-1.5 py-0.5 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
          >
            取消
          </button>
        </div>
      )}

      {pendingConfirm && (
        <div
          data-ai-confirm-card
          className="mx-2 mb-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 dark:border-amber-700/50 dark:bg-amber-900/20"
        >
          <p className="text-xs text-gray-700 dark:text-gray-200">
            {pendingConfirm.summary || "将让 AI 修改标月的显示设置，继续？"}
          </p>
          <div className="mt-1.5 flex gap-2">
            <button
              type="button"
              data-ai-confirm-ok
              onClick={() => useAiEntryStore.getState().confirmPendingSubmit()}
              className="rounded-md bg-[#0071e3] px-2.5 py-1 text-xs font-medium text-white"
            >
              继续
            </button>
            <button
              type="button"
              data-ai-confirm-cancel
              onClick={() => useAiEntryStore.getState().cancelPendingSubmit()}
              className="rounded-md bg-gray-200 px-2.5 py-1 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-200"
            >
              取消
            </button>
          </div>
        </div>
      )}

      <form
        data-ai-composer
        className="flex items-center gap-1 border-t border-black/5 px-2 py-1.5 dark:border-white/10"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          data-ai-input
          rows={1}
          value={input}
          onChange={(e) => useAiEntryStore.getState().setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          aria-label="告诉 AI 要做什么"
          placeholder="告诉 AI 要做什么…"
          className="min-w-0 flex-1 resize-none bg-transparent text-sm text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        <button
          type="submit"
          data-ai-send
          disabled={submitting || input.trim() === ""}
          title={
            submitting
              ? "正在处理，请稍候"
              : input.trim() === ""
                ? "先输入要 AI 做什么"
                : "发送"
          }
          className="shrink-0 rounded-md px-2 py-1 text-xs text-[#0071e3] disabled:opacity-40"
        >
          {submitting ? "处理中" : "发送"}
        </button>
      </form>

      <div className="relative flex items-center gap-2 border-t border-black/5 px-2 py-1 text-xs dark:border-white/10">
        <button
          type="button"
          data-ai-presets-button
          aria-haspopup="menu"
          aria-expanded={presetOpen}
          onClick={() => setPresetOpen((v) => !v)}
          className="rounded px-1.5 py-0.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          预设
        </button>
        <button
          type="button"
          data-ai-history-button
          onClick={() => useAiEntryStore.getState().openPanel()}
          className="rounded px-1.5 py-0.5 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          历史
        </button>
        {presetOpen && (
          <div
            data-ai-presets-menu
            role="menu"
            className="absolute bottom-full left-2 z-10 mb-1 w-44 rounded border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-800"
          >
            {getMenuItems("ai-float-presets").map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                data-ai-preset={item.action.slice("preset:".length)}
                onClick={() => {
                  setPresetOpen(false);
                  useAiEntryStore
                    .getState()
                    .requestApplyPreset(item.action.slice("preset:".length));
                }}
                className="block w-full px-3 py-1.5 text-left text-xs hover:bg-gray-100 dark:hover:bg-gray-700"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
