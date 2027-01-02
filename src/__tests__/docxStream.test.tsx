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
  captureDocxStyleSnapshot,
  renderDocxSlice,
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
  slices: Array<{ index: number; blockCount: number; blockIndexStart: number }>,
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
  // docx-preview experimental tab-stop 刷新带 500ms 延迟定时器；环境销毁前排空，
  // 否则定时器在 jsdom 卸载后触发会报 computePixelToPoint 异常。
  await new Promise((resolve) => setTimeout(resolve, 600));
});

describe("DocxViewer 流式切片首帧（#3087）", () => {
  it("manifest → 片 0 成功：片 0 容器渲染 + 锚点对位区间 units", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: structure.length, blockIndexStart: 0 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    // 等片 0 容器契约就绪（data-slice="0"），而不只是正文文本出现——#3473 起
    // 后处理分块让出，文本先于 data-slice / 锚点写入。
    await waitFor(() => {
      expect(container.querySelector('[data-slice="0"]')).not.toBeNull();
    });
    // 片 0 覆盖全部块 → 锚点对位全部结构单元。
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
      structure.length,
    );
    expect(invokeMock).toHaveBeenCalledWith("docx_stream_manifest", {
      path: "/tmp/a.docx",
    });
    expect(invokeMock).toHaveBeenCalledWith("docx_stream_slice", {
      path: "/tmp/a.docx",
      index: 0,
      blockIndexStart: 0,
      blockCount: structure.length,
    });
    const sliceCalls = invokeMock.mock.calls.filter(
      ([cmd]) => cmd === "docx_stream_slice",
    );
    expect(sliceCalls).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).not.toBeNull();
  });

  it("片 0 只对位 manifest 区间内的 units（区间外不参与锚点）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([{ index: 0, blockCount: 3, blockIndexStart: 0 }]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 片 0 只含 3 个结构单元，渲染出的 DOM 顶层块是 14 个 → 数量不等。
    // 前 3 个单元文本与 DOM 前 3 个子节点匹配，按文本对位只打这 3 个锚点，
    // 区间外单元不参与对位（#3419 文本对位路径）。
    const anchors = Array.from(
      container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(anchors).toEqual(structure.slice(0, 3).map((u) => u.blockKey));
  });

  it("manifest 失败回退全量：既有渲染完成、无错误态、不取片", async () => {
    mockStream({
      docx_stream_manifest: () => Promise.reject(new Error("切片扫描失败")),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    // #3473：后处理分块让出，等锚点（渲染收尾产物）而非正文文本。
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).not.toBeNull();
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === "docx_stream_slice"),
    ).toBe(false);
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
      structure.length,
    );
  });

  it("片 0 失败回退全量：既有渲染完成、无错误态", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: structure.length, blockIndexStart: 0 },
          ]),
        ),
      docx_stream_slice: () => Promise.reject(new Error("片 zip 组装失败")),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    // #3473：后处理分块让出，等锚点（渲染收尾产物）而非正文文本。
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).not.toBeNull();
  });

  it("空 manifest（slices: []）回退全量：内容渲染、无错误态", async () => {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor([])),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    // #3473：后处理分块让出，等锚点（渲染收尾产物）而非正文文本。
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(container.querySelector('[data-slice="0"]')).toBeNull();
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === "docx_stream_slice"),
    ).toBe(false);
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
      structure.length,
    );
  });

  it("renderDocxSlice：片容器渲染 + data-slice 补回 + 锚点按片区间对位", async () => {
    const host = document.createElement("div");
    const style = document.createElement("div");
    document.body.append(host, style);
    const slice = { index: 1, blockCount: 3, blockIndexStart: 3 };
    const anchors = await renderDocxSlice(
      fixtureBytes,
      host,
      style,
      structure.slice(
        slice.blockIndexStart,
        slice.blockIndexStart + slice.blockCount,
      ),
      1,
    );
    expect(host.getAttribute("data-slice")).toBe("1");
    // 片 1 只含 3 块，但整份夹具渲染进片容器会产出 14 个顶层块（数量不等）。
    // #3462：按序对位应跳过前 3 个非本片块，把 3 个单元锚到对应段落。
    expect(anchors).toBe(3);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual([
      structure[3].blockKey,
      structure[4].blockKey,
      structure[5].blockKey,
    ]);
    host.remove();
    style.remove();
  });

  it("图片异步解码：片内 <img> 带 loading=lazy / decoding=async（#3425）", async () => {
    const host = document.createElement("div");
    const style = document.createElement("div");
    document.body.append(host, style);
    await renderDocxSlice(fixtureBytes, host, style, structure, 0);
    const imgs = Array.from(host.querySelectorAll("img"));
    // 夹具内嵌一张 PNG；净化阶段必须补上异步属性，且过 DOMPurify 白名单保留。
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img.getAttribute("loading")).toBe("lazy");
      expect(img.getAttribute("decoding")).toBe("async");
    }
    host.remove();
    style.remove();
  });

  it("锚点全局对位：全量 units 逐块写入 blockKey（跨片同一套键）", async () => {
    const host = document.createElement("div");
    const style = document.createElement("div");
    document.body.append(host, style);
    const anchors = await renderDocxSlice(
      fixtureBytes,
      host,
      style,
      structure,
      0,
    );
    const keys = Array.from(
      host.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(anchors).toBe(structure.length);
    expect(keys).toEqual(structure.map((u) => u.blockKey));
    host.remove();
    style.remove();
  });

  it("渐现：打开只预取片 1，滚动近底逐片补齐到全片数（#3203 视口驱动）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
            { index: 4, blockCount: 3, blockIndexStart: 12 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    // 打开后只预取片 1，不后台全量。
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    // 挂载成功不再后台续排下一片。#3425 后仍有界预取只作用于虚拟化大文档
    // （> 8 片）；本例 5 片走小文档逐片预取，空闲不补挂，故 200ms 后仍 2 片。
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    // 滚近底部（5000 - 4200 - 1000 = -200 <= 600）：每卷一次补挂下一片。
    scroller.scrollTop = 4200;
    for (const expected of [3, 4, 5]) {
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelectorAll(".docx-slice[data-slice]"),
          ).toHaveLength(expected);
        },
        { timeout: 4000 },
      );
    }
    const indexes = Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => el.getAttribute("data-slice"))
      .sort();
    expect(indexes).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("滚动补片：滚近底部时按顺序挂下一个未挂载片（不跳号）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
            { index: 4, blockCount: 3, blockIndexStart: 12 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    // 近底部（5000 - 4200 - 1000 = -200 <= 600）：优先挂下一个未挂载片。
    // #3203：打开后已预取片 1，且不再后台续排；这里补挂的是片 2。
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    scroller.scrollTop = 4200;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="2"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    const order = invokeMock.mock.calls
      .filter(([c]) => c === "docx_stream_slice")
      .map(([, a]) => (a as { index?: number } | undefined)?.index);
    expect(order.slice(0, 3)).toEqual([0, 1, 2]);
  });

  it("滚动补片：静默期内视口优先片仍立即挂载；非优先片才延迟（#3203/#3440）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
            { index: 4, blockCount: 3, blockIndexStart: 12 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    // 先等片 1 预取完成（视口外默认只预取这 1 片，不后台续排）。
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    // #3440：滚近底部把片 2 标为视口优先（prioritySliceRef），静默门禁只挡
    // 后台 / 非优先挂载，故持续滚动期间片 2 仍须立即挂载——否则旧窗已卸载、
    // 新窗未挂，视口只剩占位 = 黑屏。
    const keepScrolling = setInterval(
      () => scroller.dispatchEvent(new Event("scroll")),
      40,
    );
    try {
      scroller.scrollTop = 4200;
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(container.querySelector('[data-slice="2"]')).not.toBeNull();
        },
        { timeout: 1500 },
      );
    } finally {
      clearInterval(keepScrolling);
    }
  });

  it("滚动补片：在途片完成后视口优先片先挂（#3203 恢复插队）", async () => {
    let releaseSlice1: (v: ArrayBuffer) => void = () => {};
    const slice1Gate = new Promise<ArrayBuffer>((resolve) => {
      releaseSlice1 = resolve;
    });
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
            { index: 4, blockCount: 3, blockIndexStart: 12 },
          ]),
        ),
      docx_stream_slice: (args?: Record<string, unknown>) =>
        Number(args?.index) === 1
          ? slice1Gate
          : Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 等 idle pump 真正开始取片 1（在途）。
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.filter(([c]) => c === "docx_stream_slice").length,
      ).toBeGreaterThanOrEqual(2);
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 5000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    scroller.scrollTop = 4200;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(() => {
      expect(
        invokeMock.mock.calls.filter(([c]) => c === "docx_stream_slice").length,
      ).toBeGreaterThanOrEqual(2);
    });
    releaseSlice1(fixtureBytes.slice().buffer);
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 2000 },
    );
    // #3203：片 1 完成后不再后台续排；再滚近底部才挂片 2。
    // #3425：有界预取仅作用于虚拟化大文档，本例 5 片不受影响，断言仍成立。
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelector('[data-slice="2"]')).toBeNull();
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="2"]')).not.toBeNull();
      },
      { timeout: 2000 },
    );
    const order = invokeMock.mock.calls
      .filter(([c]) => c === "docx_stream_slice")
      .map(([, a]) => (a as { index?: number } | undefined)?.index);
    // 在途片 1 完成后跳过队列中重复的 1，滚动后按顺序挂片 2（不重复取片、不跳号）。
    expect(order.slice(0, 3)).toEqual([0, 1, 2]);
  });

  it("逐片挂载后片容器仍按片序号串联（DOM 顺序稳定）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 4000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    // 打开预取片 1；近底部（4000 - 3000 - 1000 = 0 <= 600）逐片补挂 2、3。
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    scroller.scrollTop = 3000;
    for (const expected of [3, 4]) {
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelectorAll(".docx-slice[data-slice]"),
          ).toHaveLength(expected);
        },
        { timeout: 4000 },
      );
    }
    const domOrder = Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    ).map((el) => el.getAttribute("data-slice"));
    expect(domOrder).toEqual(["0", "1", "2", "3"]);
  });

  it("用户交互暂停批量预取：wheel 期间不推进队列，停手空闲后恢复", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
            { index: 3, blockCount: 3, blockIndexStart: 9 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    const wheel = () => scroller.dispatchEvent(new Event("wheel"));
    wheel();
    const keepWheeling = setInterval(wheel, 40);
    try {
      await waitFor(() => {
        expect(container.textContent).toContain("Sample Fidelity Document");
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(
        container.querySelectorAll(".docx-slice[data-slice]"),
      ).toHaveLength(1);
    } finally {
      clearInterval(keepWheeling);
    }
    // 停手后恢复：只预取片 1，不后台续排。
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(2);
      },
      { timeout: 4000 },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    Object.defineProperty(scroller, "scrollHeight", {
      value: 4000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    // 滚近底部逐片补挂（4000 - 3000 - 1000 = 0 <= 600）。
    scroller.scrollTop = 3000;
    for (const expected of [3, 4]) {
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelectorAll(".docx-slice[data-slice]"),
          ).toHaveLength(expected);
        },
        { timeout: 4000 },
      );
    }
  });

  it("滚动暂停批量预取：停住后空闲恢复", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 4000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    scroller.scrollTop = 0;
    const scroll = () => scroller.dispatchEvent(new Event("scroll"));
    scroll();
    const keepScrolling = setInterval(scroll, 40);
    try {
      await waitFor(() => {
        expect(container.textContent).toContain("Sample Fidelity Document");
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(
        Array.from(
          container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
        ).map((el) => el.getAttribute("data-slice")),
      ).toEqual(["0"]);
    } finally {
      clearInterval(keepScrolling);
    }
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    // 滚近底部（4000 - 3000 - 1000 = 0 <= 600）才补挂片 2。
    scroller.scrollTop = 3000;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(3);
      },
      { timeout: 4000 },
    );
  });

  it("单片渲染失败不中断后续片：失败片容器清理、后续片仍挂载", async () => {
    const invalidDocx = new Uint8Array([0, 1, 2, 3, 4, 5]);
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
          ]),
        ),
      docx_stream_slice: (args?: Record<string, unknown>) => {
        if (Number(args?.index) === 1) {
          return Promise.resolve(invalidDocx.slice().buffer);
        }
        return Promise.resolve(fixtureBytes.slice().buffer);
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(2);
      },
      { timeout: 4000 },
    );
    expect(container.querySelector(".docx-error")).toBeNull();
    // 失败片的半成品容器已移除，不留空白 / 残缺区块。
    expect(container.querySelectorAll(".docx-slice")).toHaveLength(2);
    const indexes = Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    ).map((el) => el.getAttribute("data-slice"));
    expect(indexes).toContain("0");
    expect(indexes).toContain("2");
    expect(indexes).not.toContain("1");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("渲染 docx 分片 1 失败，跳过该片"),
    );
    warn.mockRestore();
  });

  it("页签隐藏（active=false）暂停后续分片挂载，切回只预取下一片，滚动补齐（#3156/#3203）", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor(
            Array.from({ length: 8 }, (_, i) => ({
              index: i,
              blockCount: 3,
              blockIndexStart: i * 3,
            })),
          ),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const { container, rerender } = render(
      <DocxViewer filePath="/tmp/pause.docx" active />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 打开只预取片 1（视口驱动，不后台全量）。
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(2);
      },
      { timeout: 4000 },
    );
    await new Promise((r) => setTimeout(r, 150));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      2,
    );
    // 切走（keep-alive 隐藏）立即暂停后台分片挂载。
    rerender(<DocxViewer filePath="/tmp/pause.docx" active={false} />);
    await new Promise((r) => setTimeout(r, 300));
    const paused = container.querySelectorAll(".docx-slice[data-slice]").length;
    expect(paused).toBe(2);
    await new Promise((r) => setTimeout(r, 400));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      paused,
    );
    // 切回可见：只预取下一片（恰好多挂 1 片），不后台续挂。
    rerender(<DocxViewer filePath="/tmp/pause.docx" active />);
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(paused + 1);
      },
      { timeout: 4000 },
    );
    await new Promise((r) => setTimeout(r, 250));
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      paused + 1,
    );
    // 滚动近底（8000 - 7000 - 1000 = 0 <= 600）才逐片补齐剩余片。
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 8000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    scroller.scrollTop = 7000;
    for (let expected = paused + 2; expected <= 8; expected += 1) {
      scroller.dispatchEvent(new Event("scroll"));
      await waitFor(
        () => {
          expect(
            container.querySelectorAll(".docx-slice[data-slice]"),
          ).toHaveLength(expected);
        },
        { timeout: 4000 },
      );
    }
  }, 20000);

  it("单片取字节失败不中断后续片：失败片跳过、后续片仍挂载", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
          ]),
        ),
      docx_stream_slice: (args?: Record<string, unknown>) => {
        if (Number(args?.index) === 1) {
          return Promise.reject(new Error("片 zip 组装失败"));
        }
        return Promise.resolve(fixtureBytes.slice().buffer);
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(2);
      },
      { timeout: 4000 },
    );
    expect(container.querySelector(".docx-error")).toBeNull();
    const indexes = Array.from(
      container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    ).map((el) => el.getAttribute("data-slice"));
    expect(indexes).toEqual(["0", "2"]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("渲染 docx 分片 1 失败，跳过该片"),
    );
    warn.mockRestore();
  });

  it("片 0 失败回退后不进入渐现流程：全量态无片容器增长", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
          ]),
        ),
      docx_stream_slice: () => Promise.reject(new Error("片 zip 组装失败")),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(container.querySelectorAll(".docx-slice[data-slice]")).toHaveLength(
      0,
    );
    const sliceCalls = invokeMock.mock.calls.filter(
      ([cmd]) => cmd === "docx_stream_slice",
    );
    expect(sliceCalls).toHaveLength(1);
  });

  it("内存纪律：片 1+ 字节不进 docxCache（缓存只含片 0）", async () => {
    const returned: ArrayBuffer[] = [];
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: 3, blockIndexStart: 0 },
            { index: 1, blockCount: 3, blockIndexStart: 3 },
            { index: 2, blockCount: 3, blockIndexStart: 6 },
          ]),
        ),
      docx_stream_slice: (args?: Record<string, unknown>) => {
        const buffer = fixtureBytes.slice().buffer;
        returned[Number(args?.index)] = buffer;
        return Promise.resolve(buffer);
      },
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    // 滚近底部才挂片 2（视口驱动，不再后台全量）。
    const body = container.querySelector<HTMLElement>(".docx-body");
    expect(body).not.toBeNull();
    const scroller = body!;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 3000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 1000,
      configurable: true,
    });
    scroller.scrollTop = 2000;
    scroller.dispatchEvent(new Event("scroll"));
    await waitFor(
      () => {
        expect(
          container.querySelectorAll(".docx-slice[data-slice]"),
        ).toHaveLength(3);
      },
      { timeout: 4000 },
    );
    const cached = __docxTestHooks.getCacheEntry("/tmp/a.docx");
    expect(cached?.manifest?.slices).toHaveLength(3);
    expect(cached?.units).toHaveLength(structure.length);
    expect(Object.keys(cached ?? {}).sort()).toEqual([
      "bytes",
      "manifest",
      "units",
    ]);
    // 缓存只持有片 0 的字节；片 1+ 的字节对象不进入缓存。
    expect(cached?.bytes.buffer).toBe(returned[0]);
    expect(cached?.bytes.buffer).not.toBe(returned[1]);
    expect(cached?.bytes.buffer).not.toBe(returned[2]);
  });

  it("docxCache 含 manifest：二次打开命中缓存，不再取 manifest", async () => {
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: structure.length, blockIndexStart: 0 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
    });
    const first = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(first.container.textContent).toContain("Sample Fidelity Document");
    });
    const manifestCallsAfterFirst = invokeMock.mock.calls.filter(
      ([cmd]) => cmd === "docx_stream_manifest",
    ).length;
    expect(manifestCallsAfterFirst).toBe(1);

    cleanup();
    const second = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(second.container.textContent).toContain(
        "Sample Fidelity Document",
      );
    });
    const manifestCallsAfterSecond = invokeMock.mock.calls.filter(
      ([cmd]) => cmd === "docx_stream_manifest",
    ).length;
    expect(manifestCallsAfterSecond).toBe(1);
  });

  it("切页签 / 关文件取消挂载调度：旧文件迟到分片不落进新文件容器", async () => {
    let releaseSlow: (v: ArrayBuffer) => void = () => {};
    const slowGate = new Promise<ArrayBuffer>((resolve) => {
      releaseSlow = resolve;
    });
    mockStream({
      docx_stream_manifest: (args?: Record<string, unknown>) =>
        Promise.resolve(
          args?.path === "/tmp/b.docx"
            ? manifestFor([
                { index: 0, blockCount: 3, blockIndexStart: 0 },
                { index: 1, blockCount: 3, blockIndexStart: 3 },
              ])
            : manifestFor([
                { index: 0, blockCount: 3, blockIndexStart: 0 },
                { index: 1, blockCount: 3, blockIndexStart: 3 },
                { index: 2, blockCount: 3, blockIndexStart: 6 },
              ]),
        ),
      docx_stream_slice: (args?: Record<string, unknown>) =>
        Number(args?.index) === 0
          ? Promise.resolve(fixtureBytes.slice().buffer)
          : args?.path === "/tmp/a.docx"
            ? slowGate
            : Promise.resolve(fixtureBytes.slice().buffer),
    });
    const view = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(view.container.textContent).toContain("Sample Fidelity Document");
    });
    expect(view.container.querySelector('[data-slice="0"]')).not.toBeNull();

    view.rerender(<DocxViewer filePath="/tmp/b.docx" />);
    await waitFor(() => {
      expect(view.container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(
      () => {
        expect(
          view.container.querySelector('.docx-slice[data-slice="1"]'),
        ).not.toBeNull();
      },
      { timeout: 1500 },
    );
    expect(
      Array.from(
        view.container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
      ).map((el) => el.getAttribute("data-slice")),
    ).toEqual(["0", "1"]);

    releaseSlow(fixtureBytes.slice().buffer);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(
      Array.from(
        view.container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
      ).map((el) => el.getAttribute("data-slice")),
    ).toEqual(["0", "1"]);

    view.rerender(<DocxViewer filePath={null} />);
    expect(
      view.container.querySelector('[data-testid="docx-viewer-content"]'),
    ).toBeNull();
  });
});

