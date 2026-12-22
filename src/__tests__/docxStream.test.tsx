import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import DocxViewer, {
  __clearDocxCacheForTests,
} from "../components/Content/DocxViewer";
import {
  __resetDocxOutlineCountersForTests,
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

function mockStream(overrides: Record<string, () => unknown>) {
  invokeMock.mockImplementation((cmd: string) => {
    if (overrides[cmd]) return overrides[cmd]();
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
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  mockAssetFetch();
  vi.stubGlobal("fetch", fetchMock);
  __clearDocxCacheForTests();
  __resetDocxOutlineCountersForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.querySelector('[data-slice="0"]')).not.toBeNull();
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
    // 片 0 只含 3 个结构单元，而渲染出的 DOM 顶层块是 14 个 → 数量不等，
    // applyDocxAnchors 跳过（不把区间外单元错误对位）。
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);
  });

  it("manifest 失败回退全量：既有渲染完成、无错误态、不取片", async () => {
    mockStream({
      docx_stream_manifest: () => Promise.reject(new Error("切片扫描失败")),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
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
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.querySelector(".docx-error")).toBeNull();
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).not.toBeNull();
    expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
      structure.length,
    );
  });

  it("空 manifest（slices: []）回退全量：内容渲染、无错误态", async () => {
    mockStream({
      docx_stream_manifest: () => Promise.resolve(manifestFor([])),
    });
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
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
});
