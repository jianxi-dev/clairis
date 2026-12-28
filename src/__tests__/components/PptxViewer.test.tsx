import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import PptxViewer, {
  __clearPptxSlideCacheForTests,
  type PptxShape,
  type PptxSlide,
} from "../../components/Content/PptxViewer";
import { useStore } from "../../stores/index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../..");

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
}));

const SLIDE = (title: string | null, blocks: string[]): PptxSlide => ({
  title,
  blocks,
});

beforeEach(() => {
  invokeMock.mockReset();
  __clearPptxSlideCacheForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (
    HTMLElement.prototype as unknown as { scrollIntoView?: unknown }
  ).scrollIntoView;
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

describe("PptxViewer 结构化版面 / 翻页 / 缩放", () => {
  /** 解析 .pptx-slides-inner 内联 calc 末尾乘数（jsdom 归一为 `calc(min(960px,100%) *1.1)`）。 */
  const innerZoomOf = (container: HTMLElement) => {
    const inner = container.querySelector(
      '[data-testid="pptx-slides-inner"]',
    ) as HTMLElement;
    const m = /\*\s*([0-9.]+)\s*\)?$/.exec(inner.style.width);
    return m ? parseFloat(m[1]) : Number.NaN;
  };

  const STRUCTURED: PptxSlide[] = [
    {
      title: "封面",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 6096000,
          h: 6858000,
          geom: "rect",
          fill: { type: "solid", color: "#40BAD2" },
          paragraphs: [
            {
              align: "center",
              runs: [
                { text: "封面标题", size: 40, color: "#FFFFFF", bold: true },
              ],
            },
          ],
        },
        {
          kind: "table",
          x: 0,
          y: 0,
          w: 12192000,
          h: 2000000,
          table: {
            colWidths: [2000000, 2000000],
            headerFill: "#40BAD2",
            rows: [
              {
                height: 500000,
                cells: [
                  {
                    paragraphs: [{ runs: [{ text: "表头一", size: 18 }] }],
                    gridSpan: 1,
                    rowSpan: 1,
                  },
                  {
                    paragraphs: [{ runs: [{ text: "表头二", size: 18 }] }],
                    gridSpan: 1,
                    rowSpan: 1,
                  },
                ],
              },
              {
                height: 500000,
                cells: [
                  {
                    paragraphs: [{ runs: [{ text: "值一", size: 12 }] }],
                    gridSpan: 1,
                    rowSpan: 1,
                  },
                  {
                    paragraphs: [{ runs: [{ text: "值二", size: 12 }] }],
                    gridSpan: 1,
                    rowSpan: 1,
                    hidden: true,
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      title: "第二页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
    },
  ];

  it("渲染结构化幻灯片（形状文本 / 表格 / 图片）而不是纯文本回退", async () => {
    invokeMock.mockResolvedValue(STRUCTURED);
    const { container } = render(<PptxViewer filePath="/tmp/real.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(2);
    });
    // #3012：结构化页仍渲染未被形状覆盖的标题（封面 ≠ 形状文本「封面标题」）。
    expect(
      container.querySelector('[data-testid="pptx-title"]')?.textContent,
    ).toBe("封面");
    expect(container.textContent).toContain("封面标题");
    const shape = container.querySelector(".pptx-shape") as HTMLElement;
    expect(shape.style.left).toBe("0%");
    expect(shape.style.width).toBe("50%");
    expect(shape.style.background).toBe("rgb(64, 186, 210)");
    const table = container.querySelector('[data-testid="pptx-table"]');
    expect(table?.textContent).toContain("表头一");
    expect(table?.textContent).toContain("值一");
    expect(table?.textContent).not.toContain("值二");
    const img = container.querySelector(
      '[data-testid="pptx-image"]',
    ) as HTMLImageElement;
    expect(img.getAttribute("src")).toContain("data:image/png;base64,");
    expect(
      container.querySelector('[data-testid="pptx-slide-index"]')?.textContent,
    ).toBe("第 1 / 2 页");
  });

  it("duotone 图片渲染 SVG 滤镜节点，无 duotone 仍为 img", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const duotoneSlide: PptxSlide = {
      title: "双色调",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          duotone: ["#0a7a3e", "#FFFFFF"],
        },
        {
          kind: "image",
          x: 1000000,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
        },
      ],
    };
    invokeMock.mockResolvedValue([duotoneSlide]);
    const { container } = render(<PptxViewer filePath="/tmp/duo.pptx" />);
    await waitFor(() => {
      expect(container.querySelectorAll('[data-testid="pptx-image"]')).toHaveLength(2);
    });
    const nodes = Array.from(
      container.querySelectorAll('[data-testid="pptx-image"]'),
    );
    const duo = nodes[0];
    expect(duo.tagName.toLowerCase()).toBe("svg");
    expect(duo.querySelector("filter")).not.toBeNull();
    expect(duo.querySelector('feColorMatrix[type="saturate"]')).not.toBeNull();
    expect(duo.querySelector("feComponentTransfer")).not.toBeNull();
    const r = duo.querySelector("feFuncR");
    expect(r?.getAttribute("tableValues")).toBe(
      `${10 / 255} ${255 / 255}`,
    );
    const img = duo.querySelector("image");
    expect(img?.getAttribute("href")).toBe(src);
    expect(img?.getAttribute("filter")).toContain("url(#");
    // 无 duotone：保持 <img>。
    expect(nodes[1].tagName.toLowerCase()).toBe("img");
    expect(nodes[1].querySelector("filter")).toBeNull();
  });

  it("srcRect 裁剪图片渲染 SVG viewBox，未裁剪仍为 img", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const cropSlide: PptxSlide = {
      title: "裁剪",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          crop: [0, 0, 0.5, 0],
        },
        {
          kind: "image",
          x: 1000000,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
        },
      ],
    };
    invokeMock.mockResolvedValue([cropSlide]);
    const { container } = render(<PptxViewer filePath="/tmp/crop.pptx" />);
    await waitFor(() => {
      expect(container.querySelectorAll('[data-testid="pptx-image"]')).toHaveLength(2);
    });
    const nodes = Array.from(
      container.querySelectorAll('[data-testid="pptx-image"]'),
    );
    const cropped = nodes[0];
    expect(cropped.tagName.toLowerCase()).toBe("svg");
    expect(cropped.getAttribute("viewBox")).toBe("0 0 0.5 1");
    expect(cropped.getAttribute("preserveAspectRatio")).toBe("none");
    const inner = cropped.querySelector("image");
    expect(inner?.getAttribute("href")).toBe(src);
    expect(inner?.getAttribute("width")).toBe("1");
    expect(inner?.getAttribute("height")).toBe("1");
    // 无裁剪：保持 <img>。
    expect(nodes[1].tagName.toLowerCase()).toBe("img");
  });

  it("srcRect 负值 outset 扩大可见区（viewBox 高度 > 1）", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const slide: PptxSlide = {
      title: "负裁剪",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          crop: [0, 0, 0.51188, -0.03611],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/crop-neg.pptx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-image"]')).not.toBeNull();
    });
    const svg = container.querySelector('[data-testid="pptx-image"]') as SVGSVGElement;
    expect(svg.getAttribute("viewBox")).toBe("0 0 0.48812 1.03611");
  });

  it("duotone + 裁剪并存：滤镜链与裁剪 viewBox 同时生效", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const slide: PptxSlide = {
      title: "双色调裁剪",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          crop: [0, 0, 0.5, 0],
          duotone: ["#0a7a3e", "#FFFFFF"],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/duo-crop.pptx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-image"]')).not.toBeNull();
    });
    const svg = container.querySelector('[data-testid="pptx-image"]') as SVGSVGElement;
    expect(svg.getAttribute("viewBox")).toBe("0 0 0.5 1");
    expect(svg.querySelector("filter")).not.toBeNull();
    const inner = svg.querySelector("image");
    expect(inner?.getAttribute("filter")).toContain("url(#");
    expect(inner?.getAttribute("href")).toBe(src);
  });

  it("裁剪区无可见宽度（cw <= 0）不渲染任何节点", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const slide: PptxSlide = {
      title: "空裁剪",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          crop: [0, 0, 1, 0],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/crop-empty.pptx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-slide-canvas"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-testid="pptx-image"]')).toBeNull();
  });

  it("crop 全 0 视为未裁剪，仍渲染 <img>", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const slide: PptxSlide = {
      title: "零裁剪",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          image: src,
          crop: [0, 0, 0, 0],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/crop-zero.pptx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-image"]')).not.toBeNull();
    });
    const node = container.querySelector('[data-testid="pptx-image"]') as HTMLElement;
    expect(node.tagName.toLowerCase()).toBe("img");
  });

  it("内嵌图片按 resolve_pptx_image 结果转 asset:// 协议（真机破图修复）", async () => {
    const imageSlide: PptxSlide = {
      title: "图片页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          imageEntry: "ppt/media/image15.png",
        },
      ],
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([imageSlide]);
      if (cmd === "resolve_pptx_image")
        return Promise.resolve("/tmp/x/image15.png");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container } = render(<PptxViewer filePath="/tmp/asset.pptx" />);
    await waitFor(() => {
      const img = container.querySelector(
        '[data-testid="pptx-image"]',
      ) as HTMLImageElement | null;
      expect(img).not.toBeNull();
      expect(img!.getAttribute("src")).toBe(
        "asset://localhost/%2Ftmp%2Fx%2Fimage15.png",
      );
    });
  });

  it("上一页 / 下一页更新页码与索引，首尾按钮禁用", async () => {
    invokeMock.mockResolvedValue(STRUCTURED);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/real.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide"]'),
      ).toHaveLength(2);
    });
    const prev = getByTestId("pptx-prev") as HTMLButtonElement;
    const next = getByTestId("pptx-next") as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    next.click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
    });
    expect(next.disabled).toBe(true);
    expect(prev.disabled).toBe(false);
    prev.click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    });
  });

  it("正文页选中态：第 N 页 section 带 data-slide-active，翻页后同步（D14）", async () => {
    invokeMock.mockResolvedValue(STRUCTURED);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/real.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide"]'),
      ).toHaveLength(2);
    });
    const activeSections = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[data-testid="pptx-slide"]'),
      ).filter((el) => el.dataset.slideActive === "true");
    expect(activeSections()).toHaveLength(1);
    expect(activeSections()[0].dataset.slideIndex).toBe("0");
    // 缩略图选中态同步（既有行为不变）。
    expect(
      container.querySelectorAll(".pptx-thumbnail.is-active"),
    ).toHaveLength(1);

    getByTestId("pptx-next").click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
    });
    const after = activeSections();
    expect(after).toHaveLength(1);
    expect(after[0].dataset.slideIndex).toBe("1");
    expect(
      container.querySelectorAll(".pptx-thumbnail.is-active"),
    ).toHaveLength(1);
  });

  it("preview-scale 放大幻灯片列宽（inner ×1.1），工具条缩放值同步更新", async () => {
    invokeMock.mockResolvedValue(STRUCTURED);
    const { container } = render(<PptxViewer filePath="/tmp/real.pptx" />);
    await waitFor(() => {
      expect(container.querySelector(".pptx-slides")).not.toBeNull();
    });
    expect(innerZoomOf(container)).toBeCloseTo(1, 3);
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      expect(innerZoomOf(container)).toBeCloseTo(1.1, 3);
    });
    expect(
      (container.querySelector(".pptx-slides") as HTMLElement).style.zoom,
    ).toBe("");
    expect(
      container.querySelector('[data-testid="viewer-zoom-value"]')?.textContent,
    ).toBe("110%");
  });

  it("缩放只改 .pptx-slides-inner 宽度：50% / 200% 与复位", async () => {
    invokeMock.mockResolvedValue(STRUCTURED);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/zoom.pptx" />,
    );
    await waitFor(() => {
      expect(container.querySelector(".pptx-slides-inner")).not.toBeNull();
    });
    const innerZoom = () => innerZoomOf(container);
    const slides = () =>
      container.querySelector(".pptx-slides") as HTMLElement;
    const scale = (delta: number) =>
      act(() => {
        window.dispatchEvent(new CustomEvent("preview-scale", { detail: delta }));
      });

    scale(-1);
    await waitFor(() => expect(innerZoom()).toBeCloseTo(1 / 1.1, 3));
    scale(-1);
    await waitFor(() => expect(innerZoom()).toBeCloseTo(1 / 1.21, 3));
    // 连续放大越过 200%（1.1^8 ≈ 2.1436，未触顶 VIEWER_ZOOM_MAX=3）。
    for (let i = 0; i < 12; i += 1) scale(1);
    await waitFor(() => expect(innerZoom()).toBeGreaterThan(2));
    scale(0);
    await waitFor(() => expect(innerZoom()).toBeCloseTo(1, 3));
    // 缩小到下限 50%（VIEWER_ZOOM_MIN）。
    for (let i = 0; i < 20; i += 1) scale(-1);
    await waitFor(() => expect(innerZoom()).toBeCloseTo(0.5, 3));
    expect(slides().style.zoom).toBe("");
    expect(getByTestId("viewer-zoom-value").textContent).toBe("50%");
  });

  it("缩放结构：inner 为 .pptx-slides 唯一列容器，滚动容器无 zoom 内联样式", () => {
    const css = fs.readFileSync(
      path.resolve(repoRoot, "src/styles/viewers.css"),
      "utf8",
    );
    expect(css).toMatch(/\.pptx-slides-inner\s*\{[^}]*width:\s*100%/);
    expect(css).toMatch(
      /\.pptx-slides-inner\s*\{[^}]*transition:\s*width 120ms ease/,
    );
    expect(css).toMatch(
      /\.viewer-scope\.pptx-readonly\s*\{[^}]*max-width:\s*none/,
    );
    const slidesRule = /\.pptx-slides\s*\{([^}]*)\}/.exec(css)![1];
    expect(slidesRule).not.toContain("transition: zoom");
  });
});

