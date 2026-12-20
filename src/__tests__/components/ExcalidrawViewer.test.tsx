import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import ExcalidrawViewer, {
  type ExcalidrawElement,
  type ExcalidrawScene,
} from "../../components/Content/ExcalidrawViewer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../..");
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

describe("ExcalidrawViewer 绑定文字与主题缩放", () => {
  it("绑定文字在容器内居中定位：忽略文件里以中心存的 x/y", async () => {
    const scene: ExcalidrawScene = {
      elements: [
        EL({
          id: "box",
          kind: "rectangle",
          x: 580,
          y: 340,
          width: 280,
          height: 50,
          rounded: true,
          backgroundColor: "#a7f3d0",
        }),
        EL({
          id: "tb",
          kind: "text",
          x: 720,
          y: 355,
          width: 200,
          height: 25,
          text: "隐患排查治理流程",
          fontSize: 18,
          containerId: "box",
          textAlign: "center",
          verticalAlign: "middle",
        }),
      ],
    };
    invokeMock.mockResolvedValue(scene);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/board.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    const text = container.querySelector("text") as SVGTextElement;
    expect(Number(text.getAttribute("x"))).toBeCloseTo(720, 1);
    expect(Number(text.getAttribute("y"))).toBeCloseTo(365, 1);
    expect(text.getAttribute("text-anchor")).toBe("middle");
    expect(text.textContent).toBe("隐患排查治理流程");
    const rect = container.querySelector("rect") as SVGRectElement;
    expect(parseFloat(rect.getAttribute("rx") || "0")).toBeGreaterThan(0);
  });

  it("长绑定文字按容器宽度折行（tspan 多行）", async () => {
    const scene: ExcalidrawScene = {
      elements: [
        EL({
          id: "box",
          kind: "rectangle",
          x: 0,
          y: 0,
          width: 100,
          height: 80,
        }),
        EL({
          id: "tb",
          kind: "text",
          x: 50,
          y: 40,
          width: 100,
          height: 20,
          text: "一二三四五六七八九十",
          fontSize: 20,
          containerId: "box",
        }),
      ],
    };
    invokeMock.mockResolvedValue(scene);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/board.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    const tspans = container.querySelectorAll("text tspan");
    expect(tspans.length).toBeGreaterThan(1);
    expect(
      Array.from(tspans)
        .map((t) => t.textContent)
        .join(""),
    ).toBe("一二三四五六七八九十");
  });

  it("preview-scale 用 stage transform 缩放，先缩成整页后仍可继续放大", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector(".excalidraw-canvas")).not.toBeNull();
    });
    const canvas = container.querySelector(".excalidraw-canvas") as HTMLElement;
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      expect(canvas.style.transform).toContain("scale(1.1)");
    });
    expect(canvas.style.zoom).toBe("");

    // 缩到 < 1（整页可见）后再放大：scale 必须继续增长，而不是卡住。
    for (let i = 0; i < 4; i += 1) {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: -1 }));
    }
    await waitFor(() => {
      const m = /scale\(([0-9.]+)\)/.exec(canvas.style.transform);
      expect(m).not.toBeNull();
      expect(Number(m?.[1])).toBeLessThan(1);
    });
    const before = Number(
      /scale\(([0-9.]+)\)/.exec(canvas.style.transform)?.[1],
    );
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      const after = Number(
        /scale\(([0-9.]+)\)/.exec(canvas.style.transform)?.[1],
      );
      expect(after).toBeGreaterThan(before);
    });
    cleanup();
    invokeMock.mockResolvedValue({ elements: [] });
    const empty = render(<ExcalidrawViewer filePath="/tmp/empty.excalidraw" />);
    await waitFor(() => {
      expect(empty.container.textContent).toContain("空白画布");
    });
    expect(
      empty.container.querySelector('[data-testid="viewer-zoom-bar"]'),
    ).not.toBeNull();
  });

  it("拖动平移 stage（viewport 指针拖动）", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-viewport"]'),
      ).not.toBeNull();
    });
    const viewport = container.querySelector(
      '[data-testid="excalidraw-viewport"]',
    ) as HTMLElement;
    const canvas = container.querySelector(".excalidraw-canvas") as HTMLElement;
    fireEvent.pointerDown(viewport, {
      pointerId: 7,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(viewport, {
      pointerId: 7,
      pointerType: "mouse",
      clientX: 145,
      clientY: 125,
    });
    await waitFor(() => {
      expect(canvas.style.transform).toContain("translate(45px, 25px)");
    });
    fireEvent.pointerUp(viewport, {
      pointerId: 7,
      pointerType: "mouse",
      clientX: 145,
      clientY: 125,
    });
    await waitFor(() => {
      expect(viewport.getAttribute("data-dragging")).toBe("false");
    });
  });

  it("深色主题通过 html.dark 选择器给 SVG 加反色滤镜（样式规则存在）", () => {
    const css = fs.readFileSync(
      path.resolve(repoRoot, "src/styles/viewers.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.dark\s+\.excalidraw-svg\s*\{[^}]*filter:\s*invert\(93%\)/,
    );
  });
});
