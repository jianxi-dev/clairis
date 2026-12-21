import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadPdfBytes } from "../utils/pdfSource";

const INTERNALS_KEY = "__TAURI_INTERNALS__" as keyof Window & string;

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
const fetchMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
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

function readBase64CallCount(): number {
  return invokeMock.mock.calls.filter(([cmd]) => cmd === "read_file_base64")
    .length;
}

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "get_file_info") {
      return Promise.resolve({
        path: "/a.pdf",
        size: 5,
        is_dir: false,
        modified: 0,
        created: null,
      });
    }
    return Promise.reject(new Error(`unexpected command ${cmd}`));
  });
  fetchMock.mockResolvedValue(
    bytesResponse(new Uint8Array([72, 101, 108, 108, 111])),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  // 恢复 setup.ts 声明的 Tauri 环境标志，避免污染其他用例
  Object.defineProperty(window, INTERNALS_KEY, {
    writable: true,
    configurable: true,
    value: {},
  });
});

describe("loadPdfBytes", () => {
  it("loads bytes via asset URL + fetch without read_file_base64", async () => {
    const result = await loadPdfBytes("/a.pdf");
    expect(result).toEqual({
      ok: true,
      bytes: new Uint8Array([72, 101, 108, 108, 111]),
    });
    expect(fetchMock).toHaveBeenCalledWith("asset://localhost/%2Fa.pdf");
    expect(invokeMock).toHaveBeenCalledWith("get_file_info", {
      path: "/a.pdf",
    });
    expect(readBase64CallCount()).toBe(0);
  });

  it("reads the default fixture bytes through asset URL", async () => {
    fetchMock.mockResolvedValue(bytesResponse(new Uint8Array([0, 1, 2, 3, 4])));
    const result = await loadPdfBytes("/b.pdf");
    expect(result).toEqual({
      ok: true,
      bytes: new Uint8Array([0, 1, 2, 3, 4]),
    });
    expect(readBase64CallCount()).toBe(0);
  });

  it("rejects non-pdf paths before reading bytes", async () => {
    const result = await loadPdfBytes("/x/song.mp3");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("不是 PDF");
    expect(invokeMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns ok:false when file info invoke rejects", async () => {
    invokeMock.mockRejectedValue(new Error("boom"));
    const result = await loadPdfBytes("/c.pdf");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("boom");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readBase64CallCount()).toBe(0);
  });

  it("returns ok:false with readable error when asset fetch responses non-ok", async () => {
    fetchMock.mockResolvedValue(bytesResponse(new Uint8Array([1]), 404));
    const result = await loadPdfBytes("/d.pdf");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("无法读取文件");
      expect(result.error).toContain("文件不存在或无权限");
    }
    expect(readBase64CallCount()).toBe(0);
  });

  it("returns ok:false when asset fetch rejects", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = await loadPdfBytes("/d.pdf");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("无法读取文件");
    expect(readBase64CallCount()).toBe(0);
  });

  it("rejects files over the 100 MB preview limit before fetching", async () => {
    invokeMock.mockResolvedValue({
      path: "/huge.pdf",
      size: 100 * 1024 * 1024 + 1,
      is_dir: false,
      modified: 0,
      created: null,
    });
    const result = await loadPdfBytes("/huge.pdf");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("100 MB");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readBase64CallCount()).toBe(0);
  });

  it("returns ok:false with hint outside Tauri environment", async () => {
    delete (window as unknown as Record<string, unknown>)[INTERNALS_KEY];
    const result = await loadPdfBytes("/e.pdf");
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining("无法预览 PDF"),
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
