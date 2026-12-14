// 预览态内嵌 Markdown 的相对路径解析（第 7 轮反馈）。
//
// 渲染器只把原始 href 写进 `.preview-embed-md[data-embed-path]`，
// hydratePreviewEmbeds 必须先把本地相对引用落到文档目录再 `open_file_direct`，
// 否则拿 `assets/note.md` 直接读 → 读不到 → 「无法读取内嵌 Markdown」。
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setDecorations: vi.fn(async () => {}),
    setFullscreen: vi.fn(async () => {}),
    isFullscreen: vi.fn(async () => false),
    onResized: vi.fn(async () => () => {}),
  }),
}));

import PreviewView from "../components/Content/PreviewView";

afterEach(() => cleanup());

beforeEach(() => {
  invokeMock.mockReset();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});

describe("预览态内嵌 Markdown 相对路径解析", () => {
  it("相对引用按文档目录解析成绝对路径再读", async () => {
    invokeMock.mockResolvedValue({
      content: "# 内嵌标题\n\n正文",
      path: "/vault/assets/note.md",
    });
    const { container } = render(
      <PreviewView
        content="![note](assets/note.md)"
        fileKind="markdown"
        filePath="/vault/doc.md"
      />,
    );
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("open_file_direct", {
        path: "/vault/assets/note.md",
      });
    });
    await waitFor(() => {
      expect(
        container.querySelector(".preview-embed-md")?.querySelector("h1"),
      ).not.toBeNull();
    });
    expect(container.textContent).not.toContain("无法读取内嵌 Markdown");
  });

  it("解析不出绝对路径时按原 href 读（不伪造路径）", async () => {
    invokeMock.mockResolvedValue({ content: "x", path: "assets/note.md" });
    render(
      <PreviewView
        content="![note](assets/note.md)"
        fileKind="markdown"
        filePath={null}
      />,
    );
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("open_file_direct", {
        path: "assets/note.md",
      });
    });
  });

  it("读取失败时留可见错误文案", async () => {
    invokeMock.mockRejectedValue(new Error("not found"));
    const { container } = render(
      <PreviewView
        content="![note](assets/note.md)"
        fileKind="markdown"
        filePath="/vault/doc.md"
      />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("无法读取内嵌 Markdown");
    });
  });
});
