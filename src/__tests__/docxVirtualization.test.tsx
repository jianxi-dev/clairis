import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import DocxViewer, { __docxTestHooks } from "../components/Content/DocxViewer";
import {
  __resetDocxOutlineCountersForTests,
  buildOutlineFromUnits,
  markDocxHeadingNodes,
  type DocxStreamManifest,
  type DocxStructureUnit,
} from "../lib/docxRender";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const fixturePath = path.join(
  repoRoot,
  "e2e/fixtures/viewers/sample-fidelity.docx",
);
const fixtureBytes = new Uint8Array(fs.readFileSync(fixturePath));
const structure = JSON.parse(
  fs.readFileSync(
    path.join(
      repoRoot,
      "e2e/fixtures/viewers/sample-fidelity.docx.structure.json",
    ),
    "utf8",
  ),
) as DocxStructureUnit[];

const invokeMock = vi.fn();
const fetchMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as Response;
}

function mockAssetFetch() {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = String(input);
    if (!url.startsWith("asset://localhost/")) {
      throw new Error(`unexpected fetch ${url}`);
    }
    return bytesResponse(fixtureBytes);
  });
}

function manifestFor(
  slices: Array<{
    index: number;
    blockCount: number;
    blockIndexStart: number;
    counterOffsets?: Record<string, number>;
  }>,
): DocxStreamManifest {
  return { totalXmlBytes: 1, slices };
}

function mockStream(
  overrides: Record<string, (args?: Record<string, unknown>) => unknown>,
) {
  invokeMock.mockImplementation(
    (cmd: string, args?: Record<string, unknown>) => {
      if (overrides[cmd]) return overrides[cmd](args);
      if (cmd === "get_file_info")
        return Promise.resolve({
          path: "",
          size: 1024,
          is_dir: false,
          modified: 0,
          created: null,
        });
      if (cmd === "read_docx_structure_document")
        return Promise.resolve(structure);
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    },
  );
}

function installRequestIdleCallback(): void {
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.requestIdleCallback === "function") return;
  w.requestIdleCallback = (cb: () => void) =>
    setTimeout(cb, 0) as unknown as number;
  w.cancelIdleCallback = (handle: number) => clearTimeout(handle);
}

/** 让 .docx-body 成为可滚动祖先（jsdom 无布局，滚动几何全靠测试注入）。 */
function stubScroller(
  body: HTMLElement,
  scrollHeight: number,
  clientHeight: number,
) {
  Object.defineProperty(body, "scrollHeight", {
    value: scrollHeight,
    configurable: true,
  });
  Object.defineProperty(body, "clientHeight", {
    value: clientHeight,
    configurable: true,
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  mockAssetFetch();
  vi.stubGlobal("fetch", fetchMock);
  installRequestIdleCallback();
  __docxTestHooks.clearCache();
  __resetDocxOutlineCountersForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).requestIdleCallback;
  delete (window as unknown as Record<string, unknown>).cancelIdleCallback;
});

afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 600));
});

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly root: Element | Document | null = null;
  readonly rootMargin: string;
  readonly thresholds: ReadonlyArray<number> = [];
  readonly targets = new Set<Element>();
  private readonly callback: IntersectionObserverCallback;

  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.callback = callback;
    this.rootMargin = options?.rootMargin ?? "0px";
    MockIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(target: Element, isIntersecting: boolean): void {
    this.callback(
      [{ target, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

describe("DocxViewer 视口虚拟化窗口（D1）", () => {
  const SLICES = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));

  function mockTwelveSlices() {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor(SLICES)),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
  }

  function scrollToRatio(scroller: HTMLElement, ratio: number) {
    const max = scroller.scrollHeight - scroller.clientHeight;
    scroller.scrollTop = max * ratio;
    scroller.dispatchEvent(new Event("scroll"));
  }

  async function waitForSlice(container: HTMLElement, index: number) {
    await waitFor(
      () => {
        expect(
          container.querySelector(`.docx-slice[data-slice="${index}"]`),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
  }

  it("大纲由 units 派生：跨未挂载片仍显示全部标题（D3 / P1-3）", async () => {
    mockTwelveSlices();
    const { container } = render(
      <DocxViewer filePath="/tmp/virt-outline.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 结构到达后大纲应含全部 3 个 heading（与视口内挂载几片无关）。
    await waitFor(() => {
      const items = container.querySelectorAll(
        '[data-testid="docx-outline-item"]',
      );
      expect(items.length).toBe(3);
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 8000, 1000);
    // 滚到片 4：窗口 [3,5]，片 0 以外多数片卸载，但大纲仍完整。
    scrollToRatio(scroller, 0.4);
    await waitForSlice(container, 4);
    const items = container.querySelectorAll(
      '[data-testid="docx-outline-item"]',
    );
    expect(items.length).toBe(3);
    expect(container.textContent).toContain("Table and merges");
  }, 15000);

  it("点击未挂载片的大纲项：优先挂载该片（D3 / P1-3）", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/virt-jump.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 8000, 1000);
    // 滚到片 4：窗口 [3,5]，片 2 卸载。
    scrollToRatio(scroller, 0.4);
    await waitForSlice(container, 4);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });
    // 「Table and merges」blockIndex 6 → 片 2（未挂载）。
    const target = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid="docx-outline-item"]',
      ),
    ).find((el) => el.textContent === "Table and merges");
    expect(target).not.toBeNull();
    target!.click();
    await waitForSlice(container, 2);
  }, 15000);

  it("窗口收敛到 ±1：滚到片 4 时挂载 3..5、卸载片 1 为占位，片 0 常驻", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/virt.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    stubScroller(scroller, 8000, 1000);

    // 打开：片 0 首帧 + 片 1 预取；其余片先有高度占位（含从未挂载的片）。
    await waitForSlice(container, 1);
    expect(container.querySelectorAll(".docx-slice-placeholder").length).toBe(
      10,
    );

    // ratio 0.4 → 中心片 4 → 窗口 [3,5]。
    scrollToRatio(scroller, 0.4);
    await waitForSlice(container, 3);
    await waitForSlice(container, 4);
    await waitForSlice(container, 5);
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).toBeNull();
      },
      { timeout: 4000 },
    );
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
    expect(container.querySelectorAll(".docx-slice[data-slice]").length).toBe(
      4,
    );
  });

  it("占位高度来自实测值", async () => {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (
          this.classList?.contains("docx-slice") &&
          this.getAttribute("data-slice") !== null
        ) {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 600,
            bottom: 1200,
            width: 600,
            height: 1200,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return originalRect.call(this);
      },
    );
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/virt.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    // 12 片 × 实测 1200 = 布局总高 14400，与 mock 的实测高度一致
    stubScroller(scroller, 12 * 1200, 1000);
    await waitForSlice(container, 1);

    scrollToRatio(scroller, 0.4);
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).toBeNull();
      },
      { timeout: 4000 },
    );
    const placeholder = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="1"]',
    );
    expect(placeholder).not.toBeNull();
    expect(placeholder!.style.height).toBe("1200px");
  });

  it("滚动回占位附近重挂：占位移除、真实片内容恢复", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/virt.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 8000, 1000);
    await waitForSlice(container, 1);

    scrollToRatio(scroller, 0.4);
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
    // 滚回顶部：窗口 [0,1]，片 1 重挂。
    scrollToRatio(scroller, 0);
    await waitForSlice(container, 1);
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="1"]')?.textContent,
    ).toContain("Sample Fidelity Document");
    // 窗口外旧片被卸载为占位。
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice-placeholder[data-slice="3"]'),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
  }, 15000);

  it("1-2 片文档：窗口覆盖全部，无卸载", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/virt.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 4000, 1000);
    await waitForSlice(container, 1);
    scrollToRatio(scroller, 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelector('[data-slice="0"]')).not.toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="1"]'),
    ).not.toBeNull();
    expect(container.querySelector(".docx-slice-placeholder")).toBeNull();
  });

  it("编号偏移：带 counterOffsets 的片注入作用域化 counter-reset", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            {
              index: 0,
              blockCount: 3,
              blockIndexStart: 0,
              counterOffsets: { "1-0": 0 },
            },
            {
              index: 1,
              blockCount: 3,
              blockIndexStart: 3,
              counterOffsets: { "1-0": 3, "2-0": 0 },
            },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(
      <DocxViewer filePath="/tmp/virt-counter.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 4000, 1000);
    await waitForSlice(container, 1);
    const slice1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    );
    expect(slice1).not.toBeNull();
    const style = slice1!.querySelector<HTMLStyleElement>(
      "style[data-docx-counter]",
    );
    expect(style).not.toBeNull();
    expect(style!.textContent).toContain('.docx-slice[data-slice="1"]');
    expect(style!.textContent).toContain("docx-num-1-0 3");
    expect(style!.textContent).toContain("docx-num-2-0 0");
    expect(style!.textContent).not.toContain(":root");
    // 片 0 也带 counterOffsets（起始 0）：注入对应 reset。
    const slice0 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="0"]',
    );
    const style0 = slice0!.querySelector<HTMLStyleElement>(
      "style[data-docx-counter]",
    );
    expect(style0).not.toBeNull();
    expect(style0!.textContent).toContain('.docx-slice[data-slice="0"]');
    expect(style0!.textContent).toContain("docx-num-1-0 0");
  }, 15000);

  it("IntersectionObserver：窗口外占位进入视口不反抢窗口（#3382）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/virt-io.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);
    expect(MockIntersectionObserver.instances.length).toBe(1);
    const observer = MockIntersectionObserver.instances[0];
    expect(observer.rootMargin).toBe("200% 0px");
    // 初始窗口 [0,1]。#3425 后片 2–3 会被空闲预取挂载（上限 2 片 / 空闲
    // 周期，#3457 从 4 回退），故取窗口外且未被预取的片 6 作 IO 反抢探针。
    const placeholder6 = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="6"]',
    );
    expect(placeholder6).not.toBeNull();
    expect(observer.targets.has(placeholder6!)).toBe(true);

    // 占位进入视口不再反抢窗口（#3382）：片 6 仍挂载，片 0 常驻。
    observer.trigger(placeholder6!, true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelector('.docx-slice[data-slice="6"]')).toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="6"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
  }, 15000);
});

