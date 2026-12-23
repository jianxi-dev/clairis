import type { AgentCitation } from "../../hooks/useAiEntry";
import { renderMarkdown } from "../../renderers/markdown";

export type CitationSegment =
  | { kind: "text"; text: string }
  | { kind: "citation"; citation: AgentCitation; index: number };

// 与后端 `parse_citations` 同规则：冒号（规范形）与短横线（模型按 evidenceId
// 原样抄写）都认，id 归一后再查 citation。
const CITATION_MARKER_RE = /\[\[ev[:-]([^\]]+)\]\]/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 把 `[[ev:<id>]]` / `[[ev-<id>]]` 占位换成引用 chip 段：合法引用保留为 chip；
 * 未知/非法占位直接丢弃（展示文本永不残留 `[[ev...]]`）。
 */
export function splitCitations(
  content: string,
  citations: AgentCitation[] = [],
): CitationSegment[] {
  const byId = new Map(citations.map((c) => [c.evidenceId, c]));
  const segments: CitationSegment[] = [];
  const re = new RegExp(CITATION_MARKER_RE.source, "g");
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    if (m.index > last) {
      segments.push({ kind: "text", text: content.slice(last, m.index) });
    }
    const raw = m[1];
    const citation = byId.get(raw) ?? byId.get(`ev-${raw}`);
    if (citation) {
      const index = citations.findIndex((c) => c.evidenceId === citation.evidenceId);
      segments.push({ kind: "citation", citation, index: index >= 0 ? index + 1 : 1 });
    }
    last = re.lastIndex;
  }
  if (last < content.length) {
    segments.push({ kind: "text", text: content.slice(last) });
  }
  return segments;
}

/** 引用 chip 的占位 token：纯字母数字，marked 不会改写、DOMPurify 不会剥离。 */
const CHIP_TOKEN_PREFIX = "EVCHIPTOKEN";
const CHIP_TOKEN_RE = new RegExp(`${CHIP_TOKEN_PREFIX}(\\d+)`, "g");

/**
 * 助手消息的 Markdown 渲染（#3135）：把引用标记先换成占位 token，整段走
 * `renderMarkdown`（与预览同一条 marked → DOMPurify 管线），再把净化后 HTML 里的
 * token 换回 chip `<button>`。
 *
 * 为什么先占位再整段渲染：引用标记夹在 `## 标题` / 列表 / 表格之间，若先切成
 * 文本段再逐段渲染，块级结构会被拆断（标题与正文分离、表格行各自成段）。占位
 * token 让标记以纯文本身份参与 Markdown 解析，块结构完整。
 *
 * 为什么用字符串替换而不是 React 节点：`renderMarkdown` 返回的是净化后的 HTML
 * 字符串，chip 必须以 HTML 片段注入；写成 React `<button>` 无法插入这段 HTML。
 * 注入放在 DOMPurify **之后**，因此 button 的属性不会被净化剥掉；属性值一律
 * 经 `escapeHtml` 转义，防止 title / id 里的引号破壳。
 *
 * 事件不写内联 onclick（会被 DOMPurify 剥掉）：由容器 `onClick` 委托
 * `[data-citation-chip]`，见 `AiConversation`。
 */
export function renderAssistantMarkdown(
  content: string,
  citations: AgentCitation[] = [],
): string {
  const byId = new Map(citations.map((c) => [c.evidenceId, c]));
  const chips: string[] = [];
  const tokenized = content.replace(
    new RegExp(CITATION_MARKER_RE.source, "g"),
    (_match, raw: string) => {
      const citation = byId.get(raw) ?? byId.get(`ev-${raw}`);
      if (!citation) return "";
      const index = citations.findIndex((c) => c.evidenceId === citation.evidenceId);
      const ordinal = index >= 0 ? index + 1 : 1;
      const token = `${CHIP_TOKEN_PREFIX}${chips.length}`;
      chips.push(
        `<button type="button" data-citation-chip="${escapeHtml(
          citation.evidenceId,
        )}" data-citation-source-id="${escapeHtml(
          citation.sourceRef.sourceId,
        )}" title="${escapeHtml(citation.sourceRef.title)}" class="text-[10px]">${ordinal}</button>`,
      );
      return token;
    },
  );
  const html = renderMarkdown(tokenized);
  if (chips.length === 0) return html;
  return html.replace(CHIP_TOKEN_RE, (_match, ordinal: string) => {
    const chip = chips[Number(ordinal)];
    return chip ?? "";
  });
}
