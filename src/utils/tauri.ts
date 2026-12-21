/**
 * 判断当前是否运行在 Tauri 桌面环境（window.__TAURI_INTERNALS__ 存在）。
 *
 * 浏览器 dev server（:1420）与无 Tauri mock 的 e2e 均无此全局，
 * 此时调用 @tauri-apps/api 的 invoke / convertFileSrc 会同步抛 TypeError，
 * 直接击穿渲染树导致整页白屏。所有 Tauri API 调用点必须先经此守卫。
 */
export function isTauriEnv(): boolean {
  return (
    typeof window !== "undefined" &&
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ !==
      undefined
  );
}

/** 预览读取字节上限，与 Rust `MEDIA_PREVIEW_LIMIT`（100MB）对齐。 */
export const MAX_PREVIEW_BYTES = 100 * 1024 * 1024;

/** 经 asset URL + fetch 读取本地文件原始字节（不走 base64 IPC / 逐字节解码）。 */
export async function fetchAssetBytes(path: string): Promise<Uint8Array> {
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  let response: Response;
  try {
    response = await fetch(convertFileSrc(path));
  } catch {
    throw new Error("无法读取文件：文件不存在或无权限");
  }
  if (!response.ok) {
    throw new Error(
      `无法读取文件（HTTP ${response.status}）：文件不存在或无权限`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}
