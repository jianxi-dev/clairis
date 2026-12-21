// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  filterEvidenceCards,
  makeEvidenceQuote,
  makeSourceRef,
  makeUniqueEvidenceId,
  makeWebPageEvidence,
  sha256Hex,
  type EvidenceCard,
} from "../lib/agent/evidence";

const SHA256_VECTORS: Array<[string, string]> = [
  [
    "abc",
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  ],
  [
    "",
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  ],
  [
    "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  ],
];

describe("sha256Hex — 纯 JS 实现（无 Web Crypto）", () => {
  it("已知向量 3 条（abc / 空串 / 长 ASCII）", () => {
    for (const [input, expected] of SHA256_VECTORS) {
      expect(sha256Hex(input)).toBe(expected);
    }
  });

  it("确定性：同输入两次一致，且恒 64 位 hex", () => {
    const a = sha256Hex("页面选区");
    expect(a).toBe(sha256Hex("页面选区"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("长输入（>64 字节多块）不抛错且为 64 位 hex", () => {
    const long = "中文".repeat(500);
    expect(sha256Hex(long)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("makeWebPageEvidence — 页面证据卡字段", () => {
  const card = makeWebPageEvidence({
    evidenceId: "ev-42",
    text: "页面选中的证据文本",
    title: "示例文章",
    url: "https://example.com/article#frag",
    sourceId: "web",
  });

  it("sourceRef 网页口径：kind/docKey/sourceId/locator/revision", () => {
    expect(card.sourceRef.kind).toBe("web");
    expect(card.sourceRef.title).toBe("示例文章");
    expect(card.sourceRef.docKey).toBe("web:https://example.com/article");
    expect(card.sourceRef.sourceId).toBe("web");
    expect(card.sourceRef.locator.unitId).toBe("sel");
    expect(card.sourceRef.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(card.sourceRef.quote).toBe("页面选中的证据文本");
    expect(card.sourceRef.capturedAt).toBeTruthy();
  });

  it("顶层字段：text/unitKind/score/gaps/url/extraction/revision", () => {
    expect(card.text).toBe("页面选中的证据文本");
    expect(card.unitKind).toBe("selection");
    expect(card.score).toBe(1);
    expect(card.gaps).toEqual([]);
    expect(card.url).toBe("https://example.com/article#frag");
    expect(card.extraction).toBe("selection");
    expect(card.revision).toBe(
      `sha256:${sha256Hex("页面选中的证据文本")}`,
    );
    expect(card.capturedAt).toBeTruthy();
  });

  it("quote ≤ 200 字符", () => {
    const long = makeWebPageEvidence({
      evidenceId: "ev-long",
      text: "字".repeat(500),
      title: "长",
      url: "https://example.com/long",
      sourceId: "web",
    });
    expect(long.sourceRef.quote.length).toBeLessThanOrEqual(200);
    expect(long.text.length).toBe(500);
  });

  it("sourceId 由调用方决定（当前数据源 / web）", () => {
    const inSource = makeWebPageEvidence({
      evidenceId: "ev-src",
      text: "选区",
      title: "甲",
      url: "https://example.com/a",
      sourceId: "alpha",
    });
    expect(inSource.sourceRef.sourceId).toBe("alpha");
    expect(inSource.sourceRef.docKey).toBe("web:https://example.com/a");
  });

  it("extraction=page 时 locator.unitId = b-1", () => {
    const page = makeWebPageEvidence({
      evidenceId: "ev-page",
      text: "正文块",
      title: "甲",
      url: "https://example.com/p",
      sourceId: "web",
      extraction: "page",
    });
    expect(page.extraction).toBe("page");
    expect(page.sourceRef.locator.unitId).toBe("b-1");
  });

  it("url 去 fragment 只影响 docKey，url 字段保留 fragment", () => {
    expect(card.sourceRef.docKey).not.toContain("#frag");
    expect(card.url).toContain("#frag");
  });
});

describe("makeUniqueEvidenceId — 与既有卡片去重", () => {
  it("空集合取 seed", () => {
    expect(makeUniqueEvidenceId([], 100)).toBe("ev-100");
  });

  it("冲突时递增", () => {
    expect(makeUniqueEvidenceId(["ev-100", "ev-101"], 100)).toBe("ev-102");
  });
});

describe("filterEvidenceCards — 关键词过滤", () => {
  const webCard = makeWebPageEvidence({
    evidenceId: "ev-1",
    text: "页面选中的证据文本",
    title: "示例文章",
    url: "https://example.com/article",
    sourceId: "web",
  });
  const docCard: EvidenceCard = {
    evidenceId: "ev-2",
    sourceRef: makeSourceRef({
      path: "/tmp/a.md",
      title: "甲笔记",
      kind: "markdown",
      revision: "r1",
      quote: "摘录内容",
      docKey: "alpha:docs/a.md",
    }),
    unitKind: "paragraph",
    text: "本地正文",
    score: 1,
    gaps: [],
    capturedAt: "2026-01-01T00:00:00.000Z",
    revision: "r1",
  };
  const cards = [webCard, docCard];

  it("空关键词返回全部（新数组）", () => {
    const out = filterEvidenceCards(cards, "   ");
    expect(out).toHaveLength(2);
    expect(out).not.toBe(cards);
  });

  it("命中 url / 标题 / 文本", () => {
    expect(filterEvidenceCards(cards, "example.com").map((c) => c.evidenceId)).toEqual(
      ["ev-1"],
    );
    expect(filterEvidenceCards(cards, "甲笔记").map((c) => c.evidenceId)).toEqual([
      "ev-2",
    ]);
    expect(filterEvidenceCards(cards, "证据文本").map((c) => c.evidenceId)).toEqual(
      ["ev-1"],
    );
  });

  it("大小写不敏感", () => {
    expect(filterEvidenceCards(cards, "EXAMPLE.COM")).toHaveLength(1);
  });

  it("无命中返回空数组", () => {
    expect(filterEvidenceCards(cards, "不存在的关键字")).toEqual([]);
  });
});

describe("makeEvidenceQuote — Markdown 引用块", () => {
  it("网页卡：> 引用行 + 分隔行 + 带 URL 的链接行", () => {
    const card = makeWebPageEvidence({
      evidenceId: "ev-1",
      text: "第一行\n第二行",
      title: "示例文章",
      url: "https://example.com/article",
      sourceId: "web",
    });
    const quote = makeEvidenceQuote(card);
    expect(quote).toBe(
      "> 第一行\n>\n> — [示例文章](https://example.com/article)",
    );
    expect(quote.split("\n").filter((l) => l.startsWith(">"))).toHaveLength(3);
    expect(quote.split("\n").filter((l) => l.startsWith("> "))).toHaveLength(2);
    expect(quote).toContain("https://example.com/article");
  });

  it("非网页卡：无链接，回落 quote", () => {
    const card: EvidenceCard = {
      evidenceId: "ev-2",
      sourceRef: makeSourceRef({
        path: "/tmp/a.md",
        title: "甲笔记",
        kind: "markdown",
        revision: "r1",
        quote: "摘录内容",
      }),
      unitKind: "paragraph",
      text: "",
      score: 1,
      gaps: [],
      capturedAt: "2026-01-01T00:00:00.000Z",
      revision: "r1",
    };
    expect(makeEvidenceQuote(card)).toBe("> 摘录内容\n> — 甲笔记");
  });
});
