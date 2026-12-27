import { describe, expect, it, beforeEach } from "vitest";
import { useStore } from "../stores/index";

describe("excalidraw 编辑会话与草稿（1.7 / D7a）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("setExcalidrawEditSession 幂等记录编辑态", () => {
    const store = useStore.getState();
    const tabId = store.openFileSkeleton("/a.excalidraw");
    store.setExcalidrawEditSession(tabId, true);
    expect(useStore.getState().excalidrawEditSessions[tabId]).toBe(true);
    // 重复置 true 不新增键。
    store.setExcalidrawEditSession(tabId, true);
    expect(Object.keys(useStore.getState().excalidrawEditSessions)).toHaveLength(
      1,
    );
    store.setExcalidrawEditSession(tabId, false);
    expect(useStore.getState().excalidrawEditSessions[tabId]).toBeUndefined();
  });

  it("关闭页签清空编辑会话与草稿", () => {
    const store = useStore.getState();
    const tabId = store.openFileSkeleton("/a.excalidraw");
    store.setExcalidrawEditSession(tabId, true);
    store.setExcalidrawDraft(tabId, {
      content: "{}",
      baseSha256: "sha",
      format: "excalidraw",
    });
    useStore.getState().closeTab(tabId);
    const state = useStore.getState();
    expect(state.excalidrawEditSessions[tabId]).toBeUndefined();
    expect(state.excalidrawDrafts[tabId]).toBeUndefined();
  });

  it("setExcalidrawDraft 写入与清空", () => {
    const store = useStore.getState();
    const tabId = store.openFileSkeleton("/a.excalidraw");
    const draft = {
      content: '{"elements":[]}',
      baseSha256: "sha",
      format: "excalidraw",
    };
    store.setExcalidrawDraft(tabId, draft);
    expect(useStore.getState().excalidrawDrafts[tabId]).toEqual(draft);
    store.setExcalidrawDraft(tabId, null);
    expect(useStore.getState().excalidrawDrafts[tabId]).toBeUndefined();
  });

  it("pendingLibraryImport 写入与清空", () => {
    const store = useStore.getState();
    store.setPendingLibraryImport({
      libraryUrl: "https://example.com/a.excalidrawlib",
      idToken: null,
    });
    expect(useStore.getState().pendingLibraryImport?.libraryUrl).toBe(
      "https://example.com/a.excalidrawlib",
    );
    store.setPendingLibraryImport(null);
    expect(useStore.getState().pendingLibraryImport).toBeNull();
  });
});
