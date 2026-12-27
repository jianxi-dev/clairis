/**
 * 保存 `.excalidraw` 时的原始 JSON 合并（excalidraw-editor 1.3 / A-3.1）。
 *
 * 官方 `serializeAsJSON(elements, appState, files, "local")` 只产出
 * `type` / `version` / `source` / `elements` / `appState` / `files` 六个顶层键，
 * 其中 `source` 恒为 `window.location.origin`（导出来源）。直接拿它写盘会丢掉
 * 原文件的 `source` 与任何未知顶层字段（用户 / 其他工具写入的自定义元数据）。
 *
 * 这里以「原始对象为底、序列化结果覆盖白名单键」的方式合并：
 * - 原始顶层键不在序列化结果里的一律保留（含未知字段与原始 `source`）；
 * - 序列化结果的 `elements` / `appState` / `files` / `type` / `version` 胜出；
 * - 原始 `source` 仅在它是字符串时保留（非字符串视为缺失，用序列化值）。
 *
 * 纯函数、无 React / 无副作用，单测直接覆盖（`excalidrawMerge.test.ts`）。
 */

const SERIALIZED_WINS = [
  "type",
  "version",
  "elements",
  "appState",
  "files",
] as const;

/**
 * 官方 `initialData` 的引擎提示键，不是场景数据，不写盘。
 *
 * `scrollToContent` 由 `ignoreStoredViewport`（excalidraw-editor-3 1.2 / D2）
 * 注入，用来让官方 restore 按内容居中；它会随 `initialData` 一起成为保存
 * merge 底（`ExcalidrawCanvas` 的 `originalScene` 快照），若照原样保留就会
 * 漏进用户文件。这里在合并底中剔除，用户自定义的未知顶层字段仍照常保留。
 */
const INITIAL_DATA_HINT_KEYS = ["scrollToContent"] as const;

/**
 * 把编辑态序列化结果合并回原始 `.excalidraw` JSON，返回可写盘的 JSON 字符串。
 *
 * `originalObj` 为进入编辑前解析好的原始对象（只读，不被修改）；
 * `serializedJson` 为官方 `serializeAsJSON` 的输出。任一输入非法时退回另一方可用值，
 * 两者都不可用则返回空对象 JSON（不抛错，避免保存路径崩在合并上）。
 */
export function mergeExcalidrawSavedScene(
  originalObj: unknown,
  serializedJson: string,
): string {
  const serialized = parseRecord(serializedJson);
  const original = isPlainObject(originalObj) ? originalObj : null;

  if (!original) {
    return serialized ? serializedJson : "{}";
  }
  if (!serialized) {
    return JSON.stringify(original);
  }

  const merged: Record<string, unknown> = { ...original };
  for (const key of INITIAL_DATA_HINT_KEYS) {
    delete merged[key];
  }
  for (const key of SERIALIZED_WINS) {
    if (key in serialized) {
      merged[key] = serialized[key];
    }
  }
  // 原始 source 是字符串则保留（覆盖序列化写入的 origin）；否则用序列化值。
  if (typeof original.source !== "string" && "source" in serialized) {
    merged.source = serialized.source;
  }
  return JSON.stringify(merged, null, 2);
}

function parseRecord(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
