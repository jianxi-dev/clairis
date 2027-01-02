import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import DrawioViewer, {
  sanitizeDrawioModel,
  detectUnsupportedStencils,
  type DrawioPages,
} from "../../components/Content/DrawioViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

const PAGES: DrawioPages = {
  pages: [
    {
      pageId: "page1",
      name: "Page-1",
      nodes: [
        { id: "2", label: "Start", x: 100, y: 100, width: 120, height: 60 },
        { id: "3", label: "Database", x: 400, y: 90, width: 80, height: 80 },
      ],
      edges: [{ id: "8", source: "2", target: "3", label: "" }],
      decodeFailed: false,
    },
    {
      pageId: "page2",
      name: "Compressed-Page",
      nodes: [
        { id: "10", label: "Alpha", x: 100, y: 100, width: 120, height: 60 },
        { id: "11", label: "Beta", x: 400, y: 90, width: 80, height: 80 },
      ],
      edges: [{ id: "13", source: "10", target: "11", label: "" }],
      decodeFailed: false,
    },
  ],
  warnings: [],
};

const RAW_XML =
  "<mxfile>" +
  `<diagram id="page1" name="Page-1">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="2" value="Start" style="rounded=1;fillColor=#d5e8d4;" vertex="1" parent="1"&gt;&lt;mxGeometry x="100" y="100" width="120" height="60" as="geometry"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>` +
  `<diagram id="page2" name="Compressed-Page">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="10" value="Alpha" style="ellipse;fillColor=#f8cecc;" vertex="1" parent="1"&gt;&lt;mxGeometry x="120" y="120" width="120" height="80" as="geometry"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>` +
  "</mxfile>";

function mockRead(pages: DrawioPages = PAGES, rawXml: string = RAW_XML): void {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "read_drawio_pages") return Promise.resolve(pages);
    if (cmd === "read_file_base64") return Promise.resolve(btoa(rawXml));
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: () => Promise.resolve("/* viewer.min.js */"),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("DrawioViewer 编辑入口（drawio-editing 1.1）", () => {
  it("只读视图出现唯一「编辑」入口，默认不加载编辑引擎", async () => {
    mockRead();
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-frame"]'),
      ).not.toBeNull();
    });
    const entries = container.querySelectorAll(
      '[data-testid="drawio-edit-entry"]',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].textContent).toContain("编辑");
    // 默认只读：无编辑宿主。
    expect(
      container.querySelector('[data-testid="drawio-editor-host"]'),
    ).toBeNull();
  });

  it("点「编辑」→ 读原始源码 → 挂载编辑宿主（sandbox iframe）", async () => {
    mockRead();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_drawio_pages") return Promise.resolve(PAGES);
      if (cmd === "read_file_base64") return Promise.resolve(btoa(RAW_XML));
      if (cmd === "read_drawio_source")
        return Promise.resolve({
          content: RAW_XML,
          baseSha256: "ab".repeat(32),
          format: "drawio",
          editable: true,
        });
      return Promise.resolve(null);
    });
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-edit-entry"]'),
      ).not.toBeNull();
    });
    (
      container.querySelector(
        '[data-testid="drawio-edit-entry"]',
      ) as HTMLButtonElement
    ).click();
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-editor-host"]'),
      ).not.toBeNull();
    });
    const frame = container.querySelector(
      '[data-testid="drawio-editor-frame"]',
    ) as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
  });

  it("退出编辑 → 回只读，编辑宿主残留 = 0", async () => {
    mockRead();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_drawio_pages") return Promise.resolve(PAGES);
      if (cmd === "read_file_base64") return Promise.resolve(btoa(RAW_XML));
      if (cmd === "read_drawio_source")
        return Promise.resolve({
          content: RAW_XML,
          baseSha256: "ab".repeat(32),
          format: "drawio",
          editable: true,
        });
      return Promise.resolve(null);
    });
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-edit-entry"]'),
      ).not.toBeNull();
    });
    (
      container.querySelector(
        '[data-testid="drawio-edit-entry"]',
      ) as HTMLButtonElement
    ).click();
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-editor-frame"]'),
      ).not.toBeNull();
    });
    // 宿主顶栏退出按钮已移除：drawio 顶栏「退出编辑」经 postMessage 发退出请求。
    const frameEl = container.querySelector(
      '[data-testid="drawio-editor-frame"]',
    ) as HTMLIFrameElement;
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "drawio:editor:exitRequest" },
        source: frameEl.contentWindow,
      }),
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-editor-host"]'),
      ).toBeNull();
    });
    expect(
      container.querySelector('[data-testid="drawio-viewer-content"]'),
    ).not.toBeNull();
  });
});

