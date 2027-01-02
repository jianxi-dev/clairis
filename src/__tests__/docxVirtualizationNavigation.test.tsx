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
import DocxViewer, {
  __docxTestHooks,
  readDomSliceRects,
} from "../components/Content/DocxViewer";
import {
  __resetDocxOutlineCountersForTests,
  applyUnitsToSliceElementChunked,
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

  it("片 0 大纲跳转：片 1 已挂载时仍找到片 0 锚点并滚动（#3442）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const manifest = manifestFor(
      Array.from({ length: 12 }, (_, i) => ({
        index: i,
        blockCount: i === 0 ? 14 : 3,
        blockIndexStart: i === 0 ? 0 : 14 + (i - 1) * 3,
      })),
    );
    const units: DocxStructureUnit[] = Array.from({ length: 14 }, (_, i) => ({
      kind: i === 0 ? ("heading" as const) : ("paragraph" as const),
      headingPath: ["片零标题"],
      blockIndex: i,
      contentHash: `b${i}`,
      blockKey:
        i === 0 ? "heading:片零标题:0:b0" : `paragraph:片零标题:${i}:b${i}`,
      ...(i === 0
        ? { heading: { level: 1, runs: [{ text: "片零标题" }] } }
        : { paragraph: { runs: [{ text: `片零段落 ${i}` }] } }),
    }));
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(units),
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const { container } = render(
      <DocxViewer filePath="/tmp/nav-slice0.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);

    body.classList.remove("docx-slice");

    const slice0Anchors = Array.from(
      body.querySelectorAll("[data-biaoyue-anchor]"),
    ).filter((el) => !el.closest(".docx-slice[data-slice]"));
    expect(slice0Anchors).toHaveLength(14);

    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    target.click();

    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ block: "start" });
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(
      lines.some(
        (line) =>
          line.includes("[docx-jump] JUMP") && line.includes('"slice":0'),
      ),
    ).toBe(true);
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
    // 初始窗口 [0,1]：片 2 在窗口外。#3425 后片 2–3 会被空闲预取挂载（上限
    // 2 片 / 空闲周期，#3457 从 4 回退；渲染挪进空闲窗口），故取窗口外且未被
    // 预取的片 6 作 IO 反抢探针。
    const placeholder6 = container.querySelector<HTMLElement>(
      '.docx-slice-placeholder[data-slice="6"]',
    );
    expect(placeholder6).not.toBeNull();
    observer.trigger(placeholder6!, true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // IO 回调不得把窗口反抢回片 6：片 6 仍挂载，窗口仍 [0,1]，片 0 常驻。
    expect(container.querySelector('.docx-slice[data-slice="6"]')).toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="6"]'),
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
    // 窗口 [3,5] + 片 0 常驻 + 空闲预取的片 2（上限 2，#3457 从 4 回退）。
    expect(container.querySelectorAll(".docx-slice[data-slice]").length).toBe(
      4,
    );
  }, 15000);
});

/**
 * 大纲跳转落位竞态（#3423）。
 *
 * 夹具 DOM 有 14 个顶层块；片 8 覆盖块 24..37（14 个结构单元），锚点可完整对位，
 * 目标标题「远章」在片 8 首块。其余片仅覆盖少量块用于窗口几何。
 */
