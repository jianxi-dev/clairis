/**
 * 数据源前端桥（data-sources-local-index 票 2.2）。
 *
 * 只做一件事：把 Rust `source_*` 命令包成设置页与后续 rail / Agent 共用的
 * 调用面，并把 Tauri 的 reject 归一成结构化错误。源命令只读写
 * `user/sources.json`，绝不触碰源文件内容——UI 与桥都不引入任何文件删除。
 */
import { invoke } from "@tauri-apps/api/core";

/** 与 Rust `sources::Source`（`serde(rename_all = "camelCase")`）对账。 */
export interface Source {
  id: string;
  name: string;
  roots: string[];
  excludeGlobs: string[];
  default?: boolean;
  archivedAt?: string;
  createdAt: string;
}

/** Rust `SourceError` 的结构化形状（`source_*` 命令 reject 时序列化）。 */
export interface SourceFailure {
  kind: string;
  message: string;
  sourceId?: string;
}

export type SourceUpdate = {
  name?: string;
  excludeGlobs?: string[];
  default?: boolean;
  archived?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * 从 invoke reject 里取结构化错误。Tauri 对自定义错误默认序列化 JSON 字符串，
 * 旧版本 / 非结构化错误则退化为纯字符串——两者都要给出可读 message。
 */
export function extractSourceError(raw: unknown): SourceFailure {
  let text = "";
  if (typeof raw === "string") {
    text = raw;
  } else if (raw instanceof Error) {
    text = raw.message;
  } else if (isRecord(raw)) {
    const message = raw.message;
    const kind = raw.kind;
    const sourceId = raw.sourceId;
    return {
      kind: typeof kind === "string" && kind ? kind : "source_internal",
      message: typeof message === "string" && message ? message : "数据源操作失败",
      sourceId: typeof sourceId === "string" ? sourceId : undefined,
    };
  }

  if (text) {
    const trimmed = text.trim();
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isRecord(parsed) && typeof parsed.message === "string") {
        return {
          kind:
            typeof parsed.kind === "string" && parsed.kind
              ? parsed.kind
              : "source_internal",
          message: parsed.message,
          sourceId:
            typeof parsed.sourceId === "string"
              ? parsed.sourceId
              : undefined,
        };
      }
    } catch {
      // 非 JSON 字符串：当纯文本错误处理
    }
    return { kind: "source_internal", message: text };
  }

  return { kind: "source_internal", message: "数据源操作失败" };
}

/** 列出全部数据源（含已归档）。 */
export async function listSources(): Promise<Source[]> {
  const list = await invoke<Source[]>("source_list");
  return Array.isArray(list) ? list : [];
}

/**
 * 添加一个数据源。`path` 为系统目录对话框选中的绝对路径；`name` 省略时
 * 由 Rust 侧取目录名。
 */
export async function addSource(path: string, name?: string): Promise<Source> {
  return await invoke<Source>("source_add", { path, name });
}

/** 局部更新数据源（名称 / 排除 glob / 默认 / 归档）。 */
export async function updateSource(
  id: string,
  patch: SourceUpdate,
): Promise<Source> {
  return await invoke<Source>("source_update", {
    id,
    name: patch.name,
    excludeGlobs: patch.excludeGlobs,
    default: patch.default,
    archived: patch.archived,
  });
}

/** 归档（幂等：已归档再调不报错）。 */
export async function archiveSource(id: string): Promise<Source> {
  return await invoke<Source>("source_archive", { id });
}

/** 从配置移除数据源；不删除源目录里的任何文件。 */
export async function removeSource(id: string): Promise<void> {
  await invoke<void>("source_remove", { id });
}

/**
 * 索引状态（data-sources-local-index 票 3.2）。
 *
 * 与 Rust `index::service::SourceStatusEntry` / `StatusError` / `IndexStatus`
 * （`serde(rename_all = "camelCase")`）对账：`index_status` 合并配置里的
 * 全部源（含未索引 / 已归档），错误摘要最多 20 条（`MAX_STATUS_ERRORS`）。
 */
export type IndexSourceStatus =
  | "unindexed"
  | "indexing"
  | "ready"
  | "partial_failed"
  | "archived";

export interface IndexStatusError {
  relPath?: string;
  reason: string;
  message: string;
}

/** 按扩展名聚合的「不支持格式」跳过明细（#3030）。 */
export interface UnsupportedExt {
  ext: string;
  count: number;
}

