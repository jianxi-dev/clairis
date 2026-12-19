export type SuggestionStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "stale"
  | "superseded";

export interface SuggestionHunk {
  id: string;
  anchor?: unknown;
  contextBefore?: string;
  contextAfter?: string;
  beforeText: string;
  afterText: string;
  status: SuggestionStatus;
  decidedAt?: string | null;
  undoRecord?: unknown;
}

export interface SuggestionRecord {
  id: string;
  turnId: string;
  docKey: string;
  sourceId?: string;
  panelId?: string | null;
  tabId?: string | null;
  baseRevision: string;
  batchId?: string;
  anchor?: unknown;
  contextBefore?: string;
  contextAfter?: string;
  beforeText: string;
  afterText: string;
  status: SuggestionStatus;
  createdAt: string;
  decidedAt?: string | null;
  undoRecord?: unknown;
  hunks?: SuggestionHunk[];
}

const STATUS_LABELS: Record<string, string> = {
  pending: "待处理",
  accepted: "已接受",
  rejected: "已拒绝",
  stale: "已过期",
  superseded: "已替换",
};

export function suggestionStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