describe("PptxViewer 缩略图 / 演示 / 视频 / 段落格式", () => {
  const MEDIA_SLIDE: PptxSlide = {
    title: "媒体页",
    blocks: [],
    width: 12192000,
    height: 6858000,
    shapes: [
      {
        kind: "image",
        x: 0,
        y: 0,
        w: 914400,
        h: 914400,
        image: "data:image/png;base64,iVBORw0KGgo=",
        href: "开箱即用场景.wmv",
        linkAction: "ppaction://hlinkfile",
      },
      {
        kind: "shape",
        x: 0,
        y: 1000000,
        w: 5000000,
        h: 1000000,
        paragraphs: [
          {
            marginLeft: 374650,
            tabs: [593725],
            runs: [{ text: "\t标题", size: 16, bold: true }],
          },
          {
            marginLeft: 374650,
            tabs: [593725],
            runs: [{ text: "前缀\t副标题", size: 16 }],
          },
        ],
      },
      {
        kind: "table",
        x: 0,
        y: 2000000,
        w: 4000000,
        h: 1000000,
        table: {
          colWidths: [4000000],
          rows: [
            {
              height: 500000,
              cells: [
                {
                  paragraphs: [{ runs: [{ text: "单元格", size: 14 }] }],
                  padding: [0, 0, 0, 0],
                  borders: {
                    top: {
                      width: 3175,
                      color: "#0066CC",
                      style: "solid",
                      none: false,
                    },
                    bottom: {
                      width: 3175,
                      color: "#0066CC",
                      style: "solid",
                      none: false,
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    ],
  };

  it("左侧缩略图渲染并可点击跳页", async () => {
    invokeMock.mockResolvedValue([MEDIA_SLIDE, MEDIA_SLIDE]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/real.pptx" />,
    );
    await waitFor(() => {
      expect(getByTestId("pptx-thumbnails")).toBeTruthy();
    });
    const thumbs = container.querySelectorAll('[data-testid="pptx-thumbnail"]');
    expect(thumbs).toHaveLength(2);
    (thumbs[1] as HTMLButtonElement).click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
    });
  });

  it("演示按钮进入全屏覆盖层，方向键翻页，Esc 退出", async () => {
    const secondSlide = {
      ...MEDIA_SLIDE,
      title: "第二页",
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 1000000,
          h: 500000,
          paragraphs: [{ runs: [{ text: "第二页正文", size: 14 }] }],
        },
      ],
    };
    invokeMock.mockResolvedValue([MEDIA_SLIDE, secondSlide]);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/real.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-present")).toBeTruthy());
    getByTestId("pptx-present").click();
    await waitFor(() => expect(getByTestId("pptx-presentation")).toBeTruthy());
    expect(document.querySelector(".pptx-presentation-controls")).toBeNull();
    expect(
      document.querySelector(".pptx-presentation-canvas")?.textContent,
    ).toContain("标题前缀");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(
        document.querySelector(".pptx-presentation-canvas")?.textContent,
      ).toContain("第二页正文"),
    );
    expect(document.querySelector(".pptx-presentation-controls")).toBeNull();
    // 末页再 → 循环回第 1 页。
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(
        document.querySelector(".pptx-presentation-canvas")?.textContent,
      ).toContain("标题前缀"),
    );
    // 第 1 页 ← 跳到末页。
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    await waitFor(() =>
      expect(
        document.querySelector(".pptx-presentation-canvas")?.textContent,
      ).toContain("第二页正文"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await waitFor(() =>
      expect(
        document.body.querySelector('[data-testid="pptx-presentation"]'),
      ).toBeNull(),
    );
  });

  it("点击视频缩略图调用 resolve_pptx_media 并派发 open-document-path", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([MEDIA_SLIDE]);
      if (cmd === "resolve_pptx_media")
        return Promise.resolve("/Users/test/开箱即用场景.wmv");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const received: string[] = [];
    const onOpen = (e: Event) =>
      received.push((e as CustomEvent<string>).detail);
    window.addEventListener("open-document-path", onOpen);
    try {
      const { container } = render(<PptxViewer filePath="/tmp/real.pptx" />);
      await waitFor(() =>
        expect(container.querySelector("[data-pptx-media]")).not.toBeNull(),
      );
      (container.querySelector("[data-pptx-media]") as HTMLElement).click();
      await waitFor(() =>
        expect(received).toContain("/Users/test/开箱即用场景.wmv"),
      );
      expect(invokeMock).toHaveBeenCalledWith("resolve_pptx_media", {
        path: "/tmp/real.pptx",
        mediaEntry: null,
        href: "开箱即用场景.wmv",
      });
    } finally {
      window.removeEventListener("open-document-path", onOpen);
    }
  });

  it("段落制表位 / 缩进与表格单元格边框按模型输出", async () => {
    invokeMock.mockResolvedValue([MEDIA_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/real.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-tab")).not.toBeNull(),
    );
    expect(container.querySelector(".pptx-tab")).not.toBeNull();
    const para = container.querySelector(".pptx-paragraph") as HTMLElement;
    expect(para.style.marginLeft).not.toBe("");
    const td = container.querySelector(".pptx-table td") as HTMLElement;
    expect(td.style.borderTop).toContain("rgb(0, 102, 204)");
    expect(td.style.padding).not.toBe("");
  });
  it("wrap=none / 垂直文本 / chevron 几何按源语义渲染", async () => {
    const slide: PptxSlide = {
      title: "几何",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 1850000,
          h: 500000,
          geom: "chevron",
          fill: { type: "solid", color: "#7E0A18" },
          noWrap: true,
          paragraphs: [
            {
              align: "left",
              runs: [{ text: "蓝图设计阶段", size: 11, color: "#FFFFFF" }],
            },
          ],
        },
        {
          kind: "shape",
          x: 0,
          y: 600000,
          w: 800000,
          h: 1500000,
          noWrap: true,
          vert: "eaVert",
          paragraphs: [{ runs: [{ text: "明确界定需求", size: 11 }] }],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/geo.pptx" />);
    await waitFor(() =>
      expect(container.querySelectorAll(".pptx-shape-text")).toHaveLength(2),
    );
    const texts = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape-text"),
    );
    expect(texts[0].classList.contains("pptx-nowrap")).toBe(true);
    expect(texts[0].style.paddingLeft).not.toBe("");
    expect(texts[1].classList.contains("pptx-vert-ea")).toBe(true);
    const geomPath = container.querySelector(
      ".pptx-shape .pptx-shape-geom path",
    ) as SVGPathElement | null;
    expect(geomPath).not.toBeNull();
    expect(geomPath?.getAttribute("d")?.length).toBeGreaterThan(0);
    expect(geomPath?.getAttribute("fill")).toBe("#7E0A18");
  });

  it("渐变填充：渲染为 CSS linear-gradient 且两色标都出现（#2987）", async () => {
    const slide: PptxSlide = {
      title: "渐变",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          geom: "roundRect",
          fill: {
            type: "linearGradient",
            stops: [
              { pos: 0, color: "#ED7D31" },
              { pos: 1, color: "#FFC000" },
            ],
            angle: 90,
          },
          paragraphs: [{ runs: [{ text: "圆角渐变", size: 18 }] }],
        },
        {
          kind: "shape",
          x: 0,
          y: 1000000,
          w: 6000000,
          h: 800000,
          geom: "rect",
          fill: { type: "solid", color: "#40BAD2" },
          paragraphs: [{ runs: [{ text: "纯色", size: 18 }] }],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/grad.pptx" />);
    await waitFor(() =>
      expect(container.querySelectorAll(".pptx-shape")).toHaveLength(2),
    );
    const shapes = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape"),
    );
    expect(shapes[0].style.background).toBe(
      "linear-gradient(90deg, rgb(237, 125, 49) 0.00%, rgb(255, 192, 0) 100.00%)",
    );
    expect(shapes[1].style.background).toBe("rgb(64, 186, 210)");
    expect(shapes[1].style.background).not.toContain("linear-gradient");
  });

  it("渐变背景：幻灯片画布 backgroundImage 为 linear-gradient（#2987）", async () => {
    const slide: PptxSlide = {
      title: "背景渐变",
      blocks: [],
      width: 12192000,
      height: 6858000,
      backgroundFill: {
        type: "linearGradient",
        stops: [
          { pos: 0, color: "#111111" },
          { pos: 1, color: "#222222" },
        ],
        angle: 0,
      },
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          paragraphs: [{ runs: [{ text: "x", size: 12 }] }],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/bg.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-slide-canvas")).toBeTruthy(),
    );
    const canvas = container.querySelector(".pptx-slide-canvas") as HTMLElement;
    expect(canvas.style.backgroundImage).toBe(
      "linear-gradient(0deg, rgb(17, 17, 17) 0.00%, rgb(34, 34, 34) 100.00%)",
    );
  });

  it("诊断：渐变 stop 不足降级时出现 unsupported-effect 占位卡（#2987）", async () => {
    const slide: PptxSlide = {
      title: "降级",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          shapeId: 3,
          fill: { type: "solid", color: "#ED7D31" },
          paragraphs: [{ runs: [{ text: "降级", size: 18 }] }],
        },
      ],
      diagnostics: [
        {
          kind: "unsupported-effect",
          shapeId: "3",
          detail: "渐变 stop 不足（<2），已降级为纯色首色",
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/diag.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-placeholder-card")).toBeTruthy(),
    );
    expect(
      container.querySelector(".pptx-placeholder-card")?.textContent,
    ).toContain("不支持的效果");
    expect(
      container.querySelector('[data-testid="pptx-diagnostics"]')?.textContent,
    ).toContain("1 项不支持元素");
  });

  it("占位 chip 不带内联宽高、不覆盖形状，缩略图不渲染占位（#3036）", async () => {
    const slide: PptxSlide = {
      title: "锚点",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [
        {
          kind: "shape",
          shapeId: 1,
          x: 1000000,
          y: 1000000,
          w: 6000000,
          h: 800000,
          paragraphs: [{ runs: [{ text: "正文", size: 28 }] }],
        },
      ],
      diagnostics: [
        { kind: "chart", shapeId: "1", detail: "图表暂不支持" },
        { kind: "unknown-element", shapeId: null, detail: "未知元素" },
        { kind: "media", shapeId: null, detail: "媒体暂不支持" },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/chip.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-placeholder-card"]'),
      ).toHaveLength(3);
    });
    const chips = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid="pptx-placeholder-card"]',
      ),
    );
    // chip 只锚位置，不带形状矩形宽高（否则又变成覆盖层）。
    for (const chip of chips) {
      expect(chip.style.width).toBe("");
      expect(chip.style.height).toBe("");
    }
    expect(chips[0].style.left).toBe(`${(1000000 / 12192000) * 100}%`);
    expect(chips[0].style.top).toBe(`${(1000000 / 6858000) * 100}%`);
    expect(chips[0].style.transform).toBe("");
    // 未匹配诊断落左下角逐级上移堆叠。
    expect(chips[1].style.left).toBe("0%");
    expect(chips[1].style.top).toBe("100%");
    expect(chips[1].style.transform).toContain("translateY");
    expect(chips[2].style.left).toBe("0%");
    expect(chips[2].style.top).toBe("100%");
    expect(chips[2].style.transform).toContain("translateY");
    const emOffsetOf = (t: string) =>
      Number(t.match(/(\d+(?:\.\d+)?)\s*em/)?.[1] ?? 0);
    expect(emOffsetOf(chips[2].style.transform)).toBeGreaterThan(
      emOffsetOf(chips[1].style.transform),
    );
    expect(
      container.querySelectorAll(".pptx-thumb-placeholder-card"),
    ).toHaveLength(0);
    expect(
      container.querySelector(
        '[data-testid="pptx-thumbnail"] .pptx-placeholder-card',
      ),
    ).toBeNull();
  });
});

