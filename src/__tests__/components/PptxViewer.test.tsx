import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import PptxViewer, {
  type PptxSlide,
} from "../../components/Content/PptxViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

const SLIDE = (title: string | null, blocks: string[]): PptxSlide => ({
  title,
  blocks,
});

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("PptxViewer 只读渲染", () => {
  it("渲染每页标题与文本块", async () => {
    invokeMock.mockResolvedValue([
      SLIDE("第一页标题", ["正文甲", "正文乙"]),
      SLIDE("第二页标题", ["次页正文"]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/a.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide"]'),
      ).toHaveLength(2);
    });
    const titles = Array.from(
      container.querySelectorAll('[data-testid="pptx-title"]'),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["第一页标题", "第二页标题"]);
    const blocks = Array.from(
      container.querySelectorAll('[data-testid="pptx-block"]'),
    ).map((el) => el.textContent);
    expect(blocks).toEqual(["正文甲", "正文乙", "次页正文"]);
  });

  it("标题缺失的页只渲染文本块", async () => {
    invokeMock.mockResolvedValue([SLIDE(null, ["无标题正文"])]);
    const { container } = render(<PptxViewer filePath="/tmp/a.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="pptx-block"]')?.textContent,
      ).toBe("无标题正文");
    });
    expect(container.querySelector('[data-testid="pptx-title"]')).toBeNull();
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue([SLIDE("标题", ["正文"])]);
    const { container } = render(<PptxViewer filePath="/tmp/a.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="pptx-title"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空演示显示空态提示", async () => {
    invokeMock.mockResolvedValue([]);
    const { container } = render(<PptxViewer filePath="/tmp/a.pptx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("空演示");
    });
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 PPT 演示（缺少 ppt/presentation.xml）",
    );
    const { container } = render(<PptxViewer filePath="/tmp/bad.pptx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 PPT 演示");
    });
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<PptxViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