describe("DrawioViewer 官方 viewer 沙箱渲染", () => {
  it("读取多页清单并渲染 sandbox iframe（无 allow-same-origin）", async () => {
    mockRead();
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-frame"]'),
      ).not.toBeNull();
    });
    const frame = container.querySelector(
      '[data-testid="drawio-frame"]',
    ) as HTMLIFrameElement;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("sandbox")).not.toContain("allow-same-origin");
    const tabs = container.querySelectorAll('[data-testid="drawio-page-tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs[0].textContent).toContain("Page-1");
    expect(tabs[1].textContent).toContain("Compressed-Page");
    // 自研 SVG 渲染路径已移除（A-9.3）。
    expect(container.querySelector('[data-testid="drawio-svg"]')).toBeNull();
    expect(container.querySelector('[data-testid="drawio-node"]')).toBeNull();
  });

  it("iframe srcdoc 含 CSP、离线配置覆盖、净化函数与内联 viewer", async () => {
    mockRead();
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-frame"]'),
      ).not.toBeNull();
    });
    const frame = container.querySelector(
      '[data-testid="drawio-frame"]',
    ) as HTMLIFrameElement;
    const srcdoc = frame.getAttribute("srcdoc") ?? "";
    expect(srcdoc).toContain("connect-src 'none'");
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).toContain("img-src 'self' data: blob:");
    expect(srcdoc).toContain("font-src 'self' data: blob:");
    expect(srcdoc).toContain("style-src 'self' data: blob: 'unsafe-inline'");
    expect(srcdoc).toContain("GraphViewer");
    expect(srcdoc).toContain("drawio:render");
    expect(srcdoc).toContain("mxLoadResources = false");
    expect(srcdoc).toContain("mxLoadStylesheets = false");
    expect(srcdoc).toContain('window.mxLanguage = "en"');
    expect(srcdoc).toContain("window.STYLE_PATH");
    expect(srcdoc).toContain("window.RESOURCE_BASE");
    expect(srcdoc).toContain("window.DRAWIO_BASE_URL");
    expect(srcdoc).toContain("extFonts");
    expect(srcdoc).toContain("backgroundImage");
    // 交互：拖动平移 / 滚轮 / 捏合 / 容器尺寸变化自动适应。
    expect(srcdoc).toContain("ResizeObserver");
    expect(srcdoc).toContain("pointerdown");
    expect(srcdoc).toContain("gesturechange");
    expect(srcdoc).toContain("applyScale");
    expect(srcdoc).toContain("drawio:scale");
    expect(srcdoc).toContain("drawio:zoom");
    // 未配置 url（GraphViewer.getUrl 不会发 GET）。
    expect(srcdoc).not.toMatch(/(^|[^a-z])url\s*:/);
  });

  it("页切换：点击第二页后 active 页签切换", async () => {
    mockRead();
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="drawio-page-tab"]'),
      ).toHaveLength(2);
    });
    const tabs = container.querySelectorAll<HTMLElement>(
      '[data-testid="drawio-page-tab"]',
    );
    expect(tabs[0].getAttribute("data-active")).toBe("true");
    tabs[1].click();
    await waitFor(() => {
      expect(tabs[1].getAttribute("data-active")).toBe("true");
    });
    expect(tabs[0].getAttribute("data-active")).toBe("false");
  });

  it("解析告警显示显式告警条（不静默丢弃）", async () => {
    mockRead({
      ...PAGES,
      warnings: [{ kind: "unknown-stencil", detail: "未知 stencil" }],
    });
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-warning-bar"]'),
      ).not.toBeNull();
    });
    expect(container.textContent).toContain("不支持的自定义 stencil");
  });

  it("过滤无操作价值的未知单元格告警；其余告警仍显式展示", async () => {
    mockRead({
      ...PAGES,
      warnings: [
        { kind: "unknown-cell", detail: "未知单元格 2" },
        { kind: "unknown-element", detail: "未知元素 3" },
        { kind: "unknown-cell-child", detail: "未知子元素 4" },
      ],
    });
    const quiet = render(<DrawioViewer filePath="/tmp/quiet.drawio" />);
    await waitFor(() => {
      expect(
        quiet.container.querySelector('[data-testid="drawio-frame"]'),
      ).not.toBeNull();
    });
    expect(
      quiet.container.querySelector('[data-testid="drawio-warning-bar"]'),
    ).toBeNull();
    expect(quiet.container.textContent).not.toContain("未知单元格");
    cleanup();

    mockRead({
      ...PAGES,
      warnings: [
        { kind: "unknown-cell", detail: "未知单元格 2" },
        { kind: "unknown-stencil", detail: "未知 stencil x" },
      ],
    });
    const mixed = render(<DrawioViewer filePath="/tmp/mixed.drawio" />);
    await waitFor(() => {
      expect(
        mixed.container.querySelector('[data-testid="drawio-warning-bar"]'),
      ).not.toBeNull();
    });
    expect(mixed.container.textContent).toContain("不支持的自定义 stencil");
    expect(mixed.container.textContent).toContain("共 1 条");
    expect(mixed.container.textContent).not.toContain("未知单元格");
  });

  it("原文含不受支持的库 stencil 时自动告警（不依赖后端告警）", async () => {
    const stencilXml =
      "<mxfile>" +
      `<diagram id="page1" name="Page-1">&lt;mxGraphModel&gt;&lt;root&gt;` +
      `&lt;mxCell id="2" value="Task" style="shape=mxgraph.bpmn.task;fillColor=#fff;" vertex="1" parent="1"&gt;&lt;mxGeometry x="0" y="0" width="80" height="40" as="geometry"/&gt;&lt;/mxCell&gt;` +
      `&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>`;
    mockRead(
      {
        pages: [
          {
            pageId: "page1",
            name: "Page-1",
            nodes: [],
            edges: [],
            decodeFailed: false,
          },
        ],
        warnings: [],
      },
      stencilXml,
    );
    const { container } = render(<DrawioViewer filePath="/tmp/s.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-warning-bar"]'),
      ).not.toBeNull();
    });
    expect(container.textContent).toContain("不支持的自定义 stencil");
  });

  it("decodeFailed 页显示错误态页条目（不丢页）", async () => {
    mockRead({
      pages: [
        {
          pageId: "p1",
          name: "Broken",
          nodes: [],
          edges: [],
          decodeFailed: true,
        },
      ],
      warnings: [{ kind: "diagram-base64", detail: "base64 解码失败" }],
    });
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-decode-failed"]'),
      ).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="drawio-page-tab"]'),
    ).toHaveLength(1);
    expect(container.textContent).toContain("解码失败");
    expect(container.querySelector('[data-testid="drawio-frame"]')).toBeNull();
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    mockRead();
    const { container } = render(<DrawioViewer filePath="/tmp/a.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-frame"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
    );
    const { container } = render(<DrawioViewer filePath="/tmp/bad.drawio" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Draw.io 图");
    });
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<DrawioViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("DrawioViewer 未落盘新建（drawio-editing 3.2 / D8）", () => {
  const SEED =
    '<mxfile><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';

  it("无路径 + 种子内容：直接挂载编辑宿主，不读盘", async () => {
    const { container } = render(
      <DrawioViewer filePath={null} sessionKey="t-new" unsavedContent={SEED} />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-editor-host"]'),
      ).not.toBeNull();
    });
    const readCalls = invokeMock.mock.calls.filter(
      ([cmd]) => typeof cmd === "string" && cmd.startsWith("read_"),
    );
    expect(readCalls).toEqual([]);
  });

  it("无路径无种子：仍显示占位，不挂载编辑宿主", () => {
    const { container } = render(
      <DrawioViewer
        filePath={null}
        sessionKey="t-empty"
        unsavedContent={null}
      />,
    );
    expect(container.textContent).toContain("文件路径缺失");
    expect(
      container.querySelector('[data-testid="drawio-editor-host"]'),
    ).toBeNull();
  });
});