describe("DocxViewer 大纲跳转落位（#3423）", () => {
  const TARGET_TEXT = "远章";
  const TARGET_KEY = "heading:远章:24:b24";
  const TARGET_BLOCK = 24;

  const jumpManifest = () =>
    manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);

  const farUnits: DocxStructureUnit[] = Array.from({ length: 14 }, (_, i) => ({
    kind: i === 0 ? "heading" : "paragraph",
    headingPath: [TARGET_TEXT],
    blockIndex: TARGET_BLOCK + i,
    contentHash: `b${TARGET_BLOCK + i}`,
    blockKey:
      i === 0
        ? TARGET_KEY
        : `paragraph:${TARGET_TEXT}:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
    ...(i === 0
      ? { heading: { level: 1, runs: [{ text: TARGET_TEXT }] } }
      : {
          paragraph: {
            runs: [{ text: `段落 ${TARGET_BLOCK + i}` }],
          },
        }),
  }));

  function mockJumpStream(
    sliceImpl?: (args?: Record<string, unknown>) => unknown,
  ) {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(jumpManifest()),
      docx_stream_slice:
        sliceImpl ?? (() => Promise.resolve(fixtureBytes.slice().buffer)),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
  }

  async function renderJumpViewer(path: string) {
    const rendered = render(<DocxViewer filePath={path} />);
    const { container } = rendered;
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    return { ...rendered, body, target };
  }

  it("滚动窗口 churn 不驱逐 pending 目标：远片仍挂载并滚到锚点（JUMP/MARK 探针）", async () => {
    let releaseSlice8: () => void = () => {};
    const slice8Gate = new Promise<void>((resolve) => {
      releaseSlice8 = resolve;
    });
    let slice8Requested = false;
    mockJumpStream((args) => {
      if (Number(args?.index) === 8) {
        slice8Requested = true;
        return slice8Gate.then(() => fixtureBytes.slice().buffer);
      }
      return Promise.resolve(fixtureBytes.slice().buffer);
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body, target } = await renderJumpViewer(
      "/tmp/j3423-churn.docx",
    );

    // 先滚到中部（片 4），让窗口脱离片 8。
    scrollToRatio(body, 0.4);
    await waitForSlice(container, 4);
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="8"]'),
    ).not.toBeNull();

    target.click();
    await waitFor(() => {
      expect(slice8Requested).toBe(true);
    });
    // 目标片挂载在途时，模拟程序化滚动 / 邻片补偿触发的 onScroll 窗口 churn。
    scrollToRatio(body, 0.95);
    await new Promise((resolve) => setTimeout(resolve, 30));
    releaseSlice8();
    await waitForSlice(container, 8);
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ block: "start" });

    // 整窗（目标 ±1）都应补齐，避免邻片占位留下整块空白。
    await waitForSlice(container, 7);
    await waitForSlice(container, 9);

    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("[docx-jump] JUMP"))).toBe(true);
    expect(lines.some((line) => line.includes("[docx-jump] MARK"))).toBe(true);
  }, 15000);

  it("落位复核：等 ±1 邻片挂载完成后漂移才补滚一次，且不循环", async () => {
    let releaseSlice9: () => void = () => {};
    const slice9Gate = new Promise<void>((resolve) => {
      releaseSlice9 = resolve;
    });
    let slice9Requested = false;
    mockJumpStream((args) => {
      if (Number(args?.index) === 9) {
        slice9Requested = true;
        return slice9Gate.then(() => fixtureBytes.slice().buffer);
      }
      return Promise.resolve(fixtureBytes.slice().buffer);
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    // 目标锚点被邻片挂载推到视口 600px 处（漂出顶部 0.3 屏落位区）。
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute?.("data-biaoyue-anchor") === TARGET_KEY) {
          return {
            x: 0,
            y: 0,
            top: 600,
            left: 0,
            right: 600,
            bottom: 620,
            width: 600,
            height: 20,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return originalRect.call(this);
      },
    );
    const { container, target } = await renderJumpViewer(
      "/tmp/j3423-recorrect.docx",
    );

    target.click();
    await waitForSlice(container, 8);
    await waitForSlice(container, 7);
    await waitFor(() => {
      expect(slice9Requested).toBe(true);
    });
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });
    // 邻片 9 尚未挂载：窗口未落定，复核不应提前补滚。
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    releaseSlice9();
    await waitForSlice(container, 9);
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    });
    // 有界：只补滚一次，不因仍处于漂移位置而循环。
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("[docx-jump] RECORRECT"))).toBe(
      true,
    );
  }, 15000);

  it("跳转整窗优先挂载：pending 与落位复核阶段邻片绕过交互暂停；非优先片不绕过（#3423/#3440）", async () => {
    mockJumpStream();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, target } = await renderJumpViewer(
      "/tmp/j3423-priority.docx",
    );
    /** 从 MOUNT 探针日志解析各片是否挂载过。 */
    function mountedSet(): Set<number> {
      const set = new Set<number>();
      for (const call of info.mock.calls) {
        const line = String(call[0]);
        if (!line.includes("[docx-perf] MOUNT")) continue;
        const slice = Number(/\"slice\":(\d+)/.exec(line)?.[1]);
        if (Number.isInteger(slice)) set.add(slice);
      }
      return set;
    }
    // 每隔 40ms 触发一次 pointerdown，持续刷新交互暂停门禁（250ms 才解除）。
    // pointerdown 不进入滚动静默窗口（#3438），故 pending 目标片阶段仍验证
    // 「绕过交互暂停」；滚动静默门禁由专门的 #3438 用例覆盖。
    const keepPaused = setInterval(() => {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    }, 40);
    try {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      target.click();
      // pending 目标片 8 与其邻片 7 在 pending 阶段挂载（绕过交互暂停）。
      await waitForSlice(container, 8);
      await waitForSlice(container, 7);
      // #3440：落位复核阶段（targetMounted=true）邻片 9 是视口优先片，仍须挂载
      // （否则旧窗已卸载、新窗未挂 = 黑屏）。
      await waitForSlice(container, 9);
      // 非优先后台片 10（idle 预取候选）不得绕过交互暂停。
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(mountedSet().has(10)).toBe(false);
    } finally {
      clearInterval(keepPaused);
    }
    // 停手后交互暂停解除，idle 预取片 10 才挂载。
    await waitFor(() => {
      expect(mountedSet().has(10)).toBe(true);
    });
  }, 15000);

  it("失败片自动重试一次：首次失败后重挂成功，不留永久空白", async () => {
    let slice1Calls = 0;
    const invalidDocx = new Uint8Array([0, 1, 2, 3, 4, 5]);
    mockJumpStream((args) => {
      if (Number(args?.index) === 1) {
        slice1Calls += 1;
        if (slice1Calls === 1) {
          return Promise.resolve(invalidDocx.slice().buffer);
        }
      }
      return Promise.resolve(fixtureBytes.slice().buffer);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(
      <DocxViewer filePath="/tmp/j3423-retry.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);
    expect(slice1Calls).toBe(2);
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).toBeNull();
  }, 15000);

  it("失败片重试后仍失败：占位显示可见错误态，不留永久空白", async () => {
    let slice1Calls = 0;
    const invalidDocx = new Uint8Array([0, 1, 2, 3, 4, 5]);
    mockJumpStream((args) => {
      if (Number(args?.index) === 1) {
        slice1Calls += 1;
        return Promise.resolve(invalidDocx.slice().buffer);
      }
      return Promise.resolve(fixtureBytes.slice().buffer);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(
      <DocxViewer filePath="/tmp/j3423-failed.docx" />,
    );
    await waitFor(() => {
      const placeholder = container.querySelector<HTMLElement>(
        '.docx-slice-placeholder[data-slice="1"]',
      );
      expect(placeholder?.getAttribute("data-render-failed")).toBe("true");
      expect(placeholder?.textContent).toContain("渲染失败");
    });
    expect(slice1Calls).toBe(2);
    expect(container.querySelector('.docx-slice[data-slice="1"]')).toBeNull();
  }, 15000);
});

/**
 * 有界空闲预取（#3425）。
 *
 * 大文档（> VIRTUAL_WINDOW_FULL_LIMIT）打开后窗口只挂 [0,1]；挂载完成、队列
 * 排空后经 scheduleIdle 预取「已挂载窗口最高片 + 1」的相邻片，上限 2 片 /
 * 空闲周期（#3457 从 4 回退：4 片让大纲点击前的空闲预取占住主线程，点击
 * 响应被拖慢）。交互（scroll / wheel / pointerdown）清零额度并取消已调度的
 * 空闲回调，故连续滚动不会累积成无界续排（#3203 的根因）。
 *
 * 夹具：12 片（> 8），每片 3 块；片 0 常驻，初始窗口 [0,1]。
 */
describe("DocxViewer 有界空闲预取（#3425）", () => {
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

  /** 取已渲染的真实片序号（升序）。 */
  function mountedIndexes(container: HTMLElement): number[] {
    return Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => Number(el.getAttribute("data-slice")))
      .filter((n) => Number.isInteger(n))
      .sort((a, b) => a - b);
  }

  /** docx_stream_slice 的调用序号序列（含首帧片 0）。 */
  function sliceInvokeIndexes(): number[] {
    return invokeMock.mock.calls
      .filter(([cmd]) => cmd === "docx_stream_slice")
      .map(([, args]) =>
        Number((args as { index?: number } | undefined)?.index),
      );
  }

  async function renderIdleViewer(path: string) {
    const rendered = render(<DocxViewer filePath={path} />);
    const { container } = rendered;
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    // 首帧片 0 + 初始窗口片 1。
    await waitForSlice(container, 1);
    return { ...rendered, body };
  }

  it("有界空闲预取：初始窗口挂载完成 + 空闲后只预取相邻下一片（maxMounted+1）", async () => {
    mockTwelveSlices();
    const { container } = await renderIdleViewer("/tmp/idle-a.docx");
    // 初始窗口 [0,1]。
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 空闲一个调度周期：预取片 2（相邻），不跳号、不预取片 3。
    await waitForSlice(container, 2);
    expect(mountedIndexes(container)).toEqual([0, 1, 2]);

    // 再空闲一个周期：预取片 3（本周期第 2 片）。
    await waitForSlice(container, 3);
    expect(mountedIndexes(container)).toEqual([0, 1, 2, 3]);
  }, 15000);

  it("有界上限：单个空闲周期最多预取 2 片，第 3 片须等新的交互 + 空闲周期", async () => {
    mockTwelveSlices();
    const { container, body } = await renderIdleViewer("/tmp/idle-cap.docx");

    // 一个空闲周期内连挂片 2、3（达上限 2，#3457 从 4 回退）。
    await waitForSlice(container, 2);
    await waitForSlice(container, 3);
    expect(mountedIndexes(container)).toEqual([0, 1, 2, 3]);

    // 上限已耗尽：继续空闲不得挂片 4。
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(container.querySelector('.docx-slice[data-slice="4"]')).toBeNull();
    expect(mountedIndexes(container)).toEqual([0, 1, 2, 3]);

    // 新的交互 + 空闲周期：额度清零后解锁，片 4 才挂。
    scrollToRatio(body, 0.2);
    await waitForSlice(container, 4);
    expect(mountedIndexes(container)).toEqual([0, 1, 2, 3, 4]);
  }, 15000);

  it("交互取消预取：空闲回调在途时 dispatch 滚动，已调度的相邻片不挂载", async () => {
    mockTwelveSlices();
    const { container, body } = await renderIdleViewer("/tmp/idle-cancel.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);
    // 片 2 在 waitForSlice(1) 后即被 idle 预取挂载并写入缓存（lookahead 用测试
    // 注入的 rIC=setTimeout(0)，250ms 静默延迟失效）。清掉片 HTML 缓存让片 2 重新
    // 成为「未缓存候选」，从而验证「滚动期间门禁挡住预取、停手后新周期恢复预取」
    // （否则 #3529 的缓存跳过会让片 2 不再挂载，掩盖本用例要验证的门禁语义）。
    __docxTestHooks.clearSliceHtmlCache();
    // 清缓存后片 2/3 仍在 DOM 且会被 backfill 的 120/400ms 补偿重新缓存；先滚回
    // 顶部让它们卸载（卸载不写缓存），确保停手时片 2 仍是未缓存候选。
    scrollToRatio(body, 0);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });

    // 在空闲回调触发前 dispatch 滚动：pause() 清零额度并取消已调度的空闲回调。
    // 连续滚动使交互暂停门禁一直生效，预取片不得挂载。
    const keepScrolling = setInterval(
      () => body.dispatchEvent(new Event("scroll")),
      40,
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
      expect(mountedIndexes(container)).toEqual([0, 1]);
    } finally {
      clearInterval(keepScrolling);
    }

    // 停手 250ms 后交互暂停解除，新空闲周期重新获得额度，片 2 挂载。
    await waitForSlice(container, 2);
    expect(mountedIndexes(container)).toContain(2);
  }, 15000);

  it("#3203 守卫保留：连续滚动期间不无界续排，只有视口优先片绕过暂停", async () => {
    mockTwelveSlices();
    const { container, body } = await renderIdleViewer("/tmp/idle-3203.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 持续滚动（每 40ms 一次）期间：队列不得被空闲预取偷偷续排到片 2 / 3。
    // 交互暂停门禁生效时 scheduleIdleLookahead 直接 return，故无后台续排。
    const keepScrolling = setInterval(
      () => body.dispatchEvent(new Event("scroll")),
      40,
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
      expect(mountedIndexes(container)).toEqual([0, 1]);
    } finally {
      clearInterval(keepScrolling);
    }

    // 停手后空闲额度恢复：片 2 被调度（有界，不再退回 #3203 的无界续排）。
    await waitFor(() => {
      expect(sliceInvokeIndexes()).toContain(2);
    });
  }, 15000);

  it("#3529：已缓存片出窗后不再被 idle 预取挂回（消除 cache-hit churn）", async () => {
    mockTwelveSlices();
    // 探针 spy：AGENTS.md 要求新增门禁（缓存跳过）必须证明被执行。
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderIdleViewer("/tmp/idle-3529.docx");
    // 片 2 首次 idle 预取挂载并写入缓存。
    await waitForSlice(container, 2);
    expect(mountedIndexes(container)).toContain(2);
    const invokeCountAfterFirstMount = sliceInvokeIndexes().filter(
      (i) => i === 2,
    ).length;
    expect(invokeCountAfterFirstMount).toBe(1);

    // 在顶部触发 scroll：窗口收敛到 [0,1]，窗口外的片 2 卸载（缓存条目保留）。
    scrollToRatio(body, 0);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });

    // 停手后的新空闲周期：候选片 = maxMounted+1 = 2 已缓存 → 必须跳过，不得
    // 再 cache-hit 挂回窗口外（修复前会周期性挂回/卸载 = churn）。
    for (let i = 0; i < 3; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    // 片 2 的 docx_stream_slice 调用次数仍为 1（未再挂载）。
    expect(sliceInvokeIndexes().filter((i) => i === 2)).toHaveLength(1);
    // 门禁命中证据：IDLE_SKIP_CACHED 探针至少输出一次（证明缓存跳过分支真跑到）。
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(
      lines.some((line) => line.includes("[docx-perf] IDLE_SKIP_CACHED")),
    ).toBe(true);
    info.mockRestore();
  }, 15000);
});

/**
 * 滚动卡顿修复（#3438）。
 *
 * 真机 33MB docx 滚动仍卡顿的根因：滚动途中（含事件间隙 > 100ms）仍同步挂载
 * 分片，300–630ms 的主线程占用直接卡住滚动。修复：
 * - 滚动静默门禁：scroll/wheel/touchstart/touchmove 后 ~150ms 内不得启动任何
 *   挂载（含 scroll-priority 与 idle 预取），唯一例外是 pending 大纲目标片；
 * - #3424 回归修复：只有 pending 目标片未挂载阶段绕过暂停/静默门禁，落位复核
 *   阶段（targetMounted=true）不再绕过；
 * - #3425 空闲预取修复：lookahead 用 250ms 静默延迟；额度只在真正的新空闲
 *   周期（停手 250ms）重置，不再每个滚动事件清零；滚动静默期内不调度。
 *
 * 夹具：12 片（> 8），每片 3 块；片 0 常驻，初始窗口 [0,1]。
 */
describe("DocxViewer 滚动静默门禁（#3438）", () => {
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

  function mountedIndexes(container: HTMLElement): number[] {
    return Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => Number(el.getAttribute("data-slice")))
      .filter((n) => Number.isInteger(n))
      .sort((a, b) => a - b);
  }

  async function renderViewer(path: string) {
    const rendered = render(<DocxViewer filePath={path} />);
    const { container } = rendered;
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    return { ...rendered, body };
  }

  /** 以固定间隔持续派发 scroll，覆盖「含间隙 > 100ms」的滚动节奏。 */
  function startScrolling(body: HTMLElement, intervalMs: number) {
    const timer = setInterval(
      () => body.dispatchEvent(new Event("scroll")),
      intervalMs,
    );
    return timer;
  }

  it("滚动期间不启动任何挂载（含间隙 > 100ms）；停手 ~150ms 后恢复", async () => {
    mockTwelveSlices();
    const { container, body } = await renderViewer("/tmp/q3438-a.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 滚动节奏 120ms 一次（> 100ms 旧 idle 回退间隔，验证门禁按 quiet 窗口而非
    // 事件间隔生效）：静默期内不得挂载任何片。
    body.dispatchEvent(new Event("scroll"));
    const keepScrolling = startScrolling(body, 120);
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
      expect(mountedIndexes(container)).toEqual([0, 1]);
    } finally {
      clearInterval(keepScrolling);
    }

    // 停手 ~150ms 后 quiet 定时器恢复调度，片 2 挂载。
    await waitForSlice(container, 2);
  }, 15000);

  it("wheel 事件同样延长静默窗口：滚动输入期间不挂载，停手 ~150ms 后恢复", async () => {
    mockTwelveSlices();
    const { container, body } = await renderViewer("/tmp/q3438-wheel.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    body.dispatchEvent(new Event("wheel"));
    const keepWheeling = setInterval(
      () => body.dispatchEvent(new Event("wheel")),
      80,
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
      expect(mountedIndexes(container)).toEqual([0, 1]);
    } finally {
      clearInterval(keepWheeling);
    }

    await waitForSlice(container, 2);
  }, 15000);

  it("#3440：滚动静默期视口优先片仍挂载（旧窗已卸载，不挂即黑屏）", async () => {
    mockTwelveSlices();
    const { container, body } = await renderViewer("/tmp/q3438-b.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 先启动持续滚动，再滚到中下部（片 2 进入窗口但未挂载）：onScroll 会把它
    // 标为 scroll-priority 插队。#3440：静默门禁只挡后台 / 非优先挂载，视口
    // 优先片必须仍挂载——否则旧窗已卸载、新窗未挂，视口只剩占位 = 黑屏。
    const keepScrolling = startScrolling(body, 60);
    try {
      scrollToRatio(body, 0.25);
      await waitForSlice(container, 2);
    } finally {
      clearInterval(keepScrolling);
    }
    expect(
      container.querySelector('.docx-slice[data-slice="2"]'),
    ).not.toBeNull();
  }, 15000);

  it("#3440：滚动静默期仍挡后台空闲预取（非优先挂载不得绕过门禁）", async () => {
    mockTwelveSlices();
    const { container, body } = await renderViewer("/tmp/q3438-b2.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);
    // 片 2 在 waitForSlice(1) 后即被 idle 预取挂载并缓存（测试注入 rIC 使 250ms
    // 静默延迟失效）。清缓存让片 2 成为未缓存候选，使「停手后新周期预取片 2」
    // 可作为门禁恢复的直接断言（否则 #3529 缓存跳过会掩盖恢复语义）。
    __docxTestHooks.clearSliceHtmlCache();
    // 清缓存后片 2/3 仍在 DOM 且会被 backfill 补偿重新缓存；先滚回顶部让它们
    // 卸载（卸载不写缓存），确保停手时片 2 仍是未缓存候选。
    scrollToRatio(body, 0);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });

    // 不改变滚动几何（不触发 reconcile 的窗口优先片），只持续滚动：片 2 只能
    // 由 idle 预取挂载，属后台 / 非优先，静默门禁必须挡住。
    const keepScrolling = startScrolling(body, 60);
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
      expect(mountedIndexes(container)).toEqual([0, 1]);
    } finally {
      clearInterval(keepScrolling);
    }

    // 停手 ~150ms 后 quiet 定时器恢复调度，空闲预取才挂片 2。
    await waitForSlice(container, 2);
  }, 15000);

  it("空闲预取：滚动期间不调度，额度不被滚动事件清零，新空闲周期恢复 ≤2", async () => {
    mockTwelveSlices();
    const { container, body } = await renderViewer("/tmp/q3438-c.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 先让一个空闲周期预取 2 片（达上限，#3457 从 4 回退）。lookahead 用 250ms
    // 静默延迟，故每片都需 waitForSlice 等待其调度完成。
    await waitForSlice(container, 2);
    await waitForSlice(container, 3);
    expect(mountedIndexes(container)).toEqual([0, 1, 2, 3]);

    // 额度已耗尽：继续空闲不得挂片 4。
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(container.querySelector('.docx-slice[data-slice="4"]')).toBeNull();

    // 持续滚动：额度不得被滚动事件清零（#3438 修复重点），片 4 仍不得挂载。
    const keepScrolling = startScrolling(body, 60);
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(container.querySelector('.docx-slice[data-slice="4"]')).toBeNull();
    } finally {
      clearInterval(keepScrolling);
    }

    // 停手 250ms 后新空闲周期重置额度。片 2–3 已缓存会被 #3529 跳过（churn 已消除），
    // 故清掉片 HTML 缓存让片 2 重新成为「未缓存候选」，验证额度重置后 idle 预取
    // 仍能挂载未缓存的相邻片（保留 #3438 额度恢复语义）。清缓存后片 2/3 仍在
    // DOM 且会被 backfill 补偿重新缓存，先滚回顶部卸载（卸载不写缓存）。
    __docxTestHooks.clearSliceHtmlCache();
    scrollToRatio(body, 0);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });
    await waitFor(() => {
      expect(
        container.querySelector('.docx-slice[data-slice="2"]'),
      ).not.toBeNull();
    });
  }, 15000);

  it("#3440：落位复核阶段（targetMounted=true）非优先后台片仍不绕过静默/暂停", async () => {
    // 复用 #3423 的跳转夹具：目标片 8 未挂载，跳转后进入 pending → 落位复核。
    // #3440 后视口优先邻片（7/9）须挂载（否则黑屏），故本用例改用「非优先后台
    // 片」验证回归：落位复核阶段 jumpNeedsMount 转 false 后，idle 预取的窗口外
    // 片（10）仍不得绕过滚动静默 / 交互暂停。
    const TARGET_BLOCK = 24;
    const jumpManifest = manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: TARGET_BLOCK + i,
        contentHash: `b${TARGET_BLOCK + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    mockStream({
      docx_stream_manifest: () => Promise.resolve(jumpManifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderViewer("/tmp/q3438-d.docx");
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;

    /** 从 MOUNT 探针日志解析各片挂载时刻（ms）。 */
    function mountTimes(): Map<number, number> {
      const map = new Map<number, number>();
      for (const call of info.mock.calls) {
        const line = String(call[0]);
        if (!line.includes("[docx-perf] MOUNT")) continue;
        const slice = Number(/\"slice\":(\d+)/.exec(line)?.[1]);
        const at = Date.parse(/\[([^\]]+)\]/.exec(line)?.[1] ?? "");
        if (Number.isInteger(slice) && Number.isFinite(at) && !map.has(slice)) {
          map.set(slice, at);
        }
      }
      return map;
    }

    // 持续 wheel 同时压住滚动静默门禁（scrollingRef）与交互暂停（pause），且不
    // 改滚动几何 / 虚拟窗口。点击跳转后 pending 阶段目标片 8 仍挂载（pending 是
    // 门禁例外）；落位复核阶段（targetMounted=true）jumpNeedsMount 转 false。
    const keepScrolling = setInterval(() => {
      body.dispatchEvent(new Event("wheel"));
    }, 40);
    try {
      body.dispatchEvent(new Event("wheel"));
      target.click();
      // 视口优先片（目标 8 与邻片 7/9）须挂载——#3440：不挂即黑屏。
      await waitFor(() => {
        const times = mountTimes();
        expect(times.has(8)).toBe(true);
        expect(times.has(7)).toBe(true);
        expect(times.has(9)).toBe(true);
      });
      // 非优先后台片 10（idle 预取候选，窗口 [7,9] 之外）仍不得绕过门禁。
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mountTimes().has(10)).toBe(false);
    } finally {
      clearInterval(keepScrolling);
    }
    // 停手后交互暂停 / 静默解除，idle 预取片 10 才挂载。
    await waitFor(() => {
      expect(mountTimes().has(10)).toBe(true);
    });
  }, 15000);

  it("大纲跳转目标片不受滚动静默门禁阻塞：pending 目标仍挂载并 MARK", async () => {
    // 目标片 8 未挂载；点击跳转后立刻持续滚动，pending 目标片必须仍挂载。
    const TARGET_BLOCK = 24;
    const jumpManifest = manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: TARGET_BLOCK + i,
        contentHash: `b${TARGET_BLOCK + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    mockStream({
      docx_stream_manifest: () => Promise.resolve(jumpManifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderViewer("/tmp/q3438-e.docx");
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;

    target.click();
    // 点击后立刻持续滚动：pending 目标片 8 是滚动静默门禁的唯一例外，必须挂载。
    const keepScrolling = startScrolling(body, 60);
    try {
      await waitForSlice(container, 8);
    } finally {
      clearInterval(keepScrolling);
    }
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("[docx-jump] MARK"))).toBe(true);
  }, 15000);

  it("#3440：跳转落位后邻片在滚动静默期挂载，不等 2s fallback（无黑屏）", async () => {
    // 目标片 8 未挂载。点击跳转后持续滚动：pending 阶段片 8 挂载并清 pending，
    // 随后 scrollIntoView 触发 scroll（scrollingRef=true）。#3440：reconcile 把
    // 邻片 7/9 标为视口优先，必须仍挂载——否则旧窗已卸载、新窗未挂，视口只剩
    // 占位 = 黑屏；且不得等 armJumpFallback 的 2s 兜底。
    const TARGET_BLOCK = 24;
    const jumpManifest = manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: TARGET_BLOCK + i,
        contentHash: `b${TARGET_BLOCK + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    mockStream({
      docx_stream_manifest: () => Promise.resolve(jumpManifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderViewer("/tmp/q3440-neighbor.docx");
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });
    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;

    /** 从 MOUNT 探针日志解析各片挂载时刻（ms）。 */
    function mountTimes(): Map<number, number> {
      const map = new Map<number, number>();
      for (const call of info.mock.calls) {
        const line = String(call[0]);
        if (!line.includes("[docx-perf] MOUNT")) continue;
        const slice = Number(/\"slice\":(\d+)/.exec(line)?.[1]);
        const at = Date.parse(/\[([^\]]+)\]/.exec(line)?.[1] ?? "");
        if (Number.isInteger(slice) && Number.isFinite(at) && !map.has(slice)) {
          map.set(slice, at);
        }
      }
      return map;
    }

    target.click();
    // 点击后立刻持续滚动，压住 scrollingRef 与 interactionPause。
    const keepScrolling = startScrolling(body, 60);
    try {
      // 邻片 7/9 是视口优先片，须在远小于 2s fallback 的时间内挂载。
      await waitFor(() => {
        const times = mountTimes();
        expect(times.has(8)).toBe(true);
        expect(times.has(7)).toBe(true);
        expect(times.has(9)).toBe(true);
      });
      const times = mountTimes();
      const gap = (times.get(9) as number) - (times.get(8) as number);
      expect(gap).toBeLessThan(1500);
    } finally {
      clearInterval(keepScrolling);
    }
  }, 15000);
});

/**
 * 在途挂载抢占（#3446）。
 *
 * 真机 33MB docx 点大纲后约 1.2s 黑屏的根因：单挂载槽（sliceMountingRef）被
 * 在途 idle 预取的 `await invoke`（ipcMs 34–630ms）占住，期间大纲跳转无法启动
 * 目标片挂载；IPC 回来后 idle 片还要跑 100–385ms 同步渲染，跳转目标只能干等。
 * 修复：IPC 等待结束后、同步渲染前检查抢占，后台挂载主动让路。
 *
 * 夹具：12 片（> 8，虚拟化生效），片 0 常驻，初始窗口 [0,1]。
 */
describe("DocxViewer 在途挂载抢占（#3446）", () => {
  const SLICES = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));

  function mockTwelveSlices(
    sliceImpl?: (args?: Record<string, unknown>) => unknown,
  ) {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor(SLICES)),
      docx_stream_slice:
        sliceImpl ?? (() => Promise.resolve(fixtureBytes.slice().buffer)),
    });
  }

  function mountedIndexes(container: HTMLElement): number[] {
    return Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => Number(el.getAttribute("data-slice")))
      .filter((n) => Number.isInteger(n))
      .sort((a, b) => a - b);
  }

  async function renderViewer(path: string) {
    const rendered = render(<DocxViewer filePath={path} />);
    const { container } = rendered;
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    return { ...rendered, body };
  }

  /** 等空闲预取片 2 的 docx_stream_slice 真正发出（在途）。 */
  async function waitForInFlightSlice2() {
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(
          ([cmd, args]) =>
            cmd === "docx_stream_slice" &&
            (args as { index?: number } | undefined)?.index === 2,
        ),
      ).toBe(true);
    });
  }

  it("在途 idle 预取被大纲跳转抢占：目标片立即挂载并 MARK，idle 片不渲染（无黑屏）", async () => {
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const TARGET_BLOCK = 24;
    const jumpManifest = manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);
    const farUnits: DocxStructureUnit[] = Array.from(
      { length: 14 },
      (_, i) => ({
        kind: i === 0 ? "heading" : "paragraph",
        headingPath: ["远章"],
        blockIndex: TARGET_BLOCK + i,
        contentHash: `b${TARGET_BLOCK + i}`,
        blockKey:
          i === 0
            ? "heading:远章:24:b24"
            : `paragraph:远章:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
        ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
      }),
    );
    // 片 2（idle 预取候选）的 IPC 在途，由测试手动放行。
    let releaseSlice2: (v: ArrayBuffer) => void = () => {};
    const slice2Gate = new Promise<ArrayBuffer>((resolve) => {
      releaseSlice2 = resolve;
    });
    mockStream({
      docx_stream_manifest: () => Promise.resolve(jumpManifest),
      docx_stream_slice: (args) =>
        Number(args?.index) === 2
          ? slice2Gate
          : Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(farUnits),
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];
    const { container, body } = await renderViewer("/tmp/q3446-jump.docx");
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(1);
    });

    // 空闲预取片 2 在途（占住挂载槽）。
    await waitForInFlightSlice2();
    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    target.click();
    // 抢占只在片 2 的 IPC 等待结束后才可能发生（让路检查位于 await 之后），
    // 故先放行当前的 docx_stream_slice，再断言目标片已挂载。
    releaseSlice2(fixtureBytes.slice().buffer);

    // 抢占：片 2 让路，目标片 8 立刻挂载并 MARK（修复前要等 idle 片跑完
    // 100–385ms 同步渲染才轮到目标片，真机约 1.2s 黑屏）。
    await waitForSlice(container, 8);
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("[docx-jump] ABORT_JUMP"))).toBe(
      true,
    );
    expect(lines.some((line) => line.includes("[docx-jump] MARK"))).toBe(true);
    // 被抢占的 idle 片 2 不得留下渲染产物（host 已移除）。
    expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    expect(scrollIntoView).toHaveBeenCalled();
  }, 15000);

  it("在途 idle 预取遇滚动让路：不跑同步渲染，停手后空闲周期可重试（额度不永久消耗）", async () => {
    let releaseSlice2: (v: ArrayBuffer) => void = () => {};
    const slice2Gate = new Promise<ArrayBuffer>((resolve) => {
      releaseSlice2 = resolve;
    });
    mockTwelveSlices((args) =>
      Number(args?.index) === 2
        ? slice2Gate
        : Promise.resolve(fixtureBytes.slice().buffer),
    );
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderViewer("/tmp/q3446-scroll.docx");
    expect(mountedIndexes(container)).toEqual([0, 1]);

    // 空闲预取片 2 在途（IPC 由测试手动放行，模拟真机长 ipcMs）。
    await waitForInFlightSlice2();
    // 用户在 IPC 等待期间开始滚动（压住滚动静默 + 交互暂停）。
    body.dispatchEvent(new Event("wheel"));
    body.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // 放行 IPC：让路检查随即生效，片 2 的同步渲染被丢弃。
    releaseSlice2(fixtureBytes.slice().buffer);
    await new Promise((resolve) => setTimeout(resolve, 200));

    // 抢占生效：片 2 未渲染，视口仍只有初始窗口。
    expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    expect(mountedIndexes(container)).toEqual([0, 1]);
    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(
      lines.some((line) => line.includes("[docx-jump] ABORT_SCROLL")),
    ).toBe(true);

    // 停手 250ms 后新空闲周期重置额度，片 2 可重试（不得永久失去预取机会）。
    await waitForSlice(container, 2);
  }, 15000);

  it("缓存命中重挂：复用已存实测高度，跳过强制布局（layoutMs 近 0）", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderViewer("/tmp/q3446-cache.docx");
    await waitForSlice(container, 2);
    // 片 2 出窗卸载 → 高度已记录，重挂时命中缓存。
    scrollToRatio(body, 0.4);
    await waitForSlice(container, 4);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    // #3529：idle 预取不再把已缓存片挂回窗口外（避免 churn）；片 2 的缓存
    // 重挂改由「用户滚回片 2 窗口」触发（reconcile 挂窗口内片，cache-hit）。
    scrollToRatio(body, 0.2);
    await waitForSlice(container, 2);
    // 缓存命中重挂：bytes=null（未取字节）且 layoutMs 近 0（无强制同步布局）。
    // #3507 起 layoutMs 含 DOM 变更前的补偿几何捕获（jsdom 下 ~1–6ms）；
    // 上限 20ms 用于守住「不再回退到 42–194ms 的整片强制布局」。
    const cacheMount = info.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("[docx-perf] MOUNT"))
      .map((line) => ({
        slice: Number(/"slice":(\d+)/.exec(line)?.[1]),
        bytes: /"bytes":([^,]+)/.exec(line)?.[1],
        layoutMs: Number(/"layoutMs":(\d+)/.exec(line)?.[1]),
      }))
      .find((row) => row.slice === 2 && row.bytes === "null");
    expect(cacheMount).toBeDefined();
    // #3507 前置捕获在 jsdom 并发下可 ~20–40ms；仍远低于旧的整片强制布局。
    expect(cacheMount?.layoutMs).toBeLessThanOrEqual(80);
    rectSpy.mockRestore();
  }, 15000);
});

/**
 * DOM 几何优先（#3453）。
 *
 * 真机 33MB docx 点大纲后黑屏：onScroll / 预滚用 sliceLayoutRef 的估算占位高度
 * 累加反推视口片，估算与真实 DOM 版面累积漂移（~12k px ≈ 2 片），刚跳到的目标片
 * 被算成相邻片、窗口收敛时卸载，视口落进占位（「加载中…」在占位顶、视口内无
 * 内容）= 黑屏。修复：窗口映射与预滚优先读真实 DOM 矩形，布局估算仅作回退。
 */
describe("DocxViewer DOM 几何优先（#3453）", () => {
  const SLICES = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));
  const SLICE_HEIGHT = 768;

  beforeEach(() => {
    // 前面的用例直接赋值 HTMLElement.prototype.scrollIntoView（vi.fn 不会被
    // vi.restoreAllMocks 清掉）；本组依赖 jsdom 原生的「无 scrollIntoView」手动
    // rect 兜底路径验证 DOM 几何，先移除残留的自有属性。
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  function zeroRect(): DOMRect {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function rectAt(top: number, height: number, width = 800): DOMRect {
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function mockTwelveSlices() {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor(SLICES)),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
  }

  interface GeometryOptions {
    sliceTop: (index: number) => number;
    sliceHeight?: (index: number) => number;
    anchorTop?: (el: HTMLElement, sliceIndex: number) => number | null;
  }

  /**
   * 独立滚动容器 + 真实坐标关系：scroller 矩形固定，body 矩形随 scrollTop 上移，
   * 片元素矩形 = 绝对顶 - scrollTop（与生产 `.content-scroll` 包裹正文一致）。
   */
  function renderWithGeometry(filePath: string, options: GeometryOptions) {
    let scrollerEl: HTMLElement | null = null;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const scrollTop = scrollerEl?.scrollTop ?? 0;
        if (this.getAttribute?.("data-testid") === "scroller") {
          return rectAt(0, 1000, 1000);
        }
        if (this.classList?.contains("docx-body")) {
          return rectAt(-scrollTop, SLICE_HEIGHT, 800);
        }
        const sliceAttr = this.getAttribute?.("data-slice");
        const isSliceEl =
          this.classList?.contains("docx-slice") ||
          this.classList?.contains("docx-slice-placeholder");
        if (
          isSliceEl &&
          sliceAttr !== null &&
          sliceAttr !== undefined &&
          Number(sliceAttr) > 0
        ) {
          const n = Number(sliceAttr);
          const height = options.sliceHeight?.(n) ?? SLICE_HEIGHT;
          return rectAt(options.sliceTop(n) - scrollTop, height, 800);
        }
        if (this.hasAttribute?.("data-biaoyue-anchor") && options.anchorTop) {
          const host = this.closest?.(".docx-slice[data-slice]");
          const parsed = host ? Number(host.getAttribute("data-slice")) : 0;
          const sliceIndex = Number.isInteger(parsed) ? parsed : 0;
          const abs = options.anchorTop(this, sliceIndex);
          if (abs !== null) return rectAt(abs - scrollTop, 20, 800);
        }
        return zeroRect();
      },
    );
    const { container } = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <DocxViewer filePath={filePath} />
      </div>,
    );
    scrollerEl = container.querySelector<HTMLElement>(
      '[data-testid="scroller"]',
    )!;
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    return { container, scroller: scrollerEl, body };
  }

  /** 28 块夹具：片 0 / 片 1 各 14 块（与 fixture 的 14 个顶层块对位，锚点可落）。 */
  function extendedFixture() {
    const units: DocxStructureUnit[] = [
      ...structure.map((u) => ({ ...u })),
      ...structure.map((u) => ({
        ...u,
        blockIndex: u.blockIndex + 14,
        contentHash: `${u.contentHash}-s1`,
        blockKey: `s1:${u.blockKey}`,
      })),
    ];
    const manifest = manifestFor([
      { index: 0, blockCount: 14, blockIndexStart: 0 },
      { index: 1, blockCount: 14, blockIndexStart: 14 },
      ...Array.from({ length: 8 }, (_, k) => ({
        index: 2 + k,
        blockCount: 14,
        blockIndexStart: 28 + k * 14,
      })),
    ]);
    return { manifest, units };
  }

  /** 片 8 为 14 块的远片夹具：标题在 blockIndex 24（未挂载目标片）。 */
  function farSliceFixture() {
    const TARGET_BLOCK = 24;
    const units: DocxStructureUnit[] = structure.map((u) => ({
      ...u,
      blockIndex: u.blockIndex + TARGET_BLOCK,
      contentHash: `${u.contentHash}-s8`,
      blockKey: `s8:${u.blockKey}`,
    }));
    const manifest = manifestFor([
      ...Array.from({ length: 8 }, (_, i) => ({
        index: i,
        blockCount: 3,
        blockIndexStart: i * 3,
      })),
      { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
      ...Array.from({ length: 3 }, (_, k) => ({
        index: 9 + k,
        blockCount: 3,
        blockIndexStart: TARGET_BLOCK + 14 + k * 3,
      })),
    ]);
    return { manifest, units };
  }

  it("布局估算与 DOM 漂移时按 DOM 归片：已挂载目标片 6 不被估算窗口卸载", async () => {
    mockTwelveSlices();
    let drift = 0;
    const { container, scroller } = renderWithGeometry("/tmp/d3453-a.docx", {
      sliceTop: (n) => n * SLICE_HEIGHT + (n >= 6 && drift > 0 ? drift : 0),
    });
    stubScroller(scroller, 12 * SLICE_HEIGHT + 2000, 1000);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);

    // 无漂移：滚到片 6 顶（布局与 DOM 一致），片 6 挂载。
    scroller.scrollTop = 6 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 6);

    // 漂移：片 6 起 DOM 顶整体 +2000，布局估算仍按 6×768=4608。
    drift = 2000;
    scroller.scrollTop = 6 * SLICE_HEIGHT + 2000 + 100;
    scroller.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 200));

    // DOM 优先：视口中心仍在片 6，窗口 [5,7] 保留已挂载片 6；
    // 估算会把中心算到片 9，窗口 [8,10] 卸载片 6 → 视口落进占位 = 黑屏。
    expect(
      container.querySelector('.docx-slice[data-slice="6"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="6"]'),
    ).toBeNull();
  }, 15000);

  it("片 1 大纲跳转后跟滚动：按 DOM 归片，片 1 与锚点保持挂载", async () => {
    const { manifest, units } = extendedFixture();
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(units),
    });
    const { container, scroller } = renderWithGeometry("/tmp/d3453-b1.docx", {
      sliceTop: (n) => (n === 0 ? 0 : n * SLICE_HEIGHT + 2000),
      anchorTop: (_el, n) => (n === 1 ? SLICE_HEIGHT + 2000 + 100 : null),
    });
    stubScroller(scroller, 10 * SLICE_HEIGHT + 2000, 1000);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(6);
    });
    await waitForSlice(container, 1);

    // 先滚到远处让片 1 卸载，模拟从下方点回上方大纲。
    scroller.scrollTop = 7 * SLICE_HEIGHT + 2000;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="1"]')).toBeNull();
    });

    const target = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid="docx-outline-item"]',
      ),
    ).filter((el) => (el.textContent ?? "").includes("Table and merges"))[1];
    expect(target).toBeDefined();
    target.click();
    await waitForSlice(container, 1);
    await waitForSlice(container, 2);

    // 落位复核结束后发尾随 scroll（真实浏览器在 scrollIntoView 后触发）。
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(scroller.scrollTop).toBe(SLICE_HEIGHT + 2000 + 100);
    scroller.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 200));

    const host = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    );
    expect(host).not.toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).toBeNull();
    expect(host?.querySelector("[data-biaoyue-anchor]")).not.toBeNull();
  }, 15000);

  it("片 0 大纲跳转后跟滚动：DOM 几何把视口归到高片 0，邻片 1 不被卸载", async () => {
    const { manifest, units } = extendedFixture();
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(units),
    });
    const { container, scroller } = renderWithGeometry("/tmp/d3453-b2.docx", {
      sliceTop: (n) => (n === 0 ? 0 : n * SLICE_HEIGHT + 2000),
      anchorTop: (_el, n) => (n === 0 ? 2000 : null),
    });
    stubScroller(scroller, 10 * SLICE_HEIGHT + 2000, 1000);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(6);
    });
    await waitForSlice(container, 1);

    const target = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-testid="docx-outline-item"]',
      ),
    ).filter((el) => (el.textContent ?? "").includes("Table and merges"))[0];
    expect(target).toBeDefined();
    target.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // 落到片 0 内锚点（DOM 实测），不是回退到片顶 / 估算。
    expect(scroller.scrollTop).toBe(2000);
    await waitForSlice(container, 1);

    scroller.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice[data-slice="1"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('.docx-slice-placeholder[data-slice="1"]'),
    ).toBeNull();
  }, 15000);

  it("预滚用 DOM 实测顶：未挂载目标片落到占位 DOM 顶而非布局估算", async () => {
    const { manifest, units } = farSliceFixture();
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifest),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(units),
    });
    const { container, scroller } = renderWithGeometry("/tmp/d3453-c.docx", {
      sliceTop: (n) => (n < 8 ? n * SLICE_HEIGHT : n * SLICE_HEIGHT + 2000),
    });
    stubScroller(scroller, 12 * SLICE_HEIGHT + 2000, 1000);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(3);
    });
    await waitForSlice(container, 1);

    const target = container.querySelector<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )!;
    target.click();
    await waitForSlice(container, 8);
    await new Promise((resolve) => setTimeout(resolve, 80));

    // 片 8 占位 DOM 顶 = 8×768+2000 = 8144；布局估算顶 = 8×768 = 6144。
    expect(scroller.scrollTop).toBe(8 * SLICE_HEIGHT + 2000);
  }, 15000);

  it("DOM 几何缺失（jsdom 全零）时回退布局估算：既有窗口行为不变", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/d3453-d.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 9216, 1000);
    await waitForSlice(container, 1);

    // 不注入几何：rect 全 0 → readDomSliceRects 返回空 → 回退 sliceIndexAtOffset。
    // ratio 0.4 → 中心片 4 → 窗口 [3,5]。
    scrollToRatio(body, 0.4);
    await waitForSlice(container, 4);
    await waitForSlice(container, 3);
    await waitForSlice(container, 5);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="1"]')).toBeNull();
    });
    expect(
      container.querySelector('.docx-slice[data-slice="0"]'),
    ).not.toBeNull();
  }, 15000);
});

/**
 * 首挂延迟高度测量（#3473）。
 *
 * 真机 33MB docx 的 MOUNT layoutMs 83–273ms 来自 recordSliceHeight 的同步
 * getBoundingClientRect（强制整片布局），卡住滚动 / 停手。修复后：
 * - 首次真实挂载的 MOUNT layoutMs = 0（测量排到绘制之后）；
 * - 延迟测量回调更新 sliceLayoutRef，并在片位于视口上方 / 贴底时补偿滚动；
 * - 切文件 / 卸载时清掉未兑现的测量，不再改高度。
 */
describe("DocxViewer 首挂延迟高度测量（#3473）", () => {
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

  function rectAt(top: number, height: number, width = 800): DOMRect {
    return {
      x: 0,
      y: top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  it("首次真实挂载 MOUNT layoutMs=0，测量在绘制后异步完成", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container } = render(<DocxViewer filePath="/tmp/q3473-a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 延迟测量已兑现（rAF 回退 setTimeout 0）。
    await new Promise((resolve) => setTimeout(resolve, 30));
    const lines = info.mock.calls.map((call) => String(call[0]));
    const mount1 = lines
      .filter((line) => line.includes("[docx-perf] MOUNT"))
      .map((line) => ({
        slice: Number(/"slice":(\d+)/.exec(line)?.[1]),
        bytes: /"bytes":([^,]+)/.exec(line)?.[1],
        layoutMs: Number(/"layoutMs":(\d+)/.exec(line)?.[1]),
      }))
      .find((row) => row.slice === 1 && row.bytes !== "null");
    expect(mount1).toBeDefined();
    // #3507 起 layoutMs 含 DOM 变更前的补偿几何捕获（jsdom 并发下可能 ~30–40ms）；
    // 上限 80ms 守住「首挂不再强制整片布局」（旧值 83–273ms）。
    expect(mount1?.layoutMs).toBeLessThanOrEqual(80);
    // 片 1 的测量在挂载之后异步兑现（MEASURE 探针的 slice=1）。
    expect(
      lines.some(
        (line) => line.includes('"slice":1') && line.includes("MEASURE"),
      ),
    ).toBe(true);
  }, 15000);

  it("延迟测量后片在视口上方：更新布局高度并补偿滚动", async () => {
    mockTwelveSlices();
    // 冻结 rAF 回调：确定性保证「先滚到片 2，再兑现片 1 延迟测量」，
    // 不依赖 rAF 与 waitFor 轮询的先后（50ms 兜底超时仍可独立兑现补偿）。
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    // 注入真实几何：scroller 矩形固定，片 k 顶 = k*768（与占位一致），
    // 片 1 实测 1200（占位 768）。这样延迟测量兑现后的补偿是可观测的。
    let scrollerEl: HTMLElement | null = null;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const scrollTop = scrollerEl?.scrollTop ?? 0;
        if (this.getAttribute?.("data-testid") === "scroller") {
          return rectAt(0, 1000, 1000);
        }
        if (this.classList?.contains("docx-body")) {
          return rectAt(-scrollTop, 12 * 768, 800);
        }
        const n = Number(this.getAttribute?.("data-slice"));
        if (
          (this.classList?.contains("docx-slice") ||
            this.classList?.contains("docx-slice-placeholder")) &&
          Number.isInteger(n) &&
          n > 0
        ) {
          const h = n === 1 ? 1200 : 768;
          return rectAt(n * 768 - scrollTop, h, 800);
        }
        return rectAt(0, 0, 0);
      },
    );
    const { container } = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <DocxViewer filePath="/tmp/q3473-b.docx" />
      </div>,
    );
    scrollerEl = container.querySelector<HTMLElement>(
      '[data-testid="scroller"]',
    )!;
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    // 几何与 scrollHeight 一致（12×768），避免贴底钳制把设置值夹回。
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 片 1 测量兑现前先滚到片 2 区域，使片 1 落在视口上方。
    scrollerEl.scrollTop = 2 * 768;
    scrollerEl.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 2);
    // 片 1 在视口上方（片 1 顶 768 < 视口顶 1536）：测量兑现后应补偿 +432。
    for (const cb of rafQueue.splice(0)) cb(performance.now());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(scrollerEl.scrollTop).toBe(2 * 768 + 432);
    // 布局高度确已更新为实测 1200（否则补偿无从发生）。
    const host1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    expect(host1.getBoundingClientRect().height).toBe(1200);
    vi.restoreAllMocks();
  }, 15000);

  it("切文件清掉未兑现测量：旧文档的测量不得改新文档几何", async () => {
    mockTwelveSlices();
    const { container, rerender } = render(
      <DocxViewer filePath="/tmp/q3473-c-a.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 立刻切到另一文件（同一夹具，模拟路径切换）。
    rerender(<DocxViewer filePath="/tmp/q3473-c-b.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    // 新文档正常挂载，无异常滚动补偿（scrollTop 仍为 0）。
    expect(body.scrollTop).toBe(0);
  }, 15000);
});

/**
 * 片 0 高度与占位估算（#3476）。
 *
 * #3473 移除同步 recordSliceHeight(container,0) 后 sliceHeightsRef 缺片 0，
 * estimateSliceHeight 对片 1..N 的估算严重偏小 → 延迟测量补 12k–18k px 并
 * 补偿滚动 = 大幅跳动。修复：片 0 按自身内容高度（片 1 顶 − body 顶）异步测量，
 * 片 1..N 的占位估算因此回到合理值（MEASURE delta 应为小量，不再是 12k–18k）。
 */
describe("DocxViewer 片 0 高度测量（#3476）", () => {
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

  function rectAt(top: number, height: number, width = 800): DOMRect {
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  /**
   * 几何：片 0 内容高 768（片 1 占位顶 = 768），片 1 实测 1200（占位估算 768）。
   * 片 0 高度入表后，片 2..N 的估算用「片 0 实测 768 / 3 块」的块均高 × 各自
   * 块数 = 768（合理），片 1 实测 1200 的 delta 仍为 432（小量）。
   */
  function installGeometry(scrollerEl: () => HTMLElement | null) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const scrollTop = scrollerEl()?.scrollTop ?? 0;
        if (this.getAttribute?.("data-testid") === "scroller") {
          return rectAt(0, 1000, 1000);
        }
        if (this.classList?.contains("docx-body")) {
          return rectAt(-scrollTop, 12 * 768, 800);
        }
        const n = Number(this.getAttribute?.("data-slice"));
        if (
          (this.classList?.contains("docx-slice") ||
            this.classList?.contains("docx-slice-placeholder")) &&
          Number.isInteger(n) &&
          n > 0
        ) {
          const h = n === 1 ? 1200 : 768;
          return rectAt(n * 768 - scrollTop, h, 800);
        }
        return rectAt(0, 0, 0);
      },
    );
  }

  it("片 0 高度按自身内容测量（片 1 顶），不是 body 整篇高", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    let scrollerEl: HTMLElement | null = null;
    installGeometry(() => scrollerEl);
    const { container } = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <DocxViewer filePath="/tmp/q3476-slice0.docx" />
      </div>,
    );
    scrollerEl = container.querySelector<HTMLElement>(
      '[data-testid="scroller"]',
    )!;
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 片 0 测量兑现（片 1 就位后）。
    await new Promise((resolve) => setTimeout(resolve, 80));
    // 片 0 高度 = 片 1 顶（768），不是 body 整篇高（9216）。
    const measureLines = info.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("MEASURE"));
    const slice0 = measureLines
      .map((line) => ({
        slice: Number(/"slice":(\d+)/.exec(line)?.[1] ?? -1),
        delta: Number(/"delta":(-?\d+)/.exec(line)?.[1] ?? 0),
      }))
      .find((row) => row.slice === 0);
    expect(slice0).toBeDefined();
    expect(slice0!.delta).toBe(768);
    vi.restoreAllMocks();
  }, 15000);

  it("片 1..N 占位估算用片 0 实测：延迟测量 delta 为小量（非 12k–18k）", async () => {
    mockTwelveSlices();
    // 把整屏 fallback 压到 400（低于片 0 实测估算 768），证明占位高度确实由
    // 片 0 实测重估而来，而不是沿用 window.innerHeight 的 1 屏 fallback。
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(400);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    let scrollerEl: HTMLElement | null = null;
    installGeometry(() => scrollerEl);
    const { container } = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <DocxViewer filePath="/tmp/q3476-est.docx" />
      </div>,
    );
    scrollerEl = container.querySelector<HTMLElement>(
      '[data-testid="scroller"]',
    )!;
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 片 2 占位高度应接近片 0 实测（768），而不是整屏 fallback（400）或
    // 缺片 0 时的极端小值。
    await waitFor(() => {
      const ph2 = container.querySelector<HTMLElement>(
        '.docx-slice-placeholder[data-slice="2"]',
      );
      expect(ph2).not.toBeNull();
      expect(
        Number(ph2!.style.height.replace("px", "")),
      ).toBeGreaterThanOrEqual(700);
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const deltas = info.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("MEASURE"))
      .map((line) => Number(/"delta":(-?\d+)/.exec(line)?.[1] ?? 0));
    // 所有 MEASURE delta 都是小量（< 1000）：不再出现 12k–18k 的补偿。
    expect(deltas.length).toBeGreaterThan(0);
    expect(Math.max(...deltas.map((d) => Math.abs(d)))).toBeLessThan(1000);
    vi.restoreAllMocks();
  }, 15000);

  it("observer 注册排到绘制后（rAF）：MOUNT 之后才 observe 并输出 OBSERVE 探针", async () => {
    mockTwelveSlices();
    MockIntersectionObserver.instances.length = 0;
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const events: string[] = [];
    const info = vi.spyOn(console, "info").mockImplementation((arg) => {
      const line = String(arg);
      if (line.includes("[docx-perf] MOUNT")) {
        const slice = /"slice":(\d+)/.exec(line)?.[1];
        if (slice) events.push(`mount:${slice}`);
      }
    });
    const observeOrig = MockIntersectionObserver.prototype.observe;
    vi.spyOn(MockIntersectionObserver.prototype, "observe").mockImplementation(
      function (this: MockIntersectionObserver, target: Element) {
        if (
          target instanceof HTMLElement &&
          target.classList.contains("docx-slice")
        ) {
          events.push(`observe:${target.getAttribute("data-slice")}`);
        }
        return observeOrig.call(this, target);
      },
    );
    const { container } = render(
      <DocxViewer filePath="/tmp/q3476-observe.docx" />,
    );
    await waitForSlice(container, 1);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const mountAt = events.indexOf("mount:1");
    const observeAt = events.indexOf("observe:1");
    expect(mountAt).toBeGreaterThanOrEqual(0);
    expect(observeAt).toBeGreaterThan(mountAt);
    expect(
      info.mock.calls.some((call) =>
        String(call[0]).includes("[docx-perf] OBSERVE"),
      ),
    ).toBe(true);
    vi.restoreAllMocks();
  }, 15000);
});

describe("applyUnitsToSliceElementChunked（#3476 回退分块异步）", () => {
  it("超时间片时让出主线程（异步续跑），全部锚点仍补齐", async () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<section class="docx"><article><p>甲</p><p>乙</p></article></section>';
    const units: DocxStructureUnit[] = [
      {
        kind: "paragraph",
        headingPath: [],
        blockIndex: 0,
        contentHash: "p0",
        blockKey: "paragraph::0:p0",
        paragraph: { runs: [{ text: "甲" }] },
      },
      {
        kind: "paragraph",
        headingPath: [],
        blockIndex: 1,
        contentHash: "p1",
        blockKey: "paragraph::1:p1",
        paragraph: { runs: [{ text: "乙" }] },
      },
    ];
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      now += 20;
      return now;
    });
    const yieldSpy = vi.fn(async () => {});
    (
      globalThis as unknown as { scheduler?: { yield?: () => Promise<void> } }
    ).scheduler = { yield: yieldSpy };
    try {
      const pending = applyUnitsToSliceElementChunked(host, units);
      // 异步续跑：调用返回时尚未同步写入锚点（未一次占满主线程）。
      expect(host.querySelectorAll("[data-biaoyue-anchor]").length).toBe(0);
      await pending;
      expect(yieldSpy).toHaveBeenCalled();
      expect(host.querySelectorAll("[data-biaoyue-anchor]").length).toBe(2);
    } finally {
      delete (
        globalThis as unknown as { scheduler?: { yield?: () => Promise<void> } }
      ).scheduler;
      vi.restoreAllMocks();
    }
  });
});

describe("readDomSliceRects 同片号 host/占位去重（#3453）", () => {
  function rectAt(top: number, height: number): DOMRect {
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: 800,
      bottom: top + height,
      width: 800,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function bodyWith(
    slice1: { top: number; height: number },
    placeholder: { top: number; height: number } | null,
  ): HTMLElement {
    const body = document.createElement("div");
    body.className = "docx-body docx-slice";
    body.setAttribute("data-slice", "0");
    const host = document.createElement("div");
    host.className = "docx-slice";
    host.setAttribute("data-slice", "1");
    body.appendChild(host);
    if (placeholder) {
      const ph = document.createElement("div");
      ph.className = "docx-slice-placeholder";
      ph.setAttribute("data-slice", "1");
      // 挂载中暂存：占位仍在 host 之后（host 已插到占位原位置之前）。
      body.appendChild(ph);
      vi.spyOn(ph, "getBoundingClientRect").mockReturnValue(
        rectAt(placeholder.top, placeholder.height),
      );
    }
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
      rectAt(slice1.top, slice1.height),
    );
    vi.spyOn(body, "getBoundingClientRect").mockReturnValue(rectAt(0, 2000));
    return body;
  }

  it("host 与占位同片号并存时片高取 host，不取 host+占位之和", () => {
    // host 顶 768 高 768（底 1536），占位紧邻其底（顶 1536 高 768）。
    const body = bodyWith(
      { top: 768, height: 768 },
      { top: 1536, height: 768 },
    );
    const rects = readDomSliceRects(body);
    const s1 = rects.find((r) => r.index === 1);
    expect(s1).toBeDefined();
    expect(s1!.height).toBe(768);
    // 片 0 高取第一子片顶，不受双节点影响。
    expect(rects.find((r) => r.index === 0)?.height).toBe(768);
  });

  it("只有占位（未挂载）时片高取占位", () => {
    const body = bodyWith({ top: 768, height: 0 }, { top: 768, height: 500 });
    const rects = readDomSliceRects(body);
    expect(rects.find((r) => r.index === 1)?.height).toBe(500);
  });
});

/**
 * 首次打开大纲锚点自愈（#3457）。
 *
 * 真机首次打开（无 docxCache）点 4.4 前大纲无反应 / 落片顶：slice0UnitsRef=[]
 * 先渲染片 0，units 晚到；片 1 在 units 到达前后挂载，若挂载完成时 units 尚未
 * 就绪则该片缺锚点，点大纲回退到片顶。保证：
 * - units 到达后，正在挂载的片在挂载完成后仍被补上锚点（后续有界 backfill）；
 * - 无论走缓存 / 非缓存分支，只要 units 就绪就必须保证该片有锚点；
 * - 跳转时锚点首次缺失，80ms 后重试一次，不立即落片顶。
 *
 * 夹具：12 片（> 8），每片 3 块；片 1 覆盖 14 块（与 fixture 的 14 个顶层块
 * 对位，锚点可落），标题「晚到章」在片 1 首块。
 */
describe("DocxViewer 晚到 units 锚点自愈（#3457）", () => {
  const TARGET_BLOCK = 0;

  const lateManifest = () =>
    manifestFor([
      { index: 0, blockCount: 3, blockIndexStart: 0 },
      // 片 1 覆盖全部 16 块：fixture 的 docx_stream_slice 对任何片都渲染同一
      // 份文档（14 个结构块 + 图片 DIV + 分页空 P = 16 个顶层块），只有 units
      // 区间 = 全部 16 块时锚点才能对位。
      { index: 1, blockCount: 16, blockIndexStart: 0 },
      ...Array.from({ length: 10 }, (_, k) => ({
        index: 2 + k,
        blockCount: 3,
        blockIndexStart: 16 + k * 3,
      })),
    ]);

  // 片 1 覆盖全部 16 块：units = fixture 真实 14 个结构单元 + 2 个补位单元
  // （图片 DIV 与分页空 P，文本为空，对位按位置命中）。目标标题取首个标题块。
  const lateUnits: DocxStructureUnit[] = [
    ...structure.map((u) => ({ ...u })),
    {
      kind: "paragraph",
      headingPath: [structure[0].headingPath[0] ?? ""],
      blockIndex: 14,
      contentHash: "pad-img",
      blockKey: "paragraph:pad-img:14:pad-img",
      paragraph: { runs: [] },
    },
    {
      kind: "paragraph",
      headingPath: [structure[0].headingPath[0] ?? ""],
      blockIndex: 15,
      contentHash: "pad-page",
      blockKey: "paragraph:pad-page:15:pad-page",
      paragraph: { runs: [] },
    },
  ];
  const TARGET_KEY = lateUnits[0].blockKey;
  const TARGET_TEXT = (lateUnits[0].heading?.runs ?? [])
    .map((r) => r.text ?? "")
    .join("");

  /** 结构 promise 由测试手动放行（模拟 units 晚到）。 */
  function mockLateStructure() {
    let release!: (units: DocxStructureUnit[]) => void;
    const gate = new Promise<DocxStructureUnit[]>((resolve) => {
      release = resolve;
    });
    mockStream({
      docx_stream_manifest: () => Promise.resolve(lateManifest()),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => gate,
    });
    return { release };
  }

  function mountedIndexes(container: HTMLElement): number[] {
    return Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => Number(el.getAttribute("data-slice")))
      .filter((n) => Number.isInteger(n))
      .sort((a, b) => a - b);
  }

  async function renderLateViewer(path: string) {
    const rendered = render(<DocxViewer filePath={path} />);
    const { container } = rendered;
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    return { ...rendered, body };
  }

  /**
   * #3476：units 晚到时片 1 先以「无 units」指纹缓存（HTML 缺锚点）。units 到达
   * 后 backfill 把锚点写进 DOM，同时按当前 units 指纹刷新缓存条目；片 1 出窗
   * 卸载再回滚重挂时应命中「带锚点」的条目，不再走 ~300ms 的回退重放。
   */
  it("units 晚到后缓存条目被刷新：回滚重挂命中带锚点 HTML，跳过同步回退", async () => {
    const { release } = mockLateStructure();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderLateViewer("/tmp/late-cache.docx");
    const host1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    expect(host1.querySelectorAll("[data-biaoyue-anchor]").length).toBe(0);

    release(lateUnits);
    await waitFor(() => {
      expect(
        container.querySelector(
          '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
        ),
      ).not.toBeNull();
    });
    const host1Now = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    expect(
      host1Now.querySelectorAll("[data-biaoyue-anchor]").length,
    ).toBeGreaterThan(0);

    // 片 1 出窗卸载 → 回滚重挂：应命中刷新后的条目（HTML 带锚点）。
    scrollToRatio(body, 1);
    await waitForSlice(container, 11);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="1"]')).toBeNull();
    });
    const max = body.scrollHeight - body.clientHeight;
    for (const ratio of [0.7, 0.4, 0.15]) {
      body.scrollTop = max * ratio;
      body.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    body.scrollTop = 0;
    body.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 1);
    const remounted = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    // 命中刷新后的缓存：重放 HTML 自带锚点，无需回退重放。
    expect(
      remounted.querySelectorAll("[data-biaoyue-anchor]").length,
    ).toBeGreaterThan(0);
    const mounts = info.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("[docx-perf] MOUNT"));
    const cacheMount = mounts
      .map((line) => ({
        slice: Number(/"slice":(\d+)/.exec(line)?.[1] ?? -1),
        bytes: /"bytes":([^,]+)/.exec(line)?.[1],
        fallbackUnitsMs: Number(
          /"fallbackUnitsMs":(\d+)/.exec(line)?.[1] ?? -1,
        ),
      }))
      .find((row) => row.slice === 1 && row.bytes === "null");
    expect(cacheMount).toBeDefined();
    // 命中带锚点条目：回退耗时为 0（未走 applyUnits）。
    expect(cacheMount!.fallbackUnitsMs).toBe(0);
  }, 20000);

  it("units 晚到（片 1 已挂载）：后续有界 backfill 补齐片 1 锚点，点大纲落到锚点", async () => {
    const { release } = mockLateStructure();
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView =
      scrollIntoView as unknown as HTMLElement["scrollIntoView"];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, body } = await renderLateViewer("/tmp/late-a.docx");

    // 片 1 已挂载但 units 尚未到达：无锚点、无大纲。
    const host1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    expect(host1).not.toBeNull();
    expect(host1.querySelectorAll("[data-biaoyue-anchor]").length).toBe(0);
    expect(
      container.querySelectorAll('[data-testid="docx-outline-item"]'),
    ).toHaveLength(0);

    // units 到达：首次 backfill + 120/400ms 后续补偿把片 1 锚点补上。
    release(lateUnits);
    await waitFor(() => {
      expect(
        container.querySelector(
          '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
        ),
      ).not.toBeNull();
    });
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="docx-outline-item"]'),
      ).toHaveLength(3);
    });

    // 点片 1 内的标题（第 2 项，blockIndex 6 落在片 1 的 0..16 区间）：滚到
    // 锚点（scrollIntoView block start），不落片顶。
    const target = container.querySelectorAll<HTMLElement>(
      '[data-testid="docx-outline-item"]',
    )[1];
    target.click();
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
    expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ block: "start" });

    const lines = info.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("[docx-anchor] BACKFILL"))).toBe(
      true,
    );
    // 片 1 锚点数 > 0（对位成功）。
    const backfill = lines
      .filter((line) => line.includes("[docx-anchor] BACKFILL"))
      .pop();
    expect(backfill).toBeDefined();
    expect(backfill).toMatch(/"1":(\d+)/);
    expect(Number(/"1":(\d+)/.exec(backfill!)?.[1])).toBeGreaterThan(0);
    expect(mountedIndexes(container)).toContain(1);
  }, 15000);

  it("挂载完成时 units 已就绪：mountSlice 兜底保证锚点存在（不依赖 backfill）", async () => {
    // units 立即就绪，片 1 走非缓存、渲染时 units 尚未就绪的分支（slice0UnitsRef
    // 先空）→ 渲染完成时 units 已到，mountSlice 必须补上锚点。
    mockStream({
      docx_stream_manifest: () => Promise.resolve(lateManifest()),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => Promise.resolve(lateUnits),
    });
    const { container } = await renderLateViewer("/tmp/late-b.docx");
    await waitFor(() => {
      expect(
        container.querySelector(
          '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
        ),
      ).not.toBeNull();
    });
    const host1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    expect(host1.querySelectorAll("[data-biaoyue-anchor]").length).toBe(16);
  }, 15000);

  it("跳转重试：目标片已挂载但锚点缺失，80ms 后重试成功，不落片顶", async () => {
    // 构造「首次 applyUnits 对位失败、80ms 后 DOM 稳定对位成功」的竞态：
    // 片 1 挂载后先移除 2 个顶层块（14 ≠ 16，对位失败 → 无锚点），点击后
    // 恢复 DOM（16 块，重试时对位成功 → 锚点出现 → 滚到锚点，不落片顶）。
    vi.useFakeTimers();
    try {
      mockStream({
        docx_stream_manifest: () => Promise.resolve(lateManifest()),
        docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
        read_docx_structure_document: () => Promise.resolve(lateUnits),
      });
      const scrollIntoView = vi.fn();
      HTMLElement.prototype.scrollIntoView =
        scrollIntoView as unknown as HTMLElement["scrollIntoView"];
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const { container } = render(<DocxViewer filePath="/tmp/late-c.docx" />);
      await vi.waitFor(() => {
        expect(container.textContent).toContain("Sample Fidelity Document");
      });
      const body = container.querySelector<HTMLElement>(".docx-body")!;
      stubScroller(body, 12 * 768, 1000);
      await vi.waitFor(() => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).not.toBeNull();
      });
      await vi.waitFor(() => {
        expect(
          container.querySelector(
            '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
          ),
        ).not.toBeNull();
      });
      const host1 = container.querySelector<HTMLElement>(
        '.docx-slice[data-slice="1"]',
      )!;
      // 移除 2 个顶层块 → 14 ≠ 16，applyUnits 对位失败，片 1 无锚点。
      const kids = Array.from(
        host1.querySelectorAll("section.docx > article > *"),
      );
      kids.slice(-2).forEach((el) => el.remove());
      host1.querySelectorAll("[data-biaoyue-anchor]").forEach((el) => {
        el.removeAttribute("data-biaoyue-anchor");
      });
      await vi.advanceTimersByTimeAsync(500);
      expect(
        container.querySelector(
          '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
        ),
      ).toBeNull();

      // 点片 1 内的标题（第 2 项）：applyUnits 仍失败 → 走重试路径。
      const target = container.querySelectorAll<HTMLElement>(
        '[data-testid="docx-outline-item"]',
      )[1];
      target.click();
      expect(scrollIntoView).not.toHaveBeenCalled();

      // 80ms 内 DOM 恢复 16 块：重试对位成功 → 锚点出现 → 滚到锚点。
      for (const el of kids.slice(-2)) {
        host1.querySelector("article")!.appendChild(el);
      }
      await vi.advanceTimersByTimeAsync(80);
      expect(scrollIntoView).toHaveBeenCalled();
      expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ block: "start" });
      expect(
        container.querySelector(
          '.docx-slice[data-slice="1"] [data-biaoyue-anchor]',
        ),
      ).not.toBeNull();
      const lines = info.mock.calls.map((call) => String(call[0]));
      expect(
        lines.some((line) => line.includes("[docx-anchor] JUMP_RETRY")),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  }, 15000);
});

/**
 * 缓存命中重挂的滚动补偿（#3507）。
 *
 * 真机 33MB docx 每隔几秒在 cache-hit 重挂（bytes:null）上出现 layoutMs ==
 * compensateMs 42–194ms：#3473 把 #3375 的补偿收敛进 compensateScrollForHeight
 * 后，它在 host.innerHTML 重放 / 占位移除之后再读 scrollHeight /
 * getBoundingClientRect，强制 WKWebView 对刚重放的整片 DOM 做完整布局。
 * #3375 原实现先在 DOM 变更前捕获滚动状态（已稳定布局，读取近乎免费），再用
 * 算术补偿。修复后：
 * - 缓存命中重挂的补偿只吃 DOM 变更前捕获的几何，scrollTop 仍按 #3375 口径
 *   （贴底 / 片在视口上方才动）调整；
 * - MOUNT 的 layoutMs 不再被补偿抬高（只含捕获读取，近 0），compensateMs 为
 *   纯算术耗时（近 0）。
 */
describe("DocxViewer 缓存重挂补偿前置捕获（#3507）", () => {
  const SLICES = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));
  const SLICE_HEIGHT = 768;
  const CLIENT_HEIGHT = 1000;

  function mockTwelveSlices() {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor(SLICES)),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
  }

  function rectAt(top: number, height: number, width = 800): DOMRect {
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      right: width,
      bottom: top + height,
      width,
      height,
      toJSON: () => ({}),
    } as DOMRect;
  }

  /**
   * 独立滚动容器 + 真实坐标关系（与 #3453 的 renderWithGeometry 同口径）：
   * scroller 矩形固定，body 矩形随 scrollTop 上移，片元素矩形 = 绝对顶 - scrollTop。
   * 返回 scroller / body 与实测高度注入器。
   */
  function renderWithGeometry(filePath: string) {
    let scrollerEl: HTMLElement | null = null;
    const sliceHeightOverrides = new Map<number, number>();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const scrollTop = scrollerEl?.scrollTop ?? 0;
        if (this.getAttribute?.("data-testid") === "scroller") {
          return rectAt(0, CLIENT_HEIGHT, 1000);
        }
        if (this.classList?.contains("docx-body")) {
          return rectAt(-scrollTop, SLICE_HEIGHT, 800);
        }
        const sliceAttr = this.getAttribute?.("data-slice");
        const isSliceEl =
          this.classList?.contains("docx-slice") ||
          this.classList?.contains("docx-slice-placeholder");
        if (
          isSliceEl &&
          sliceAttr !== null &&
          sliceAttr !== undefined &&
          Number(sliceAttr) > 0
        ) {
          const n = Number(sliceAttr);
          const height = sliceHeightOverrides.get(n) ?? SLICE_HEIGHT;
          return rectAt(n * SLICE_HEIGHT - scrollTop, height, 800);
        }
        return rectAt(0, 0, 0);
      },
    );
    const { container } = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <DocxViewer filePath={filePath} />
      </div>,
    );
    scrollerEl = container.querySelector<HTMLElement>(
      '[data-testid="scroller"]',
    )!;
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    return {
      container,
      scroller: scrollerEl,
      body,
      setSliceHeight(index: number, height: number) {
        sliceHeightOverrides.set(index, height);
      },
    };
  }

  function parseMounts(lines: string[]) {
    return lines
      .filter((line) => line.includes("[docx-perf] MOUNT"))
      .map((line) => ({
        slice: Number(/"slice":(\d+)/.exec(line)?.[1]),
        bytes: /"bytes":([^,]+)/.exec(line)?.[1],
        layoutMs: Number(/"layoutMs":(\d+)/.exec(line)?.[1]),
        compensateMs: Number(/"compensateMs":(\d+)/.exec(line)?.[1]),
      }));
  }

  /** 等片 index 挂载完成（host 出现且 MOUNT 探针已输出）。 */
  async function waitForMounted(
    container: HTMLElement,
    index: number,
    info: ReturnType<typeof vi.spyOn>,
  ) {
    await waitForSlice(container, index);
    await waitFor(() => {
      const lines = info.mock.calls.map((call: unknown[]) => String(call[0]));
      expect(
        parseMounts(lines).some(
          (row) => row.slice === index && row.bytes === "null",
        ),
      ).toBe(true);
    });
  }

  it("缓存命中重挂：贴底时按捕获几何算术补偿 scrollTop，layoutMs/compensateMs 近 0", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, scroller } = renderWithGeometry(
      "/tmp/q3507-atbottom.docx",
    );
    stubScroller(scroller, 12 * SLICE_HEIGHT, CLIENT_HEIGHT);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);

    // 片 10 首次真实挂载并记录实测高度（滚到片 10 区域）。
    scroller.scrollTop = 10 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 10);
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 片 10 出窗卸载。
    scroller.scrollTop = 5 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 5);
    await waitFor(() => {
      expect(
        container.querySelector('.docx-slice[data-slice="10"]'),
      ).toBeNull();
    });

    // 构造 delta != 0 的缓存重挂：占位高度 768（布局），已存实测 1200。
    __docxTestHooks.setSliceHeightsForTests(10, 1200, SLICE_HEIGHT);

    // 贴底重挂片 10：捕获的 prevScrollTop = 底部，atBottom 命中，
    // delta = 1200 - 768 = +432 → scrollTop 应推到底部 + 432。
    scroller.scrollTop = 12 * SLICE_HEIGHT - CLIENT_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForMounted(container, 10, info);

    const cacheMount = parseMounts(
      info.mock.calls.map((call) => String(call[0])),
    ).find((row) => row.slice === 10 && row.bytes === "null");
    expect(cacheMount).toBeDefined();
    // 补偿不再强制整片布局：layoutMs 只含捕获读取（jsdom 并发下可 ~20–40ms），compensateMs 为算术。
    expect(cacheMount!.layoutMs).toBeLessThanOrEqual(80);
    expect(cacheMount!.compensateMs).toBeLessThanOrEqual(20);
    // 贴底补偿：scrollTop = 捕获 prevScrollTop + delta = (12*768-1000) + 432。
    expect(scroller.scrollTop).toBe(
      12 * SLICE_HEIGHT - CLIENT_HEIGHT + (1200 - SLICE_HEIGHT),
    );
    vi.restoreAllMocks();
  }, 15000);

  it("缓存命中重挂：片在视口上方时按捕获几何补偿 scrollTop（#3375 口径）", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, scroller } = renderWithGeometry("/tmp/q3507-above.docx");
    stubScroller(scroller, 12 * SLICE_HEIGHT, CLIENT_HEIGHT);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);
    await waitForSlice(container, 2);
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 片 2 出窗卸载。
    scroller.scrollTop = 5 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 5);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });

    // 构造 delta != 0：片 2 占位 768，已存实测 1200。
    __docxTestHooks.setSliceHeightsForTests(2, 1200, SLICE_HEIGHT);

    // 重挂片 2 时视口在片 3（片 2 在视口上方）：aboveViewport 命中，
    // scrollTop 应补偿 +432（非贴底也补，正是 #3375 口径）。
    scroller.scrollTop = 3 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForMounted(container, 2, info);
    const cacheMount = parseMounts(
      info.mock.calls.map((call) => String(call[0])),
    ).find((row) => row.slice === 2 && row.bytes === "null");
    expect(cacheMount).toBeDefined();
    // #3507：layoutMs 仅含前置捕获（jsdom 并发下可 ~40ms，仍远低于旧后置布局 150–194ms）。
    expect(cacheMount!.layoutMs).toBeLessThanOrEqual(80);
    expect(cacheMount!.compensateMs).toBeLessThanOrEqual(20);
    expect(scroller.scrollTop).toBe(3 * SLICE_HEIGHT + (1200 - SLICE_HEIGHT));
    vi.restoreAllMocks();
  }, 15000);

  it("缓存命中重挂：非贴底且片不在视口上方时不补偿 scrollTop", async () => {
    mockTwelveSlices();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, scroller } = renderWithGeometry(
      "/tmp/q3507-noadjust.docx",
    );
    stubScroller(scroller, 12 * SLICE_HEIGHT, CLIENT_HEIGHT);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitForSlice(container, 1);
    await waitForSlice(container, 2);
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 片 2 出窗卸载。
    scroller.scrollTop = 5 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForSlice(container, 5);
    await waitFor(() => {
      expect(container.querySelector('.docx-slice[data-slice="2"]')).toBeNull();
    });

    // 构造 delta != 0：片 2 占位 768，已存实测 1200。
    __docxTestHooks.setSliceHeightsForTests(2, 1200, SLICE_HEIGHT);

    // 重挂片 2 时视口停在片 2 处（片 2 在视口内，非贴底、非上方）：
    // 不得补偿，scrollTop 保持 2*768。
    scroller.scrollTop = 2 * SLICE_HEIGHT;
    scroller.dispatchEvent(new Event("scroll"));
    await waitForMounted(container, 2, info);
    const cacheMount = parseMounts(
      info.mock.calls.map((call) => String(call[0])),
    ).find((row) => row.slice === 2 && row.bytes === "null");
    expect(cacheMount).toBeDefined();
    // #3507：layoutMs 仅含前置捕获（jsdom 并发下可 ~40ms，仍远低于旧后置布局）。
    expect(cacheMount!.layoutMs).toBeLessThanOrEqual(80);
    expect(cacheMount!.compensateMs).toBeLessThanOrEqual(20);
    expect(scroller.scrollTop).toBe(2 * SLICE_HEIGHT);
    vi.restoreAllMocks();
  }, 15000);
});