describe("PptxViewer 演示入场动画", () => {
  const shapeWithId = (
    shapeId: number,
    y: number,
    text: string,
  ): PptxShape => ({
    kind: "shape",
    shapeId,
    x: 0,
    y,
    w: 6000000,
    h: 800000,
    paragraphs: [{ runs: [{ text, size: 28 }] }],
  });

  const ANIM_SLIDES: PptxSlide[] = [
    {
      title: "动画页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [
        shapeWithId(1, 0, "始终可见"),
        shapeWithId(2, 1000000, "动画一"),
        shapeWithId(3, 2000000, "动画二"),
      ],
      animations: [
        { shapeId: 2, effect: "fade", trigger: "onClick" },
        { shapeId: 3, effect: "fade", trigger: "onClick" },
      ],
    },
    {
      title: "第二页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [shapeWithId(1, 0, "第二页正文")],
    },
  ];

  const overlayShape = (shapeId: number) =>
    document.querySelector(
      `.pptx-presentation-canvas [data-pptx-shape-id="${shapeId}"]`,
    ) as HTMLElement | null;

  it("演示态：动画对象初始隐藏，点击逐步出现，播完翻页", async () => {
    invokeMock.mockResolvedValue(ANIM_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/anim.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-present")).toBeTruthy());
    getByTestId("pptx-present").click();
    await waitFor(() => expect(getByTestId("pptx-presentation")).toBeTruthy());

    const s1 = overlayShape(1);
    const s2 = overlayShape(2);
    const s3 = overlayShape(3);
    expect(s1 && s2 && s3).toBeTruthy();
    // 无动画的形状始终可见；动画对象先隐藏（入场前置态类）。
    expect(s1!.classList.contains("pptx-anim-pre")).toBe(false);
    expect(s2!.classList.contains("pptx-anim-pre")).toBe(true);
    expect(s3!.classList.contains("pptx-anim-pre")).toBe(true);
    // 编辑态主画布同一形状不受动画影响（渲染最终状态）。
    const editorShape = document.querySelector(
      '[data-testid="pptx-slide"] [data-pptx-shape-id="2"]',
    ) as HTMLElement | null;
    expect(editorShape?.classList.contains("pptx-anim-pre")).toBe(false);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(s2!.classList.contains("pptx-anim-enter")).toBe(true),
    );
    expect(s2!.classList.contains("pptx-anim-pre")).toBe(false);
    expect(s3!.classList.contains("pptx-anim-pre")).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(s3!.classList.contains("pptx-anim-enter")).toBe(true),
    );

    // 动画播完后第 3 次 →：翻到第 2 页。
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(
        document.querySelector(".pptx-presentation-canvas")?.textContent,
      ).toContain("第二页正文"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await waitFor(() =>
      expect(document.querySelector(".pptx-presentation")).toBeNull(),
    );
  });

  it("演示态：afterPrevious 延时步骤进入页面后自动出现", async () => {
    const slides: PptxSlide[] = [
      {
        title: "自动页",
        blocks: [],
        width: 12192000,
        height: 6858000,
        shapes: [
          shapeWithId(1, 0, "静态对象"),
          shapeWithId(2, 1000000, "自动出现"),
        ],
      },
    ];
    slides[0].animations = [
      { shapeId: 2, effect: "fade", trigger: "afterPrevious", delayMs: 300 },
    ];
    invokeMock.mockResolvedValue(slides);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/auto.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-present")).toBeTruthy());
    getByTestId("pptx-present").click();
    await waitFor(() => expect(getByTestId("pptx-presentation")).toBeTruthy());

    const s2 = overlayShape(2)!;
    expect(s2.classList.contains("pptx-anim-pre")).toBe(true);
    // 无任何按键：延时后自动进入入场动画。
    await waitFor(
      () => expect(s2.classList.contains("pptx-anim-enter")).toBe(true),
      { timeout: 2000 },
    );
    expect(s2.classList.contains("pptx-anim-pre")).toBe(false);
  });

  it("无动画页按 → 立即翻页", async () => {
    const plainSlides: PptxSlide[] = [
      {
        title: "第一页",
        blocks: [],
        width: 12192000,
        height: 6858000,
        shapes: [shapeWithId(1, 0, "第一页正文")],
      },
      {
        title: "第二页",
        blocks: [],
        width: 12192000,
        height: 6858000,
        shapes: [shapeWithId(1, 0, "第二页正文")],
      },
    ];
    invokeMock.mockResolvedValue(plainSlides);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/plain.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-present")).toBeTruthy());
    getByTestId("pptx-present").click();
    await waitFor(() => expect(getByTestId("pptx-presentation")).toBeTruthy());
    expect(
      document.querySelector(".pptx-presentation-canvas")?.textContent,
    ).toContain("第一页正文");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(
        document.querySelector(".pptx-presentation-canvas")?.textContent,
      ).toContain("第二页正文"),
    );
  });
});

describe("PptxViewer 不支持元素诊断占位", () => {
  const DIAG_SLIDES: PptxSlide[] = [
    {
      title: "图表页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [
        {
          kind: "shape",
          shapeId: 1,
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          paragraphs: [{ runs: [{ text: "标题", size: 28 }] }],
        },
      ],
      diagnostics: [
        {
          kind: "chart",
          shapeId: "9",
          detail: "图表 / SmartArt / OLE（销售图表）暂不支持",
        },
        {
          kind: "unsupported-geometry",
          shapeId: "11",
          detail: "不支持的预设几何：weirdCustomPrst",
        },
      ],
    },
    {
      title: "干净页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#FFFFFF",
      shapes: [
        {
          kind: "shape",
          shapeId: 2,
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          paragraphs: [{ runs: [{ text: "干净正文", size: 28 }] }],
        },
      ],
    },
  ];

  it("带诊断的页渲染占位卡且文字含类型名", async () => {
    invokeMock.mockResolvedValue(DIAG_SLIDES);
    const { container } = render(<PptxViewer filePath="/tmp/diag.pptx" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-placeholder-card"]'),
      ).toHaveLength(2);
    });
    const texts = Array.from(
      container.querySelectorAll(".pptx-placeholder-text"),
    ).map((el) => el.textContent);
    expect(texts.some((t) => t?.includes("图表"))).toBe(true);
    expect(texts.some((t) => t?.includes("不支持的形状"))).toBe(true);
    expect(texts.every((t) => t?.includes("暂不支持"))).toBe(true);
  });

  it("诊断徽标计数严格等于当前页诊断数，点击展开列表", async () => {
    invokeMock.mockResolvedValue(DIAG_SLIDES);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/diag.pptx" />,
    );
    await waitFor(() => {
      expect(getByTestId("pptx-diagnostics")).toBeTruthy();
    });
    expect(getByTestId("pptx-diagnostics").textContent).toBe("2 项不支持元素");
    expect(
      container.querySelectorAll('[data-testid="pptx-diagnostics"]'),
    ).toHaveLength(1);
    getByTestId("pptx-diagnostics").click();
    await waitFor(() => {
      expect(getByTestId("pptx-diagnostics-list")).toBeTruthy();
    });
    const items = Array.from(
      container.querySelectorAll(".pptx-diagnostics-list li"),
    );
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("图表");
  });

  it("无诊断页占位卡数=0 且徽标不渲染", async () => {
    invokeMock.mockResolvedValue([DIAG_SLIDES[1]]);
    const { container, queryByTestId } = render(
      <PptxViewer filePath="/tmp/clean.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(1);
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-placeholder-card"]'),
    ).toHaveLength(0);
    expect(queryByTestId("pptx-diagnostics")).toBeNull();
  });

  it("切换页签后无诊断页残留占位卡与徽标", async () => {
    invokeMock.mockResolvedValue(DIAG_SLIDES);
    const { container, getByTestId, queryByTestId } = render(
      <PptxViewer filePath="/tmp/switch.pptx" />,
    );
    await waitFor(() => {
      expect(getByTestId("pptx-diagnostics")).toBeTruthy();
    });
    const activeSlide = () =>
      container.querySelector(
        '[data-testid="pptx-slide"][data-slide-index="1"]',
      );
    getByTestId("pptx-next").click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
    });
    expect(
      activeSlide()?.querySelectorAll('[data-testid="pptx-placeholder-card"]'),
    ).toHaveLength(0);
    expect(queryByTestId("pptx-diagnostics")).toBeNull();
    getByTestId("pptx-prev").click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    });
    expect(
      container.querySelector(
        '[data-testid="pptx-slide"][data-slide-index="0"] [data-testid="pptx-placeholder-card"]',
      ),
    ).not.toBeNull();
  });
});

