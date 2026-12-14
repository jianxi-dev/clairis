import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import DrawioViewer, {
  type DrawioDiagram,
} from "../../components/Content/DrawioViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

const DIAGRAM: DrawioDiagram = {
  nodes: [
    { id: "n1", label: "起点", x: 100, y: 100, width: 120, height: 40 },
    { id: "n2", label: "终点", x: 320, y: 100, width: 120, height: 40 },
  ],
  edges: [{ id: "e1", source: "n1", target: "n2", label: "连线" }],
};

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("DrawioViewer 只读渲染", () => {
  it("渲染节点为 rect + label 文本、连线为 line + label", async () => {
    invokeMock.mockResolvedValue(DIAGRAM);
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-svg"]'),
      ).not.toBeNull();
    });
    const nodeGroups = container.querySelectorAll(
      '[data-testid="drawio-node"]',
    );
    expect(nodeGroups).toHaveLength(2);
    expect(container.querySelectorAll("rect")).toHaveLength(2);
    const texts = Array.from(container.querySelectorAll("text")).map(
      (el) => el.textContent,
    );
    expect(texts).toContain("起点");
    expect(texts).toContain("终点");
    expect(texts).toContain("连线");

    const edgeGroups = container.querySelectorAll(
      '[data-testid="drawio-edge"]',
    );
    expect(edgeGroups).toHaveLength(1);
    const line = edgeGroups[0].querySelector("line");
    expect(line).not.toBeNull();
    // 连线两端为节点中心：(160,120) → (380,120)
    expect(line?.getAttribute("x1")).toBe("160");
    expect(line?.getAttribute("y1")).toBe("120");
    expect(line?.getAttribute("x2")).toBe("380");
    expect(line?.getAttribute("y2")).toBe("120");
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue(DIAGRAM);
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空白图显示空态提示", async () => {
    invokeMock.mockResolvedValue({ nodes: [], edges: [] });
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(container.textContent).toContain("空白图");
    });
    expect(container.querySelector("svg")).toBeNull();
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 Draw.io 图（缺少 mxGraphModel / mxCell 结构）",
    );
    const { container } = render(<DrawioViewer filePath="/tmp/bad.drawio" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Draw.io 图");
    });
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<DrawioViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
