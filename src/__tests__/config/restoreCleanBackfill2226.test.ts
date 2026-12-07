// @vitest-environment jsdom
// bug #2226：重启后恢复的页签（含视频 / PDF）全部带蓝点。
// 恢复链 restorePaneLayout 用 updateTabContent 回填内容，而它无条件置脏
// （withTabContent(..., dirty:true)），于是「恢复即脏」。
// 本测试驱动真实恢复入口 applyRustConfig（→ restorePaneLayout → open_file_direct
// → 回填），锁死「恢复回填后页签必须干净」；并锁死「真实键入仍置脏」不被误伤。
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://localhost/${p}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("../../utils/tauri", () => ({ isTauriEnv: () => true }));

import {
  applyRustConfig,
  __resetPaneRestoreGuard,
} from "../../hooks/useConfig";
import { useStore } from "../../stores/index";

function rustConfig(paneLayout: string | null) {
  return {
    fontSize: 17,
    headingColors: null,
    readerFontSize: 17,
    readerWidth: 1080,
    readerSkin: "paper",
    paneMode: "standard",
    paneScale: "medium",
    ollamaEndpoint: "http://localhost:11434",
    openaiEndpoint: "https://api.openai.com",
    openaiModel: "gpt-4o-mini",
    translationProvider: "ollama",
    sourceLang: "en",
    targetLang: "zh-CN",
    theme: "light",
    sidebarLeftVisible: true,
    sidebarRightVisible: false,
    sidebarLeftWidth: 220,
    sidebarRightWidth: 320,
    horizontalSplitRatio: 0.5,
    verticalSplitRatio: 0.5,
    recentFiles: [],
    scrollPositions: {},
    paneLayout,
  };
}

/**
 * 单格布局，含三类页签：markdown / video / pdf。
 * 视频与 PDF 走 isMediaKind 分支，永不跑 CM6，它们的脏只能来自恢复回填。
 */
const MIXED_LAYOUT = JSON.stringify({
  version: 1,
  focusedId: "main",
  root: {
    type: "leaf",
    id: "main",
    tabs: ["/tmp/2226/note.md", "/tmp/2226/clip.mp4", "/tmp/2226/report.pdf"],
    activePath: "/tmp/2226/note.md",
    editorMode: "preview",
  },
});

/** 读盘结果：路径 → 内容；未登记的路径 reject（模拟文件已不在）。 */
function mockDisk(contents: Record<string, string>): void {
  invokeMock.mockImplementation((cmd: string, args?: { path?: string }) => {
    if (cmd !== "open_file_direct") return Promise.resolve(null);
    const path = args?.path ?? "";
    const content = contents[path];
    if (content === undefined) return Promise.reject(new Error("ENOENT"));
    return Promise.resolve({ content, path, file_size: content.length });
  });
}

function tabByPath(path: string) {
  return Object.values(useStore.getState().tabs).find((t) => t.path === path);
}

async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

describe("恢复回填干净语义（#2226）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useStore.getState().reset();
    __resetPaneRestoreGuard();
  });

  it("恢复回填后页签不带脏：markdown / video / pdf 三类都干净", async () => {
    mockDisk({
      "/tmp/2226/note.md": "# 笔记",
      "/tmp/2226/clip.mp4": "",
      "/tmp/2226/report.pdf": "",
    });

    applyRustConfig(rustConfig(MIXED_LAYOUT) as never);
    await flush();

    // 内容确实回填成功（证明恢复链真的跑到了，不是空页签蒙混过关）。
    expect(tabByPath("/tmp/2226/note.md")?.content).toBe("# 笔记");

    for (const path of [
      "/tmp/2226/note.md",
      "/tmp/2226/clip.mp4",
      "/tmp/2226/report.pdf",
    ]) {
      expect(tabByPath(path)?.dirty).toBe(false);
    }
  });

  it("恢复回填后键入一次仍置脏（不残留空态）", async () => {
    mockDisk({
      "/tmp/2226/note.md": "# 笔记",
      "/tmp/2226/clip.mp4": "",
      "/tmp/2226/report.pdf": "",
    });

    applyRustConfig(rustConfig(MIXED_LAYOUT) as never);
    await flush();

    const id = tabByPath("/tmp/2226/note.md")!.id;
    // 模拟真实键入路径：markTabDirty（ContentArea 的 updateListener 首键调用）
    // + updateTabContent（节流快照落 store，写入者语义为真实输入）。
    useStore.getState().markTabDirty(id);
    useStore.getState().updateTabContent(id, "# 笔记\n新一行", "panel-main");

    expect(tabByPath("/tmp/2226/note.md")?.dirty).toBe(true);
    expect(tabByPath("/tmp/2226/note.md")?.content).toBe("# 笔记\n新一行");
  });

  it("恢复内容与内存内容一致时也不置脏（refresh 语义，内容不变仍落干净态）", async () => {
    mockDisk({
      "/tmp/2226/note.md": "# 笔记",
      "/tmp/2226/clip.mp4": "",
      "/tmp/2226/report.pdf": "",
    });

    applyRustConfig(rustConfig(MIXED_LAYOUT) as never);
    await flush();

    const id = tabByPath("/tmp/2226/note.md")!.id;
    // 恢复后再用同一份磁盘内容刷一次（等价于「外部刷新」语义），必须保持干净。
    useStore.getState().refreshTabContent(id, "# 笔记", "external");
    expect(tabByPath("/tmp/2226/note.md")?.dirty).toBe(false);
  });
});
