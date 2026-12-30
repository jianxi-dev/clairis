import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  selectActiveSessionMessages,
  useAiEntryStore,
  type AgentCitation,
  type AgentSkillRef,
  type AgentTurnProgress,
} from "../../hooks/useAiEntry";
import {
  filterAgentSkills,
  useAgentSkillsStore,
  type AgentSkill,
} from "../../stores/agentSkills";
import { getMenuItems } from "../../lib/dataSurfaces/store";
import { renderAssistantMarkdown } from "../../lib/agent/citations";
import { locateCitation } from "../../lib/agent/citationLocate";

/** 技能回合标注（票 2.2 / A-4.2）：插件名 + 技能名 + 权限 scope。 */
function SkillBadge({ skill }: { skill: AgentSkillRef }) {
  return (
    <div
      data-agent-skill-badge
      data-agent-skill-name={skill.name}
      data-agent-skill-plugin={skill.pluginName || skill.pluginId}
      className="my-1 flex flex-wrap items-center gap-1 text-[10px] text-[var(--app-text-3)]"
    >
      <span
        data-agent-skill-plugin-badge
        className="rounded-full border border-[var(--app-border)] px-1.5 py-0.5"
      >
        {skill.pluginName || skill.pluginId}
      </span>
      <span data-agent-skill-name-label className="font-medium">
        {skill.name}
      </span>
      <span
        data-agent-skill-permission
        className="rounded-full border border-[var(--app-border)] px-1.5 py-0.5"
      >
        {skill.permissions.length > 0
          ? skill.permissions.join("、")
          : "无额外权限"}
      </span>
    </div>
  );
}

