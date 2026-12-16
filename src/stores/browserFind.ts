/**
 * 浏览器页签页内查找条开合状态（BR-14）。
 *
 * ⌘F 在 App 层按 fileKind 分流：active 页签为 browser 时打开本 store，
 * 否则走搜索浮窗（searchFloat）。BrowserView 订阅 openTabId 渲染查找条。
 */
import { create } from "zustand";

interface BrowserFindState {
  openTabId: string | null;
  open: (tabId: string) => void;
  close: () => void;
}

export const useBrowserFindStore = create<BrowserFindState>((set) => ({
  openTabId: null,
  open: (tabId) => set({ openTabId: tabId }),
  close: () => set({ openTabId: null }),
}));
