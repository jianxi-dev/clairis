import { describe, it, expect } from "vitest";
import {
  boundsKey,
  isWebUrlPath,
  matchHistorySuggestions,
  parseAddress,
  searchUrl,
} from "../lib/browserHost";

describe("browser address helpers", () => {
  it("recognizes http(s) URLs", () => {
    const parsed = parseAddress("https://example.com");
    expect(parsed.kind).toBe("url");
    if (parsed.kind === "url") expect(parsed.url).toBe("https://example.com/");
    expect(parseAddress("http://a.com:8080/x?q=1").kind).toBe("url");
  });

  it("bare domains get https:// prefix (真机反馈：bilibili.com 不识别)", () => {
    const parsed = parseAddress("bilibili.com");
    expect(parsed.kind).toBe("url");
    if (parsed.kind === "url") expect(parsed.url).toBe("https://bilibili.com/");
    const withPath = parseAddress("www.zhihu.com/question/123");
    expect(withPath.kind).toBe("url");
    if (withPath.kind === "url") {
      expect(withPath.url).toBe("https://www.zhihu.com/question/123");
    }
    const withPort = parseAddress("localhost:3000/app");
    expect(withPort.kind).toBe("url");
    if (withPort.kind === "url") {
      expect(withPort.url).toBe("https://localhost:3000/app");
    }
  });

  it("treats other text as search query", () => {
    expect(parseAddress("hello world")).toEqual({
      kind: "search",
      query: "hello world",
    });
    // 危险协议不会误判成域名补 https：file: 不是点分域名形态。
    expect(parseAddress("file:///etc/passwd").kind).toBe("search");
    expect(parseAddress("javascript:alert(1)").kind).toBe("search");
    expect(parseAddress("中文搜索词")).toEqual({
      kind: "search",
      query: "中文搜索词",
    });
  });

  it("searchUrl encodes query", () => {
    expect(searchUrl("a b")).toContain("q=a%20b");
  });
});

describe("matchHistorySuggestions（BR-9 地址栏历史建议）", () => {
  const entries = [
    { url: "https://example.com/a", title: "A 页", visitedAt: "t3" },
    { url: "https://example.com/b", title: "", visitedAt: "t2" },
    { url: "https://other.org/x", title: "其它", visitedAt: "t1" },
  ];

  it("按 URL 与标题大小写不敏感匹配，保持传入序（最新在前）", () => {
    const out = matchHistorySuggestions("EXAMPLE", entries);
    expect(out.map((e) => e.url)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
    ]);
    const byTitle = matchHistorySuggestions("其它", entries);
    expect(byTitle.map((e) => e.url)).toEqual(["https://other.org/x"]);
  });

  it("空查询返回空数组", () => {
    expect(matchHistorySuggestions("", entries)).toEqual([]);
    expect(matchHistorySuggestions("   ", entries)).toEqual([]);
  });

  it("同 URL 去重只留一条，且受 limit 截断", () => {
    const dupes = [
      { url: "https://d.com", title: "新", visitedAt: "t2" },
      { url: "https://d.com", title: "旧", visitedAt: "t1" },
      { url: "https://d.com/2", title: "", visitedAt: "t0" },
    ];
    const out = matchHistorySuggestions("d.com", dupes);
    expect(out).toHaveLength(2);
    expect(out[0].title).toBe("新");
    const capped = matchHistorySuggestions("e", entries, 1);
    expect(capped).toHaveLength(1);
  });
});

describe("isWebUrlPath（BR-10 会话恢复分支）", () => {
  it("http(s) 识别、其它 scheme 与文件路径不误判", () => {
    expect(isWebUrlPath("https://www.bing.com")).toBe(true);
    expect(isWebUrlPath("HTTP://EXAMPLE.com/x")).toBe(true);
    expect(isWebUrlPath("file:///etc/passwd")).toBe(false);
    expect(isWebUrlPath("/Users/me/笔记.md")).toBe(false);
    expect(isWebUrlPath("mailto:a@b.com")).toBe(false);
  });
});

describe("boundsKey（bounds 去重，分屏拖动/resize 同帧跟随）", () => {
  it("相同 bounds 生成相同键", () => {
    expect(boundsKey({ x: 1, y: 2, width: 3, height: 4 })).toBe(
      boundsKey({ x: 1, y: 2, width: 3, height: 4 }),
    );
  });

  it("任一分量变化即生成不同键", () => {
    const base = { x: 1, y: 2, width: 3, height: 4 };
    expect(boundsKey({ ...base, x: 1.5 })).not.toBe(boundsKey(base));
    expect(boundsKey({ ...base, y: 2.5 })).not.toBe(boundsKey(base));
    expect(boundsKey({ ...base, width: 3.5 })).not.toBe(boundsKey(base));
    expect(boundsKey({ ...base, height: 4.5 })).not.toBe(boundsKey(base));
  });
});
