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
  type DocxStreamManifest,
  type DocxStructureUnit,
} from "../lib/docxRender";

/**
 * 视口虚拟化导航（#3375）：
 * - 滚到底按「布局高度」映射视口片，最后一片能挂载（不再被块比例 / 近底逻辑推离）；
 * - 挂载片实测高度 > 占位估算时，贴底补偿保持滚动位置；
 * - 大纲跳转直接切虚拟窗口到目标片并即时滚动（不再逐波加载）；
 * - 视口窗口仍收敛到 center±1，片 0 常驻。
 */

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

/** 动态 scrollHeight：挂载片实测高度变化时同步反映到 scroller。 */
function stubDynamicScroller(
  body: HTMLElement,
  clientHeight: number,
  initial: number,
) {
  let height = initial;
  Object.defineProperty(body, "scrollHeight", {
    get: () => height,
    configurable: true,
  });
  Object.defineProperty(body, "clientHeight", {
    value: clientHeight,
    configurable: true,
  });
  return {
    setScrollHeight(next: number) {
      height = next;
    },
    getScrollHeight() {
      return height;
    },
  };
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

describe("DocxViewer 视口虚拟化导航（#3375）", () => {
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

  it("滚到底：按布局高度映射视口片，最后一片挂载且占位移除", async () => {
    mockTwelveSlices();
    const { container } = render(
      <DocxViewer filePath="/tmp/nav-bottom.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    // 每片占位 768（jsdom innerHeight），12 片 = 9216；视口 1000。
    stubScroller(scroller, 12 * 768, 1000);
    await waitForSlice(container, 1);

    // 直接拖到底：视口顶 = 9216-1000 = 8216 → 片 11；中心 = 8716 → 片 11。
    // 窗口 [10,11]：片 10、11 都挂载。
    scrollToRatio(scroller, 1);
    await waitForSlice(container, 11);
    await waitForSlice(container, 10);
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice-placeholder[data-slice="11"]'),
        ).toBeNull();
      },
      { timeout: 4000 },
    );
    // 片 0 常驻。
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
  }, 15000);

  it("挂载片实测高度 > 占位估算：贴底补偿保持滚动位置", async () => {
    // 只让片 11 实测 1200（占位估算 768）：delta = +432；其余片 rect 为 0，
    // recordSliceHeight 跳过，占位统一走 fallback 768，布局与 scrollHeight 一致。
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("data-slice") === "11") {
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
    const { container } = render(<DocxViewer filePath="/tmp/nav-comp.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    // 动态高度：初始按占位 768*12；每挂载一片 +432。
    const dyn = stubDynamicScroller(scroller, 1000, 12 * 768);
    await waitForSlice(container, 1);
    dyn.setScrollHeight(12 * 768 + 432);

    // 拖到底（按当前占位几何）：scrollTop = 9216-1000 = 8216。
    scrollToRatio(scroller, 1);
    const before = scroller.scrollTop;
    await waitForSlice(container, 11);
    // 挂载片 11 后实测 1200，总高 +432 → 贴底补偿把 scrollTop 推到新 max。
    dyn.setScrollHeight(12 * 768 + 432 * 2);
    await waitFor(
      () => {
        expect(scroller.scrollTop).toBeGreaterThan(before);
      },
      { timeout: 4000 },
    );
    // 补偿后应贴底：max = 总高 - 1000。
    expect(scroller.scrollTop).toBe(dyn.getScrollHeight() - 1000);
  }, 15000);

  it("大纲直跳：切窗口到目标片并即时滚动，不平滑、不逐波加载", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    // 片 8 覆盖 14 块（与 fixture DOM 顶层块数一致，锚点才能对位）；
    // heading「远章」blockIndex 24 → 片 8（远片，初始未挂载）。
    const farManifest = manifestFor(
      Array.from({ length: 12 }, (_, i) => ({
        index: i,
        blockCount: i === 8 ? 14 : 3,
        blockIndexStart: i === 8 ? 24 : i * 3,
      })),
    );
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: 24 + i,
        contentHash: `b${24 + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${24 + i}:b${24 + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    mockStream({
      docx_stream_manifest: () => Promise.resolve(farManifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const scrollIntoView = vi.fn();
    vi.stubGlobal("HTMLElement", HTMLElement);
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];

    const { container } = render(<DocxViewer filePath="/tmp/nav-jump.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 12 * 768, 1000);
    await waitForSlice(container, 1);

    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    target.click();

    // 目标片 8 挂载（窗口直接切到 8，不再逐波 0..8）。
    await waitForSlice(container, 8);
    // 即时滚动：scrollIntoView 被调用且无 smooth。
    expect(scrollIntoView).toHaveBeenCalled();
    const arg = scrollIntoView.mock.calls[0]?.[0] as
      ScrollIntoViewOptions | undefined;
    expect(arg).toEqual({ block: "start" });
    expect(arg).not.toHaveProperty("behavior");

    // 再 dispatch scroll：目标片仍在窗口内保持挂载（未被 IO 立即卸载）。
    scrollToRatio(scroller, 0.67);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(
      container.querySelector('.docx-slice[data-slice="8"]'),
    ).not.toBeNull();
  }, 15000);

  it("初始片挂载在途时点远片大纲：旧占位 IO 触发不得反抢窗口、不得取消目标（#3382）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const farManifest = manifestFor(
      Array.from({ length: 12 }, (_, i) => ({
        index: i,
        blockCount: i === 8 ? 14 : 3,
        blockIndexStart: i === 8 ? 24 : i * 3,
      })),
    );
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: 24 + i,
        contentHash: `b${24 + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${24 + i}:b${24 + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    // 片 1 挂载在途（测试手动放行），其余片立即返回。
    let releaseSlice1: () => void = () => {};
    const slice1Gate = new Promise<void>((resolve) => {
      releaseSlice1 = resolve;
    });
    mockStream({
      docx_stream_manifest: () => Promise.resolve(farManifest),
      docx_stream_slice: (args) => {
        if (args?.index === 1)
          return slice1Gate.then(() => fixtureBytes.slice().buffer);
        return Promise.resolve(fixtureBytes.slice().buffer);
      },
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];

    const { container } = render(<DocxViewer filePath="/tmp/nav-race.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 12 * 768, 1000);
    // 触发片 1 挂载（在途）。
    await waitFor(() => {
      expect(
        container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
      ).not.toBeNull();
    });

    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    target.click();
    await new Promise((r) => setTimeout(r, 100));

    // 点击后立即预滚到目标片顶部（#3382 立即响应）：片 8 占位顶 = 8×768，
    // 在 stub 几何下可设置成功（clamp 后仍 > 0）。
    expect(scroller.scrollTop).toBeGreaterThan(0);
    // 片 1 挂载仍在途（未放行）：其占位必须保留，不得提前卸载。
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).not.toBeNull();

    // 旧片 1 的占位被卸载后若进入视口，IO 回调触发：窗口外占位必须被忽略，
    // 不得把窗口反抢回片 1、不得取消目标片 8。
    const placeholder1 = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="1"]',
    );
    if (placeholder1) {
      MockIntersectionObserver.instances[0]?.trigger(placeholder1, true);
    }
    // 放行在途的片 1：旧片完成后 pumpSliceQueue 必须继续调度新窗口队列。
    releaseSlice1?.();
    await new Promise((r) => setTimeout(r, 300));
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="8"]'),
        ).not.toBeNull();
      },
      { timeout: 6000 },
    );
    expect(scrollIntoView).toHaveBeenCalled();
  }, 15000);

  it("窗口内占位进入视口触发重挂（#3375 既有契约）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/nav-io2.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    stubScroller(body!, 12 * 768, 1000);
    await waitForSlice(container, 1);
    const observer = MockIntersectionObserver.instances[0];
    // 滚到片 4：窗口 [3,5]，片 2 卸载为占位。
    scrollToRatio(body!, 0.4);
    await waitForSlice(container, 4);
    const placeholder2 = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="2"]',
    );
    expect(placeholder2).not.toBeNull();
    // 窗口收敛后片 2 已在窗口外；滚回片 1 附近使窗口覆盖片 2 后，占位重挂。
    scrollToRatio(body!, 0.1);
    await waitForSlice(container, 2);
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="2"]'),
    ).toBeNull();
    expect(observer.targets.size).toBeGreaterThan(0);
  }, 15000);

  it("窗口外占位进入视口不反抢窗口、不重挂（#3382）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/nav-io.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);
    const observer = MockIntersectionObserver.instances[0];
    // 初始窗口 [0,1]：片 2 在窗口外。
    const placeholder2 = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="2"]',
    );
    expect(placeholder2).not.toBeNull();
    observer.trigger(placeholder2!, true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="2"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
  }, 15000);

  it("视口窗口收敛：滚到中部挂载 center±1、卸载窗口外片、片 0 常驻", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/nav-win.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    const scroller = body!;
    stubScroller(scroller, 12 * 768, 1000);
    await waitForSlice(container, 1);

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
  }, 15000);
});
