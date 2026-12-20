/**
 * 资料树展开态持久化（纯逻辑层，无 DOM / 无 store）。
 *
 * 键：`localStorage["biaoyue.railTree.<sourceId>"]`，值为展开文件夹 relPath
 * 的 JSON 数组。根层恒自动展开、不入数组；折叠即从数组移除。解析对非法 JSON /
 * 非数组 / 非字符串项一律降级为空集，不抛错。
 */

export const RAIL_TREE_STORAGE_PREFIX = "biaoyue.railTree.";

export function railTreeStorageKey(sourceId: string): string {
  return `${RAIL_TREE_STORAGE_PREFIX}${sourceId}`;
}

export function parseExpandedRelPaths(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.length > 0,
    );
  } catch {
    return [];
  }
}

export function serializeExpandedRelPaths(relPaths: ReadonlyArray<string>): string {
  return JSON.stringify(relPaths);
}

export function readExpandedRelPaths(sourceId: string): string[] {
  return parseExpandedRelPaths(
    localStorage.getItem(railTreeStorageKey(sourceId)),
  );
}

export function writeExpandedRelPaths(
  sourceId: string,
  relPaths: ReadonlyArray<string>,
): void {
  localStorage.setItem(railTreeStorageKey(sourceId), serializeExpandedRelPaths(relPaths));
}

export function toggleExpandedRelPath(
  sourceId: string,
  relPath: string,
  expanded: boolean,
): string[] {
  const current = readExpandedRelPaths(sourceId);
  const next = expanded
    ? current.includes(relPath)
      ? current
      : [...current, relPath]
    : current.filter((p) => p !== relPath);
  writeExpandedRelPaths(sourceId, next);
  return next;
}