describe("PptxViewer autofit 文本排版（#2988）", () => {
  const AF_SLIDE: PptxSlide = {
    title: "autofit",
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 1_000_000,
        h: 300_000,
        autofit: "norm",
        paragraphs: [
          { runs: [{ text: "很长的中文文本".repeat(30), size: 24 }] },
        ],
      },
      {
        kind: "shape",
        x: 0,
        y: 400_000,
        w: 1_000_000,
        h: 300_000,
        autofit: "norm",
        fontScale: 62.5,
        paragraphs: [{ runs: [{ text: "显式缩放", size: 24 }] }],
      },
      {
        kind: "shape",
        x: 0,
        y: 800_000,
        w: 1_000_000,
        h: 300_000,
        paragraphs: [
          { runs: [{ text: "很长的中文文本".repeat(30), size: 24 }] },
        ],
      },
    ],
  };

  it("normAutofit 形状标注 data-autofit-scale 且字号收缩", async () => {
    invokeMock.mockResolvedValue([AF_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/af.pptx" />);
    await waitFor(() => {
      expect(container.querySelectorAll(".pptx-shape-text")).toHaveLength(3);
    });
    const [shrunk, explicit, normal] = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape-text"),
    );
    expect(shrunk.getAttribute("data-autofit-scale")).not.toBeNull();
    expect(Number(shrunk.getAttribute("data-autofit-scale"))).toBeLessThan(100);
    expect(explicit.getAttribute("data-autofit-scale")).toBe("62.5");
    expect(normal.getAttribute("data-autofit-scale")).toBeNull();
  });

  it("缩略图与主画布同构：都产出形状文本节点", async () => {
    invokeMock.mockResolvedValue([AF_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/af.pptx" />);
    await waitFor(() => {
      expect(container.querySelectorAll(".pptx-shape-text")).toHaveLength(3);
    });
    expect(
      container.querySelectorAll(".pptx-thumbnail .pptx-thumb-shape-text"),
    ).toHaveLength(3);
  });

  it("演示覆盖层复用同一渲染路径：autofit 标注存在", async () => {
    invokeMock.mockResolvedValue([AF_SLIDE]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/af.pptx" />,
    );
    await waitFor(() => {
      expect(container.querySelectorAll(".pptx-shape-text")).toHaveLength(3);
    });
    getByTestId("pptx-present").click();
    await waitFor(() => {
      expect(getByTestId("pptx-presentation")).not.toBeNull();
    });
    const overlayText = document.querySelectorAll(
      ".pptx-presentation .pptx-shape-text",
    );
    expect(overlayText.length).toBeGreaterThan(0);
    expect(
      Array.from(overlayText).some(
        (el) => el.getAttribute("data-autofit-scale") !== null,
      ),
    ).toBe(true);
  });
});

describe("PptxViewer 标点压缩 DOM 复现 / 斜体 skewX（真机第 3 轮）", () => {
  const PUNCT_SLIDE: PptxSlide = {
    title: "标点与斜体",
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 2_112_000,
        h: 1_261_860,
        padding: [45_720, 91_440, 45_720, 91_440],
        paragraphs: [
          {
            runs: [
              { text: "中信银行", size: 16, color: "#262626" },
              { text: "（大信创）", size: 16, color: "#262626", italic: true },
            ],
          },
        ],
      },
    ],
  };

  it("全角标点不再包半角 span：普通文本渲染，textContent 不变", async () => {
    invokeMock.mockResolvedValue([PUNCT_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/punct.pptx" />);
    await waitFor(() => {
      expect(container.querySelector(".pptx-shape-text")).not.toBeNull();
    });
    const shapeText = container.querySelector(".pptx-shape-text") as HTMLElement;
    const para = shapeText.querySelector(".pptx-paragraph") as HTMLElement;
    expect(para.textContent).toBe("中信银行（大信创）");
    // WPS 不压缩全角标点：DOM 里不得有 .pptx-punct 半角 span。
    expect(para.querySelectorAll(".pptx-punct")).toHaveLength(0);
    // 段落只有两个 run span（普通 + 斜体），不再有标点子 span。
    expect(para.querySelectorAll(":scope > span")).toHaveLength(2);
    // 预折行行的 white-space: pre（禁止浏览器二次折行）。
    expect((para as HTMLElement).style.whiteSpace).toBe("pre");
  });

  it("斜体 run 用 skewX(-12deg) 而非 fontStyle:italic（WKWebView 不合成）", async () => {
    invokeMock.mockResolvedValue([PUNCT_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/punct.pptx" />);
    await waitFor(() => {
      expect(container.querySelector(".pptx-shape-text")).not.toBeNull();
    });
    const para = container.querySelector(".pptx-paragraph") as HTMLElement;
    const runs = Array.from(para.querySelectorAll(":scope > span"));
    expect(runs).toHaveLength(2);
    const [normal, italic] = runs as HTMLElement[];
    expect(normal.style.fontStyle).toBe("");
    expect(normal.style.transform).toBe("");
    expect(italic.style.fontStyle).toBe("normal");
    expect(italic.style.display).toBe("inline-block");
    expect(italic.style.transform).toBe("skewX(-12deg)");
  });

  it("表格单元格（Paragraphs 路径）不产出 .pptx-punct，保留 pre-wrap 自然折行", async () => {
    const tableSlide: PptxSlide = {
      title: "表格标点",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "table",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          table: {
            colWidths: [4_000_000],
            rows: [
              {
                height: 500_000,
                cells: [
                  {
                    paragraphs: [
                      { runs: [{ text: "甲（乙）丙", size: 14 }] },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    };
    invokeMock.mockResolvedValue([tableSlide]);
    const { container } = render(<PptxViewer filePath="/tmp/tbl.pptx" />);
    await waitFor(() => {
      expect(container.querySelector(".pptx-table")).not.toBeNull();
    });
    expect(
      container.querySelectorAll(".pptx-table .pptx-punct"),
    ).toHaveLength(0);
    const para = container.querySelector(
      ".pptx-table .pptx-paragraph",
    ) as HTMLElement;
    expect(para.textContent).toBe("甲（乙）丙");
    // 表格单元格走 Paragraphs 回退路径：保持 pre-wrap（自然折行），不套 pre。
    expect(para.style.whiteSpace).toBe("");
  });
});

describe("PptxViewer 图表 / SmartArt / OLE 渲染（pptx-element-coverage）", () => {
  const RICH_SLIDE: PptxSlide = {
    title: "富元素页",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "chart",
        shapeId: 11,
        x: 0,
        y: 0,
        w: 6000000,
        h: 3000000,
        chart: {
          kind: "bar",
          title: "季度销售",
          categories: ["一季度", "二季度"],
          series: [
            { name: "华东", values: [120, 150], color: "#4472C4" },
            { name: "华北", values: [90, 110] },
          ],
          barDir: "col",
        },
      },
      {
        kind: "diagram",
        shapeId: 12,
        x: 0,
        y: 3200000,
        w: 6000000,
        h: 2000000,
        diagram: {
          nodes: [{ text: "需求" }, { text: "设计\n评审" }, { text: "交付" }],
        },
      },
      {
        kind: "ole",
        shapeId: 13,
        x: 6200000,
        y: 0,
        w: 3000000,
        h: 1500000,
        ole: {
          name: "预算表.xlsx",
          progId: "Excel.Sheet.12",
          embedEntry: "ppt/embeddings/Workbook1.xlsx",
        },
      },
    ],
  };

  it("图表渲染标题 / 分类 / 系列名与 SVG", async () => {
    invokeMock.mockResolvedValue([RICH_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/rich.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-chart"]'),
      ).not.toBeNull(),
    );
    const chart = container.querySelector('[data-testid="pptx-chart"]')!;
    expect(chart.textContent).toContain("季度销售");
    expect(chart.textContent).toContain("华东");
    expect(chart.textContent).toContain("华北");
    expect(chart.textContent).toContain("一季度");
    expect(chart.textContent).toContain("二季度");
    expect(chart.querySelector("svg")).not.toBeNull();
    expect(chart.querySelectorAll("rect").length).toBeGreaterThan(0);
  });

  it("项目符号悬挂缩进：每段一个圆点、显式宽度、无负 textIndent、续行对齐 marL", async () => {
    const marL = 171_450;
    const bulletPara = {
      bullet: "●",
      marginLeft: marL,
      indent: -marL,
      runs: [{ text: "协同办公场景说明文字需要折行显示", size: 14 }],
    };
    const slide: PptxSlide = {
      title: "悬挂",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 914_400,
          y: 914_400,
          w: 1_500_000,
          h: 800_000,
          padding: [34_290, 68_580, 34_290, 68_580],
          paragraphs: [bulletPara, { ...bulletPara }],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/bullet.pptx" />);
    await waitFor(() =>
      expect(container.querySelectorAll(".pptx-bullet").length).toBeGreaterThan(
        0,
      ),
    );
    const text = container.querySelector(".pptx-shape-text") as HTMLElement;
    const paragraphs = Array.from(text.querySelectorAll(".pptx-paragraph"));
    const bullets = Array.from(text.querySelectorAll(".pptx-bullet"));
    // 每段恰好一个圆点（不是每个可视行一个）。
    expect(bullets).toHaveLength(2);
    expect(paragraphs.length).toBeGreaterThan(2);
    // 圆点有显式非零宽度（悬挂单元格），且段落不用负 text-indent。
    const bulletStyle = bullets[0] as HTMLElement;
    expect(bulletStyle.style.display).toBe("inline-block");
    expect(bulletStyle.style.width).not.toBe("");
    expect(parseFloat(bulletStyle.style.width)).toBeGreaterThan(0);
    expect(bulletStyle.style.marginRight).toBe("0px");
    for (const p of paragraphs) {
      const el = p as HTMLElement;
      expect(el.style.textIndent).toBe("");
    }
    // 首行 marginLeft = hangingStart = 0（marL + indent），圆点占满到 marL。
    const firstLine = paragraphs[0] as HTMLElement;
    expect(parseFloat(firstLine.style.marginLeft)).toBe(0);
    // 续行无圆点，且左缩进 = marL（与首行文字对齐）。
    const continuation = paragraphs[1] as HTMLElement;
    expect(continuation.querySelector(".pptx-bullet")).toBeNull();
    expect(continuation.style.marginLeft).toBe(
      `${((marL / 12192000) * 100).toFixed(3)}cqw`,
    );
  });

  it("饼图：pointColors 逐点着色 + showLegend:false 不渲染图例 + framed:false 去卡片框", async () => {
    const slide: PptxSlide = {
      title: "圆环",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "chart",
          shapeId: 31,
          x: 0,
          y: 0,
          w: 6000000,
          h: 3000000,
          chart: {
            kind: "pie",
            categories: ["2013", "2014"],
            showLegend: false,
            framed: false,
            series: [
              {
                name: "Region 1",
                color: "#C4C4C4",
                values: [80, 20],
                pointColors: [null, "#4472C4"],
              },
            ],
          },
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/pie.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-chart"]'),
      ).not.toBeNull(),
    );
    const chart = container.querySelector(
      '[data-testid="pptx-chart"]',
    ) as HTMLElement;
    const paths = chart.querySelectorAll("svg path");
    expect(paths).toHaveLength(2);
    const fills = Array.from(paths).map((p) => p.getAttribute("fill"));
    expect(fills).toContain("#C4C4C4");
    expect(fills).toContain("#4472C4");
    expect(chart.querySelector(".pptx-chart-legend")).toBeNull();
    // framed:false：无内边距 / 无边框 / 透明底 / 无圆角。
    expect(chart.style.padding).toBe("0px");
    expect(chart.style.borderStyle).toBe("none");
    expect(chart.style.background).toBe("transparent");
    expect(chart.style.borderRadius).toBe("0px");
    // 饼图占满方形画框（否则被后画的白色圆形自定义几何整块盖住）。
    expect(chart.querySelector("svg")?.getAttribute("viewBox")).toBe(
      "0 0 100 100",
    );
  });

  it("旧图表模型（无新字段）：仍渲染图例与卡片框", async () => {
    const slide: PptxSlide = {
      title: "旧图",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "chart",
          shapeId: 32,
          x: 0,
          y: 0,
          w: 6000000,
          h: 3000000,
          chart: {
            kind: "pie",
            categories: ["甲", "乙"],
            series: [{ name: "系列A", values: [60, 40], color: "#4472C4" }],
          },
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/pie-old.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-chart"]'),
      ).not.toBeNull(),
    );
    const chart = container.querySelector(
      '[data-testid="pptx-chart"]',
    ) as HTMLElement;
    expect(chart.querySelector(".pptx-chart-legend")).not.toBeNull();
    expect(chart.textContent).toContain("系列A");
    expect(chart.style.border).toBe("");
    expect(chart.style.background).toBe("");
  });

  it("幻灯片半透明底色：白底 + 渐变层叠，不透出深色 chrome", async () => {
    const slide: PptxSlide = {
      title: "灰底",
      blocks: [],
      width: 12192000,
      height: 6858000,
      background: "#F2F2F2B3",
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 1000000,
          h: 1000000,
          paragraphs: [{ runs: [{ text: "x", size: 12 }] }],
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/bg-alpha.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-slide-canvas")).toBeTruthy(),
    );
    const canvas = container.querySelector(".pptx-slide-canvas") as HTMLElement;
    expect(canvas.style.backgroundColor).toBe("var(--pptx-fixed-paper)");
    expect(canvas.style.background).toBe("");
    expect(canvas.style.backgroundImage).toContain("linear-gradient");
    // jsdom 把 #F2F2F2B3 归一化为 rgba(242, 242, 242, 0.7)。
    expect(canvas.style.backgroundImage).toContain("rgba(242, 242, 242, 0.7)");
  });

  it("SmartArt 节点按顺序全部可见（含换行）", async () => {
    invokeMock.mockResolvedValue([RICH_SLIDE]);
    const { container } = render(<PptxViewer filePath="/tmp/rich.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-diagram"]'),
      ).not.toBeNull(),
    );
    const nodes = Array.from(
      container.querySelectorAll(".pptx-diagram-node"),
    ).map((el) => el.textContent);
    expect(nodes).toEqual(["需求", "设计\n评审", "交付"]);
  });

  it("OLE 点击：resolve_pptx_embedding → open_file_external", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([RICH_SLIDE]);
      if (cmd === "resolve_pptx_embedding")
        return Promise.resolve("/tmp/Workbook1.xlsx");
      if (cmd === "open_file_external") return Promise.resolve(null);
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container } = render(<PptxViewer filePath="/tmp/rich.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-ole"]'),
      ).not.toBeNull(),
    );
    const ole = container.querySelector(
      '[data-testid="pptx-ole"]',
    ) as HTMLElement;
    expect(ole.textContent).toContain("预算表.xlsx");
    expect(ole.textContent).toContain("点击用外部应用打开");
    ole.click();
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("resolve_pptx_embedding", {
        path: "/tmp/rich.pptx",
        entry: "ppt/embeddings/Workbook1.xlsx",
      }),
    );
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("open_file_external", {
        path: "/tmp/Workbook1.xlsx",
      }),
    );
  });

  it("OLE 缺内嵌条目：提示且不调用 IPC，且不渲染重复占位卡", async () => {
    const slide: PptxSlide = {
      ...RICH_SLIDE,
      shapes: [
        {
          kind: "ole",
          shapeId: 21,
          x: 0,
          y: 0,
          w: 3000000,
          h: 1500000,
          ole: { name: "缺失对象", progId: "Package", embedEntry: null },
        },
      ],
      diagnostics: [{ kind: "ole", shapeId: "21", detail: "缺少内嵌对象" }],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/ole-miss.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-ole"]'),
      ).not.toBeNull(),
    );
    const ole = container.querySelector(
      '[data-testid="pptx-ole"]',
    ) as HTMLElement;
    expect(ole.textContent).toContain("缺少内嵌对象");
    ole.click();
    await waitFor(() =>
      expect(
        container.querySelector(".pptx-media-notice")?.textContent,
      ).toContain("无法打开"),
    );
    expect(invokeMock).not.toHaveBeenCalledWith(
      "resolve_pptx_embedding",
      expect.anything(),
    );
    expect(
      container.querySelectorAll('[data-testid="pptx-placeholder-card"]'),
    ).toHaveLength(0);
    expect(
      container.querySelector('[data-testid="pptx-diagnostics"]')?.textContent,
    ).toContain("1 项不支持元素");
  });
});

