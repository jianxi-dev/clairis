import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  AbortError,
  NOT_SUPPORTED_MESSAGE,
  fileOpen,
} from "../lib/excalidrawFileAccess";

describe("excalidrawFileAccess shim（1.7 / D7c）", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("非 Tauri 环境 fileOpen 抛可读错误", async () => {
    await expect(fileOpen({ description: "x" })).rejects.toThrow(
      NOT_SUPPORTED_MESSAGE,
    );
  });

  it("AbortError 的 name 为 AbortError（官方按取消静默处理）", () => {
    const err = new AbortError();
    expect(err.name).toBe("AbortError");
    expect(err.message).toBe("已取消选择文件");
  });
});
