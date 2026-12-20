import { useCallback, useEffect } from "react";
import { useStore } from "../stores";
import { isTauriEnv } from "../utils/tauri";
import {
  getIndexStatus,
  listSources,
  type IndexStatus,
  type Source,
} from "../lib/dataSources";
import { log } from "../utils/log";

export const SOURCES_CHANGED_EVENT = "biaoyue:sources-changed";

/**
 * 拉取数据源列表 + 索引状态并写入共享 scope store。
 *
 * 返回 `{ sources, status }`；非 Tauri 环境（浏览器直跑 / 无 mock）写空列表，
 * 让 rail 切换条与 Agent chip 都回落到「无源」态。
 */
export async function refreshSourceScope(): Promise<{
  sources: Source[];
  status: IndexStatus;
}> {
  const store = useStore.getState();
  if (!isTauriEnv()) {
    store.setSourceList([]);
    return { sources: [], status: { sources: [] } };
  }
  try {
    const [sources, status] = await Promise.all([
      listSources(),
      getIndexStatus(),
    ]);
    store.setSourceList(sources);
    return { sources, status };
  } catch (e) {
    log.warn("DataSourceScope", "读取数据源失败", e);
    return { sources: store.sources, status: { sources: [] } };
  }
}

/** 供设置页 / rail 动作在增删改后广播 scope 变更。 */
export function notifySourcesChanged(): void {
  window.dispatchEvent(new Event(SOURCES_CHANGED_EVENT));
}

/**
 * 挂载即加载数据源作用域，并在窗口聚焦 / `biaoyue:sources-changed` 时刷新。
 * rail 与 Agent 侧栏都调用它，保证任一处挂载即可让 chip 工作。
 */
export function useDataSourceScope(): void {
  const load = useCallback(() => {
    void refreshSourceScope();
  }, []);

  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    window.addEventListener(SOURCES_CHANGED_EVENT, load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener(SOURCES_CHANGED_EVENT, load);
    };
  }, [load]);
}
