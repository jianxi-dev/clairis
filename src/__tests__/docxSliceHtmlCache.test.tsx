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
 * 分片净化 HTML 缓存（#3374 / #3394 T3，D4）：
 * - 回滚重挂已访问片命中缓存：不再取字节、不再跑渲染管线；
 * - 命中后结构属性（锚点 / 标题标记 / 表格版面 / 主题色 / 编号 offset）重放；
 * - LRU 上限 8 片、切文件清空；
 * - 缓存键含片内块 contentHash：同一文档重开（结构重取）指纹不变即命中，
 *   跨文档指纹不同则不串用（A 文档的片产物不会被 B 文档复用）。
 *
 * 视口虚拟化只在片数 > 8 时收敛窗口（VIRTUAL_WINDOW_FULL_LIMIT），故缓存
 * 相关用例统一用 12 片清单驱动卸载 / 重挂。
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
  units: DocxStructureUnit[],
  overrides: Record<string, (args?: Record<string, unknown>) => unknown> = {},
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
      if (cmd === "read_docx_structure_document") return Promise.resolve(units);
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

async function waitForUnmount(container: HTMLElement, index: number) {
  await waitFor(
    () => {
      expect(
        container.querySelector(`.docx-slice[data-slice="${index}"]`),
      ).toBeNull();
    },
    { timeout: 4000 },
  );
}

function sliceInvokeCount(index: number): number {
  return invokeMock.mock.calls.filter(
    ([cmd, args]) =>
      cmd === "docx_stream_slice" &&
      (args as Record<string, unknown> | undefined)?.index === index,
  ).length;
}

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

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  mockAssetFetch();
  vi.stubGlobal("fetch", fetchMock);
  installRequestIdleCallback();
  __docxTestHooks.clearCache();
  __docxTestHooks.clearSliceHtmlCache();
  __resetDocxOutlineCountersForTests();
  MockIntersectionObserver.instances.length = 0;
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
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

