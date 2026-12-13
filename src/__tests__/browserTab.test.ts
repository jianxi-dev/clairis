import { describe, it, expect, beforeEach } from "vitest";
import {
  useStore,
  DEFAULT_BROWSER_URL,
} from "../stores/index";

describe("browser tab store", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("newBrowserTab 默认显示初始页（BR-21：不载地址）并激活 browser 页签", () => {
    const id = useStore.getState().newBrowserTab();
    const state = useStore.getState();
    const tab = state.tabs[id];
    expect(tab).toBeDefined();
    expect(tab.fileKind).toBe("browser");
    // BR-21：未配置 browserHome 时 path 为空（初始页态，首次导航才建子 webview）
    expect(tab.path).toBe("");
    expect(tab.title).toBe("新标签页");
    expect(tab.content).toBe("");
    expect(tab.editorMode).toBe("preview");
    expect(tab.browserState?.url).toBe("");
    expect(tab.browserState?.loading).toBe(false);
    expect(state.activeTabId).toBe(id);
  });

  it("newBrowserTab 接受自定义 URL 并存入 path", () => {
    const id = useStore.getState().newBrowserTab("https://example.com/page");
    const tab = useStore.getState().tabs[id];
    expect(tab.path).toBe("https://example.com/page");
    expect(tab.browserState?.url).toBe("https://example.com/page");
  });

  it("updateBrowserState 回灌 url/title/loading 并同步页签标题", () => {
    const id = useStore.getState().newBrowserTab();
    useStore.getState().updateBrowserState(id, {
      url: "https://example.com",
      title: "示例站点",
      loading: false,
    });
    const tab = useStore.getState().tabs[id];
    expect(tab.browserState?.url).toBe("https://example.com");
    expect(tab.browserState?.title).toBe("示例站点");
    expect(tab.browserState?.loading).toBe(false);
    expect(tab.title).toBe("示例站点");
  });

  it("updateBrowserState 回灌 canGoBack/canGoForward 驱动按钮态", () => {
    const id = useStore.getState().newBrowserTab();
    const tab = () => useStore.getState().tabs[id];
    expect(tab().browserState?.canGoBack).toBe(false);
    expect(tab().browserState?.canGoForward).toBe(false);
    useStore.getState().updateBrowserState(id, {
      url: "https://example.com",
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
    expect(tab().browserState?.canGoBack).toBe(true);
    expect(tab().browserState?.canGoForward).toBe(false);
    useStore.getState().updateBrowserState(id, { canGoForward: true });
    expect(tab().browserState?.canGoForward).toBe(true);
    expect(tab().browserState?.canGoBack).toBe(true);
  });

  it("updateBrowserState 忽略非 browser 页签", () => {
    useStore.getState().openFile("/a.md", "# hi");
    const id = Object.keys(useStore.getState().tabs)[0];
    const before = JSON.stringify(useStore.getState().tabs[id]);
    useStore.getState().updateBrowserState(id, { title: "x" });
    expect(JSON.stringify(useStore.getState().tabs[id])).toBe(before);
  });

  it("browser 页签与文档页签共存，关闭浏览器页签不影响其它页签", () => {
    useStore.getState().openFile("/doc.md", "# doc");
    const docId = Object.keys(useStore.getState().tabs)[0];
    const browserId = useStore.getState().newBrowserTab();
    expect(Object.keys(useStore.getState().tabs)).toHaveLength(2);
    useStore.getState().closeTab(browserId);
    expect(useStore.getState().tabs[browserId]).toBeUndefined();
    expect(useStore.getState().tabs[docId]).toBeDefined();
  });
});

describe("browser 页签会话恢复（BR-10）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("updateBrowserState 的 url 同步 tab.path（paneLayout 序列化按 path 取值）", () => {
    const id = useStore.getState().newBrowserTab("https://start.example.com");
    useStore.getState().updateBrowserState(id, {
      url: "https://last.example.com/page",
      loading: false,
    });
    expect(useStore.getState().tabs[id].path).toBe("https://last.example.com/page");
  });

  it("paneLayoutJson 序列化浏览器页签的最后 URL", () => {
    const id = useStore.getState().newBrowserTab("https://start.example.com");
    useStore.getState().updateBrowserState(id, {
      url: "https://last.example.com/page",
      loading: false,
    });
    const json = useStore.getState().paneLayoutJson();
    expect(json).toContain("https://last.example.com/page");
    expect(json).not.toContain("https://start.example.com");
  });
});
