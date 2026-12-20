/**
 * 源内文档打开（资料树文件行共用）。
 *
 * 与本机 `open_file_direct` 流程分离：这里经 `document_open_view` 拿源作用域
 * 的只读句柄与 canonical 路径，文本可读格式再经 `document_read_handle` 取内容，
 * 二进制 / Office / PDF / 媒体留空内容交给既有查看器按页签路径加载。句柄写回
 * 页签 `documentHandle`，供 Agent 上下文与后续受控读取复用。
 */

import { useStore } from "../stores";
import { openSourceDocumentView, readSourceDocumentText } from "./dataSources";
import { fileTypeOf } from "./fileType";
import { log } from "../utils/log";

const TEXT_KINDS = new Set(["markdown", "html", "text", "code"]);

export function isTextReadablePath(path: string): boolean {
  return TEXT_KINDS.has(fileTypeOf(path));
}

export interface OpenSourceDocResult {
  tabId: string;
  canonicalPath: string;
}

export async function openSourceDocument(
  sourceId: string,
  relPath: string,
): Promise<OpenSourceDocResult | null> {
  const opened = await openSourceDocumentView(sourceId, relPath);
  const canonicalPath = opened.canonicalPath;
  let content = "";
  if (isTextReadablePath(canonicalPath)) {
    try {
      content = await readSourceDocumentText(opened.handle.id, canonicalPath);
    } catch (e) {
      log.warn("Rail", "源文档文本读取失败，回退空内容", e);
    }
  }
  const store = useStore.getState();
  store.openFile(canonicalPath, content);
  const tab = Object.values(useStore.getState().tabs).find(
    (t) => t.path === canonicalPath,
  );
  if (tab) store.setTabDocumentHandle(tab.id, opened.handle);
  return tab ? { tabId: tab.id, canonicalPath } : null;
}

export async function openSourceDocumentInSplit(
  sourceId: string,
  relPath: string,
  dir: "row" | "col",
): Promise<OpenSourceDocResult | null> {
  useStore.getState().splitPane(dir);
  return await openSourceDocument(sourceId, relPath);
}
