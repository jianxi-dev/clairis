import type { SourceRef, SourceLocator } from "../../types";

export const EVIDENCE_UNIT_KINDS = [
  "heading",
  "paragraph",
  "table",
  "list",
  "sheet-range",
  "page",
  "selection",
] as const;

export type EvidenceUnitKind = (typeof EVIDENCE_UNIT_KINDS)[number];

export const MAX_EVIDENCE_UNIT_BYTES = 8192;
export const MAX_EVIDENCE_PACK_BYTES = 40960;
export const TRUNCATION_MARKER = "…[truncated]";

export interface EvidenceUnit {
  evidenceId: string;
  sourceRef: SourceRef;
  unitKind: EvidenceUnitKind;
  text: string;
  score: number;
  gaps: string[];
}

export interface EvidencePack {
  units: EvidenceUnit[];
  totalBytes: number;
  truncated: boolean;
  gaps: string[];
}

export interface EvidenceCard {
  evidenceId: string;
  sourceRef: SourceRef;
  unitKind: EvidenceUnitKind;
  text: string;
  score: number;
  gaps: string[];
  capturedAt: string;
  revision: string;
}

/** UTF-8 字节长度（非码点长度），用于 8KB / 40KB 预算。 */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function isValidEvidenceId(id: string): boolean {
  return /^ev-[A-Za-z0-9._-]+$/.test(id);
}

function utf8Prefix(text: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(text);
  let end = Math.min(Math.max(0, maxBytes), bytes.length);
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return new TextDecoder().decode(bytes.slice(0, end));
}

/** 按 UTF-8 边界截断到 maxBytes（含截断后缀），超限追加标识后缀。 */
export function truncateUtf8(text: string, maxBytes: number): {
  text: string;
  truncated: boolean;
} {
  if (byteLength(text) <= maxBytes) return { text, truncated: false };
  const markerBytes = byteLength(TRUNCATION_MARKER);
  if (maxBytes < markerBytes) {
    return { text: utf8Prefix(TRUNCATION_MARKER, maxBytes), truncated: true };
  }
  return {
    text: `${utf8Prefix(text, maxBytes - markerBytes)}${TRUNCATION_MARKER}`,
    truncated: true,
  };
}

function clampScore(score: number): number {
  return Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0;
}

export function makeSourceRef(input: {
  path: string;
  title: string;
  kind: string;
  revision: string;
  quote?: string;
  locator?: SourceLocator;
  capturedAt?: string;
  sourceId?: string;
  docKey?: string;
}): SourceRef {
  return {
    sourceId: input.sourceId?.trim() || "local-doc",
    docKey: input.docKey?.trim() || `doc:${input.path}`,
    kind: input.kind,
    title: input.title,
    locator: input.locator ?? {},
    quote: (input.quote ?? "").slice(0, 200),
    revision: input.revision,
    capturedAt: input.capturedAt ?? new Date().toISOString(),
  };
}

export function makeEvidenceUnit(input: {
  evidenceId: string;
  sourceRef: SourceRef;
  unitKind: EvidenceUnitKind;
  text: string;
  score?: number;
  gaps?: string[];
}): EvidenceUnit {
  return {
    evidenceId: input.evidenceId,
    sourceRef: input.sourceRef,
    unitKind: input.unitKind,
    text: input.text,
    score: clampScore(input.score ?? 1),
    gaps: [...(input.gaps ?? [])],
  };
}

export function toEvidenceCard(unit: EvidenceUnit): EvidenceCard {
  const cut = truncateUtf8(unit.text, MAX_EVIDENCE_UNIT_BYTES);
  const gaps = [...unit.gaps];
  if (cut.truncated) {
    gaps.push(
      `truncated: text 超过 ${MAX_EVIDENCE_UNIT_BYTES} 字节，已按 UTF-8 边界截断`,
    );
  }
  return {
    evidenceId: unit.evidenceId,
    sourceRef: unit.sourceRef,
    unitKind: unit.unitKind,
    text: cut.text,
    score: clampScore(unit.score),
    gaps,
    capturedAt: unit.sourceRef.capturedAt,
    revision: unit.sourceRef.revision,
  };
}

