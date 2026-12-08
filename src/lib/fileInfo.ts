import { invoke } from "@tauri-apps/api/core";
import { isTauriEnv } from "../utils/tauri";
import { log } from "../utils/log";

/**
 * 取文件元信息（复用 Rust `get_file_info`）。
 *
 * 页签名信息窗用 `modified`（Unix 秒）显示「最近保存」；浏览器直跑（无 Tauri）
 * 或读不到文件时返回 null；created 不可用即 null，不冒充 modified。
 */
export interface FileInfoTimes {
  /** 创建时间（Unix 秒）；平台不支持时为 null（不回落 modified）。 */
  created: number | null;
  /** 修改时间（Unix 秒）。 */
  modified: number | null;
}

export async function getFileInfo(path: string): Promise<FileInfoTimes | null> {
  if (!isTauriEnv()) return null;
  try {
    const info = await invoke<{ modified?: number; created?: number } | null>(
      "get_file_info",
      { path },
    );
    if (!info || typeof info !== "object") return null;
    const modified =
      typeof info.modified === "number" ? info.modified : null;
    const created =
      typeof info.created === "number" ? info.created : null;
    return { created, modified };
  } catch (e) {
    log.warn("FileInfo", "读取文件元信息失败", e);
    return null;
  }
}

export async function getFileModified(path: string): Promise<number | null> {
  return (await getFileInfo(path))?.modified ?? null;
}
