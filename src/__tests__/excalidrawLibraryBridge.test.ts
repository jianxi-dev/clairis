import { describe, expect, it, beforeEach, vi } from "vitest";
import { useStore } from "../stores/index";
import {
  registerExcalidrawLibraryImport,
  routeAddLibrary,
} from "../components/Content/excalidrawLibraryBridge";

describe("routeAddLibrary（1.7 / D7b）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("无编辑中编辑器时暂存 pendingLibraryImport", () => {
    useStore.getState().openFileSkeleton("/a.excalidraw");
    routeAddLibrary({
      libraryUrl: "https://example.com/a.excalidrawlib",
      idToken: null,
    });
    expect(useStore.getState().pendingLibraryImport?.libraryUrl).toBe(
      "https://example.com/a.excalidrawlib",
    );
  });

  it("编辑中白板存在时导入到该编辑器（不调 pending）", () => {
    const store = useStore.getState();
    const tabId = store.openFileSkeleton("/a.excalidraw");
    store.setExcalidrawEditSession(tabId, true);
    const fn = vi.fn().mockResolvedValue(undefined);
    registerExcalidrawLibraryImport(tabId, fn);
    routeAddLibrary({
      libraryUrl: "https://example.com/a.excalidrawlib",
      idToken: "tok",
    });
    expect(fn).toHaveBeenCalledWith("https://example.com/a.excalidrawlib");
    expect(useStore.getState().pendingLibraryImport).toBeNull();
  });

  it("负载缺 libraryUrl 时忽略（不暂存、不导入）", () => {
    routeAddLibrary({ idToken: "tok" });
    expect(useStore.getState().pendingLibraryImport).toBeNull();
    routeAddLibrary(null);
    expect(useStore.getState().pendingLibraryImport).toBeNull();
  });
});
