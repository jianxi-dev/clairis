import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  addSource,
  aggregateIndexStatus,
  archiveSource,
  extractSourceError,
  getIndexStatus,
  INDEX_STATUS_LABELS,
  listSources,
  listSourceDir,
  openSourceDocumentView,
  readSourceDocumentText,
  rebuildIndex,
  removeSource,
  rescanIndex,
  resolveSourceScope,
  updateSource,
  workspaceSearch,
  type IndexStatus,
  type IndexStatusEntry,
  type Source,
  type WorkspaceHit,
} from "../../lib/dataSources";

const WORKSPACE_HIT: WorkspaceHit = {
  sourceId: "alpha",
  sourceName: "甲",
  docKey: "alpha::a.md",
  kind: "markdown",
  title: "甲文档",
  relPath: "docs/a.md",
  folderPath: "docs",
  excerpt: "命中片段",
  matchedIn: "content",
  score: 0.5,
};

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

describe("dataSources 桥（index_* 命令）", () => {
  const STATUS: IndexStatus = {
    sources: [
      {
        sourceId: "docs",
        name: "文档",
        status: "partial_failed",
        indexedCount: 2,
        failedCount: 1,
        pendingCount: 0,
        lastSyncedAt: "2026-12-20T00:00:00Z",
        errors: [
          {
            relPath: "docs/a.doc",
            reason: "unsupported",
            message: "不支持的文件格式",
          },
        ],
      },
    ],
  };

  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("getIndexStatus 省略 sourceId 时传空参并返回 sources", async () => {
    invokeMock.mockResolvedValue(STATUS);

    const got = await getIndexStatus();

    expect(invokeMock).toHaveBeenCalledWith("index_status", {});
    expect(got.sources).toHaveLength(1);
    expect(got.sources[0]).toMatchObject({
      sourceId: "docs",
      status: "partial_failed",
      indexedCount: 2,
      failedCount: 1,
    });
  });

  it("getIndexStatus 传 sourceId 时按命名参数下发", async () => {
    invokeMock.mockResolvedValue(STATUS);

    await getIndexStatus("docs");

    expect(invokeMock).toHaveBeenCalledWith("index_status", { sourceId: "docs" });
  });

  it("缺省 unsupported 字段的旧 mock 条目不被丢弃", async () => {
    // 旧 mock / 旧后端无 unsupportedCount、unsupportedByExt：条目须保留。
    invokeMock.mockResolvedValue({
      sources: [
        {
          sourceId: "legacy",
          name: "旧",
          status: "ready",
          indexedCount: 3,
          failedCount: 0,
          pendingCount: 0,
          errors: [],
        },
      ],
    });

    const got = await getIndexStatus();

    expect(got.sources).toHaveLength(1);
    expect(got.sources[0]).toMatchObject({ sourceId: "legacy", status: "ready" });
    expect(got.sources[0].unsupportedCount).toBeUndefined();
    expect(got.sources[0].unsupportedByExt).toBeUndefined();
  });

  it("unsupported 聚合字段原样透传", async () => {
    invokeMock.mockResolvedValue({
      sources: [
        {
          sourceId: "docs",
          name: "文档",
          status: "ready",
          indexedCount: 1269,
          failedCount: 0,
          pendingCount: 0,
          errors: [],
          unsupportedCount: 14,
          unsupportedByExt: [
            { ext: ".doc", count: 8 },
            { ext: ".html.bak", count: 1 },
          ],
        },
      ],
    });

    const got = await getIndexStatus();

    expect(got.sources[0].unsupportedCount).toBe(14);
    expect(got.sources[0].unsupportedByExt).toEqual([
      { ext: ".doc", count: 8 },
      { ext: ".html.bak", count: 1 },
    ]);
  });

  it("rebuildIndex / rescanIndex 命令名与参数正确", async () => {
    invokeMock.mockResolvedValue(STATUS);
    await rebuildIndex("docs");
    expect(invokeMock).toHaveBeenCalledWith("index_rebuild", { sourceId: "docs" });

    invokeMock.mockResolvedValue(STATUS);
    await rescanIndex();
    expect(invokeMock).toHaveBeenCalledWith("index_rescan", {});
  });

  it("非对象 / 非数组 sources 降级为空 sources", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await getIndexStatus()).toEqual({ sources: [] });

    invokeMock.mockResolvedValue({ sources: "nope" });
    expect(await rebuildIndex()).toEqual({ sources: [] });
  });

  it("五态标签映射完整", () => {
    expect(INDEX_STATUS_LABELS.unindexed).toBe("未索引");
    expect(INDEX_STATUS_LABELS.indexing).toBe("索引中");
    expect(INDEX_STATUS_LABELS.ready).toBe("就绪");
    expect(INDEX_STATUS_LABELS.partial_failed).toBe("部分失败");
    expect(INDEX_STATUS_LABELS.archived).toBe("已归档");
  });
});

