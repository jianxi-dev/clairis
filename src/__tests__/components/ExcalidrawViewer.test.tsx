import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import ExcalidrawReadonlyView from "../../components/Content/ExcalidrawReadonlyView";
import ExcalidrawViewer, {
  type ExcalidrawElement,
  type ExcalidrawScene,
} from "../../components/Content/ExcalidrawViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
  convertFileSrc: (p: string) => p,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setTheme: vi.fn() }),
}));

vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: () => null,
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
  strokeStyle: null,
  arrowheadStart: null,
  arrowheadEnd: null,
  fillStyle: null,
  fontFamily: null,
  imageId: null,
  pressures: null,
  isDeleted: false,
  ...over,
});

const SEED =
  '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}';

const SCENE: ExcalidrawScene = {
  elements: [
    EL({ id: "r1", kind: "rectangle", x: 10, y: 20, width: 100, height: 50 }),
    EL({ id: "e1", kind: "ellipse", x: 200, y: 30, width: 80, height: 80 }),
    EL({
      id: "t1",
      kind: "text",
      x: 10,
      y: 90,
      text: "你好，标月",
      fontSize: 20,
      strokeColor: "#1e1e1e",
    }),
    EL({
      id: "a1",
      kind: "arrow",
      x: 50,
      y: 50,
      points: [
        [0, 0],
        [100, 0],
      ],
    }),
    EL({
      id: "f1",
      kind: "freedraw",
      x: 5,
      y: 5,
      points: [
        [0, 0],
        [10, 5],
        [30, 10],
      ],
      pressures: [0.1, 0.5, 0.9],
    }),
  ],
};

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ExcalidrawViewer 官方只读预览", () => {
  it("挂载官方只读视图宿主（无静态 SVG、无诊断文案）", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-readonly-host"]'),
      ).not.toBeNull();
    });
    expect(
      container.querySelector("svg[data-testid='excalidraw-svg']"),
    ).toBeNull();
    expect(container.textContent ?? "").not.toContain("项不支持元素");
  });

  it("只读：无编辑工具条、无保存入口、无文本输入控件", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-readonly-host"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
    expect(
      container.querySelector('[data-testid="excalidraw-editor-host"]'),
    ).toBeNull();
  });

  it("空白画布显示空态提示", async () => {
    invokeMock.mockResolvedValue({ elements: [] });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("空白画布");
    });
    expect(
      container.querySelector('[data-testid="excalidraw-readonly-host"]'),
    ).toBeNull();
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

  it("无路径白板（未落盘新建）直接进入可编辑画布，不读盘", async () => {
    const { container } = render(
      <ExcalidrawViewer
        filePath={null}
        sessionKey="t-new"
        unsavedContent={SEED}
      />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-editor-host"]'),
      ).not.toBeNull();
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("预览态无顶部独立编辑按钮（编辑入口已移入官方菜单）", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-readonly-host"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector(".excalidraw-edit-entry")).toBeNull();
    expect(
      container.querySelector('[data-testid="excalidraw-edit-entry"]'),
    ).toBeNull();
  });

  it("只读视图走 excalidraw-readonly 作用域（全幅样式挂载点）", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/a.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector(".excalidraw-readonly")).not.toBeNull();
    });
  });
});

describe("ExcalidrawReadonlyView", () => {
  it("主题背景写入 data-theme，且不带诊断文案", async () => {
    const { container } = render(
      <ExcalidrawReadonlyView scene={SCENE} theme="dark" />,
    );
    const host = container.querySelector(
      '[data-testid="excalidraw-readonly-host"]',
    ) as HTMLElement | null;
    expect(host).not.toBeNull();
    expect(host?.getAttribute("data-theme")).toBe("dark");
    expect(container.textContent ?? "").not.toContain("项不支持元素");
  });

  it("空场景也挂载（官方引擎渲染空画布）", async () => {
    const { container } = render(
      <ExcalidrawReadonlyView scene={{ elements: [] }} theme="light" />,
    );
    expect(
      container.querySelector('[data-testid="excalidraw-readonly-host"]'),
    ).not.toBeNull();
  });
});
