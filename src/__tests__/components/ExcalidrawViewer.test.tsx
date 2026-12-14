import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import ExcalidrawViewer, {
  type ExcalidrawElement,
  type ExcalidrawScene,
} from "../../components/Content/ExcalidrawViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

/** 构造受控场景元素（字段与 Rust ExcalidrawElement camelCase 对齐）。 */
const EL = (over: Partial<ExcalidrawElement>): ExcalidrawElement => ({
  kind: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  text: null,
  fontSize: null,
  points: [],
  ...over,
});

const SCENE: ExcalidrawScene = {
  elements: [
    EL({ kind: "rectangle", x: 10, y: 20, width: 100, height: 50 }),
    EL({ kind: "ellipse", x: 200, y: 30, width: 80, height: 80 }),
    EL({ kind: "diamond", x: 320, y: 40, width: 60, height: 60 }),
    EL({
      kind: "text",
      x: 10,
      y: 90,
      text: "你好，标月",
      fontSize: 20,
      strokeColor: "#1e1e1e",
    }),
    EL({
      kind: "arrow",
      x: 50,
      y: 50,
      points: [
        [0, 0],
        [100, 0],
      ],
    }),
    EL({
      kind: "line",
      x: 0,
      y: 0,
      points: [
        [0, 0],
        [40, 40],
      ],
    }),
    EL({
      kind: "freedraw",
      x: 5,
      y: 5,
      points: [
        [0, 0],
        [10, 5],
        [30, 10],
      ],
    }),
  ],
};

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ExcalidrawViewer 只读渲染", () => {
  it("渲染基本图形 / 文本 / 连线 / 自由笔为对应 SVG 节点", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-svg"]'),
      ).not.toBeNull();
    });
    const kinds = Array.from(container.querySelectorAll("[data-kind]")).map(
      (el) => el.getAttribute("data-kind"),
    );
    expect(kinds).toEqual([
      "rectangle",
      "ellipse",
      "diamond",
      "text",
      "arrow",
      "line",
      "freedraw",
    ]);
    expect(container.querySelector("rect")).not.toBeNull();
    expect(container.querySelector("ellipse")).not.toBeNull();
    expect(container.querySelector("polygon")).not.toBeNull();
    expect(container.querySelector("text")?.textContent).toBe("你好，标月");
    expect(container.querySelectorAll("polyline")).toHaveLength(3);
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空白画布显示空态提示", async () => {
    invokeMock.mockResolvedValue({ elements: [] });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("空白画布");
    });
    expect(container.querySelector("svg")).toBeNull();
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      '不是有效的 Excalidraw 画布（缺少 type "excalidraw" 或 elements 数组）',
    );
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/bad.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Excalidraw 画布");
    });
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<ExcalidrawViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