describe("resolveSourceScope（作用域回落）", () => {
  const alpha: Source = {
    id: "alpha",
    name: "甲",
    roots: ["/Users/test/甲"],
    excludeGlobs: [],
    default: true,
    createdAt: "2026-01-01T00:00:00Z",
  };
  const beta: Source = {
    id: "beta",
    name: "乙",
    roots: ["/Users/test/乙"],
    excludeGlobs: [],
    createdAt: "2026-01-01T00:00:00Z",
  };
  const archived: Source = {
    ...beta,
    id: "gamma",
    name: "丙",
    archivedAt: "2026-01-02T00:00:00Z",
  };

  it("显式 id 命中 active 源时原样返回", () => {
    expect(resolveSourceScope([alpha, beta], "beta")).toBe("beta");
  });

  it("显式 id 已归档 → 回落默认 active 源", () => {
    expect(resolveSourceScope([alpha, archived], "gamma")).toBe("alpha");
  });

  it("显式 id 不存在 → 回落默认 active 源", () => {
    expect(resolveSourceScope([alpha, beta], "missing")).toBe("alpha");
  });

  it("无默认时回落唯一 active 源", () => {
    expect(resolveSourceScope([beta], null)).toBe("beta");
  });

  it("全部源都归档 → null", () => {
    expect(resolveSourceScope([archived], null)).toBeNull();
    expect(resolveSourceScope([archived], "all")).toBeNull();
  });

  it("空列表 → null", () => {
    expect(resolveSourceScope([], null)).toBeNull();
    expect(resolveSourceScope([], "all")).toBeNull();
  });

  it("all 在有 active 源时保留", () => {
    expect(resolveSourceScope([alpha, beta], "all")).toBe("all");
  });
});

describe("aggregateIndexStatus（全部数据源聚合态）", () => {
  const entry = (
    sourceId: string,
    status: IndexStatusEntry["status"],
  ): IndexStatusEntry => ({
    sourceId,
    name: sourceId,
    status,
    indexedCount: 0,
    failedCount: 0,
    pendingCount: 0,
    errors: [],
  });

  it("任一 indexing → indexing", () => {
    expect(
      aggregateIndexStatus([entry("a", "ready"), entry("b", "indexing")]),
    ).toBe("indexing");
  });

  it("无 indexing、任一 partial_failed → partial_failed", () => {
    expect(
      aggregateIndexStatus([entry("a", "ready"), entry("b", "partial_failed")]),
    ).toBe("partial_failed");
  });

  it("全部 ready → ready", () => {
    expect(
      aggregateIndexStatus([entry("a", "ready"), entry("b", "ready")]),
    ).toBe("ready");
  });

  it("无 ready / 无失败 → unindexed", () => {
    expect(
      aggregateIndexStatus([entry("a", "unindexed"), entry("b", "unindexed")]),
    ).toBe("unindexed");
  });

  it("归档源不参与聚合", () => {
    expect(
      aggregateIndexStatus([entry("a", "archived"), entry("b", "ready")]),
    ).toBe("ready");
  });

  it("空列表 → unindexed", () => {
    expect(aggregateIndexStatus([])).toBe("unindexed");
  });
});

