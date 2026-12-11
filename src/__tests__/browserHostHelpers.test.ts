import { describe, it, expect } from "vitest";
import { parseAddress, searchUrl } from "../lib/browserHost";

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
