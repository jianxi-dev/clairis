import type { AgentCitation } from "../../hooks/useAiEntry";

export type CitationSegment =
  | { kind: "text"; text: string }
  | { kind: "citation"; citation: AgentCitation; index: number };

/**
 * 把 `[[ev:<id>]]` 占位换成引用 chip 段：合法引用保留为 chip；未知/非法占位直接
 * 丢弃（展示文本永不残留 `[[ev:...]]`）。
 */
export function splitCitations(
  content: string,
  citations: AgentCitation[] = [],
): CitationSegment[] {
  const byId = new Map(citations.map((c) => [c.evidenceId, c]));
  const segments: CitationSegment[] = [];
  const re = /\[\[ev:([^\]]+)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    if (m.index > last) {
      segments.push({ kind: "text", text: content.slice(last, m.index) });
    }
    const citation = byId.get(m[1]);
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