describe("PptxViewer 非演示模式键盘翻页", () => {
  beforeEach(() => {
    // 键盘翻页监听读全局 store 的活动页签：其他测试文件可能留下指向别处的
    // 活动页签，会命中「活动页签不是本文档」守卫。这里清空，保证用例独立。
    useStore.setState({ tabs: {}, activeTabId: null });
  });

  const KB_SLIDES: PptxSlide[] = [
    {
      title: "第一页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          paragraphs: [{ runs: [{ text: "第一页正文", size: 28 }] }],
        },
      ],
    },
    {
      title: "第二页",
      blocks: [],
      width: 12192000,
      height: 6858000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 6000000,
          h: 800000,
          paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }],
        },
      ],
    },
  ];

  it("ArrowRight / PageDown / ArrowLeft / PageUp / Home / End 翻页并夹紧", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/kb.pptx" />);
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
  });

  it("事件来自输入控件时忽略", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/kb2.pptx" />);
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
    await Promise.resolve();
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    input.remove();
  });

  it("Ctrl / Meta / Alt 修饰键忽略", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/kb3.pptx" />);
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    const modifiers = [{ metaKey: true }, { ctrlKey: true }, { altKey: true }];
    for (const mod of modifiers) {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", ...mod }),
      );
      await Promise.resolve();
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    }
  });

  it("事件来自 contenteditable / CM6 时忽略", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/kb4.pptx" />);
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    const targets: HTMLElement[] = [];
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);
    targets.push(editable);
    const plain = document.createElement("div");
    plain.setAttribute("contenteditable", "plaintext-only");
    document.body.appendChild(plain);
    targets.push(plain);
    const cm = document.createElement("div");
    cm.className = "cm-editor";
    document.body.appendChild(cm);
    targets.push(cm);
    for (const target of targets) {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
      await Promise.resolve();
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    }
    for (const target of targets) target.remove();
  });

  it("活动页签不是本文档时忽略", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/kb5.pptx" />);
    await waitFor(() =>
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页"),
    );
    const prev = {
      tabs: useStore.getState().tabs,
      activeTabId: useStore.getState().activeTabId,
    };
    useStore.setState({
      tabs: { t1: { id: "t1", path: "/tmp/other.md" } as never },
      activeTabId: "t1",
    });
    try {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
      await Promise.resolve();
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 1 / 2 页");
    } finally {
      useStore.setState({ tabs: prev.tabs, activeTabId: prev.activeTabId });
    }
  });

  it("已处理按键调用 preventDefault，忽略时不调用", async () => {
    invokeMock.mockResolvedValue(KB_SLIDES);
    render(<PptxViewer filePath="/tmp/kb6.pptx" />);
    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="pptx-slide-index"]')?.textContent,
      ).toBe("第 1 / 2 页"),
    );
    const handled = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      cancelable: true,
    });
    window.dispatchEvent(handled);
    expect(handled.defaultPrevented).toBe(true);
    const input = document.createElement("input");
    document.body.appendChild(input);
    const ignored = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(ignored);
    expect(ignored.defaultPrevented).toBe(false);
    input.remove();
    const modified = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(false);
  });
});

describe("PptxViewer 诊断列表富化与定位（pptx-element-coverage）", () => {
  const DIAG_SLIDE: PptxSlide = {
    title: "诊断富化",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 7,
        x: 1000000,
        y: 1000000,
        w: 6000000,
        h: 800000,
        paragraphs: [{ runs: [{ text: "正文", size: 28 }] }],
      },
    ],
    diagnostics: [
      {
        kind: "unsupported-geometry",
        shapeId: "7",
        shapeName: "箭头 1",
        tag: "a:prstGeom",
        detail: "不支持的预设几何",
      },
    ],
  };

  it("列表显示 tag / shapeName / 页码，点击定位加高亮类", async () => {
    invokeMock.mockResolvedValue([DIAG_SLIDE]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/diag-rich.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-diagnostics")).toBeTruthy());
    getByTestId("pptx-diagnostics").click();
    await waitFor(() =>
      expect(getByTestId("pptx-diagnostics-list")).toBeTruthy(),
    );
    const item = container.querySelector(".pptx-diagnostics-list li")!;
    expect(item.textContent).toContain("第 1 页");
    expect(item.textContent).toContain("形状 #7");
    expect(item.textContent).toContain("「箭头 1」");
    expect(item.textContent).toContain("<a:prstGeom>");
    const locate = container.querySelector(
      ".pptx-diagnostic-locate",
    ) as HTMLButtonElement;
    locate.click();
    const mainShape = document.querySelector(
      '[data-testid="pptx-slide"][data-slide-index="0"] [data-pptx-shape-id="7"]',
    );
    await waitFor(() =>
      expect(mainShape?.classList.contains("pptx-shape-locate")).toBe(true),
    );
  });
});

describe("PptxViewer 结构化页未覆盖标题 / 文本块（#3012）", () => {
  const shape = (text: string): PptxShape => ({
    kind: "shape",
    x: 0,
    y: 0,
    w: 6000000,
    h: 800000,
    paragraphs: [{ runs: [{ text, size: 28 }] }],
  });

  it("标题与文本块未被形状覆盖：标题在画布上、文本块在画布下，DOM 顺序正确", async () => {
    invokeMock.mockResolvedValue([
      {
        title: "页标题",
        blocks: ["正文甲", "正文乙"],
        width: 12192000,
        height: 6858000,
        shapes: [shape("形状自带文本")],
      },
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/uncovered.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-title"]'),
      ).not.toBeNull(),
    );
    const slide = container.querySelector(
      '[data-testid="pptx-slide"]',
    ) as HTMLElement;
    const title = slide.querySelector('[data-testid="pptx-title"]')!;
    const canvas = slide.querySelector('[data-testid="pptx-slide-canvas"]')!;
    const blocks = Array.from(
      slide.querySelectorAll('[data-testid="pptx-block"]'),
    );
    expect(title.textContent).toBe("页标题");
    expect(blocks.map((b) => b.textContent)).toEqual(["正文甲", "正文乙"]);
    // 顺序：标题 → 画布 → 文本块。
    expect(
      title.compareDocumentPosition(canvas) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    for (const b of blocks) {
      expect(
        canvas.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("标题与形状段落文本完全一致：不渲染标题条（去重，不重复显示）", async () => {
    invokeMock.mockResolvedValue([
      {
        title: "同名标题",
        blocks: [],
        width: 12192000,
        height: 6858000,
        shapes: [shape("同名标题")],
      },
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/dup-title.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-slide-canvas"]'),
      ).not.toBeNull(),
    );
    expect(container.querySelector('[data-testid="pptx-title"]')).toBeNull();
  });

  it("文本块与形状段落文本一致：不重复渲染该块", async () => {
    invokeMock.mockResolvedValue([
      {
        title: "页标题",
        blocks: ["形状内文本", "独立块"],
        width: 12192000,
        height: 6858000,
        shapes: [shape("形状内文本")],
      },
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/dup-block.pptx" />);
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-block"]'),
      ).not.toBeNull(),
    );
    const blocks = Array.from(
      container.querySelectorAll('[data-testid="pptx-block"]'),
    ).map((b) => b.textContent);
    expect(blocks).toEqual(["独立块"]);
  });

  it("表格单元格文本视为已覆盖：不重复倾倒为画布下方文本块", async () => {
    const tableShape: PptxShape = {
      kind: "table",
      x: 0,
      y: 0,
      w: 12192000,
      h: 1000000,
      table: {
        colWidths: [2000000, 2000000],
        rows: [
          {
            height: 500000,
            cells: [
              { paragraphs: [{ runs: [{ text: "表头A", size: 18 }] }] },
              { paragraphs: [{ runs: [{ text: "表头B", size: 18 }] }] },
            ],
          },
        ],
      },
    };
    invokeMock.mockResolvedValue([
      {
        title: "表格页",
        blocks: ["表头A", "表头B", "正文块X", "额外块"],
        width: 12192000,
        height: 6858000,
        shapes: [tableShape, shape("正文块X")],
      },
    ]);
    const { container } = render(
      <PptxViewer filePath="/tmp/table-text.pptx" />,
    );
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-table"]'),
      ).not.toBeNull(),
    );
    const blocks = Array.from(
      container.querySelectorAll('[data-testid="pptx-block"]'),
    ).map((b) => b.textContent);
    expect(blocks).toEqual(["额外块"]);
  });
});

describe("PptxViewer 高保真预览（LibreOffice 可选包）", () => {
  const HIFI_SLIDE: PptxSlide = {
    title: "封面",
    blocks: [],
    width: 12192000,
    height: 6858000,
    shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000 }],
  };

  beforeEach(() => {
    invokeMock.mockReset();
    __clearPptxSlideCacheForTests();
  });

  it("detect 返回路径：按钮出现；点击转换成功派发 open-document-path", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([HIFI_SLIDE]);
      if (cmd === "detect_libreoffice")
        return Promise.resolve("/usr/bin/soffice");
      if (cmd === "convert_pptx_hifi") return Promise.resolve("/tmp/x.pdf");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const received: string[] = [];
    const onOpen = (e: Event) =>
      received.push((e as CustomEvent<string>).detail);
    window.addEventListener("open-document-path", onOpen);
    try {
      const { getByTestId } = render(<PptxViewer filePath="/tmp/hifi.pptx" />);
      await waitFor(() => expect(getByTestId("pptx-hifi")).toBeTruthy());
      getByTestId("pptx-hifi").click();
      await waitFor(() => expect(received).toContain("/tmp/x.pdf"));
      expect(invokeMock).toHaveBeenCalledWith("convert_pptx_hifi", {
        path: "/tmp/hifi.pptx",
      });
      await waitFor(() =>
        expect(getByTestId("pptx-hifi").textContent).toBe("高保真预览"),
      );
    } finally {
      window.removeEventListener("open-document-path", onOpen);
    }
  });

  it("转换中：按钮禁用并显示「转换中…」", async () => {
    let release: (v: string) => void = () => {};
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([HIFI_SLIDE]);
      if (cmd === "detect_libreoffice")
        return Promise.resolve("/usr/bin/soffice");
      if (cmd === "convert_pptx_hifi") return pending;
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { getByTestId } = render(<PptxViewer filePath="/tmp/hifi.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-hifi")).toBeTruthy());
    getByTestId("pptx-hifi").click();
    await waitFor(() => {
      const btn = getByTestId("pptx-hifi") as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(btn.textContent).toBe("转换中…");
    });
    release("/tmp/x.pdf");
  });

  it("detect 返回 null：按钮不出现", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([HIFI_SLIDE]);
      if (cmd === "detect_libreoffice") return Promise.resolve(null);
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container, queryByTestId } = render(
      <PptxViewer filePath="/tmp/hifi.pptx" />,
    );
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-slide-canvas"]'),
      ).not.toBeNull(),
    );
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.some((args) => args[0] === "detect_libreoffice"),
      ).toBe(true),
    );
    expect(queryByTestId("pptx-hifi")).toBeNull();
  });

  it("纯文本 deck（无形状）+ detect 返回路径：按钮仍出现", async () => {
    const TEXT_ONLY_SLIDE: PptxSlide = {
      title: "纯文本页",
      blocks: ["只有标题与正文，没有形状"],
      width: 12192000,
      height: 6858000,
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document")
        return Promise.resolve([TEXT_ONLY_SLIDE]);
      if (cmd === "detect_libreoffice")
        return Promise.resolve("/usr/bin/soffice");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { getByTestId, queryByTestId } = render(
      <PptxViewer filePath="/tmp/text-only.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-hifi")).toBeTruthy());
    expect(getByTestId("pptx-hifi").textContent).toBe("高保真预览");
    expect(queryByTestId("pptx-present")).toBeNull();
    expect(queryByTestId("pptx-thumbnail-toggle")).toBeNull();
  });

  it("纯文本 deck（无形状）+ detect 返回 null：按钮不出现", async () => {
    const TEXT_ONLY_SLIDE: PptxSlide = {
      title: "纯文本页",
      blocks: ["只有标题与正文，没有形状"],
      width: 12192000,
      height: 6858000,
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document")
        return Promise.resolve([TEXT_ONLY_SLIDE]);
      if (cmd === "detect_libreoffice") return Promise.resolve(null);
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container, queryByTestId } = render(
      <PptxViewer filePath="/tmp/text-only-off.pptx" />,
    );
    await waitFor(() =>
      expect(
        container.querySelector('[data-testid="pptx-slide"]'),
      ).not.toBeNull(),
    );
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.some((args) => args[0] === "detect_libreoffice"),
      ).toBe(true),
    );
    expect(queryByTestId("pptx-hifi")).toBeNull();
  });

  it("转换失败：提示可读错误并清除加载态", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([HIFI_SLIDE]);
      if (cmd === "detect_libreoffice")
        return Promise.resolve("/usr/bin/soffice");
      if (cmd === "convert_pptx_hifi") return Promise.reject("转换超时");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { getByTestId, container } = render(
      <PptxViewer filePath="/tmp/hifi.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-hifi")).toBeTruthy());
    getByTestId("pptx-hifi").click();
    await waitFor(() =>
      expect(container.querySelector(".pptx-media-notice")?.textContent).toBe(
        "转换超时",
      ),
    );
    expect((getByTestId("pptx-hifi") as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(getByTestId("pptx-hifi").textContent).toBe("高保真预览");
  });
});