describe("DrawioViewer 编辑态安全上限错误态（drawio-editing 1.4）", () => {
  it("超限时显示 Rust 可读中文提示（非通用文案），不挂载编辑宿主", async () => {
    mockRead();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_drawio_pages") return Promise.resolve(PAGES);
      if (cmd === "read_file_base64") return Promise.resolve(btoa(RAW_XML));
      if (cmd === "read_drawio_source")
        return Promise.reject("Draw.io 图文本 16777217 字节超过上限 16777216");
      return Promise.resolve(null);
    });
    const { container } = render(<DrawioViewer filePath="/tmp/big.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-edit-entry"]'),
      ).not.toBeNull();
    });
    (
      container.querySelector(
        '[data-testid="drawio-edit-entry"]',
      ) as HTMLButtonElement
    ).click();
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-edit-error"]'),
      ).not.toBeNull();
    });
    expect(container.textContent).toContain("超过上限");
    expect(container.textContent).not.toContain("无法读取");
    expect(
      container.querySelector('[data-testid="drawio-editor-host"]'),
    ).toBeNull();
  });

  it("缺 mxGraphModel 结构时显示「不是有效的 Draw.io 图」", async () => {
    mockRead();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "read_drawio_pages") return Promise.resolve(PAGES);
      if (cmd === "read_file_base64") return Promise.resolve(btoa(RAW_XML));
      if (cmd === "read_drawio_source")
        return Promise.reject(
          "不是有效的 Draw.io 图（缺少 mxGraphModel / mxCell 结构）",
        );
      return Promise.resolve(null);
    });
    const { container } = render(<DrawioViewer filePath="/tmp/bad.drawio" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="drawio-edit-entry"]'),
      ).not.toBeNull();
    });
    (
      container.querySelector(
        '[data-testid="drawio-edit-entry"]',
      ) as HTMLButtonElement
    ).click();
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Draw.io 图");
    });
  });
});

