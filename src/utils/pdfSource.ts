import { fetchAssetBytes, isTauriEnv, MAX_PREVIEW_BYTES } from "./tauri";

/**
 * 在 Tauri 桌面环境中经 asset URL + fetch 读取 PDF 原始字节。
 */

export async function loadPdfBytes(
  path: string,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; error: string }> {
  if (!isTauriEnv()) {
    return {
      ok: false,
      error: "无法预览 PDF：需在 Tauri 桌面环境中运行",
    };
  }

  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext !== "pdf") {
    return {
      ok: false,
      error: "该文件不是 PDF，已跳过 PDF 渲染",
    };
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    let info: { size: number } | null;
    try {
      info = await invoke<{ size: number } | null>("get_file_info", {
        path,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `无法读取文件：${detail}` };
    }
    if (info && info.size > MAX_PREVIEW_BYTES) {
      const mb = (info.size / (1024 * 1024)).toFixed(1);
      return {
        ok: false,
        error: `PDF 文件过大（${mb} MB），超过预览上限 100 MB`,
      };
    }
    const bytes = await fetchAssetBytes(path);
    return { ok: true, bytes };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}