export interface IndexStatusEntry {
  sourceId: string;
  name: string;
  status: IndexSourceStatus;
  indexedCount: number;
  failedCount: number;
  pendingCount: number;
  lastSyncedAt?: string;
  errors: IndexStatusError[];
  /** 「不支持格式」跳过总数（不计入 failedCount、不触发 partial_failed）。 */
  unsupportedCount?: number;
  /** 按扩展名聚合的跳过明细；缺省视为空。 */
  unsupportedByExt?: UnsupportedExt[];
}

export interface IndexStatus {
  sources: IndexStatusEntry[];
}

function isIndexStatusEntry(value: unknown): value is IndexStatusEntry {
  return (
    isRecord(value) &&
    typeof value.sourceId === "string" &&
    typeof value.name === "string" &&
    typeof value.status === "string" &&
    typeof value.indexedCount === "number" &&
    typeof value.failedCount === "number" &&
    typeof value.pendingCount === "number" &&
    Array.isArray(value.errors)
  );
}

/** 读索引状态：省略 sourceId 取全部源；传 id 只取该源。 */
export async function getIndexStatus(
  sourceId?: string,
): Promise<IndexStatus> {
  const payload = await invoke<{ sources?: unknown }>(
    "index_status",
    sourceId ? { sourceId } : {},
  );
  const sources = isRecord(payload) && Array.isArray(payload.sources)
    ? payload.sources.filter(isIndexStatusEntry)
    : [];
  return { sources };
}

/** 重建索引（清掉该源旧行后重扫）；省略 sourceId 重建全部源。 */
export async function rebuildIndex(sourceId?: string): Promise<IndexStatus> {
  const payload = await invoke<{ sources?: unknown }>(
    "index_rebuild",
    sourceId ? { sourceId } : {},
  );
  const sources = isRecord(payload) && Array.isArray(payload.sources)
    ? payload.sources.filter(isIndexStatusEntry)
    : [];
  return { sources };
}

/** 重新扫描（按 mtime+size 增量）；省略 sourceId 重扫全部源。 */
export async function rescanIndex(sourceId?: string): Promise<IndexStatus> {
  const payload = await invoke<{ sources?: unknown }>(
    "index_rescan",
    sourceId ? { sourceId } : {},
  );
  const sources = isRecord(payload) && Array.isArray(payload.sources)
    ? payload.sources.filter(isIndexStatusEntry)
    : [];
  return { sources };
}

/** 五态 → 设置行 / rail 状态点共用的中文标签（design D4）。 */
export const INDEX_STATUS_LABELS: Record<IndexSourceStatus, string> = {
  unindexed: "未索引",
  indexing: "索引中",
  ready: "就绪",
  partial_failed: "部分失败",
  archived: "已归档",
};

/** 源作用域：`"all"` = 显式全部数据源；`null` = 无可选源。 */
export type SourceScope = string | "all" | null;

/**
 * 工作区检索命中（与 Rust `index::search::WorkspaceHit` serde camelCase 对账）。
 * 无 `mtime`——源内命中不带时间，时间筛选只对本机检索有意义。
 */
export interface WorkspaceHit {
  sourceId: string;
  sourceName: string;
  docKey: string;
  kind: string;
  title: string;
  relPath: string;
  folderPath: string;
  excerpt: string;
  matchedIn: string;
  score: number;
}

/** `workspace_search` 的作用域与过滤参数（全部可选，除 query）。 */
export interface WorkspaceSearchOptions {
  /** 单源作用域；与 `sourceIds` / `allSources` 互斥（后端按 sourceId 优先）。 */
  sourceId?: string;
  /** 显式多源（≤8，后端 `MAX_EXPLICIT_SOURCES`）。 */
  sourceIds?: string[];
  /** 显式全部 active 源。 */
  allSources?: boolean;
  /** 类型过滤（后端已小写化；空数组 = 不过滤）。 */
  kinds?: string[];
  /** 时间过滤：today / week / older。 */
  time?: string;
  /** 条数上限（后端 clamp 1..100）。 */
  limit?: number;
}

function isWorkspaceHit(value: unknown): value is WorkspaceHit {
  return (
    isRecord(value) &&
    typeof value.sourceId === "string" &&
    typeof value.sourceName === "string" &&
    typeof value.docKey === "string" &&
    typeof value.kind === "string" &&
    typeof value.title === "string" &&
    typeof value.relPath === "string" &&
    typeof value.folderPath === "string" &&
    typeof value.excerpt === "string" &&
    typeof value.matchedIn === "string" &&
    typeof value.score === "number"
  );
}

/**
 * 工作区检索（源内搜索，data-sources-local-index 票 4.3 / design D10）。
 *
 * 与本机 `search_documents` 分离：这里只查配置的数据源（FTS5 或源内有界扫描），
 * 绝不扫 home。返回前过滤掉字段缺失的非法行，避免渲染侧崩在 undefined 上。
 */