describe("drawio 净化（审计 §2.5 前提 3）", () => {
  it("剔除 extFonts / 未知主题 style / 远程图片与危险标签", () => {
    const xml =
      `<mxGraphModel style="evilTheme" extFonts="F^https://evil/f.css" ` +
      `backgroundImage='{"src":"https://evil/bg.png"}'><root>` +
      `<mxCell id="2" value="&lt;b&gt;ok&lt;/b&gt;&lt;img src=&quot;https://evil/x.png&quot;&gt;` +
      `&lt;img src=&quot;data:image/png;base64,AAA&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;" ` +
      `style="rounded=1;image=https://evil/i.png;fillColor=#d5e8d4;"/></root></mxGraphModel>`;
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const model = doc.documentElement;
    sanitizeDrawioModel(model);
    expect(model.hasAttribute("extFonts")).toBe(false);
    expect(model.hasAttribute("style")).toBe(false);
    expect(model.hasAttribute("backgroundImage")).toBe(false);
    const cell = doc.getElementsByTagName("mxCell")[0];
    const value = cell.getAttribute("value") ?? "";
    expect(value).toContain("ok");
    expect(value).not.toContain("script");
    expect(value).not.toContain("https://evil");
    expect(value).toContain("data:image/png");
    const style = cell.getAttribute("style") ?? "";
    expect(style).toContain("fillColor=#d5e8d4");
    expect(style).not.toContain("image=");
  });

  it("识别库 stencil 引用，内联 stencil() 不误报", () => {
    const warnings = detectUnsupportedStencils([
      '<mxCell style="shape=mxgraph.bpmn.task;fillColor=#fff;"/>',
      '<mxCell style="shape=stencil(abc);fillColor=#fff;"/>',
      '<mxCell style="shape=cylinder3;"/>',
    ]);
    expect(warnings).toEqual([
      { kind: "unknown-stencil", detail: "未知 stencil: mxgraph.bpmn.task" },
    ]);
  });
});
