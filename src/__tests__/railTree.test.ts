import { beforeEach, describe, expect, it } from "vitest";
import {
  parseExpandedRelPaths,
  railTreeStorageKey,
  readExpandedRelPaths,
  serializeExpandedRelPaths,
  toggleExpandedRelPath,
  writeExpandedRelPaths,
} from "../lib/railTree";

describe("railTree —— 展开态持久化", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("storage key 形如 biaoyue.railTree.<sourceId>", () => {
    expect(railTreeStorageKey("alpha")).toBe("biaoyue.railTree.alpha");
  });

  it("序列化 / 解析往返一致", () => {
    const paths = ["docs", "docs/a", "图片/截图"];
    expect(parseExpandedRelPaths(serializeExpandedRelPaths(paths))).toEqual(
      paths,
    );
  });

  it("非法 JSON / 非数组 / 非字符串项降级为空集", () => {
    expect(parseExpandedRelPaths("not-json")).toEqual([]);
    expect(parseExpandedRelPaths(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parseExpandedRelPaths(JSON.stringify(["ok", 3, null]))).toEqual([
      "ok",
    ]);
    expect(parseExpandedRelPaths(null)).toEqual([]);
  });

  it("写入后按源读回；折叠即移除", () => {
    writeExpandedRelPaths("alpha", ["docs", "docs/a"]);
    expect(readExpandedRelPaths("alpha")).toEqual(["docs", "docs/a"]);
    expect(readExpandedRelPaths("beta")).toEqual([]);

    expect(toggleExpandedRelPath("alpha", "docs/a", false)).toEqual(["docs"]);
    expect(readExpandedRelPaths("alpha")).toEqual(["docs"]);
    expect(toggleExpandedRelPath("alpha", "docs", true)).toEqual(["docs"]);
    expect(readExpandedRelPaths("alpha")).toEqual(["docs"]);
  });
});
