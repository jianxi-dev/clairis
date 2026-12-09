import type { FrontmatterType } from "./frontmatter";
import { normalizePropFieldType } from "./propFieldTypes";


export function docFieldTypesKey(docId: string): string {
  return `doc-field-types:${docId}`;
}

export function readDocFieldTypes(
  docId: string,
): Record<string, FrontmatterType> {
  try {
    const raw = window.localStorage.getItem(docFieldTypesKey(docId));
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, FrontmatterType> = {};
    for (const [key, type] of Object.entries(parsed)) {
      const normalized = normalizePropFieldType(String(type));
      if (normalized) out[key] = normalized;
      else if (type === "unknown") out[key] = "unknown";
    }
    return out;
  } catch {
    return {};
  }
}

export function writeDocFieldTypes(
  docId: string,
  types: Record<string, FrontmatterType>,
): void {
  try {
    if (Object.keys(types).length === 0) {
      window.localStorage.removeItem(docFieldTypesKey(docId));
      return;
    }
    window.localStorage.setItem(docFieldTypesKey(docId), JSON.stringify(types));
  } catch {
    // 存储不可用（隐私模式 / 配额）：保持内存态，不影响当次类型判定。
  }
}

/**
 * 文档标识变更（保存为新文件 / 重命名）时把类型覆盖迁到新键（#2337）。
 *
 * 覆盖的持久键是文档路径；`setTabPath` 改路径后若不迁移，旧键被孤立、新键为空，
 * 标签 / 多选 / 电话等类型会回落到推断形态（列表）。新键已有值优先，旧键保留以
 * 兼容历史读取。
 */
export function migrateDocFieldTypes(fromId: string, toId: string): void {
  if (!fromId || !toId || fromId === toId) return;
  const from = readDocFieldTypes(fromId);
  if (Object.keys(from).length === 0) return;
  const to = readDocFieldTypes(toId);
  writeDocFieldTypes(toId, { ...from, ...to });
}
