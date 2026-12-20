import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  addSource,
  archiveSource,
  extractSourceError,
  listSources,
  removeSource,
  updateSource,
  type Source,
} from "../../lib/dataSources";

const SOURCE: Source = {
  id: "docs",
  name: "文档",
  roots: ["/Users/test/文档"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};

describe("dataSources 桥（source_* 命令）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("listSources 调 source_list 并原样返回列表", async () => {
    invokeMock.mockResolvedValue([SOURCE]);

    const got = await listSources();

    expect(invokeMock).toHaveBeenCalledWith("source_list");
    expect(got).toEqual([SOURCE]);
  });

  it("listSources 对非数组返回降级为空数组", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await listSources()).toEqual([]);
  });

  it("addSource 传 path 与可选 name", async () => {
    invokeMock.mockResolvedValue(SOURCE);

    const got = await addSource("/Users/test/文档", "文档");

    expect(invokeMock).toHaveBeenCalledWith("source_add", {
      path: "/Users/test/文档",
      name: "文档",
    });
    expect(got).toEqual(SOURCE);
  });

  it("addSource 省略 name 时仍传 undefined 键", async () => {
    invokeMock.mockResolvedValue(SOURCE);

    await addSource("/Users/test/文档");

    expect(invokeMock).toHaveBeenCalledWith("source_add", {
      path: "/Users/test/文档",
      name: undefined,
    });
  });

  it("updateSource 展开 patch 到 source_update 命名参数", async () => {
    invokeMock.mockResolvedValue({ ...SOURCE, default: true });

    await updateSource("docs", { default: true });

    expect(invokeMock).toHaveBeenCalledWith("source_update", {
      id: "docs",
      name: undefined,
      excludeGlobs: undefined,
      default: true,
      archived: undefined,
    });
  });

  it("updateSource 支持归档 / 名称 / 排除 glob", async () => {
    invokeMock.mockResolvedValue({ ...SOURCE, archivedAt: "2026-01-02T00:00:00Z" });

    await updateSource("docs", {
      name: "新名字",
      excludeGlobs: ["*.tmp"],
      archived: true,
    });

    expect(invokeMock).toHaveBeenCalledWith("source_update", {
      id: "docs",
      name: "新名字",
      excludeGlobs: ["*.tmp"],
      default: undefined,
      archived: true,
    });
  });

  it("archiveSource / removeSource 传 id", async () => {
    invokeMock.mockResolvedValue(SOURCE);
    await archiveSource("docs");
    expect(invokeMock).toHaveBeenCalledWith("source_archive", { id: "docs" });

    invokeMock.mockResolvedValue(undefined);
    await removeSource("docs");
    expect(invokeMock).toHaveBeenCalledWith("source_remove", { id: "docs" });
  });
});

describe("extractSourceError（结构化 kind / message）", () => {
  it("对象形态保留 kind / message / sourceId", () => {
    expect(
      extractSourceError({
        kind: "source_overlap",
        message: "根目录与数据源 docs 重叠",
        sourceId: "docs",
      }),
    ).toEqual({
      kind: "source_overlap",
      message: "根目录与数据源 docs 重叠",
      sourceId: "docs",
    });
  });

  it("Tauri 序列化的 JSON 字符串也能解析出 kind", () => {
    const raw = JSON.stringify({
      kind: "source_missing",
      message: "未知数据源：docs",
      sourceId: "docs",
    });
    expect(extractSourceError(raw)).toEqual({
      kind: "source_missing",
      message: "未知数据源：docs",
      sourceId: "docs",
    });
  });

  it("纯文本 / Error / 空值退化为可读 message", () => {
    expect(extractSourceError("磁盘写入失败").kind).toBe("source_internal");
    expect(extractSourceError("磁盘写入失败").message).toBe("磁盘写入失败");
    expect(extractSourceError(new Error("boom")).message).toBe("boom");
    expect(extractSourceError(null).message).toBe("数据源操作失败");
  });

  it("已知 kind 的映射表覆盖 source_overlap / source_config_corrupt / source_missing / source_validation", () => {
    const kinds = [
      "source_overlap",
      "source_config_corrupt",
      "source_missing",
      "source_validation",
    ];
    for (const kind of kinds) {
      expect(
        extractSourceError({ kind, message: `${kind} 说明` }).kind,
      ).toBe(kind);
    }
  });
});
