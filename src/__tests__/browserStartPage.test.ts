// 常用站点纯函数（BR-21 初始页）：去重保最近、按最近排序、limit 截断。
import { describe, expect, it } from "vitest";
import { historyTopSites, type BrowserHistoryEntry } from "../lib/browserHost";

const h = (url: string, visitedAt: string): BrowserHistoryEntry => ({
  url,
  title: url,
  visitedAt,
});

describe("historyTopSites", () => {
  it("按 url 去重保留最近访问", () => {
    const sites = historyTopSites([
      h("https://a.com", "2026-12-12T10:00:00Z"),
      h("https://a.com/x", "2026-12-12T11:00:00Z"),
      h("https://a.com", "2026-12-12T09:00:00Z"),
    ]);
    expect(sites).toHaveLength(2);
    expect(sites[0].url).toBe("https://a.com/x");
    expect(sites[1].visitedAt).toBe("2026-12-12T10:00:00Z");
  });
  it("按最近访问排序 + limit 截断", () => {
    const sites = historyTopSites(
      [
        h("https://a.com", "2026-12-12T10:00:00Z"),
        h("https://b.com", "2026-12-12T12:00:00Z"),
        h("https://c.com", "2026-12-12T11:00:00Z"),
      ],
      2,
    );
    expect(sites.map((s) => s.url)).toEqual(["https://b.com", "https://c.com"]);
  });
});
