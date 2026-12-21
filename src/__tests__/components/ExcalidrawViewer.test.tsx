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
    // 手绘渲染：每个图形元素是含 roughjs path 的 g[data-kind]。
    for (const kind of ["rectangle", "ellipse", "diamond", "arrow", "line", "freedraw"]) {
      const group = container.querySelector(`[data-kind="${kind}"]`);
      expect(group).not.toBeNull();
      expect(group?.tagName.toLowerCase()).toBe("g");
      expect(group?.querySelector("path")).not.toBeNull();
    }
    expect(container.querySelector("text")?.textContent).toBe("你好，标月");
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
    const rectGroup = container.querySelector(
      '[data-kind="rectangle"]',
    ) as SVGGElement;
    expect(rectGroup).not.toBeNull();
    // 圆角矩形：roughjs 以 path 渲染（圆角由路径 Q 段表达）。
    expect(rectGroup.querySelector("path")).not.toBeNull();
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

describe("ExcalidrawViewer 选定路径渲染（3.1）", () => {
  it("isDeleted 元素前端兜底过滤：不渲染（元素数=0）", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ id: "keep", kind: "rectangle" }),
        EL({ id: "gone", kind: "rectangle", isDeleted: true }),
        EL({ id: "keep2", kind: "text", text: "留" }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/del.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    const kinds = Array.from(container.querySelectorAll("[data-kind]")).map(
      (el) => el.getAttribute("data-kind"),
    );
    expect(kinds).toEqual(["rectangle", "text"]);
    expect(container.querySelector('[data-kind="rectangle"]')).not.toBeNull();
  });

  it("angle 非 0 时输出 rotate transform（绕元素中心）", async () => {
    invokeMock.mockResolvedValue({
      elements: [EL({ kind: "rectangle", x: 10, y: 20, width: 100, height: 40, angle: 30 })],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/rot.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-kind="rectangle"]')).not.toBeNull();
    });
    const group = container.querySelector(
      '[data-kind="rectangle"]',
    ) as SVGGElement;
    expect(group.getAttribute("transform")).toBe("rotate(30 60 40)");
  });

  it("定位元素：每个 rough path 携带 translate(el.x el.y)，不再落在左上角", async () => {
    const scene: ExcalidrawScene = {
      elements: [
        EL({ kind: "rectangle", x: 37, y: 41, width: 100, height: 40 }),
        EL({
          kind: "arrow",
          x: 50,
          y: 60,
          points: [
            [0, 0],
            [80, 0],
          ],
        }),
        EL({
          kind: "line",
          x: 120,
          y: 200,
          points: [
            [0, 0],
            [40, 40],
          ],
        }),
      ],
    };
    invokeMock.mockResolvedValue(scene);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/trans.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-kind="rectangle"] path'),
      ).not.toHaveLength(0);
    });
    for (const [kind, tx, ty] of [
      ["rectangle", 37, 41],
      ["arrow", 50, 60],
      ["line", 120, 200],
    ] as const) {
      const paths = Array.from(
        container.querySelectorAll(`[data-kind="${kind}"] path`),
      );
      expect(paths.length).toBeGreaterThan(0);
      for (const path of paths) {
        expect(path.getAttribute("transform")).toBe(`translate(${tx} ${ty})`);
      }
      expect(paths[0].getAttribute("d")).toBeTruthy();
    }
    const group = container.querySelector('[data-kind="rectangle"]');
    expect(group?.getAttribute("transform")).toBeNull();
  });

  it("dashed / dotted 输出严格 strokeDasharray，solid 不输出", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ kind: "line", strokeStyle: "dashed", points: [[0, 0], [10, 0]] }),
        EL({ kind: "line", strokeStyle: "dotted", points: [[0, 0], [10, 0]] }),
        EL({ kind: "line", strokeStyle: "solid", points: [[0, 0], [10, 0]] }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/dash.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelectorAll('[data-kind="line"]')).toHaveLength(3);
    });
    const dash = Array.from(
      container.querySelectorAll('[data-kind="line"] path'),
    ).map((p) => p.getAttribute("stroke-dasharray"));
    expect(dash).toEqual(["12 8", "2 6", null]);
  });

  it("箭头双向 marker：marker-start / marker-end 引用 defs 中对应 marker", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({
          kind: "arrow",
          arrowheadStart: "arrow",
          arrowheadEnd: "dot",
          points: [[0, 0], [100, 0]],
        }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/arrow.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-kind="arrow"] path')).not.toBeNull();
    });
    const path = container.querySelector(
      '[data-kind="arrow"] path',
    ) as SVGPathElement;
    const start = path.getAttribute("marker-start") ?? "";
    const end = path.getAttribute("marker-end") ?? "";
    expect(start).toMatch(/^url\(#/);
    expect(end).toMatch(/^url\(#/);
    expect(start).not.toBe(end);
    const ids = [
      start.replace("url(#", "").replace(")", ""),
      end.replace("url(#", "").replace(")", ""),
    ];
    for (const id of ids) {
      expect(container.querySelector(`marker#${CSS.escape(id)}`)).not.toBeNull();
    }
  });

  it("箭头缺 endArrowhead 键时默认渲染箭头（marker-end 存在）", async () => {
    const el = EL({ kind: "arrow", points: [[0, 0], [100, 0]] });
    delete el.arrowheadEnd;
    invokeMock.mockResolvedValue({ elements: [el] });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/arrow-default.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-kind="arrow"] path')).not.toBeNull();
    });
    const path = container.querySelector(
      '[data-kind="arrow"] path',
    ) as SVGPathElement;
    expect(path.getAttribute("marker-end")).toMatch(/^url\(#/);
    expect(path.getAttribute("marker-start")).toBeNull();
  });

  it("显式 endArrowhead=null 的箭头不渲染 marker", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({
          kind: "arrow",
          arrowheadEnd: null,
          points: [[0, 0], [100, 0]],
        }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/arrow-null.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-kind="arrow"] path')).not.toBeNull();
    });
    const path = container.querySelector(
      '[data-kind="arrow"] path',
    ) as SVGPathElement;
    expect(path.getAttribute("marker-end")).toBeNull();
  });

  it("图片：fileId 命中 files 的 dataURL 时渲染 image（href 以 data:image/ 开头）", async () => {
    const dataURL = "data:image/png;base64,AAAA";
    invokeMock.mockResolvedValue({
      elements: [
        EL({ kind: "image", imageId: "f1", x: 1, y: 2, width: 30, height: 20 }),
      ],
      files: [{ id: "f1", mimeType: "image/png", dataURL }],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/img.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("image")).not.toBeNull();
    });
    const image = container.querySelector("image") as SVGImageElement;
    expect(image.getAttribute("href")).toBe(dataURL);
    expect(image.getAttribute("href")?.startsWith("data:image/")).toBe(true);
    expect(image.getAttribute("data-image-missing")).toBeNull();
  });

  it("图片缺失：fileId 无对应 file 时渲染占位矩形 + data-image-missing", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ kind: "image", imageId: "nope", x: 1, y: 2, width: 30, height: 20 }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/imgmiss.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("image")).toBeNull();
    });
    const placeholder = container.querySelector(
      '[data-image-missing="true"]',
    );
    expect(placeholder).not.toBeNull();
    expect(placeholder?.tagName.toLowerCase()).toBe("rect");
  });

  it("freedraw pressures：渲染现有 path 并标记 data-pressures-unrendered", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({
          kind: "freedraw",
          pressures: [0.1, 0.5, 0.9],
          points: [[0, 0], [10, 5]],
        }),
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/press.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-kind="freedraw"] path')).not.toBeNull();
    });
    const path = container.querySelector(
      '[data-kind="freedraw"] path',
    ) as SVGPathElement;
    expect(path.getAttribute("data-pressures-unrendered")).toBe("true");
  });

  it("files 超限 / 非图片由 Rust 解析层跳过（前端只渲染已解析 files）", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ kind: "image", imageId: "f1", width: 10, height: 10 }),
      ],
      files: [],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/files.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(container.querySelector("image")).toBeNull();
    expect(
      container.querySelector('[data-image-missing="true"]'),
    ).not.toBeNull();
  });
});