describe("PptxViewer 用系统应用打开", () => {
  const EXT_SLIDE: PptxSlide = {
    title: "封面",
    blocks: [],
    width: 12192000,
    height: 6858000,
    shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000 }],
  };

  beforeEach(() => {
    invokeMock.mockReset();
    __clearPptxSlideCacheForTests();
  });

  it("含页 deck：按钮常驻且文案正确", async () => {
    invokeMock.mockResolvedValue([EXT_SLIDE]);
    const { getByTestId } = render(<PptxViewer filePath="/tmp/ext.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-open-external")).toBeTruthy());
    expect(getByTestId("pptx-open-external").textContent).toBe(
      "用系统应用打开",
    );
  });

  it("点击：以当前源文件路径调用 open_file_external", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([EXT_SLIDE]);
      if (cmd === "open_file_external") return Promise.resolve(null);
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { getByTestId } = render(<PptxViewer filePath="/tmp/ext.pptx" />);
    await waitFor(() => expect(getByTestId("pptx-open-external")).toBeTruthy());
    getByTestId("pptx-open-external").click();
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("open_file_external", {
        path: "/tmp/ext.pptx",
      }),
    );
  });

  it("打开失败：mediaNotice 横幅出现错误文案", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([EXT_SLIDE]);
      if (cmd === "open_file_external") return Promise.reject("open 退出码 1");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/ext.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-open-external")).toBeTruthy());
    getByTestId("pptx-open-external").click();
    await waitFor(() =>
      expect(container.querySelector(".pptx-media-notice")?.textContent).toBe(
        "open 退出码 1",
      ),
    );
  });

  it("打开失败（Error 对象）：mediaNotice 横幅同为错误文案", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([EXT_SLIDE]);
      if (cmd === "open_file_external")
        return Promise.reject(new Error("open 退出码 1"));
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/ext.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-open-external")).toBeTruthy());
    getByTestId("pptx-open-external").click();
    await waitFor(() =>
      expect(container.querySelector(".pptx-media-notice")?.textContent).toBe(
        "open 退出码 1",
      ),
    );
  });

  it("detect 未置位（无 LibreOffice）：按钮仍常驻可见", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve([EXT_SLIDE]);
      if (cmd === "detect_libreoffice") return Promise.resolve(null);
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const { getByTestId, queryByTestId } = render(
      <PptxViewer filePath="/tmp/ext-nolibre.pptx" />,
    );
    await waitFor(() => expect(getByTestId("pptx-open-external")).toBeTruthy());
    expect(queryByTestId("pptx-hifi")).toBeNull();
  });
});

describe("PptxViewer 连接符 / 表格段距 / 硬换行（round-4 真机修复）", () => {
  const lineShape = (
    geom: string,
    extra: Partial<PptxShape> = {},
  ): PptxShape => ({
    kind: "line",
    x: 0,
    y: 0,
    w: 1_000_000,
    h: 500_000,
    geom,
    stroke: "#7030A0",
    strokeWidth: 38_100,
    ...extra,
  });

  const lineSlide = (shapes: PptxShape[]): PptxSlide => ({
    title: "连线",
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    shapes,
  });

  it("straightConnector1 走对角直线，不弯成肘形", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([lineShape("straightConnector1")]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/line.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line path")).not.toBeNull(),
    );
    const d = container.querySelector(".pptx-shape-line path")!.getAttribute("d")!;
    // 只有 M + 一个 L（对角直线），不是 L 形折线。
    expect(d.match(/ L /g)?.length).toBe(1);
    expect(d).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
  });

  it("bentConnector4 按 adj1/adj2 走位（非硬编码 0.35/0.7）", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("bentConnector4", {
          adjust: { adj1: 20000, adj2: 30000 },
        }),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/bent4.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line path")).not.toBeNull(),
    );
    const d = container.querySelector(".pptx-shape-line path")!.getAttribute("d")!;
    // adj1=0.2 → x1 = w*0.2 = 200000；adj2=0.3 → y1 = h*0.3 = 150000。
    // 路径坐标含描边半宽 pad=19050 偏移（strokeWidth 38100/2）。
    const pad = 38_100 / 2;
    expect(d).toContain(`${200000 + pad}`)
    expect(d).toContain(`${150000 + pad}`);
    // 5 段：M + 4 L。
    expect(d.match(/ L /g)?.length).toBe(4);
  });

  it("bentConnector3 adj1 超 100000 按原始值走位（不夹紧到 1）", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("bentConnector3", {
          w: 12_700,
          h: 1_900_000,
          strokeWidth: 6350,
          adjust: { adj1: 1_800_000 },
        }),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/bent3raw.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line path")).not.toBeNull(),
    );
    const d = container.querySelector(".pptx-shape-line path")!.getAttribute("d")!;
    // adj1=18 → x1 = 12700 * 18 = 228600 EMU（18pt），含水平顶/底段。
    const pad = 6350 / 2;
    expect(d).toContain(`${228600 + pad}`);
    expect(d.match(/ L /g)?.length).toBe(3);
  });

  it("bentConnector4 负 adj1 产生负 x 折点（不夹紧到 0）", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("bentConnector4", {
          w: 476_849,
          h: 886_781,
          adjust: { adj1: -47_940, adj2: 59_680 },
        }),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/bent4neg.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line path")).not.toBeNull(),
    );
    const d = container.querySelector(".pptx-shape-line path")!.getAttribute("d")!;
    // adj1=-0.4794 → x1 = 476849 * -0.4794 ≈ -228601，加 pad 后仍为负。
    const pad = 38_100 / 2;
    expect(d).toContain(`${-228_601 + pad}`);
  });

  it("bentConnector4 adj2 超 100000 按原始值走位（y 折点 ≈ 4.544h）", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("bentConnector4", {
          w: 886_781,
          h: 476_849,
          adjust: { adj1: 17_720, adj2: 454_423 },
        }),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/bent4big.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line path")).not.toBeNull(),
    );
    const d = container.querySelector(".pptx-shape-line path")!.getAttribute("d")!;
    // adj2=4.54423 → y1 = 476849 * 4.54423 ≈ 2166911.53，加 pad 后 ≈ 2185961.53。
    const pad = 38_100 / 2;
    expect(d).toContain(`${2_166_911.53 + pad}`);
  });

  it("箭头 marker 用用户单位：细线 7.5pt 下限，粗线 3.2× 线宽", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("straightConnector1", {
          strokeWidth: 9525,
          headEnd: "triangle",
        }),
        lineShape("straightConnector1", {
          strokeWidth: 38_100,
          tailEnd: "triangle",
        }),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/marker.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-line marker")).not.toBeNull(),
    );
    const markers = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape-line marker"),
    );
    expect(markers).toHaveLength(2);
    for (const m of markers) {
      expect(m.getAttribute("markerUnits")).toBe("userSpaceOnUse");
      expect(m.getAttribute("viewBox")).toBe("0 0 10 10");
      expect(m.getAttribute("refX")).toBe("9");
      expect(m.getAttribute("orient")).toBe("auto-start-reverse");
    }
    // 0.75pt 线：max(9525*3.2, 95250) = 95250（7.5pt）。
    expect(markers[0].getAttribute("markerWidth")).toBe("95250");
    expect(markers[0].getAttribute("markerHeight")).toBe("95250");
    // 3pt 线：38100*3.2 = 121920（9.6pt）。
    expect(markers[1].getAttribute("markerWidth")).toBe("121920");
    expect(markers[1].getAttribute("markerHeight")).toBe("121920");
  });

  it("虚线形状：CSS 边框走 dashed，预设几何 path 带 strokeDasharray", async () => {
    const slide: PptxSlide = {
      title: "虚线",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 2_000_000,
          h: 500_000,
          geom: "rect",
          stroke: "#498DDF",
          strokeWidth: 9525,
          dash: "sysDash",
        },
        {
          kind: "shape",
          x: 0,
          y: 1_000_000,
          w: 2_000_000,
          h: 1_000_000,
          geom: "triangle",
          stroke: "#498DDF",
          strokeWidth: 9525,
          dash: "sysDash",
        },
        {
          kind: "shape",
          x: 0,
          y: 2_500_000,
          w: 2_000_000,
          h: 500_000,
          geom: "rect",
          stroke: "#498DDF",
          strokeWidth: 9525,
        },
      ],
    };
    invokeMock.mockResolvedValue([slide]);
    const { container } = render(<PptxViewer filePath="/tmp/dash.pptx" />);
    await waitFor(() =>
      expect(container.querySelectorAll(".pptx-shape")).toHaveLength(3),
    );
    const boxes = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape"),
    );
    expect(boxes[0].style.borderStyle).toBe("dashed");
    expect(boxes[2].style.borderStyle).toBe("solid");
    const geomPath = container.querySelector(
      ".pptx-shape .pptx-shape-geom path",
    ) as SVGPathElement | null;
    expect(geomPath).not.toBeNull();
    // sysDash = [3,1] × 9525 → "28575.0 9525.0"。
    expect(geomPath?.getAttribute("stroke-dasharray")).toBe("28575.0 9525.0");
  });

  it("虚线连接符：path 带 strokeDasharray，实线不受影响", async () => {
    invokeMock.mockResolvedValue([
      lineSlide([
        lineShape("straightConnector1", { dash: "sysDash" }),
        lineShape("straightConnector1"),
      ]),
    ]);
    const { container } = render(<PptxViewer filePath="/tmp/dashline.pptx" />);
    await waitFor(() =>
      expect(container.querySelectorAll(".pptx-shape-line path")).toHaveLength(2),
    );
    const paths = Array.from(
      container.querySelectorAll<SVGPathElement>(".pptx-shape-line path"),
    );
    // 38100 × [3,1]。
    expect(paths[0].getAttribute("stroke-dasharray")).toBe(
      "114300.0 38100.0",
    );
    expect(paths[1].getAttribute("stroke-dasharray")).toBeNull();
  });

  it("表格单元格首段 spaceBefore / 末段 spaceAfter 被裁剪", async () => {
    const tableSlide: PptxSlide = {
      title: "表格段距",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "table",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          table: {
            colWidths: [4_000_000],
            rows: [
              {
                height: 500_000,
                cells: [
                  {
                    paragraphs: [
                      {
                        runs: [{ text: "首段", size: 14 }],
                        spaceBefore: 6,
                        spaceAfter: 2,
                      },
                      {
                        runs: [{ text: "末段", size: 14 }],
                        spaceBefore: 2,
                        spaceAfter: 6,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    };
    invokeMock.mockResolvedValue([tableSlide]);
    const { container } = render(<PptxViewer filePath="/tmp/tbltrim.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-table .pptx-paragraph")).not.toBeNull(),
    );
    const paras = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-table .pptx-paragraph"),
    );
    expect(paras).toHaveLength(2);
    // 首段上边距被清、末段下边距被清；中间段距保留。
    expect(paras[0].style.marginTop).toBe("0px");
    expect(paras[0].style.marginBottom).not.toBe("0px");
    expect(paras[1].style.marginTop).not.toBe("0px");
    expect(paras[1].style.marginBottom).toBe("0px");
  });

  it("run 内 \\n 硬换行：一段拆成两个可视行", async () => {
    const brSlide: PptxSlide = {
      title: "硬换行",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [
            {
              runs: [
                { text: "2）人员密级\n3）人员密级可访问的文件密级范围", size: 14 },
              ],
            },
          ],
        },
      ],
    };
    invokeMock.mockResolvedValue([brSlide]);
    const { container } = render(<PptxViewer filePath="/tmp/br.pptx" />);
    await waitFor(() =>
      expect(container.querySelector(".pptx-shape-text")).not.toBeNull(),
    );
    const paras = Array.from(
      container.querySelectorAll<HTMLElement>(".pptx-shape-text .pptx-paragraph"),
    );
    expect(paras).toHaveLength(2);
    expect(paras[0].textContent).toBe("2）人员密级");
    expect(paras[1].textContent).toBe("3）人员密级可访问的文件密级范围");
  });
});