describe("dataSources 资料树桥（source_list_dir / document_open_view）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("listSourceDir 省略 relPath 时不传该字段", async () => {
    invokeMock.mockResolvedValue({
      sourceId: "alpha",
      relPath: "",
      entries: [
        { name: "docs", relPath: "docs", isDir: true, size: 0 },
        { name: "a.md", relPath: "a.md", isDir: false, size: 12 },
      ],
    });

    const got = await listSourceDir("alpha");

    expect(invokeMock).toHaveBeenCalledWith("source_list_dir", {
      sourceId: "alpha",
    });
    expect(got.entries).toHaveLength(2);
    expect(got.entries[0]).toEqual({
      name: "docs",
      relPath: "docs",
      isDir: true,
      size: 0,
    });
  });

  it("listSourceDir 传 relPath 时透传", async () => {
    invokeMock.mockResolvedValue({ sourceId: "alpha", relPath: "docs", entries: [] });
    await listSourceDir("alpha", "docs");
    expect(invokeMock).toHaveBeenCalledWith("source_list_dir", {
      sourceId: "alpha",
      relPath: "docs",
    });
  });

  it("listSourceDir 过滤非法条目", async () => {
    invokeMock.mockResolvedValue({
      sourceId: "alpha",
      relPath: "",
      entries: [
        { name: "ok.md", relPath: "ok.md", isDir: false, size: 1 },
        { name: "bad", relPath: "bad" },
        null,
      ],
    });
    const got = await listSourceDir("alpha");
    expect(got.entries).toHaveLength(1);
  });

  it("openSourceDocumentView 传 sourceId + relPath", async () => {
    const opened = {
      handle: {
        id: "doc-1",
        canonicalPath: "/Users/test/alpha/a.md",
        identity: "mock:alpha:a.md",
        revision: "a".repeat(64),
        readonly: true,
      },
      sourceId: "alpha",
      relPath: "a.md",
      canonicalPath: "/Users/test/alpha/a.md",
      format: "markdown",
    };
    invokeMock.mockResolvedValue(opened);

    const got = await openSourceDocumentView("alpha", "a.md");

    expect(invokeMock).toHaveBeenCalledWith("document_open_view", {
      sourceId: "alpha",
      relPath: "a.md",
    });
    expect(got).toEqual(opened);
  });

  it("readSourceDocumentText 传 handleId + path", async () => {
    invokeMock.mockResolvedValue("# 内容");
    const got = await readSourceDocumentText("doc-1", "/Users/test/alpha/a.md");
    expect(invokeMock).toHaveBeenCalledWith("document_read_handle", {
      handleId: "doc-1",
      path: "/Users/test/alpha/a.md",
    });
    expect(got).toBe("# 内容");
  });
});

describe("workspaceSearch（源内检索）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("单源：传 sourceId + limit，原样返回命中", async () => {
    invokeMock.mockResolvedValue([WORKSPACE_HIT]);

    const got = await workspaceSearch("关键词", {
      sourceId: "alpha",
      limit: 30,
    });

    expect(invokeMock).toHaveBeenCalledWith("workspace_search", {
      query: "关键词",
      sourceId: "alpha",
      sourceIds: undefined,
      allSources: undefined,
      kinds: undefined,
      time: undefined,
      limit: 30,
    });
    expect(got).toEqual([WORKSPACE_HIT]);
  });

  it("全源：传 allSources=true", async () => {
    invokeMock.mockResolvedValue([WORKSPACE_HIT]);

    await workspaceSearch("关键词", { allSources: true });

    expect(invokeMock).toHaveBeenCalledWith(
      "workspace_search",
      expect.objectContaining({ query: "关键词", allSources: true }),
    );
  });

  it("透传 kinds / time / sourceIds", async () => {
    invokeMock.mockResolvedValue([]);

    await workspaceSearch("关键词", {
      sourceIds: ["alpha", "beta"],
      kinds: ["markdown"],
      time: "today",
      limit: 10,
    });

    expect(invokeMock).toHaveBeenCalledWith(
      "workspace_search",
      expect.objectContaining({
        sourceIds: ["alpha", "beta"],
        kinds: ["markdown"],
        time: "today",
        limit: 10,
      }),
    );
  });

  it("非数组 / 字段缺失的命中被过滤", async () => {
    invokeMock.mockResolvedValue([
      WORKSPACE_HIT,
      { sourceId: "alpha" },
      null,
      "nope",
    ]);

    const got = await workspaceSearch("关键词", { sourceId: "alpha" });

    expect(got).toEqual([WORKSPACE_HIT]);
  });

  it("非数组返回降级为空数组", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await workspaceSearch("关键词")).toEqual([]);
  });
});