describe("DocxViewer 首帧不等结构解析（#3116）", () => {
  it("流式首帧不等 read_docx_structure_document：片 0 先呈现，结构就绪后补锚点/大纲", async () => {
    let releaseStructure: (v: DocxStructureUnit[]) => void = () => {};
    const structureGate = new Promise<DocxStructureUnit[]>((resolve) => {
      releaseStructure = resolve;
    });
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: structure.length, blockIndexStart: 0 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () => structureGate,
    });
    const { container } = render(<DocxViewer filePath="/tmp/fast.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    // 首帧已呈现：片 0 容器在、流式成功路径不拉整份字节、锚点尚未写入（结构未到）。
    expect(container.querySelector('[data-slice="0"]')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);

    // 结构到达：补锚点（跨全量 units 对位）+ 刷新缓存 units。
    releaseStructure(structure);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    const keys = Array.from(
      container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(keys).toEqual(structure.map((u) => u.blockKey));
    await waitFor(() => {
      expect(
        __docxTestHooks.getCacheEntry("/tmp/fast.docx")?.units,
      ).toHaveLength(structure.length);
    });
  });

  it("结构解析失败不阻断流式首帧：渲染成功、无错误态、无锚点", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockStream({
      docx_stream_manifest: () =>
        Promise.resolve(
          manifestFor([
            { index: 0, blockCount: structure.length, blockIndexStart: 0 },
          ]),
        ),
      docx_stream_slice: () => Promise.resolve(fixtureBytes.slice().buffer),
      read_docx_structure_document: () =>
        Promise.reject(new Error("结构解析失败")),
    });
    const { container } = render(<DocxViewer filePath="/tmp/no-struct.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    await waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("docx 结构解析失败"),
      );
    });
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);
    warn.mockRestore();
  });

  it("片 1+ 复用片 0 样式快照：样式宿主内容 = 快照，不重跑 renderStyles（#3393 T2）", async () => {
    // 片 0：抓快照；片 1：传入快照后渲染，样式宿主内容应等于快照（而非重新生成）。
    const style0 = document.createElement("div");
    const host0 = document.createElement("div");
    document.body.append(host0, style0);
    await renderDocxSlice(fixtureBytes, host0, style0, structure, 0);
    const snapshot = captureDocxStyleSnapshot(style0);
    expect(snapshot.length).toBeGreaterThan(0);
    expect(snapshot).toContain("docx");

    // 片 1：传入快照。补丁路径跳过 renderDefaultStyle/renderTheme/renderStyles/
    // renderNumbering/renderFontTable，只注入快照 CSS。
    const style1 = document.createElement("div");
    const host1 = document.createElement("div");
    document.body.append(host1, style1);
    await renderDocxSlice(
      fixtureBytes,
      host1,
      style1,
      structure.slice(0, 3),
      1,
      undefined,
      snapshot,
    );
    expect(captureDocxStyleSnapshot(style1)).toBe(snapshot);
    // 结构性断言（钉住补丁）：补丁路径只注入 1 个 <style>（快照 CSS）；未打补丁
    // 时 cachedStylesHtml 被忽略，走原路径写回 renderDefaultStyle + renderTheme +
    // renderStyles + renderNumbering 的多个 <style>（实测 3 个）。仅断言「内容等于
    // 快照」在 fixture 上会假绿（重新生成的 CSS 恰好与快照逐字节相同），故必须断言
    // 节点数，才能让「补丁缺失」在自动化门禁里可见。
    expect(style1.querySelectorAll("style")).toHaveLength(1);
    // 正文仍正常渲染（锚点/段落存在），证明跳过的只是 CSS 重生成，不是正文。
    expect(host1.querySelectorAll("p")).toHaveLength(
      host0.querySelectorAll("p").length,
    );
    host0.remove();
    style0.remove();
    host1.remove();
    style1.remove();
  });

  it("片 1+ 未传快照时保持原行为（重新生成 CSS，签名兼容）", async () => {
    const style = document.createElement("div");
    const host = document.createElement("div");
    document.body.append(host, style);
    await renderDocxSlice(fixtureBytes, host, style, structure.slice(0, 3), 1);
    // 未传 cachedStylesHtml → 走原路径，样式宿主含重新生成的 CSS。
    expect(captureDocxStyleSnapshot(style).length).toBeGreaterThan(0);
    // 结构性断言（钉住「未传快照 = 原路径」）：原路径写回 renderDefaultStyle +
    // renderStyles + renderNumbering 的多个 <style>（实测 3 个），与补丁路径的
    // 单个 <style> 区分开；若将来 docx-preview 把样式合并成单个 <style>，此断言
    // 会失败并提示重新评估。
    expect(style.querySelectorAll("style").length).toBeGreaterThan(1);
    host.remove();
    style.remove();
  });
});