describe("PptxViewer 正文页点击选中 / 缩略图联动", () => {
  const CLICK_SLIDES: PptxSlide[] = [
    {
      title: "第一页",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [{ runs: [{ text: "第一页正文", size: 14 }] }],
        },
      ],
    },
    {
      title: "第二页",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [{ runs: [{ text: "第二页正文", size: 14 }] }],
        },
      ],
    },
    {
      title: "第三页",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [{ runs: [{ text: "第三页正文", size: 14 }] }],
        },
      ],
    },
  ];

  it("点击正文页 section 选中该页：页码 / data-slide-active / 缩略图同步，且不滚正文", async () => {
    invokeMock.mockResolvedValue(CLICK_SLIDES);
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/click.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide"]'),
      ).toHaveLength(3);
    });

    const sections = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[data-testid="pptx-slide"]'),
      );
    expect(sections()[0].dataset.slideActive).toBe("true");
    expect(sections()[1].dataset.slideActive).toBeUndefined();

    sections()[1].click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 3 页");
    });
    expect(sections()[0].dataset.slideActive).toBeUndefined();
    expect(sections()[1].dataset.slideActive).toBe("true");
    expect(sections()[1].classList.contains("pptx-slide-active")).toBe(true);

    const thumbs = container.querySelectorAll<HTMLElement>(
      '[data-testid="pptx-thumbnail"]',
    );
    expect(thumbs[0].classList.contains("is-active")).toBe(false);
    expect(thumbs[1].classList.contains("is-active")).toBe(true);
    expect(thumbs[1].getAttribute("aria-current")).toBe("true");

    // 点击选中不得触发正文 scrollIntoView（无 scroll-spy / 不跳页）。
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("点击缩略图仍走 goToSlide：选中并滚正文到目标页", async () => {
    invokeMock.mockResolvedValue(CLICK_SLIDES);
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/click.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(3);
    });
    const thumbs = container.querySelectorAll<HTMLElement>(
      '[data-testid="pptx-thumbnail"]',
    );
    thumbs[2].click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 3 / 3 页");
    });
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(
      container.querySelectorAll<HTMLElement>('[data-testid="pptx-slide"]')[2],
    );
  });

  it("点击媒体按钮：仍触发 open media，同时选中所在页", async () => {
    const mediaSlide: PptxSlide = {
      title: "媒体页",
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 914_400,
          h: 914_400,
          image: "data:image/png;base64,iVBORw0KGgo=",
          href: "开箱即用场景.wmv",
          linkAction: "ppaction://hlinkfile",
        },
      ],
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document")
        return Promise.resolve([CLICK_SLIDES[0], mediaSlide]);
      if (cmd === "resolve_pptx_media")
        return Promise.resolve("/Users/test/开箱即用场景.wmv");
      return Promise.reject(new Error(`unexpected ${cmd}`));
    });
    const received: string[] = [];
    const onOpen = (e: Event) =>
      received.push((e as CustomEvent<string>).detail);
    window.addEventListener("open-document-path", onOpen);
    try {
      const { container, getByTestId } = render(
        <PptxViewer filePath="/tmp/click-media.pptx" />,
      );
      await waitFor(() =>
        expect(container.querySelector("[data-pptx-media]")).not.toBeNull(),
      );
      (container.querySelector("[data-pptx-media]") as HTMLElement).click();
      await waitFor(() =>
        expect(received).toContain("/Users/test/开箱即用场景.wmv"),
      );
      await waitFor(() => {
        expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
      });
      const sections = container.querySelectorAll<HTMLElement>(
        '[data-testid="pptx-slide"]',
      );
      expect(sections[1].dataset.slideActive).toBe("true");
    } finally {
      window.removeEventListener("open-document-path", onOpen);
    }
  });

  it("文本回退页点击选中：data-slide-active 与页码同步", async () => {
    invokeMock.mockResolvedValue([
      { title: "文本页一", blocks: ["正文一"] },
      { title: "文本页二", blocks: ["正文二"] },
    ]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/click-text.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide"]'),
      ).toHaveLength(2);
    });
    const sections = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[data-testid="pptx-slide"]'),
      );
    expect(sections()[0].dataset.slideActive).toBe("true");
    sections()[1].click();
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 2 页");
    });
    expect(sections()[1].dataset.slideActive).toBe("true");
    expect(sections()[1].classList.contains("pptx-slide-active")).toBe(true);
  });

  it("选中视觉（Option A）：画布对称微光晕走主题 token（亮 12%/40%，暗 26%/68%）+ 12px 圆角，无位移，section 无 outline", () => {
    const css = fs.readFileSync(
      path.resolve(repoRoot, "src/styles/viewers.css"),
      "utf8",
    );
    const tokens = fs.readFileSync(
      path.resolve(repoRoot, "src/styles/tokens.css"),
      "utf8",
    );
    const rule = /\.pptx-slide-active\s+\.pptx-slide-canvas\s*\{([^}]*)\}/.exec(
      css,
    );
    expect(rule).not.toBeNull();
    const body = rule![1];
    // 光晕值集中在 token，规则体只引用（主题感知的唯一来源）。
    expect(body).toContain("box-shadow: var(--viewer-selected-shadow)");
    expect(body).toContain("border-radius: var(--viewer-radius-lg)");
    // 不再上浮 / 不再过渡 transform。
    expect(body).not.toContain("translateY");
    expect(body).not.toContain("transform");
    expect(body).toContain("transition: box-shadow 160ms ease");
    expect(css).toMatch(/\.pptx-slide-active\s*\{\s*outline:\s*none;\s*\}/);

    // :root 亮/暖值：中性近晕 12% + accent 远晕 40%（6px / 20px）。
    const root = /:root\s*\{([\s\S]*?)\n\}/.exec(tokens)![1];
    expect(root).toContain("--viewer-selected-shadow");
    expect(root).toContain("0 0 0.375rem");
    expect(root).toContain("0 0 1.25rem");
    expect(root).toContain("12%");
    expect(root).toContain("40%");

    // .dark 覆盖：浅色内晕 26% + 更强 accent 外晕 68%（6px / 24px），黑底上可见。
    const dark = /\.dark,\s*\[data-media-theme="dark"\]\s*\{([\s\S]*?)\n\}/.exec(
      tokens,
    )![1];
    expect(dark).toContain("--viewer-selected-shadow");
    expect(dark).toContain("0 0 0.375rem");
    expect(dark).toContain("0 0 1.5rem");
    expect(dark).toContain("26%");
    expect(dark).toContain("68%");
  });
});

describe("PptxViewer 幻灯片浏览视图（pptx-pages-view 1.2）", () => {
  const SORTER_SLIDES: PptxSlide[] = Array.from({ length: 6 }, (_, i) => ({
    title: `第${i + 1}页`,
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 6_000_000,
        h: 800_000,
        paragraphs: [{ runs: [{ text: `第${i + 1}页`, size: 28 }] }],
      },
    ],
  }));

  /** 夹具：read_pptx_document 回幻灯片；read_pptx_sections 回分区（可空）。 */
  const mockSorter = (sections: { name: string; slideIndices: number[] }[]) => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve(SORTER_SLIDES);
      if (cmd === "read_pptx_sections") return Promise.resolve(sections);
      return Promise.resolve(null);
    });
  };

  it("工具条开关进入页网格：分区标题 + 6 页项 + 页码；退出后无 DOM 残留", async () => {
    mockSorter([
      { name: "第一部分", slideIndices: [0, 1, 2] },
      { name: "第二部分", slideIndices: [3, 4, 5] },
    ]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });

    expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-sorter-item"]'),
    ).toHaveLength(6);
    const titles = Array.from(
      container.querySelectorAll(
        '[data-testid="pptx-sorter-section-title"]',
      ),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["第一部分", "第二部分"]);
    const indices = Array.from(
      container.querySelectorAll(
        '[data-testid="pptx-sorter-item"] .pptx-sorter-index',
      ),
    ).map((el) => el.textContent);
    expect(indices).toEqual(["1", "2", "3", "4", "5", "6"]);

    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    });
  });

  it("无分区平铺：无分区标题，6 页平铺", async () => {
    mockSorter([]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-flat.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-sorter-item"]'),
      ).toHaveLength(6);
    });
    expect(
      container.querySelector('[data-testid="pptx-sorter-section-title"]'),
    ).toBeNull();
  });

  it("read_pptx_sections 失败降级：不显示分区标题，页网格仍可用", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve(SORTER_SLIDES);
      if (cmd === "read_pptx_sections") return Promise.reject("不支持的命令");
      return Promise.resolve(null);
    });
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-fail.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-sorter-item"]'),
      ).toHaveLength(6);
    });
    expect(
      container.querySelector('[data-testid="pptx-sorter-section-title"]'),
    ).toBeNull();
  });

  it("单击选中 + Ctrl 跳选 + Shift 连选；双击回阅读视图定位", async () => {
    mockSorter([{ name: "A", slideIndices: [0, 1] }]);
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-sel.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    const items = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-item"]',
        ),
      );
    await waitFor(() => expect(items()).toHaveLength(6));

    // 单击第 2 页 → 单选 + 当前页。
    await act(async () => {
      items()[1].click();
    });
    expect(items()[1].classList.contains("is-selected")).toBe(true);
    expect(items()[1].getAttribute("aria-pressed")).toBe("true");
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");

    // Ctrl 跳选第 4 页 → 两项，当前页不变。
    await act(async () => {
      items()[3].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      items().filter((el) => el.classList.contains("is-selected")),
    ).toHaveLength(2);
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");

    // Shift 连选第 6 页 → 2..6 共 5 项。
    await act(async () => {
      items()[5].dispatchEvent(
        new MouseEvent("click", { bubbles: true, shiftKey: true }),
      );
    });
    const selectedIdx = items()
      .filter((el) => el.classList.contains("is-selected"))
      .map((el) => Number(el.dataset.slideIndex));
    expect(selectedIdx).toEqual([1, 2, 3, 4, 5]);
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");

    // 双击第 3 页 → 退出浏览 + 选中清空 + 定位到第 3 页。
    await act(async () => {
      items()[2].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveLength(0);
    await waitFor(() => {
      expect(getByTestId("pptx-slide-index").textContent).toBe("第 3 / 6 页");
    });
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("Esc 退回阅读视图且保留选中集；开关文案随状态互换", async () => {
    mockSorter([{ name: "A", slideIndices: [0, 1] }]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-esc.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });

    // 普通态文案 = 「幻灯片浏览」，aria-label 同步。
    expect(getByTestId("pptx-sorter-toggle").textContent).toBe("幻灯片浏览");
    expect(getByTestId("pptx-sorter-toggle").getAttribute("aria-label")).toBe(
      "幻灯片浏览",
    );
    expect(getByTestId("pptx-sorter-toggle").getAttribute("aria-pressed")).toBe(
      "false",
    );

    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });
    // 浏览态文案 = 「阅读视图」，aria-pressed 翻转。
    expect(getByTestId("pptx-sorter-toggle").textContent).toBe("阅读视图");
    expect(getByTestId("pptx-sorter-toggle").getAttribute("aria-label")).toBe(
      "阅读视图",
    );
    expect(getByTestId("pptx-sorter-toggle").getAttribute("aria-pressed")).toBe(
      "true",
    );

    // 选中第 2、4 页。
    const items = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-item"]',
        ),
      );
    await act(async () => {
      items()[1].click();
    });
    await act(async () => {
      items()[3].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveLength(2);

    // Esc → 页网格卸载，选中计数保留，文案回到「幻灯片浏览」。
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    });
    expect(getByTestId("pptx-selected-count").textContent).toBe("已选 2 页");
    expect(getByTestId("pptx-sorter-toggle").textContent).toBe("幻灯片浏览");
    expect(getByTestId("pptx-sorter-toggle").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("演示全屏打开时 Esc 优先退出演示，浏览态 Esc 不抢", async () => {
    mockSorter([]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-present-esc.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });

    // 进入演示全屏（工具条「▶ 演示」）。
    await act(async () => {
      getByTestId("pptx-present").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-presentation")).not.toBeNull();
    });

    // Esc 关闭演示层；浏览态 Esc 未注册（presenting 优先），页网格不受影响。
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-presentation"]')).toBeNull();
    });
    expect(getByTestId("pptx-sorter")).not.toBeNull();
  });

  it("点击分组标题选中整组：并入不清空、计数叠加、重复点击不取消", async () => {
    mockSorter([
      { name: "第一部分", slideIndices: [0, 1, 2] },
      { name: "第二部分", slideIndices: [3, 4, 5] },
    ]);
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-group.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    const items = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-item"]',
        ),
      );
    await waitFor(() => expect(items()).toHaveLength(6));

    // 先单选第 5 页（属第二部分），再点「第一部分」标题 → 并入 0,1,2。
    await act(async () => {
      items()[4].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="pptx-selected-count"]')?.textContent,
    ).toBe("已选 1 页");

    const titles = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-section-title"]',
        ),
      );
    expect(titles()).toHaveLength(2);
    await act(async () => {
      titles()[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const selectedIdx = () =>
      items()
        .filter((el) => el.classList.contains("is-selected"))
        .map((el) => Number(el.dataset.slideIndex))
        .sort((a, b) => a - b);
    expect(selectedIdx()).toEqual([0, 1, 2, 4]);
    expect(getByTestId("pptx-selected-count").textContent).toBe("已选 4 页");

    // 重复点击同一标题：并集幂等，计数不变。
    await act(async () => {
      titles()[0].click();
    });
    expect(selectedIdx()).toEqual([0, 1, 2, 4]);
    expect(getByTestId("pptx-selected-count").textContent).toBe("已选 4 页");

    // 标题为 button，带动作 aria-label，可见文本仍为分组名。
    expect(titles()[0].tagName).toBe("BUTTON");
    expect(titles()[0].getAttribute("aria-label")).toBe("选中分组 第一部分 全部页");
    expect(titles()[0].textContent).toBe("第一部分");
  });
});

