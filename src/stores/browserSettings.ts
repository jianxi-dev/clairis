/**
 * 浏览器设置面板开合状态（BR-22）：工具栏齿轮与 QuickOpen 双入口都落到
 * 本 store（openTabId 指定目标浏览器页签；面板渲染在该页签的 BrowserView）。
 */
import { create } from "zustand";

interface BrowserSettingsState {
  openTabId: string | null;
  open: (tabId: string) => void;
  close: () => void;
}

export const useBrowserSettingsStore = create<BrowserSettingsState>((set) => ({
  openTabId: null,
  open: (tabId) => set({ openTabId: tabId }),
  close: () => set({ openTabId: null }),
}));
