// 地址栏增强纯函数（BR-17，票 2.1/3.1）：行内补全 / 已开页签命中 / 地址显示 / 公网 http 判定。
import { describe, expect, it } from "vitest";
import {
  compactAddress,
  completionGhost,
  displayAddress,
  inlineCompletion,
  isPublicHttpUrl,
  matchingOpenTab,
  type BrowserHistoryEntry,
} from "../lib/browserHost";

const history: BrowserHistoryEntry[] = [
  {
    url: "https://github.com/aaa/bbb",
    title: "GitHub",
    visitedAt: "2026-12-12T10:00:00Z",
  },
  {
    url: "https://example.com/docs",
    title: "Docs",
    visitedAt: "2026-12-12T09:00:00Z",
  },
  {
    url: "https://www.bilibili.com/video/x",
    title: "B站",
    visitedAt: "2026-12-12T08:00:00Z",
  },
];

const tabs = [
  {
    id: "t1",
    title: "示例",
    path: "https://example.com/docs",
    fileKind: "browser",
  },
  { id: "t2", title: "MD 文档", path: "/tmp/a.md", fileKind: "markdown" },
  {
    id: "t3",
    title: "斜杠页",
    path: "https://example.com/trailing/",
    fileKind: "browser",
  },
];

describe("inlineCompletion", () => {
  it("前缀命中返回完整候选", () => {
    expect(inlineCompletion("https://git", history)).toBe(
      "https://github.com/aaa/bbb",
    );
    expect(inlineCompletion("HTTPS://EXAMPLE.COM/DO", history)).toBe(
      "https://example.com/docs",
    );
  });
  it("裸词按 host 前缀匹配（晨测反馈 #4）", () => {
    expect(inlineCompletion("git", history)).toBe("https://github.com/aaa/bbb");
    expect(inlineCompletion("EXAMPLE", history)).toBe(
      "https://example.com/docs",
    );
    // host 全等也补全到完整 URL（URL 前缀全等仍不补全）
    expect(inlineCompletion("example.com", history)).toBe(
      "https://example.com/docs",
    );
    // www. 前缀剥离（晨测三轮 #4：历史存 www.bilibili.com）
    expect(inlineCompletion("bilibili", history)).toBe(
      "https://www.bilibili.com/video/x",
    );
    expect(inlineCompletion("www.bilibili.com", history)).toBe(
      "https://www.bilibili.com/video/x",
    );
  });
  it("全等（补全长 0）与无匹配返回 null；空输入返回 null", () => {
    expect(inlineCompletion("https://github.com/aaa/bbb", history)).toBeNull();
    expect(inlineCompletion("不存在的前缀xyz", history)).toBeNull();
    expect(inlineCompletion("", history)).toBeNull();
  });
});

describe("matchingOpenTab", () => {
  it("URL 全等命中 browser 页签（忽略尾部斜杠）", () => {
    expect(matchingOpenTab("https://example.com/docs", tabs)?.tabId).toBe("t1");
    expect(matchingOpenTab("https://example.com/trailing", tabs)?.tabId).toBe(
      "t3",
    );
    expect(matchingOpenTab("https://example.com/trailing/", tabs)?.tabId).toBe(
      "t3",
    );
  });
  it("非 browser 页签与空输入不匹配", () => {
    expect(matchingOpenTab("/tmp/a.md", tabs)).toBeNull();
    expect(matchingOpenTab("", tabs)).toBeNull();
    expect(matchingOpenTab("https://not-open.com", tabs)).toBeNull();
  });
});

describe("compactAddress / completionGhost（#2806 建议展示精简）", () => {
  it("去掉 http(s):// 与 www.，保留路径；去尾部斜杠", () => {
    expect(compactAddress("https://www.bilibili.com/video/x")).toBe(
      "bilibili.com/video/x",
    );
    expect(compactAddress("http://example.com/")).toBe("example.com");
    expect(compactAddress("https://www.example.com/a?b=1#c")).toBe(
      "example.com/a?b=1#c",
    );
    expect(compactAddress("www.example.com")).toBe("example.com");
  });

  it("幽灵后缀：完整 URL 前缀按原串，裸词按 compact 形态", () => {
    expect(completionGhost("https://git", "https://github.com/aaa/bbb")).toBe(
      "hub.com/aaa/bbb",
    );
    expect(
      completionGhost("bilibili", "https://www.bilibili.com/video/x"),
    ).toBe(".com/video/x");
    expect(completionGhost("example.co", "https://example.com/docs")).toBe(
      "m/docs",
    );
    expect(
      completionGhost("www.bilibili.com", "https://www.bilibili.com/video/x"),
    ).toBe("");
    expect(completionGhost("", "https://example.com")).toBe("");
  });
});

describe("displayAddress", () => {
  it("非聚焦 https 去前缀，聚焦恒完整", () => {
    expect(displayAddress("https://example.com/docs", false)).toBe(
      "example.com/docs",
    );
    expect(displayAddress("https://example.com/docs", true)).toBe(
      "https://example.com/docs",
    );
  });
  it("非 https 与空值不变", () => {
    expect(displayAddress("bilibili", false)).toBe("bilibili");
    expect(displayAddress("http://example.com", false)).toBe(
      "http://example.com",
    );
    expect(displayAddress("", true)).toBe("");
  });
});

describe("isPublicHttpUrl", () => {
  it("公网 http 为真；https/本地/非 http 为假", () => {
    expect(isPublicHttpUrl("http://example.com/a")).toBe(true);
    expect(isPublicHttpUrl("http://LocalHost:3000/app")).toBe(false);
    expect(isPublicHttpUrl("http://127.0.0.1:1420")).toBe(false);
    expect(isPublicHttpUrl("https://example.com")).toBe(false);
    expect(isPublicHttpUrl("bilibili")).toBe(false);
  });
});