export function normalizeEvidencePack(units: EvidenceUnit[]): EvidencePack {
  const gaps: string[] = [];
  let truncated = false;
  const seen = new Set<string>();
  const kept: EvidenceUnit[] = [];

  for (const raw of units) {
    if (!isValidEvidenceId(raw.evidenceId)) {
      gaps.push(`invalid-evidence-id: ${raw.evidenceId}`);
      truncated = true;
      continue;
    }
    if (seen.has(raw.evidenceId)) {
      gaps.push(`duplicate-evidence-id: ${raw.evidenceId}`);
      truncated = true;
      continue;
    }
    seen.add(raw.evidenceId);

    const unit: EvidenceUnit = {
      evidenceId: raw.evidenceId,
      sourceRef: raw.sourceRef,
      unitKind: raw.unitKind,
      text: raw.text,
      score: clampScore(raw.score),
      gaps: [...raw.gaps],
    };
    const cut = truncateUtf8(unit.text, MAX_EVIDENCE_UNIT_BYTES);
    if (cut.truncated) {
      unit.text = cut.text;
      unit.gaps.push(
        `truncated: text 超过 ${MAX_EVIDENCE_UNIT_BYTES} 字节，已按 UTF-8 边界截断`,
      );
      truncated = true;
    }
    kept.push(unit);
  }

  let dropped = 0;
  const build = (): EvidencePack => {
    const totalBytes = byteLength(JSON.stringify(kept));
    return {
      units: kept,
      totalBytes,
      truncated: truncated || dropped > 0,
      gaps:
        dropped > 0
          ? [
              ...gaps,
              `truncated: 证据包超过 ${MAX_EVIDENCE_PACK_BYTES} 字节，已丢弃 ${dropped} 个末尾单元`,
            ]
          : gaps,
    };
  };

  while (
    kept.length > 0 &&
    byteLength(JSON.stringify(build())) > MAX_EVIDENCE_PACK_BYTES
  ) {
    kept.pop();
    dropped += 1;
    truncated = true;
  }

  return build();
}

/** 把 Markdown 文本切成 heading / paragraph 单元（无选区时的兜底）。 */
export function splitMarkdownUnits(text: string): Array<{
  unitKind: EvidenceUnitKind;
  text: string;
}> {
  const blocks: Array<{ unitKind: EvidenceUnitKind; text: string }> = [];
  const lines = text.split(/\r?\n/);
  let buffer: string[] = [];
  const flush = () => {
    const joined = buffer.join("\n").trim();
    if (joined) blocks.push({ unitKind: "paragraph", text: joined });
    buffer = [];
  };
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ unitKind: "heading", text: line.trim() });
    } else {
      buffer.push(line);
    }
  }
  flush();
  return blocks;
}

export function buildEvidencePack(input: {
  sourceRef: SourceRef;
  selection?: { from: number; to: number; text: string } | null;
  docText: string;
}): EvidencePack {
  const units: EvidenceUnit[] = [];
  let n = 1;
  const nextId = () => `ev-${n++}`;

  if (input.selection && input.selection.text.trim()) {
    units.push(
      makeEvidenceUnit({
        evidenceId: nextId(),
        sourceRef: input.sourceRef,
        unitKind: "selection",
        text: input.selection.text,
        score: 1,
        gaps: [],
      }),
    );
  } else {
    const blocks = splitMarkdownUnits(input.docText);
    if (blocks.length === 0) {
      units.push(
        makeEvidenceUnit({
          evidenceId: nextId(),
          sourceRef: input.sourceRef,
          unitKind: "paragraph",
          text: input.docText,
          score: 1,
          gaps: [],
        }),
      );
    } else {
      for (const block of blocks) {
        units.push(
          makeEvidenceUnit({
            evidenceId: nextId(),
            sourceRef: input.sourceRef,
            unitKind: block.unitKind,
            text: block.text,
            score: 1,
            gaps: [],
          }),
        );
      }
    }
  }

  return normalizeEvidencePack(units);
}
