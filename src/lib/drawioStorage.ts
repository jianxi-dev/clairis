/**
 * drawio 编辑态本地存储快照（drawio-editing-feedback 4.1 / 对账 #8 #12）。
 *
 * 沙箱 iframe（`allow-scripts` 无 `allow-same-origin`）访问真实 `localStorage` 会
 * 抛 SecurityError；bridge 在 iframe 注入内存版 localStorage 兼容层，并把快照
 * 经 postMessage 同步到宿主 localStorage 的单一键，应用重启/重挂后 boot 注入
 * 恢复（drawio 设置 / 便笺本 `.scratchpad` / 更多图例库 `.drawio-config`）。
 *
 * 注意：这是 drawio 内部存储缓存，不是用户可配置面（不进 config schema）。
 */

export const DRAWIO_STORAGE_KEY = "biaoyue.drawio-storage.v1";

export type DrawioStorageSnapshot = Record<string, string>;

/** 读取宿主持久化的 drawio 存储快照（损坏 / 不存在 → 空对象）。 */
export function readDrawioStorage(): DrawioStorageSnapshot {
  try {
    if (typeof window === "undefined" || !window.localStorage) return {};
    const raw = window.localStorage.getItem(DRAWIO_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: DrawioStorageSnapshot = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** 写入宿主持久化的 drawio 存储快照（失败静默忽略，不影响编辑）。 */
export function writeDrawioStorage(storage: unknown): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const out: DrawioStorageSnapshot = {};
    if (storage && typeof storage === "object" && !Array.isArray(storage)) {
      for (const [key, value] of Object.entries(
        storage as Record<string, unknown>,
      )) {
        if (typeof value === "string") out[key] = value;
      }
    }
    window.localStorage.setItem(DRAWIO_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // localStorage 不可用（隐私模式 / 配额）——忽略，继续使用内存态。
  }
}
