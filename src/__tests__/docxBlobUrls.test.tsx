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
  canCreateObjectUrl,
  collectBlobUrls,
  renderDocxSlice,
  revokeBlobUrls,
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

function bytesResponse(bytes: Uint8Array): Response {
  return {
    ok: true,
    status: 200,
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
  slices: Array<{ index: number; blockCount: number; blockIndexStart: number }>,
): DocxStreamManifest {
  return { totalXmlBytes: 1, slices };
}

function imageHost(urls: string[], anchorCount = 0): HTMLElement {
  const host = document.createElement("div");
  for (const url of urls) {
    const img = document.createElement("img");
    img.setAttribute("src", url);
    host.appendChild(img);
  }
  for (let i = 0; i < anchorCount; i += 1) {
    const anchor = document.createElement("span");
    anchor.setAttribute("data-biaoyue-anchor", `b${i}`);
    host.appendChild(anchor);
  }
  return host;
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

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly targets = new Set<Element>();
  private readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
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

/**
 * #3500：docx 图片改走 Blob URL 后的渲染 / 缓存 / 生命周期。
 *
 * jsdom 自带 URL.createObjectURL（blob:nodedata:...），故默认路径即 blob:。
 * 用例覆盖：
 * - 渲染产物是 blob: src，且缓存条目记录 blobUrls；
 * - 缓存命中重放复用同一 blob: URL 且不释放；
 * - LRU 驱逐 / 覆盖 / clearCache 释放；
 * - 切文件 / 卸载释放片 0 的 blob: URL；
 * - 缺 createObjectURL 时回退 base64（data:）。
 */
describe("docx Blob URL 渲染与生命周期（#3500）", () => {
  const units: DocxStructureUnit[] = structure.map((u, i) => ({
    ...u,
    contentHash: `hash${i}0000000000`,
  }));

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
    __docxTestHooks.clearSliceHtmlCache();
    vi.unstubAllGlobals();
    delete (window as unknown as Record<string, unknown>).requestIdleCallback;
    delete (window as unknown as Record<string, unknown>).cancelIdleCallback;
  });

  afterAll(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
  });

  it("环境探针：jsdom 支持 createObjectURL（默认走 blob: 通路）", () => {
    expect(canCreateObjectUrl()).toBe(true);
  });

  it("renderDocxSlice 产出 blob: 图且 collectBlobUrls 收集到", async () => {
    const host = document.createElement("div");
    const style = document.createElement("div");
    document.body.append(host, style);
    await renderDocxSlice(fixtureBytes, host, style, structure, 0);
    const imgs = Array.from(host.querySelectorAll("img"));
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img.getAttribute("src")?.startsWith("blob:")).toBe(true);
    }
    const urls = collectBlobUrls(host);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u.startsWith("blob:")).toBe(true);
    host.remove();
    style.remove();
    revokeBlobUrls(urls);
  });

  it("缓存条目记录 blobUrls；命中重放复用同一 URL 且不释放", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    mockStream(units, {
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
          ]),
        ),
      docx_stream_slice: (args) => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(
      <DocxViewer filePath="/tmp/blob-cache.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 片 0 常驻，不进缓存；缓存里此时应无条目。
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBe(0);

    // 滚到片 1 触发挂载 + 缓存写入。
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    Object.defineProperty(body, "scrollHeight", {
      value: 3 * 768,
      configurable: true,
    });
    Object.defineProperty(body, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    body.scrollTop = 2000;
    body.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
    await waitFor(() => {
      expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);
    });
    const slice1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    const srcs = Array.from(slice1.querySelectorAll("img"))
      .map((img) => img.getAttribute("src"))
      .filter((s): s is string => !!s);
    expect(srcs.length).toBeGreaterThan(0);
    for (const s of srcs) expect(s.startsWith("blob:")).toBe(true);
    const before = revokeSpy.mock.calls.length;

    // #3516：清缓存时片 1 仍挂载、其 <img> 仍引用这些 blob:，故清缓存不得释放
    // （否则正在显示的图片会破图）。
    __docxTestHooks.clearSliceHtmlCache();
    const revokedOnClear = revokeSpy.mock.calls
      .slice(before)
      .map((c) => c[0] as string);
    for (const s of srcs) expect(revokedOnClear).not.toContain(s);

    // 活跃 DOM 引用消失（片 1 卸载）后再 prune，此时无缓存 / DOM 引用 → 释放。
    slice1.remove();
    __docxTestHooks.clearSliceHtmlCache();
    const revoked = revokeSpy.mock.calls.map((c) => c[0] as string);
    for (const s of srcs) expect(revoked).toContain(s);
    revokeSpy.mockRestore();
  });

  it("LRU 驱逐释放被挤出条目的 blob: URL", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    const slices = Array.from({ length: 12 }, (_, i) => ({
      index: i,
      blockCount: 3,
      blockIndexStart: i * 3,
    }));
    mockStream(units, {
      docx_stream_manifest: () => Promise.resolve(manifestFor(slices)),
      docx_stream_slice: (args) => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/blob-lru.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    Object.defineProperty(body, "scrollHeight", {
      value: 12 * 768,
      configurable: true,
    });
    Object.defineProperty(body, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    for (let i = 1; i <= 11; i += 1) {
      body.scrollTop = (body.scrollHeight - body.clientHeight) * (i / 11);
      body.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelector(`.docx-slice[data-slice="${i}"]`),
          ).not.toBeNull();
        },
        { timeout: 4000 },
      );
    }
    // LRU 上限 8：逐片挂满后必有旧条目被驱逐 → 其 blob: 被释放。
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBe(8);
    expect(revokeSpy.mock.calls.length).toBeGreaterThan(0);
    revokeSpy.mockRestore();
  });

  it("切文件 / 卸载释放片 0 的 blob: URL", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    mockStream(units, {
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container, unmount } = render(
      <DocxViewer filePath="/tmp/blob-slice0.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    const slice0Srcs = Array.from(body.querySelectorAll("img"))
      .map((img) => img.getAttribute("src"))
      .filter((s): s is string => !!s && s.startsWith("blob:"));
    expect(slice0Srcs.length).toBeGreaterThan(0);
    const before = revokeSpy.mock.calls.length;
    unmount();
    expect(revokeSpy.mock.calls.length).toBeGreaterThan(before);
    const revoked = revokeSpy.mock.calls.map((c) => c[0]);
    for (const s of slice0Srcs) expect(revoked).toContain(s);
    revokeSpy.mockRestore();
  });

  it("units 晚到刷新缓存：旧指纹条目与活跃 host 共享的 blob: 不被释放，旧指纹键被移除", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    const filePath = "/tmp/blob-late-units.docx";
    const slices = Array.from({ length: 12 }, (_, i) => ({
      index: i,
      blockCount: 3,
      blockIndexStart: i * 3,
    }));
    // 首帧 units 未就绪（结构解析延后一拍），片 1 先以「无 units」指纹入缓存。
    let releaseStructure!: () => void;
    const structureGate = new Promise<void>((resolve) => {
      releaseStructure = resolve;
    });
    mockStream(units, {
      docx_stream_manifest: () => Promise.resolve(manifestFor(slices)),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => structureGate.then(() => units),
    });
    const { container } = render(<DocxViewer filePath={filePath} />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    Object.defineProperty(body, "scrollHeight", {
      value: 12 * 768,
      configurable: true,
    });
    Object.defineProperty(body, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    body.scrollTop = 768;
    body.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
    await waitFor(() => {
      expect(__docxTestHooks.getSliceHtmlCacheSize()).toBeGreaterThan(0);
    });

    const slice1 = container.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    )!;
    const liveSrcs = Array.from(slice1.querySelectorAll("img"))
      .map((img) => img.getAttribute("src"))
      .filter((s): s is string => !!s && s.startsWith("blob:"));
    expect(liveSrcs.length).toBeGreaterThan(0);
    const slice1Prefix = `${filePath}#1:`;
    const oldSlice1Keys = __docxTestHooks
      .getSliceHtmlCacheKeys()
      .filter((k) => k.startsWith(slice1Prefix));
    expect(oldSlice1Keys.length).toBeGreaterThan(0);
    const cachedBefore = __docxTestHooks.getSliceHtmlCacheBlobUrls();
    for (const src of liveSrcs) expect(cachedBefore).toContain(src);

    // units 到达 → backfill 用当前指纹重写缓存，旧「无 units」指纹条目被删除。
    const before = revokeSpy.mock.calls.length;
    releaseStructure();
    await waitFor(
      () => {
        expect(slice1.querySelectorAll("[data-biaoyue-anchor]").length).toBe(
          units.filter((u) => u.blockIndex >= 3 && u.blockIndex < 6).length,
        );
      },
      { timeout: 4000 },
    );
    await waitFor(
      () => {
        const keys = __docxTestHooks
          .getSliceHtmlCacheKeys()
          .filter((k) => k.startsWith(slice1Prefix));
        expect(keys).toHaveLength(1);
        for (const oldKey of oldSlice1Keys) expect(keys).not.toContain(oldKey);
      },
      { timeout: 4000 },
    );
    const revoked = revokeSpy.mock.calls
      .slice(before)
      .map((c) => c[0] as string);
    for (const src of liveSrcs) expect(revoked).not.toContain(src);
    const keysAfter = __docxTestHooks
      .getSliceHtmlCacheKeys()
      .filter((k) => k.startsWith(slice1Prefix));
    const after =
      __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keysAfter[0]) ?? [];
    for (const src of liveSrcs) expect(after).toContain(src);
    revokeSpy.mockRestore();
  }, 15000);

  it("cacheSliceHtml 同键覆盖：新旧条目共享的 blob: URL 不释放且不重复占位", () => {
    const filePath = "/tmp/blob-same-key-overwrite.docx";
    const u1 = URL.createObjectURL(new Blob(["u1"]));
    const u2 = URL.createObjectURL(new Blob(["u2"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "same-hash",
        imageHost([u1, u2]),
      );
      const prefix = `${filePath}#1:`;
      const keysBefore = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(keysBefore).toHaveLength(1);
      expect(
        __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keysBefore[0]),
      ).toEqual(expect.arrayContaining([u1, u2]));

      const before = revokeSpy.mock.calls.length;
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "same-hash",
        imageHost([u1, u2]),
      );

      const revoked = revokeSpy.mock.calls
        .slice(before)
        .map((c) => c[0] as string);
      expect(revoked).toHaveLength(0);
      const keysAfter = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(keysAfter).toEqual(keysBefore);
      expect(
        __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keysAfter[0]),
      ).toEqual(expect.arrayContaining([u1, u2]));
      expect(
        __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keysAfter[0]),
      ).toHaveLength(2);
    } finally {
      __docxTestHooks.clearSliceHtmlCache();
      revokeSpy.mockRestore();
      URL.revokeObjectURL(u1);
      URL.revokeObjectURL(u2);
    }
  });

  it("cacheSliceHtml 同键覆盖：未被新条目复用的旧 blob: URL 释放，仍共享的不释放", () => {
    const filePath = "/tmp/blob-partial-overwrite.docx";
    const u1 = URL.createObjectURL(new Blob(["u1"]));
    const u2 = URL.createObjectURL(new Blob(["u2"]));
    const u3 = URL.createObjectURL(new Blob(["u3"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "same-hash",
        imageHost([u1, u2]),
      );
      const prefix = `${filePath}#1:`;
      const keysBefore = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(keysBefore).toHaveLength(1);

      const before = revokeSpy.mock.calls.length;
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "same-hash",
        imageHost([u1, u3]),
      );

      const revoked = revokeSpy.mock.calls
        .slice(before)
        .map((c) => c[0] as string);
      expect(revoked).not.toContain(u1);
      expect(revoked).toContain(u2);
      expect(revoked).not.toContain(u3);
      const keys = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(keys).toEqual(keysBefore);
      const entryUrls =
        __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keys[0]) ?? [];
      expect(entryUrls).toEqual(expect.arrayContaining([u1, u3]));
      expect(entryUrls).not.toContain(u2);
    } finally {
      __docxTestHooks.clearSliceHtmlCache();
      revokeSpy.mockRestore();
      URL.revokeObjectURL(u1);
      URL.revokeObjectURL(u2);
      URL.revokeObjectURL(u3);
    }
  });

  it("refreshSliceHtmlCacheAfterUnits：保留活跃 host 引用地址，释放未复用旧地址并删旧指纹键", () => {
    const filePath = "/tmp/blob-refresh-cache.docx";
    const uShared = URL.createObjectURL(new Blob(["shared"]));
    const uStale = URL.createObjectURL(new Blob(["stale"]));
    const uOtherSlice = URL.createObjectURL(new Blob(["other-slice"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    const liveHost = imageHost([uShared], 3);
    document.body.appendChild(liveHost);
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "old-fingerprint",
        imageHost([uShared, uStale]),
      );
      __docxTestHooks.cacheSliceHtml(
        filePath,
        2,
        "other-slice-hash",
        imageHost([uOtherSlice]),
      );
      const prefix = `${filePath}#1:`;
      const oldKeys = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(oldKeys).toHaveLength(1);

      const manifest = manifestFor([
        { index: 0, blockCount: 3, blockIndexStart: 0 },
        { index: 1, blockCount: 3, blockIndexStart: 3 },
        { index: 2, blockCount: 3, blockIndexStart: 6 },
      ]);
      const before = revokeSpy.mock.calls.length;
      __docxTestHooks.refreshSliceHtmlCacheAfterUnits(
        filePath,
        1,
        liveHost,
        manifest,
        units,
        3,
      );

      const revoked = revokeSpy.mock.calls
        .slice(before)
        .map((c) => c[0] as string);
      expect(revoked).not.toContain(uShared);
      expect(revoked).toContain(uStale);
      expect(revoked).not.toContain(uOtherSlice);
      expect(liveHost.querySelector("img")!.getAttribute("src")).toBe(uShared);

      const keysAfter = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .filter((k) => k.startsWith(prefix));
      expect(keysAfter).toHaveLength(1);
      for (const oldKey of oldKeys) expect(keysAfter).not.toContain(oldKey);
      const entryUrls =
        __docxTestHooks.getSliceHtmlCacheEntryBlobUrls(keysAfter[0]) ?? [];
      expect(entryUrls).toContain(uShared);
      expect(entryUrls).not.toContain(uStale);

      __docxTestHooks.refreshSliceHtmlCacheAfterUnits(
        filePath,
        1,
        liveHost,
        manifest,
        units,
        3,
      );
      const revokedAfterSecond = revokeSpy.mock.calls
        .slice(before)
        .map((c) => c[0] as string);
      expect(revokedAfterSecond).not.toContain(uShared);
    } finally {
      liveHost.remove();
      __docxTestHooks.clearSliceHtmlCache();
      revokeSpy.mockRestore();
      URL.revokeObjectURL(uShared);
      URL.revokeObjectURL(uStale);
      URL.revokeObjectURL(uOtherSlice);
    }
  });

  it("LRU 驱逐释放被挤出条目的 blob: URL，且不影响仍被 host 引用的地址", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    const slices = Array.from({ length: 12 }, (_, i) => ({
      index: i,
      blockCount: 3,
      blockIndexStart: i * 3,
    }));
    mockStream(units, {
      docx_stream_manifest: () => Promise.resolve(manifestFor(slices)),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(
      <DocxViewer filePath="/tmp/blob-evict.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body")!;
    Object.defineProperty(body, "scrollHeight", {
      value: 12 * 768,
      configurable: true,
    });
    Object.defineProperty(body, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    body.scrollTop = 768;
    body.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(
          container.querySelector('.docx-slice[data-slice="1"]'),
        ).not.toBeNull();
      },
      { timeout: 4000 },
    );
    const srcs1 = Array.from(
      container
        .querySelector<HTMLElement>('.docx-slice[data-slice="1"]')!
        .querySelectorAll("img"),
    )
      .map((img) => img.getAttribute("src"))
      .filter((s): s is string => !!s && s.startsWith("blob:"));
    expect(srcs1.length).toBeGreaterThan(0);

    // 继续挂载到超过 LRU 上限（8）：被挤出的条目其 blob: 必须被释放。
    for (let i = 2; i <= 9; i += 1) {
      body.scrollTop = (body.scrollHeight - body.clientHeight) * (i / 11);
      body.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelector(`.docx-slice[data-slice="${i}"]`),
          ).not.toBeNull();
        },
        { timeout: 4000 },
      );
    }
    expect(__docxTestHooks.getSliceHtmlCacheSize()).toBe(8);
    const revoked = revokeSpy.mock.calls.map((c) => c[0] as string);
    expect(revoked.length).toBeGreaterThan(0);
    // 被释放的正是最早挂载、已被挤出 LRU 的片 1 的地址。
    for (const src of srcs1) expect(revoked).toContain(src);
    // 仍在缓存里的条目地址不得被释放（它们还被各自 host 引用）。
    const cached = __docxTestHooks.getSliceHtmlCacheBlobUrls();
    for (const url of cached) expect(revoked).not.toContain(url);
    revokeSpy.mockRestore();
  }, 20000);

  it("缺 createObjectURL 时回退 base64（data:）", async () => {
    // RENDER_OPTIONS.useBase64URL 在模块加载时按 canCreateObjectUrl() 快照，
    // 运行期移除 API 不会改写它；这里直接验证「回退选项 → docx-preview 产出
    // data: src」这一语义（守卫分支据此把选项设为 true）。
    const original = URL.createObjectURL;
    // @ts-expect-error 测试用：临时移除 API 验证守卫判定。
    URL.createObjectURL = undefined;
    try {
      expect(canCreateObjectUrl()).toBe(false);
    } finally {
      URL.createObjectURL = original;
    }
    expect(canCreateObjectUrl()).toBe(true);

    const host = document.createElement("div");
    const style = document.createElement("div");
    document.body.append(host, style);
    const docxPreview = await import("docx-preview");
    await docxPreview.renderAsync(
      fixtureBytes as unknown as Blob,
      host,
      style,
      {
        inWrapper: false,
        experimental: true,
        useBase64URL: true,
        renderAltChunks: false,
        ignoreFonts: true,
        renderHeaders: true,
        renderFooters: true,
      },
    );
    const imgs = Array.from(host.querySelectorAll("img"));
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img.getAttribute("src")?.startsWith("data:")).toBe(true);
    }
    host.remove();
    style.remove();
  });

  /**
   * #3516：LRU 驱逐 / 清缓存不得释放仍被活跃 DOM 引用的 blob:。
   *
   * 复现路径：图片密集的片仍挂载时其缓存条目被 LRU 挤出，若立即 revoke，
   * 正在显示的 <img> 会先破图再恢复（#3516）。修复后改为「入 pending →
   * 引用消失才 prune」，故断言：
   * - 驱逐时 DOM 仍引用 → 不 revoke；
   * - DOM 引用消失后再 prune → revoke。
   */
  it("LRU 驱逐时仍被活跃 DOM 引用的 blob: 不释放，DOM 移除后才释放（#3516）", () => {
    const filePath = "/tmp/blob-evict-live-dom.docx";
    const uLive = URL.createObjectURL(new Blob(["live"]));
    const uGone = URL.createObjectURL(new Blob(["gone"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    // 活跃 host 引用 uLive；uGone 无 DOM 引用。
    const liveHost = imageHost([uLive]);
    document.body.appendChild(liveHost);
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "hash-a",
        imageHost([uLive, uGone]),
      );
      const oldKey = __docxTestHooks
        .getSliceHtmlCacheKeys()
        .find((k) => k.startsWith(`${filePath}#1:`))!;
      const before = revokeSpy.mock.calls.length;
      // 用当前 units 指纹刷新缓存：旧指纹条目被删除（等价 LRU 挤出路径）。
      const manifest = manifestFor([
        { index: 0, blockCount: 3, blockIndexStart: 0 },
        { index: 1, blockCount: 3, blockIndexStart: 3 },
      ]);
      __docxTestHooks.refreshSliceHtmlCacheAfterUnits(
        filePath,
        1,
        liveHost,
        manifest,
        units,
        3,
      );
      expect(__docxTestHooks.getSliceHtmlCacheKeys()).not.toContain(oldKey);
      const revokedOnEvict = revokeSpy.mock.calls
        .slice(before)
        .map((c) => c[0] as string);
      // uLive 仍被活跃 DOM 引用 → 保留；uGone 无引用 → 立即释放。
      expect(revokedOnEvict).not.toContain(uLive);
      expect(revokedOnEvict).toContain(uGone);

      // 活跃 DOM 引用消失后再 prune → uLive 释放。
      liveHost.remove();
      __docxTestHooks.clearSliceHtmlCache();
      const revoked = revokeSpy.mock.calls.map((c) => c[0] as string);
      expect(revoked).toContain(uLive);
      revokeSpy.mockRestore();
    } finally {
      liveHost.remove();
      URL.revokeObjectURL(uLive);
      URL.revokeObjectURL(uGone);
    }
  });

  it("清缓存时仍被活跃 DOM 引用的 blob: 保留，DOM 移除后释放（#3516）", () => {
    const filePath = "/tmp/blob-clear-live-dom.docx";
    const uLive = URL.createObjectURL(new Blob(["live"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    const liveHost = imageHost([uLive]);
    document.body.appendChild(liveHost);
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "hash-live",
        imageHost([uLive]),
      );
      const before = revokeSpy.mock.calls.length;
      __docxTestHooks.clearSliceHtmlCache();
      // 清缓存后 DOM 仍引用 → 不释放。
      expect(
        revokeSpy.mock.calls.slice(before).map((c) => c[0] as string),
      ).not.toContain(uLive);
      // DOM 移除后再 prune → 释放。
      liveHost.remove();
      __docxTestHooks.clearSliceHtmlCache();
      expect(revokeSpy.mock.calls.map((c) => c[0] as string)).toContain(uLive);
      revokeSpy.mockRestore();
    } finally {
      liveHost.remove();
      URL.revokeObjectURL(uLive);
    }
  });

  it("无 DOM 引用时驱逐 / 清缓存立即释放 blob:（#3516 不回归）", () => {
    const filePath = "/tmp/blob-evict-no-dom.docx";
    const u = URL.createObjectURL(new Blob(["orphan"]));
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL");
    try {
      __docxTestHooks.cacheSliceHtml(
        filePath,
        1,
        "hash-orphan",
        imageHost([u]),
      );
      const before = revokeSpy.mock.calls.length;
      __docxTestHooks.clearSliceHtmlCache();
      // 无缓存 / DOM 引用 → prune 立即释放。
      expect(
        revokeSpy.mock.calls.slice(before).map((c) => c[0] as string),
      ).toContain(u);
      revokeSpy.mockRestore();
    } finally {
      URL.revokeObjectURL(u);
    }
  });
});