export async function workspaceSearch(
  query: string,
  opts: WorkspaceSearchOptions = {},
): Promise<WorkspaceHit[]> {
  const payload = await invoke<unknown>("workspace_search", {
    query,
    sourceId: opts.sourceId,
    sourceIds: opts.sourceIds,
    allSources: opts.allSources,
    kinds: opts.kinds,
    time: opts.time,
    limit: opts.limit,
  });
  return Array.isArray(payload) ? payload.filter(isWorkspaceHit) : [];
}

/**
 * 资料树目录项（与 Rust `sources::SourceDirEntry` serde camelCase 对账）。
 * `relPath` 相对当前源的 owning root，用 `/` 分隔。
 */
export interface SourceDirEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  size: number;
}

/** `source_list_dir` 返回（Rust `SourceDirResult` camelCase）。 */
export interface SourceDirResult {
  sourceId: string;
  relPath: string;
  entries: SourceDirEntry[];
}

/** 临时文档句柄（与 `types/index.ts` 的 `DocumentHandle` 同形，避免反向依赖）。 */
export interface SourceDocumentHandle {
  id: string;
  canonicalPath: string;
  identity: string;
  revision: string;
  readonly: boolean;
}

/** `document_open_view` 返回（Rust `OpenedSourceDocument` camelCase）。 */
export interface OpenedSourceDocument {
  handle: SourceDocumentHandle;
  sourceId: string;
  relPath: string;
  canonicalPath: string;
  format: string;
}

function isSourceDirEntry(value: unknown): value is SourceDirEntry {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.relPath === "string" &&
    typeof value.isDir === "boolean" &&
    typeof value.size === "number"
  );
}

/** 列当前源某层目录；`relPath` 省略或空串 = owning root。 */
export async function listSourceDir(
  sourceId: string,
  relPath?: string,
): Promise<SourceDirResult> {
  const payload = await invoke<Record<string, unknown>>("source_list_dir", {
    sourceId,
    ...(relPath ? { relPath } : {}),
  });
  return {
    sourceId:
      typeof payload.sourceId === "string" ? payload.sourceId : sourceId,
    relPath: typeof payload.relPath === "string" ? payload.relPath : "",
    entries: Array.isArray(payload.entries)
      ? payload.entries.filter(isSourceDirEntry)
      : [],
  };
}

/** 源内打开文档视图：签发只读句柄并回 canonical 路径 / 格式。 */
export async function openSourceDocumentView(
  sourceId: string,
  relPath: string,
): Promise<OpenedSourceDocument> {
  return await invoke<OpenedSourceDocument>("document_open_view", {
    sourceId,
    relPath,
  });
}

/** 经句柄读文本（只对签发时的 canonical 路径生效）。 */
export async function readSourceDocumentText(
  handleId: string,
  path: string,
): Promise<string> {
  return await invoke<string>("document_read_handle", { handleId, path });
}

/** 判断源是否可选（未归档）。 */
export function isSourceActive(source: Source): boolean {
  return !source.archivedAt;
}

/**
 * 解析当前源作用域（纯函数，可单测）。
 *
 * 规则（design D3 / D12）：显式 id 优先；id 缺失 / 已归档 → 回落默认 active 源；
 * 无默认 → 唯一 active 源；无 active 源 → `null`。`"all"` 仅在存在 ≥1 个
 * active 源时保留，否则降级为 `null`。
 */
export function resolveSourceScope(
  sources: Source[],
  currentSourceId: SourceScope,
): SourceScope {
  const active = sources.filter(isSourceActive);
  if (currentSourceId === "all") {
    return active.length > 0 ? "all" : null;
  }
  if (currentSourceId !== null) {
    const match = active.find((s) => s.id === currentSourceId);
    if (match) return match.id;
  }
  const fallback = active.find((s) => s.default) ?? active[0] ?? null;
  return fallback ? fallback.id : null;
}

/**
 * 由索引状态聚合出「全部数据源」的展示态（design D4 / D5）。
 *
 * 任一 indexing → indexing；否则任一 partial_failed → partial_failed；
 * 否则任一 ready 且无失败 / 索引中 → ready；否则 unindexed。
 * 归档源不参与聚合。
 */
export function aggregateIndexStatus(
  entries: IndexStatusEntry[],
): IndexSourceStatus {
  const active = entries.filter((e) => e.status !== "archived");
  if (active.length === 0) return "unindexed";
  if (active.some((e) => e.status === "indexing")) return "indexing";
  if (active.some((e) => e.status === "partial_failed")) {
    return "partial_failed";
  }
  if (active.some((e) => e.status === "ready")) return "ready";
  return "unindexed";
}
