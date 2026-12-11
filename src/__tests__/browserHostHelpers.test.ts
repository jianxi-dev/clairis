import { describe, it, expect } from "vitest";
import { parseAddress, searchUrl } from "../lib/browserHost";

describe("browser address helpers", () => {
  it("recognizes http(s) URLs", () => {
    const parsed = parseAddress("https://example.com");
    expect(parsed.kind).toBe("url");
    if (parsed.kind === "url") expect(parsed.url).toBe("https://example.com/");
    expect(parseAddress("http://a.com:8080/x?q=1").kind).toBe("url");
  });

  it("treats other text as search query", () => {
    expect(parseAddress("hello world")).toEqual({
      kind: "search",
      query: "hello world",
    });
    expect(parseAddress("file:///etc/passwd").kind).toBe("search");
    expect(parseAddress("javascript:alert(1)").kind).toBe("search");
  });

  it("searchUrl encodes query", () => {
    expect(searchUrl("a b")).toContain("q=a%20b");
  });
});
