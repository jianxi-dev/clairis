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
