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
