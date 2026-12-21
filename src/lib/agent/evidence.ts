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

export type EvidenceExtraction = "selection" | "page";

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
  url?: string;
  extraction?: EvidenceExtraction;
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
  url?: string;
  extraction?: EvidenceExtraction;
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
  url?: string;
  extraction?: EvidenceExtraction;
}): EvidenceUnit {
  return {
    evidenceId: input.evidenceId,
    sourceRef: input.sourceRef,
    unitKind: input.unitKind,
    text: input.text,
    score: clampScore(input.score ?? 1),
    gaps: [...(input.gaps ?? [])],
    ...(input.url !== undefined ? { url: input.url } : {}),
    ...(input.extraction !== undefined ? { extraction: input.extraction } : {}),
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
    ...(unit.url !== undefined ? { url: unit.url } : {}),
    ...(unit.extraction !== undefined ? { extraction: unit.extraction } : {}),
  };
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const msg = new TextEncoder().encode(input);
  const bitLen = msg.length * 8;
  const paddedLen = msg.length + 1 + ((56 - ((msg.length + 1) % 64) + 64) % 64);
  const buf = new Uint8Array(paddedLen + 8);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen + 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

function normalizeWebUrl(url: string): string {
  const trimmed = url.trim();
  try {
    return new URL(trimmed).toString();
  } catch {
    return trimmed;
  }
}

export function makeWebPageEvidence(input: {
  evidenceId: string;
  text: string;
  title: string;
  url: string;
  sourceId: string;
  extraction?: EvidenceExtraction;
}): EvidenceCard {
  const url = normalizeWebUrl(input.url);
  const capturedAt = new Date().toISOString();
  const revision = `sha256:${sha256Hex(input.text)}`;
  const extraction: EvidenceExtraction = input.extraction ?? "selection";
  const sourceId = input.sourceId.trim() || "web";
  const sourceRef = makeSourceRef({
    path: url,
    title: input.title,
    kind: "web",
    revision,
    quote: input.text.slice(0, 200),
    sourceId,
    docKey: `web:${url.split("#")[0]}`,
    locator: { unitId: extraction === "page" ? "b-1" : "sel" },
    capturedAt,
  });
  return {
    evidenceId: input.evidenceId,
    sourceRef,
    unitKind: "selection",
    text: input.text,
    score: 1,
    gaps: [],
    capturedAt,
    revision,
    url,
    extraction,
  };
}

export function makeUniqueEvidenceId(
  existing: Iterable<string>,
  seed: number = Date.now(),
): string {
  const taken = new Set(existing);
  let seq = seed;
  while (taken.has(`ev-${seq}`)) seq += 1;
  return `ev-${seq}`;
}

export function filterEvidenceCards(
  cards: readonly EvidenceCard[],
  keyword: string,
): EvidenceCard[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [...cards];
  return cards.filter((card) => {
    const haystack = [
      card.sourceRef?.title ?? "",
      card.sourceRef?.docKey ?? "",
      card.url ?? "",
      card.text ?? "",
      card.sourceRef?.quote ?? "",
    ]
      .join("\u0000")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function makeEvidenceQuote(card: EvidenceCard): string {
  const url = card.url ?? "";
  const title = card.sourceRef?.title || url || "网页";
  const body = card.text || card.sourceRef?.quote || "";
  const firstLine = body.split(/\r?\n/)[0]?.trim() ?? "";
  if (url && card.sourceRef?.kind === "web") {
    return `> ${firstLine}\n>\n> — [${title}](${url})`;
  }
  return `> ${firstLine}\n> — ${title}`;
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

/**
 * 已存页面证据卡并入下次提问的证据包（票 2.3 / design D5）。
 *
 * 规则：base 单元优先，卡片按 `evidenceId` 去重（同 id 以 base 为准）；合并后
 * 经 `normalizeEvidencePack` 归一（40KB 预算、单单元 8KB 截断）。作用域过滤：
 * `currentSourceId` 为空 / `"all"`（全部数据源）时纳入全部卡片；否则纳入
 * 「网页卡（`sourceRef.kind === "web"`，页面证据卡恒属当前浏览上下文）」与
 * 「`sourceRef.sourceId === currentSourceId` 的本源卡」。确定性、无 IO。
 */
export function mergeSavedEvidenceCards(
  baseUnits: EvidenceUnit[],
  cards: readonly EvidenceCard[],
  currentSourceId?: string | null,
): EvidenceUnit[] {
  const base = Array.isArray(baseUnits) ? baseUnits : [];
  const seen = new Set<string>(base.map((u) => u.evidenceId));
  const scope = (currentSourceId ?? "").trim();
  const allSources = scope === "" || scope === "all";
  const extra: EvidenceUnit[] = [];
  for (const card of cards ?? []) {
    if (!card || !isValidEvidenceId(card.evidenceId)) continue;
    if (seen.has(card.evidenceId)) continue;
    const kind = card.sourceRef?.kind ?? "";
    const sourceId = card.sourceRef?.sourceId ?? "";
    if (!allSources && kind !== "web" && sourceId !== scope) continue;
    seen.add(card.evidenceId);
    extra.push({
      evidenceId: card.evidenceId,
      sourceRef: card.sourceRef,
      unitKind: card.unitKind,
      text: card.text,
      score: clampScore(card.score),
      gaps: [...(card.gaps ?? [])],
    });
  }
  return normalizeEvidencePack([...base, ...extra]).units;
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