describe("ExcalidrawViewer 支持矩阵诊断（3.2）", () => {
  it("不支持元素原位占位卡可见（含「填充纹理 · 暂不支持」）", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ id: "r1", kind: "rectangle", x: 10, y: 20, width: 100, height: 50 }),
      ],
      diagnostics: [
        {
          kind: "unsupported-fill",
          elementId: "r1",
          detail: "元素 r1 的填充纹理「hachure」暂不支持",
        },
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/diag.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    const cards = container.querySelectorAll(
      '[data-testid="excalidraw-placeholder-card"]',
    );
    expect(cards.length).toBe(1);
    expect(cards[0].textContent).toContain("填充纹理 · 暂不支持");
  });

  it("聚合告警徽标计数严格等于诊断数 N", async () => {
    invokeMock.mockResolvedValue({
      elements: [
        EL({ id: "r1", kind: "rectangle" }),
        EL({ id: "t1", kind: "text", text: "hi" }),
      ],
      diagnostics: [
        {
          kind: "unsupported-fill",
          elementId: "r1",
          detail: "填充纹理暂不支持",
        },
        {
          kind: "unsupported-font",
          elementId: "t1",
          detail: "字体暂不支持",
        },
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/diag2.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-diagnostics"]'),
      ).not.toBeNull();
    });
    const badge = container.querySelector(
      '[data-testid="excalidraw-diagnostics"]',
    );
    expect(badge?.textContent).toBe("2 项不支持元素");
    expect(
      container.querySelectorAll('[data-testid="excalidraw-placeholder-card"]')
        .length,
    ).toBe(2);
  });

  it("无诊断页：占位卡数 = 0 且徽标数 = 0", async () => {
    invokeMock.mockResolvedValue(SCENE);
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/clean.excalidraw" />,
    );
    await waitFor(() => {
      expect(container.querySelector("svg")).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="excalidraw-placeholder-card"]')
        .length,
    ).toBe(0);
    expect(
      container.querySelector('[data-testid="excalidraw-diagnostics"]'),
    ).toBeNull();
  });

  it("展开列表显示每条诊断；重置缩放后告警收起无残留", async () => {
    invokeMock.mockResolvedValue({
      elements: [EL({ id: "r1", kind: "rectangle" })],
      diagnostics: [
        {
          kind: "unsupported-fill",
          elementId: "r1",
          detail: "填充纹理暂不支持",
        },
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/diag3.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-diagnostics"]'),
      ).not.toBeNull();
    });
    fireEvent.click(
      container.querySelector('[data-testid="excalidraw-diagnostics"]')!,
    );
    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-testid="excalidraw-diagnostics-list"]',
        ),
      ).not.toBeNull();
    });
    expect(
      container.querySelector('[data-testid="excalidraw-diagnostics-list"]')
        ?.textContent,
    ).toContain("填充纹理暂不支持");
    // 重置缩放 → 告警收起。
    fireEvent.click(
      container.querySelector('[data-testid="viewer-zoom-value"]')!,
    );
    await waitFor(() => {
      expect(
        container.querySelector(
          '[data-testid="excalidraw-diagnostics-list"]',
        ),
      ).toBeNull();
    });
    // 占位卡仍在（诊断未消失，只是列表收起）。
    expect(
      container.querySelectorAll('[data-testid="excalidraw-placeholder-card"]')
        .length,
    ).toBe(1);
  });

  it("无法定位 rect 的诊断只进聚合告警，不产占位卡", async () => {
    invokeMock.mockResolvedValue({
      elements: [EL({ id: "r1", kind: "rectangle" })],
      diagnostics: [
        {
          kind: "file-invalid",
          elementId: null,
          detail: "文件 f2 缺 dataURL",
        },
      ],
    });
    const { container } = render(
      <ExcalidrawViewer filePath="/tmp/diag4.excalidraw" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="excalidraw-diagnostics"]'),
      ).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="excalidraw-placeholder-card"]')
        .length,
    ).toBe(0);
  });
});
