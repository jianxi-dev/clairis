// newBrowserTab 空路径语义（BR-21）：无 browserHome → 初始页（path=""）；
// 有 browserHome → 直达主页。
import { beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";

describe("newBrowserTab 初始页语义", () => {
  beforeEach(() => {
    useEditorStore.setState((s) => ({ config: { ...s.config, browserHome: null } }));
  });

  it("未配置 browserHome：path 为空（初始页态，不载地址）", () => {
    const id = useStore.getState().newBrowserTab();
    const tab = useStore.getState().tabs[id];
    expect(tab.path).toBe("");
    expect(tab.title).toBe("新标签页");
    expect(tab.browserState?.url).toBe("");
    expect(tab.browserState?.loading).toBe(false);
  });

  it("配置 browserHome：新建直达主页", () => {
    useEditorStore.setState((s) => ({
      config: { ...s.config, browserHome: "https://home.example.com" },
    }));
    const id = useStore.getState().newBrowserTab();
    const tab = useStore.getState().tabs[id];
    expect(tab.path).toBe("https://home.example.com");
    expect(tab.browserState?.loading).toBe(true);
  });

  it("显式传 url 时优先于 browserHome", () => {
    useEditorStore.setState((s) => ({
      config: { ...s.config, browserHome: "https://home.example.com" },
    }));
    const id = useStore.getState().newBrowserTab("https://explicit.example.com");
    expect(useStore.getState().tabs[id].path).toBe("https://explicit.example.com");
  });
});