describe("PptxViewer 缩略图多选（pptx-pages-view 1.3）", () => {
  const THUMB_SLIDES: PptxSlide[] = Array.from({ length: 6 }, (_, i) => ({
    title: `第${i + 1}页`,
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 6_000_000,
        h: 800_000,
        paragraphs: [{ runs: [{ text: `第${i + 1}页`, size: 28 }] }],
      },
    ],
  }));

  const mockThumbs = () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve(THUMB_SLIDES);
      if (cmd === "read_pptx_sections") return Promise.resolve([]);
      return Promise.resolve(null);
    });
  };

  it("缩略图单击=单选+切页；Ctrl/Shift 只改选中集，当前页不变", async () => {
    mockThumbs();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/thumbs-sel.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(6);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );

    // 单击第 2 页 → 单选 + 切页 + aria-pressed。
    await act(async () => {
      thumbs()[1].click();
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveLength(1);
    expect(thumbs()[1].getAttribute("aria-pressed")).toBe("true");
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");

    // Ctrl 第 4 页 → 两项，当前页不变。
    await act(async () => {
      thumbs()[3].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveLength(2);
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");

    // Shift 第 6 页 → 2..6 共 5 项，当前页仍为第 2 页。
    await act(async () => {
      thumbs()[5].dispatchEvent(
        new MouseEvent("click", { bubbles: true, shiftKey: true }),
      );
    });
    const selectedIdx = thumbs()
      .filter((el) => el.classList.contains("is-selected"))
      .map((el) => Number(el.dataset.slideIndex));
    expect(selectedIdx).toEqual([1, 2, 3, 4, 5]);
    expect(getByTestId("pptx-slide-index").textContent).toBe("第 2 / 6 页");
  });

  it("缩略图与幻灯片浏览共享同一选中集", async () => {
    mockThumbs();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/thumbs-share.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(6);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );
    await act(async () => {
      thumbs()[1].click();
    });
    await act(async () => {
      thumbs()[3].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveLength(2);

    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    const sorterSelected = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-item"].is-selected',
        ),
      ).map((el) => Number(el.dataset.slideIndex));
    await waitFor(() => expect(sorterSelected()).toEqual([1, 3]));

    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    const thumbSelected = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"].is-selected',
        ),
      ).map((el) => Number(el.dataset.slideIndex));
    await waitFor(() => expect(thumbSelected()).toEqual([1, 3]));
  });
});

describe("PptxViewer 复制所选页内容（pptx-pages-view 1.4）", () => {
  const COPY_SLIDES: PptxSlide[] = [
    {
      title: "第一页标题",
      blocks: ["第一页正文"],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [{ runs: [{ text: "第一页形状", size: 14 }] }],
        },
      ],
    },
    {
      title: "第二页标题",
      blocks: ["第二页正文"],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "shape",
          x: 0,
          y: 0,
          w: 4_000_000,
          h: 1_000_000,
          paragraphs: [{ runs: [{ text: "第二页形状", size: 14 }] }],
        },
      ],
    },
    {
      title: null,
      blocks: [],
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        {
          kind: "image",
          x: 0,
          y: 0,
          w: 1_000_000,
          h: 1_000_000,
          imageEntry: "ppt/media/only.png",
        },
      ],
    },
  ];

  const mockCopy = () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve(COPY_SLIDES);
      if (cmd === "read_pptx_sections") return Promise.resolve([]);
      return Promise.resolve(null);
    });
  };

  const stubClipboard = () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    return writeText;
  };

  beforeEach(() => {
    useStore.setState({ tabs: {}, activeTabId: null });
  });

  it("无选中：复制按钮禁用，⌘C 不劫持且不写剪贴板", async () => {
    mockCopy();
    const writeText = stubClipboard();
    const { getByTestId } = render(
      <PptxViewer filePath="/tmp/copy-none.pptx" />,
    );
    await waitFor(() => {
      expect(
        document.querySelector('[data-testid="pptx-thumbnail"]'),
      ).not.toBeNull();
    });
    const btn = getByTestId("pptx-copy-selected");
    expect(btn.hasAttribute("disabled")).toBe(true);
    expect(
      document.querySelector('[data-testid="pptx-selected-count"]'),
    ).toBeNull();

    const ev = new KeyboardEvent("keydown", {
      key: "c",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev);
    await Promise.resolve();
    expect(ev.defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("选中页点击复制：剪贴板收到所选页全部内容（含页头）", async () => {
    mockCopy();
    const writeText = stubClipboard();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/copy-sel.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(3);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );
    await act(async () => {
      thumbs()[1].click();
    });
    await act(async () => {
      thumbs()[0].dispatchEvent(
        new MouseEvent("click", { bubbles: true, ctrlKey: true }),
      );
    });
    expect(
      container.querySelectorAll('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveLength(2);
    expect(getByTestId("pptx-selected-count").textContent).toBe("已选 2 页");

    await act(async () => {
      getByTestId("pptx-copy-selected").click();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain("第 1 页");
    expect(text).toContain("第 2 页");
    expect(text.indexOf("第 1 页")).toBeLessThan(text.indexOf("第 2 页"));
    expect(text).toContain("第一页标题");
    expect(text).toContain("第一页正文");
    expect(text).toContain("第一页形状");
    expect(text).toContain("第二页标题");
    expect(text).toContain("第二页正文");
    expect(text).toContain("第二页形状");
    expect(text).not.toContain("纯图片页");
    // 成功反馈：按钮短暂显示「已复制」。
    await waitFor(() =>
      expect(getByTestId("pptx-copy-selected").textContent).toBe("已复制"),
    );
  });

  it("单页选中：无页头，直接输出该页文本", async () => {
    mockCopy();
    const writeText = stubClipboard();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/copy-one.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(3);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );
    await act(async () => {
      thumbs()[1].click();
    });
    await act(async () => {
      getByTestId("pptx-copy-selected").click();
    });
    const text = writeText.mock.calls[0][0] as string;
    expect(text).not.toContain("第 ");
    expect(text).toContain("第二页标题");
    expect(text).toContain("第二页正文");
    expect(text).toContain("第二页形状");
  });

  it("所选页无文本：提示且不写剪贴板", async () => {
    mockCopy();
    const writeText = stubClipboard();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/copy-empty.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(3);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );
    await act(async () => {
      thumbs()[2].click();
    });
    await act(async () => {
      getByTestId("pptx-copy-selected").click();
    });
    expect(writeText).not.toHaveBeenCalled();
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("所选页没有可复制的文本");
  });

  it("⌘C 复制：选中后快捷键触发写入；有原生选区时让位", async () => {
    mockCopy();
    const writeText = stubClipboard();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/copy-kb.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).toHaveLength(3);
    });
    const thumbs = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-thumbnail"]',
        ),
      );
    await act(async () => {
      thumbs()[1].click();
    });
    const ev = new KeyboardEvent("keydown", {
      key: "c",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(ev.defaultPrevented).toBe(true);

    // 有原生文本选区 → 不劫持。
    const prev = writeText.mock.calls.length;
    window.getSelection()?.selectAllChildren(thumbs()[0]);
    const ev2 = new KeyboardEvent("keydown", {
      key: "c",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev2);
    await Promise.resolve();
    expect(ev2.defaultPrevented).toBe(false);
    expect(writeText.mock.calls.length).toBe(prev);
    window.getSelection()?.removeAllRanges();
  });
});

describe("PptxViewer 幻灯片浏览缩放（pptx-sorter-refine 1.1）", () => {
  const SORTER_ZOOM_SLIDES: PptxSlide[] = Array.from({ length: 6 }, (_, i) => ({
    title: `第${i + 1}页`,
    blocks: [],
    width: 12_192_000,
    height: 6_858_000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 6_000_000,
        h: 800_000,
        paragraphs: [{ runs: [{ text: `第${i + 1}页`, size: 28 }] }],
      },
    ],
  }));

  const mockSorterZoom = () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_pptx_document") return Promise.resolve(SORTER_ZOOM_SLIDES);
      if (cmd === "read_pptx_sections") return Promise.resolve([]);
      return Promise.resolve(null);
    });
  };

  const sorterVar = (container: HTMLElement) =>
    (
      container.querySelector('[data-testid="pptx-sorter"]') as HTMLElement
    ).style.getPropertyValue("--pptx-sorter-zoom");

  it("浏览态工具条 + 走 --pptx-sorter-zoom，⌘0 复位 100%", async () => {
    mockSorterZoom();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-zoom.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });
    expect(sorterVar(container)).toBe("1");

    await act(async () => {
      getByTestId("viewer-zoom-in").click();
    });
    expect(sorterVar(container)).toBeCloseTo(1.1, 6);
    expect(getByTestId("viewer-zoom-value").textContent).toBe("110%");
    // 页码字号不随缩放变化（CSS 规则不含 zoom 变量）。
    const css = fs.readFileSync(
      path.resolve(repoRoot, "src/styles/viewers.css"),
      "utf8",
    );
    const indexRule = /\.pptx-sorter-index\s*\{([^}]*)\}/.exec(css)![1];
    expect(indexRule).not.toContain("--pptx-sorter-zoom");

    await act(async () => {
      getByTestId("viewer-zoom-value").click();
    });
    expect(sorterVar(container)).toBe("1");
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
  });

  it("浏览态与阅读态各自记忆：互不覆写，退出再进入保留", async () => {
    mockSorterZoom();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-memory.pptx" sessionKey="sorter-zoom-tab" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    const innerZoomOf = () => {
      const inner = container.querySelector(
        '[data-testid="pptx-slides-inner"]',
      ) as HTMLElement;
      const m = /\*\s*([0-9.]+)\s*\)?$/.exec(inner.style.width);
      return m ? parseFloat(m[1]) : Number.NaN;
    };

    // 阅读态先放大到 1.1，再进浏览态放大到 1.1（各自独立）。
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    });
    await waitFor(() => expect(innerZoomOf()).toBeCloseTo(1.1, 3));
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });
    await act(async () => {
      getByTestId("viewer-zoom-in").click();
    });
    expect(sorterVar(container)).toBeCloseTo(1.1, 6);

    // 退出浏览：阅读态仍是 1.1，未被浏览态操作覆写。
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    });
    expect(innerZoomOf()).toBeCloseTo(1.1, 3);

    // 再进浏览：浏览态缩放保留 1.1。
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });
    expect(sorterVar(container)).toBeCloseTo(1.1, 6);
  });

  it("浏览态 preview-scale 作用于浏览态；⌘0 只复位当前视图", async () => {
    mockSorterZoom();
    const { container, getByTestId } = render(
      <PptxViewer filePath="/tmp/sorter-scale.pptx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="pptx-slide-canvas"]'),
      ).toHaveLength(6);
    });
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(getByTestId("pptx-sorter")).not.toBeNull();
    });

    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    });
    await waitFor(() => expect(sorterVar(container)).toBeCloseTo(1.1, 6));
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 0 }));
    });
    await waitFor(() => expect(sorterVar(container)).toBe("1"));

    // 阅读态此时仍是 100%（未被浏览态事件改写）。
    await act(async () => {
      getByTestId("pptx-sorter-toggle").click();
    });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pptx-sorter"]')).toBeNull();
    });
    const inner = container.querySelector(
      '[data-testid="pptx-slides-inner"]',
    ) as HTMLElement;
    expect(inner.style.width).toContain("*1)");
  });
});
