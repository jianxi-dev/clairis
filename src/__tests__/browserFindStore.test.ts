// 浏览器页签页内查找条 store（BR-14）：⌘F 分流打开（App 层），
// BrowserView 订阅 openTabId 渲染。开合状态机单测；分流与查找链路由
// e2e/tauri/browser-find.spec.ts 以真实按键驱动。
import { beforeEach, describe, expect, it } from "vitest";
import { useBrowserFindStore } from "../stores/browserFind";

describe("browserFind store", () => {
  beforeEach(() => {
    useBrowserFindStore.getState().close();
  });

  it("open 记录页签 id，close 复位", () => {
    useBrowserFindStore.getState().open("tab-a");
    expect(useBrowserFindStore.getState().openTabId).toBe("tab-a");
    useBrowserFindStore.getState().close();
    expect(useBrowserFindStore.getState().openTabId).toBeNull();
  });

  it("open 切换到另一页签时替换 openTabId", () => {
    useBrowserFindStore.getState().open("tab-a");
    useBrowserFindStore.getState().open("tab-b");
    expect(useBrowserFindStore.getState().openTabId).toBe("tab-b");
  });
});