describe("buildOutlineFromUnits（D3 / P1-3）", () => {
  function headingUnit(
    text: string,
    level: number,
    blockIndex: number,
    number?: string,
  ): DocxStructureUnit {
    return {
      kind: "heading",
      headingPath: [text],
      blockIndex,
      contentHash: `h-${blockIndex}`,
      blockKey: `heading:${text}:${blockIndex}:h-${blockIndex}`,
      heading: { level, runs: [{ text }], number },
    };
  }

  it("从 units 派生大纲：level / text / blockIndex / key 与结构层一致", () => {
    const entries = buildOutlineFromUnits([
      headingUnit("章节一", 2, 0),
      {
        kind: "paragraph",
        headingPath: ["章节一"],
        blockIndex: 1,
        contentHash: "p1",
        blockKey: "paragraph:章节一:1:p1",
      },
      headingUnit("1.1 小节", 3, 2),
    ]);
    expect(entries).toEqual([
      {
        key: "heading:章节一:0:h-0",
        level: 2,
        text: "章节一",
        blockIndex: 0,
      },
      {
        key: "heading:1.1 小节:2:h-2",
        level: 3,
        text: "1.1 小节",
        blockIndex: 2,
      },
    ]);
  });

  it("排除非标题单元与空标题文本", () => {
    const entries = buildOutlineFromUnits([
      {
        kind: "paragraph",
        headingPath: [],
        blockIndex: 0,
        contentHash: "p0",
        blockKey: "paragraph::0:p0",
      },
      {
        kind: "heading",
        headingPath: [],
        blockIndex: 1,
        contentHash: "h1",
        blockKey: "heading::1:h1",
        heading: { level: 1, runs: [{ text: "   " }] },
      },
      {
        kind: "heading",
        headingPath: [],
        blockIndex: 2,
        contentHash: "h2",
        blockKey: "heading::2:h2",
        heading: { level: 1, runs: [] },
      },
      headingUnit("有效标题", 1, 3),
    ]);
    expect(entries.map((e) => e.text)).toEqual(["有效标题"]);
  });

  it("多 run 标题拼接为完整文本", () => {
    const entries = buildOutlineFromUnits([
      {
        kind: "heading",
        headingPath: [],
        blockIndex: 0,
        contentHash: "h0",
        blockKey: "heading::0:h0",
        heading: {
          level: 2,
          runs: [{ text: "第一" }, { text: "部分" }, { text: "标题" }],
        },
      },
    ]);
    expect(entries[0].text).toBe("第一部分标题");
  });

  it("空 units 返回空大纲", () => {
    expect(buildOutlineFromUnits([])).toEqual([]);
  });

  it("heading.number 非空时前缀编号；无 number / 空白 number 保持纯文本", () => {
    const entries = buildOutlineFromUnits([
      headingUnit("小节", 2, 0, "1.1"),
      headingUnit("无编号", 2, 1),
      headingUnit("空白编号", 2, 2, "   "),
    ]);
    expect(entries.map((e) => e.text)).toEqual([
      "1.1 小节",
      "无编号",
      "空白编号",
    ]);
  });
});

describe("markDocxHeadingNodes（D3 / P1-3）", () => {
  it("按锚点给标题节点打 outline-key + heading 标记，正文不打", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p data-biaoyue-anchor="heading:甲:0:h0">甲 <span style="color: black">x</span></p>
        <p data-biaoyue-anchor="paragraph:甲:1:p1">正文 <span style="color: black">y</span></p>
      </article></section>`;
    markDocxHeadingNodes(host, [
      {
        kind: "heading",
        headingPath: ["甲"],
        blockIndex: 0,
        contentHash: "h0",
        blockKey: "heading:甲:0:h0",
        heading: { level: 1, runs: [{ text: "甲" }] },
      },
      {
        kind: "paragraph",
        headingPath: ["甲"],
        blockIndex: 1,
        contentHash: "p1",
        blockKey: "paragraph:甲:1:p1",
      },
    ]);
    const heading = host.querySelector<HTMLElement>(
      '[data-biaoyue-anchor="heading:甲:0:h0"]',
    )!;
    const body = host.querySelector<HTMLElement>(
      '[data-biaoyue-anchor="paragraph:甲:1:p1"]',
    )!;
    expect(heading.getAttribute("data-docx-outline-key")).toBe(
      "heading:甲:0:h0",
    );
    expect(heading.getAttribute("data-docx-heading")).toBe("true");
    expect(
      heading.querySelector("span")!.getAttribute("data-docx-heading"),
    ).toBe("true");
    expect(body.hasAttribute("data-docx-outline-key")).toBe(false);
    expect(body.hasAttribute("data-docx-heading")).toBe(false);
    expect(body.querySelector("span")!.hasAttribute("data-docx-heading")).toBe(
      false,
    );
  });
});
