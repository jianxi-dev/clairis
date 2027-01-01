import { invoke } from "@tauri-apps/api/core";

export interface DrawioSource {
  content: string;
  baseSha256: string;
  format: string;
  editable: boolean;
}

export async function readDrawioSource(path: string): Promise<DrawioSource> {
  return invoke("read_drawio_source", { path });
}

/**
 * Visio `.vsdx` 源码：原始 OOXML 字节的 base64（客户端官方导入模块离线转换）。
 * `format` 为 `vsdx`，`content` 为 base64 字节而非 mxfile XML。
 */
export async function readVsdxSource(path: string): Promise<DrawioSource> {
  return invoke("read_vsdx_source", { path });
}
