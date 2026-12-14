import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import DocxViewer, { type DocBlock } from "../../components/Content/DocxViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

const PARAGRAPH = (text: string): DocBlock => ({
  paragraph: { align: null, runs: [{ text, bold: false, italic: false }] },
});

const HEADING = (level: number, text: string): DocBlock => ({
  heading: { level, runs: [{ text, bold: false, italic: false }] },
});

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("DocxViewer 只读渲染", () => {
  it("渲染标题为 h1..h6", async () => {
    invokeMock.mockResolvedValue([
      HEADING(1, "一级标题"),
      HEADING(3, "三级标题"),
    ]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelector("h1")?.textContent).toBe("一级标题");
    });
    expect(container.querySelector("h3")?.textContent).toBe("三级标题");
  });

  it("渲染段落并把粗体 / 斜体 run 包成 strong / em", async () => {
    invokeMock.mockResolvedValue([
      PARAGRAPH("普通 "),
      {
        paragraph: {
          align: null,
          runs: [
            { text: "粗", bold: true, italic: false },
            { text: "斜", bold: false, italic: true },
            { text: "粗斜", bold: true, italic: true },
          ],
        },
      },
    ]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelector("p strong")?.textContent).toBe("粗");
    });
    expect(container.querySelector("p em")?.textContent).toBe("斜");
    // 粗斜：strong 包 em（或 em 包 strong），两者同时存在
    const both = container.querySelector("p strong em, p em strong");
    expect(both?.textContent).toBe("粗斜");
  });

  it("渲染表格为 table / tr / td", async () => {
    invokeMock.mockResolvedValue([
      {
        table: {
          rows: [
            [[PARAGRAPH("A1")], [PARAGRAPH("B1")]],
            [[PARAGRAPH("A2")], [PARAGRAPH("B2")]],
          ],
        },
      },
    ]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelector("table")).not.toBeNull();
    });
    const cells = Array.from(container.querySelectorAll("td")).map(
      (td) => td.textContent,
    );
    expect(cells).toEqual(["A1", "B1", "A2", "B2"]);
  });

  it("列表按 ordered 渲染 ol / ul，项为 li", async () => {
    invokeMock.mockResolvedValue([
      {
        list: {
          ordered: true,
          items: [[PARAGRAPH("第一项")], [PARAGRAPH("第二项")]],
        },
      },
      {
        list: {
          ordered: false,
          items: [[PARAGRAPH("无序项")]],
        },
      },
    ]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelector("ol")).not.toBeNull();
    });
    expect(container.querySelector("ul")).not.toBeNull();
    const items = Array.from(container.querySelectorAll("li")).map(
      (li) => li.textContent,
    );
    expect(items).toEqual(["第一项", "第二项", "无序项"]);
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue([HEADING(1, "标题"), PARAGRAPH("正文")]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelector("h1")).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空文档显示空态提示", async () => {
    invokeMock.mockResolvedValue([]);
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("空文档");
    });
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 Word 文档（缺少 word/document.xml）",
    );
    const { container } = render(<DocxViewer filePath="/tmp/bad.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Word 文档");
    });
  });

  it("无路径显示占位，不发起读取", async () => {
    const { container } = render(<DocxViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
