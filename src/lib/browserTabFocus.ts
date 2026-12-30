import { useStore } from "../stores/index";

/**
 * #3405：guest `focus` 桥消息 → 把该浏览器页签所在窗格设为聚焦（当前页签口径）。
 * 原生子 webview 点击不产生宿主 DOM 事件，只能靠 guest 上报；消息 tabId 与
 * 本视图 tabId 不一致时忽略。返回是否发生了切换。
 */
export function focusBrowserTabFromBridge(
  msgTabId: string,
  tabId: string,
): boolean {
  if (msgTabId !== tabId) return false;
  const state = useStore.getState();
  if (state.activeTabId === tabId) return false;
  if (!state.tabs[tabId]) return false;
  state.switchTab(tabId);
  return true;
}