/** 错误消息保持纯文本：转义后注入，避免把错误串当 HTML 解析。 */
function escapePlainText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function describeProgress(progress: AgentTurnProgress | null): string {
  if (!progress) return "准备中…";
  switch (progress.phase) {
    case "prepare":
      return "准备中…";
    case "model":
      return "等待模型…";
    case "tool":
      return progress.toolName ? `执行工具 ${progress.toolName}…` : "执行工具…";
    case "tool_done":
      return progress.toolName ? `工具 ${progress.toolName} 完成` : "工具完成";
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
/**
 * 技能目录浮层（票 2.2 / A-4.1）：输入 `/` 唤起，Esc 关闭且不清空输入。
 *
 * 浮层契约（popup-lifecycle R3/R6）：外部按压 / 滚动 / resize 关闭由父组件挂
 * document 捕获监听（`AiConversation`）；本组件负责键盘通路——ArrowDown/Up
 * 移动高亮、Enter 选中，焦点在 filter 上时经冒泡同样生效。
 */
function SkillPalette({
  skills,
  onPick,
  onClose,
  rootRef,
}: {
  skills: AgentSkill[];
  onPick: (skill: AgentSkill) => void;
  onClose: () => void;
  rootRef: RefObject<HTMLDivElement>;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const filtered = useMemo(
    () => filterAgentSkills(skills, query),
    [skills, query],
  );
  // 过滤后条目变少时把高亮收敛到有效范围（不越界、不残留错位）。
  const active =
    filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1);
  const moveHighlight = (delta: number) => {
    if (filtered.length === 0) return;
    setActiveIndex(
      (((active + delta) % filtered.length) + filtered.length) %
        filtered.length,
    );
  };
  return (
    <div
      ref={rootRef}
      data-agent-skill-palette
      role="menu"
      aria-label="技能目录"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveHighlight(1);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          moveHighlight(-1);
          return;
        }
        // Enter 选中高亮项；preventDefault 同时阻止浮层内 filter 触发 <form>
        // 隐式提交主输入（浮层渲染在 <form data-ai-composer> 内）。
        if (e.key === "Enter") {
          e.preventDefault();
          const skill = filtered[active];
          if (skill) onPick(skill);
        }
      }}
      className="absolute bottom-full left-2 right-2 z-20 mb-1 max-h-[60vh] overflow-y-auto rounded-[var(--radius-12)] border border-[var(--app-border)] bg-[var(--app-surface)] [box-shadow:var(--shadow-panel)]"
    >
      <div className="flex items-center gap-1.5 border-b border-[var(--app-border)] px-2 py-1.5">
        <input
          data-agent-skill-filter
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="按名称 / 描述 / 触发词 / 插件名过滤"
          aria-label="过滤技能"
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-gray-400"
        />
      </div>
      <div className="max-h-56 overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <p
            data-agent-skill-empty
            className="px-2.5 py-2 text-xs text-[var(--app-text-3)]"
          >
            没有匹配的技能
          </p>
        ) : (
          filtered.map((skill, index) => (
            <button
              key={`${skill.pluginId}::${skill.name}`}
              type="button"
              role="menuitem"
              data-agent-skill-item
              data-agent-skill-item-name={skill.name}
              data-agent-skill-item-plugin={skill.pluginName}
              data-agent-skill-item-active={
                index === active ? "true" : undefined
              }
              onClick={() => onPick(skill)}
              className={`block w-full px-2.5 py-1.5 text-left hover:bg-[var(--app-sunken)]${
                index === active ? " bg-[var(--app-sunken)]" : ""
              }`}
            >
              <span className="flex items-center gap-1.5">
                <span className="text-xs text-[var(--app-text)]">
                  {skill.name}
                </span>
                <span className="rounded-full border border-[var(--app-border)] px-1.5 text-[10px] text-[var(--app-text-3)]">
                  {skill.pluginName}
                </span>
              </span>
              {skill.description && (
                <span className="mt-0.5 block text-[10px] text-[var(--app-text-3)]">
                  {skill.description}
                </span>
              )}
              {skill.triggers.length > 0 && (
                <span
                  data-agent-skill-item-triggers
                  className="mt-0.5 block text-[10px] text-[var(--app-text-3)]"
                >
                  触发词：{skill.triggers.join("、")}
                </span>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export default function AiConversation() {
  const messages = useAiEntryStore(selectActiveSessionMessages);
  const input = useAiEntryStore((s) => s.input);
  const submitting = useAiEntryStore((s) => s.submitting);
  const turnProgress = useAiEntryStore((s) => s.turnProgress);
  const pendingConfirm = useAiEntryStore((s) => s.pendingConfirm);
  const skills = useAgentSkillsStore((s) => s.skills);
  const loadSkills = useAgentSkillsStore((s) => s.load);
  const [citationNotice, setCitationNotice] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const locatingRef = useRef(false);
  const paletteRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (skills.length === 0) void loadSkills();
  }, [skills.length, loadSkills]);

  // `/` 浮层仅在「开头单个 `/`」时出现（票 2.2 / A-4.1）；`/` 后继续输入的
  // 文本作为查询过滤（参考编辑器斜杠菜单体验）。无已启用技能时浮层不渲染。
  const slashActive = input.startsWith("/") && !input.startsWith("//");
  const paletteSkills = useMemo(
    () => (slashActive ? filterAgentSkills(skills, input.slice(1)) : []),
    [slashActive, input, skills],
  );
  const paletteVisible = paletteOpen && slashActive && skills.length > 0;

  // R3：浮层打开期间，外部 pointerdown / 滚动 / resize 都关闭浮层。composer
  // （输入区）与浮层分别守卫，点击其内不关闭（浮层渲染在 form 内，composer
  // 命中即覆盖浮层，仍分别判定以明示意图）。
  useEffect(() => {
    if (!paletteVisible) return;
    const dismiss = () => setPaletteOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && paletteRef.current?.contains(target)) return;
      if (target && composerRef.current?.contains(target)) return;
      dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [paletteVisible]);

  const pickSkill = (skill: AgentSkill) => {
    setPaletteOpen(false);
    useAiEntryStore.getState().setPendingSkill({
      pluginId: skill.pluginId,
      pluginName: skill.pluginName,
      name: skill.name,
      permissions: skill.permissions,
    });
    useAiEntryStore.getState().setInput("");
  };

  const handleCitationClick = async (citation: AgentCitation) => {
    if (locatingRef.current) return;
    locatingRef.current = true;
    try {
      // #3407：定位超时兜底——任何等待悬挂都不能让守卫永远卡 true。
      const found = await Promise.race([
        locateCitation(citation.sourceRef).catch(() => false),
        new Promise<boolean>((resolve) => {
          window.setTimeout(() => resolve(false), 2000);
        }),
      ]);
      setCitationNotice(found ? null : "未找到引用锚点，已回到文档顶部");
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
                    : m.isError
                      ? "whitespace-pre-wrap text-red-600 dark:text-red-400"
                      : "text-gray-600 dark:text-gray-300"
                }
              >
                {m.skill && <SkillBadge skill={m.skill} />}
                {m.role === "assistant" ? (
                  <>
                    {/* 助手回答复用预览的 Markdown 管线（#3135）：标题 / 列表 /
                        表格 / 加粗按阅读排版渲染，引用标记由
                        renderAssistantMarkdown 换成 chip button。chip 的点击
                        走下方容器委托，不能写成内联 onclick（会被 DOMPurify
                        剥掉）。 */}
                    <div
                      className="ai-markdown"
                      onClick={(e) => {
                        const chip = (e.target as HTMLElement).closest(
                          "[data-citation-chip]",
                        ) as HTMLElement | null;
                        if (!chip) return;
                        const evidenceId = chip.getAttribute("data-citation-chip");
                        const citation = (m.citations ?? []).find(
                          (c) => c.evidenceId === evidenceId,
                        );
                        if (citation) void handleCitationClick(citation);
                      }}
                      dangerouslySetInnerHTML={{
                        __html: m.isError
                          ? escapePlainText(m.content)
                          : renderAssistantMarkdown(
                              m.content,
                              m.citations ?? [],
                            ),
                      }}
                    />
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
                  </>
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
        ref={composerRef}
        data-ai-composer
        className="relative flex items-center gap-1 border-t border-black/5 px-2 py-1.5 dark:border-white/10"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          data-ai-input
          rows={1}
          value={input}
          onChange={(e) => {
            const next = e.target.value;
            useAiEntryStore.getState().setInput(next);
            // `/` 浮层仅在「开头单个 `/`」时出现（票 2.2 / A-4.1）：输入以 `/`
            // 开头且有技能可列时打开；Esc 关闭且输入严格保留键入值。
            setPaletteOpen(next.startsWith("/") && !next.startsWith("//"));
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && paletteVisible) {
              e.preventDefault();
              e.stopPropagation();
              setPaletteOpen(false);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          aria-haspopup="menu"
          aria-expanded={paletteVisible}
          aria-label="告诉 AI 要做什么"
          placeholder="告诉 AI 要做什么…"
          className="min-w-0 flex-1 resize-none bg-transparent text-sm text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        {paletteVisible && (
          <SkillPalette
            skills={paletteSkills}
            onPick={pickSkill}
            onClose={() => setPaletteOpen(false)}
            rootRef={paletteRef}
          />
        )}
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