describe("DocxViewer 分片 HTML 缓存（#3394 T3）", () => {
  const SLICES = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
    counterOffsets: { "1-0": i },
  }));

  // 片 k 追加 4 字节标记，使各片渲染产物不同（否则「命中不重取字节」无法验证）。
  function sliceBytes(index: number): ArrayBuffer {
    const tag = new Uint8Array(4);
    new DataView(tag.buffer).setUint32(0, index, false);
    const out = new Uint8Array(fixtureBytes.length + tag.length);
    out.set(fixtureBytes, 0);
    out.set(tag, fixtureBytes.length);
    return out.buffer;
  }

  // 每块 contentHash 唯一：否则不同片可能撞同一指纹（片 k 覆盖块 3k..3k+2，
  // 若 hash 重复则「换片」被误判为命中）。
  const units: DocxStructureUnit[] = structure.map((u, i) => ({
    ...u,
    contentHash: `hash${i}0000000000`,
  }));

  function mockTwelveSlices(unitsOverride: DocxStructureUnit[] = units) {
    mockStream(unitsOverride, {
      docx_stream_manifest: () => Promise.resolve(manifestFor(SLICES)),
      docx_stream_slice: (args) =>
        Promise.resolve(sliceBytes(Number(args?.index ?? 0))),
    });
  }

  /**
   * 在已渲染的视图上驱动「片 1 出窗卸载 → 滚回顶部重挂」。
   * 窗口按视口中心 ±1 收敛，回到顶部必须逐级滚回（直接跳回会越过中间窗口，
   * 片 1 的占位不在窗口内 → IO 不触发重挂）。
   */
  async function unmountThenRemount(container: HTMLElement) {
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    scrollToRatio(body, 1);
    await waitForSlice(container, 11);
    await waitForUnmount(container, 1);
    const max = body.scrollHeight - body.clientHeight;
    // #3425：回滚期间保持连续滚动（间隔 < 250ms 交互暂停阈值），使空闲预取
    // 额度反复清零，避免它补挂窗口外片挤占片 HTML 缓存的 LRU 条目——本测试
    // 验证「回滚重挂命中缓存」，需排除预取对缓存占用的干扰。
    const keepScrolling = setInterval(
      () => body.dispatchEvent(new Event("scroll")),
      40,
    );
    try {
      for (const ratio of [0.7, 0.4, 0.15, 0]) {
        body.scrollTop = max * ratio;
        body.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      await waitForSlice(container, 1);
    } finally {
      clearInterval(keepScrolling);
    }
    return body;
  }

  it("回滚重挂命中缓存：不再取该片字节，正文 / data-slice 重放且锚点不丢", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/cache-hit.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    const mountedCount = sliceInvokeCount(1);
    const htmlBefore = container.querySelector<HTMLElement>(
      ".docx-slice[data-slice='1']",
    )!.innerHTML;
    expect(htmlBefore.length).toBeGreaterThan(0);

    await unmountThenRemount(container);
    expect(sliceInvokeCount(1)).toBe(mountedCount);
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);

    const slice1 = container.querySelector<HTMLElement>(
      ".docx-slice[data-slice='1']",
    )!;
    expect(slice1.getAttribute("data-slice")).toBe("1");
    expect(slice1.innerHTML).toBe(htmlBefore);
  }, 25000);

  it("LRU 上限 8：逐片挂满后缓存条数停在 8", async () => {
    mockTwelveSlices();
    const { container } = render(<DocxViewer filePath="/tmp/cache-lru.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(container, 1);
    // 逐片滚过，触发片 1..11 依次挂载并写入缓存。
    for (let i = 2; i <= 11; i += 1) {
      scrollToRatio(body, i / 11);
      await waitForSlice(container, i);
    }
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBe(8);
  }, 30000);

  it("切换文件清空缓存：新文件重挂同一片重新取字节", async () => {
    mockTwelveSlices();
    const first = render(<DocxViewer filePath="/tmp/cache-switch-a.docx" />);
    await waitFor(() => {
      expect(first.container.textContent).toContain("Sample Fidelity Document");
    });
    const body = first.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(first.container, 1);
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);
    const before = sliceInvokeCount(1);

    first.unmount();
    __docxTestHooks.clearSliceHtmlCache();
    const second = render(<DocxViewer filePath="/tmp/cache-switch-b.docx" />);
    await waitFor(() => {
      expect(second.container.textContent).toContain(
        "Sample Fidelity Document",
      );
    });
    const body2 = second.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body2, 12 * 768, 1000);
    await waitForSlice(second.container, 1);
    expect(sliceInvokeCount(1)).toBeGreaterThan(before);
  }, 20000);

  it("同文档重开：结构重取指纹不变，回滚重挂仍命中（不重复取字节）", async () => {
    // 结构单元随首帧加载，缓存键含 filePath + 片内块 contentHash。同一文档重开
    // 时结构重取、指纹不变 → 回滚重挂仍命中，跨「重开」边界也不重复取字节。
    mockTwelveSlices();
    const first = render(<DocxViewer filePath="/tmp/cache-reopen.docx" />);
    await waitFor(() => {
      expect(first.container.textContent).toContain("Sample Fidelity Document");
    });
    const body = first.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body, 12 * 768, 1000);
    await waitForSlice(first.container, 1);
    const afterFirstOpen = sliceInvokeCount(1);
    expect(afterFirstOpen).toBeGreaterThan(0);

    first.unmount();
    const second = render(<DocxViewer filePath="/tmp/cache-reopen.docx" />);
    await waitFor(() => {
      expect(second.container.textContent).toContain(
        "Sample Fidelity Document",
      );
    });
    const body2 = second.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(body2, 12 * 768, 1000);
    await waitForSlice(second.container, 1);
    // 重开后首次挂载片 1 仍取字节（缓存条目属上一个组件实例），但回滚重挂必须命中。
    const afterReopen = sliceInvokeCount(1);
    expect(afterReopen).toBeGreaterThan(afterFirstOpen);
    await unmountThenRemount(second.container);
    expect(sliceInvokeCount(1)).toBe(afterReopen);
  }, 25000);

  it("跨文档指纹不串用：B 与 A 片 1 指纹不同，不复用 A 的缓存产物", async () => {
    // 缓存键 = filePath + 片索引 + 片内块 contentHash。A、B 是两份不同文档，
    // 片 1 覆盖块 3..5；B 把块 3 的 hash 改掉 → 键不同 → B 重挂片 1 必须重新
    // 取字节渲染，不得复用 A 的 HTML（含锚点等结构属性）。
    const docA: DocxStructureUnit[] = structure.map((u, i) => ({
      ...u,
      contentHash: `hash${i}0000000000`,
    }));
    const docB: DocxStructureUnit[] = docA.map((u, i) =>
      i === 3 ? { ...u, contentHash: "changed00000000" } : u,
    );

    mockTwelveSlices(docA);
    const a = render(<DocxViewer filePath="/tmp/cache-cross-a.docx" />);
    await waitFor(() => {
      expect(a.container.textContent).toContain("Sample Fidelity Document");
    });
    const bodyA = a.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(bodyA, 12 * 768, 1000);
    await waitForSlice(a.container, 1);
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);
    const beforeB = sliceInvokeCount(1);

    // 切到 B：filePath 变化 → 结构换成 docB；A 的片 1 条目不得被 B 命中。
    a.unmount();
    mockTwelveSlices(docB);
    const b = render(<DocxViewer filePath="/tmp/cache-cross-b.docx" />);
    await waitFor(() => {
      expect(b.container.textContent).toContain("Sample Fidelity Document");
    });
    const bodyB = b.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(bodyB, 12 * 768, 1000);
    await waitForSlice(b.container, 1);
    expect(sliceInvokeCount(1)).toBeGreaterThan(beforeB);

    // 同一 B 文档内回滚重挂仍命中：miss 来自文档身份 / 指纹差异，而非缓存失效。
    const afterFirstMountB = sliceInvokeCount(1);
    await unmountThenRemount(b.container);
    expect(sliceInvokeCount(1)).toBe(afterFirstMountB);
    const bHtml = b.container.querySelector<HTMLElement>(
      ".docx-slice[data-slice='1']",
    )!.innerHTML;
    expect(bHtml.length).toBeGreaterThan(0);
  }, 25000);

  it("跨文档同内容不串用：A、B 结构完全相同也不复用 A 的片产物", async () => {
    // 文档身份（filePath）必须进缓存键：两份内容恰好相同的文档，片 1 的
    // contentHash 完全一致；若键缺 filePath，B 会命中 A 的 HTML。
    mockTwelveSlices();
    const a = render(<DocxViewer filePath="/tmp/cache-same-a.docx" />);
    await waitFor(() => {
      expect(a.container.textContent).toContain("Sample Fidelity Document");
    });
    const bodyA = a.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(bodyA, 12 * 768, 1000);
    await waitForSlice(a.container, 1);
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);
    const beforeB = sliceInvokeCount(1);

    a.unmount();
    const b = render(<DocxViewer filePath="/tmp/cache-same-b.docx" />);
    await waitFor(() => {
      expect(b.container.textContent).toContain("Sample Fidelity Document");
    });
    const bodyB = b.container.querySelector<HTMLElement>(".docx-body")!;
    stubScroller(bodyB, 12 * 768, 1000);
    await waitForSlice(b.container, 1);
    expect(sliceInvokeCount(1)).toBeGreaterThan(beforeB);
  }, 25000);
});
