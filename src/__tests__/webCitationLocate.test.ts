// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const browserFindMock = vi.fn(async () => {});

vi.mock("../lib/browserHost", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/browserHost")>();
  return {
    ...actual,
    browserFind: (...args: unknown[]) => browserFindMock(...(args as [])),
  };
});

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => true }));

import {
  makeEvidenceUnit,
  makeSourceRef,
  makeWebPageEvidence,
  mergeSavedEvidenceCards,
  MAX_EVIDENCE_PACK_BYTES,
  byteLength,
  type EvidenceCard,
  type EvidenceUnit,
} from "../lib/agent/evidence";
import { locateCitation } from "../lib/agent/citationLocate";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";
import { createRootLeaf } from "../lib/paneTree";

function baseUnit(id: string, text: string): EvidenceUnit {
  return makeEvidenceUnit({
    evidenceId: id,
    sourceRef: makeSourceRef({
      path: "/tmp/a.md",
      title: "甲笔记",
      kind: "markdown",
      revision: "r1",
      quote: "摘录",
    }),
    unitKind: "paragraph",
    text,
  });
}

function webCard(id: string, url: string, text = "页面文本"): EvidenceCard {
  return makeWebPageEvidence({
    evidenceId: id,
    text,
    title: "网页",
    url,
    sourceId: "web",
  });
}

function docCard(id: string, sourceId: string): EvidenceCard {
  return {
    evidenceId: id,
    sourceRef: makeSourceRef({
      path: "/tmp/b.md",
      title: "乙",
      kind: "markdown",
      revision: "r1",
      sourceId,
      docKey: `${sourceId}:b.md`,
    }),
    unitKind: "paragraph",
    text: "本地文本",
    score: 1,
    gaps: [],
    capturedAt: "2026-01-01T00:00:00.000Z",
    revision: "r1",
  };
}

describe("mergeSavedEvidenceCards — 已存卡并入证据包", () => {
  it("base 优先，同 evidenceId 去重", () => {
    const base = [baseUnit("ev-1", "base 文本")];
    const cards = [webCard("ev-1", "https://a.example/"), webCard("ev-2", "https://b.example/")];
    const units = mergeSavedEvidenceCards(base, cards, "all");
    expect(units.map((u) => u.evidenceId)).toEqual(["ev-1", "ev-2"]);
    expect(units[0].text).toBe("base 文本");
    expect(units[1].text).toBe("页面文本");
  });

  it("空 base 也能只带卡片（浏览器页签场景）", () => {
    const units = mergeSavedEvidenceCards([], [webCard("ev-7", "https://c.example/")], undefined);
    expect(units).toHaveLength(1);
    expect(units[0].evidenceId).toBe("ev-7");
    expect(units[0].unitKind).toBe("selection");
  });

  it("作用域过滤：具体源时纳入 web 卡 + 本源卡，排除外源卡", () => {
    const units = mergeSavedEvidenceCards(
      [],
      [webCard("ev-1", "https://a.example/"), docCard("ev-2", "alpha"), docCard("ev-3", "beta")],
      "alpha",
    );
    expect(units.map((u) => u.evidenceId)).toEqual(["ev-1", "ev-2"]);
  });

  it("全部数据源 / 未设源时纳入全部卡片", () => {
    const cards = [webCard("ev-1", "https://a.example/"), docCard("ev-2", "beta")];
    expect(mergeSavedEvidenceCards([], cards, "all").map((u) => u.evidenceId)).toEqual([
      "ev-1",
      "ev-2",
    ]);
    expect(mergeSavedEvidenceCards([], cards, null).map((u) => u.evidenceId)).toEqual([
      "ev-1",
      "ev-2",
    ]);
  });

  it("非法卡片 id 被丢弃", () => {
    const bad = { ...webCard("ev-1", "https://a.example/"), evidenceId: "bad" };
    const units = mergeSavedEvidenceCards([], [bad], "all");
    expect(units).toHaveLength(0);
  });

  it("合并后整包 ≤ 40960 字节（normalize 截断）", () => {
    const cards = Array.from({ length: 12 }, (_, i) =>
      webCard(`ev-${i + 1}`, `https://p${i}.example/`, "字".repeat(5000)),
    );
    const units = mergeSavedEvidenceCards([], cards, "all");
    expect(units.length).toBeLessThan(12);
    expect(byteLength(JSON.stringify(units))).toBeLessThanOrEqual(
      MAX_EVIDENCE_PACK_BYTES,
    );
  });
});

describe("locateCitation — 网页引用定位", () => {
  beforeEach(() => {
    browserFindMock.mockClear();
    useEditorStore.getState().setConfig({ aiConfirmDensity: "never" });
    useStore.setState({
      tabs: {},
      activeTabId: null,
      paneRoot: createRootLeaf(),
      focusedPaneId: "main",
      lastTabsPaneId: "main",
      fullscreenPaneId: null,
    });
  });

  function webRef(docKey: string, quote = "页面选中的证据文本"): Parameters<typeof locateCitation>[0] {
    return {
      sourceId: "web",
      docKey,
      kind: "web",
      title: "网页",
      locator: { unitId: "sel" },
      quote,
      revision: "sha256:" + "a".repeat(64),
      capturedAt: "2026-01-01T00:00:00.000Z",
    };
  }

  it("已有同 URL 页签 → 激活并查找引述", async () => {
    const store = useStore.getState();
    const t0 = store.newBrowserTab("https://p0.example/article");
    const t1 = useStore.getState().newBrowserTab("https://p1.example/");
    expect(useStore.getState().activeTabId).toBe(t1);

    const ok = await locateCitation(webRef("web:https://p0.example/article"));
    expect(ok).toBe(true);
    expect(useStore.getState().activeTabId).toBe(t0);
    expect(browserFindMock).toHaveBeenCalledWith(t0, "find", "页面选中的证据文本");
    expect(browserFindMock).toHaveBeenCalledWith(t0, "goto", "1");
  });

  it("URL 带 fragment 也能匹配去 fragment 的页签", async () => {
    const store = useStore.getState();
    const t0 = store.newBrowserTab("https://p0.example/article");
    useStore.getState().newBrowserTab("https://p1.example/");
    const ok = await locateCitation(webRef("web:https://p0.example/article#sec"));
    expect(ok).toBe(true);
    expect(useStore.getState().activeTabId).toBe(t0);
  });

  it("无同 URL 页签 → 新建并激活", async () => {
    const before = Object.keys(useStore.getState().tabs).length;
    const ok = await locateCitation(webRef("web:https://p9.example/new"));
    expect(ok).toBe(true);
    const tabs = useStore.getState().tabs;
    expect(Object.keys(tabs).length).toBe(before + 1);
    const active = useStore.getState().activeTabId;
    expect(active).toBeTruthy();
    expect(tabs[active as string].browserState?.url).toBe("https://p9.example/new");
  });

  it("空 URL / 非法 URL → 返回 false 且不新建页签", async () => {
    const before = Object.keys(useStore.getState().tabs).length;
    expect(await locateCitation(webRef("web:"))).toBe(false);
    expect(await locateCitation(webRef("web:not-a-url"))).toBe(false);
    expect(Object.keys(useStore.getState().tabs).length).toBe(before);
    expect(browserFindMock).not.toHaveBeenCalled();
  });

  it("本地 docKey 不走网页分支（不查找、不建浏览器页签）", async () => {
    const before = Object.keys(useStore.getState().tabs).length;
    const ref = {
      sourceId: "local-doc",
      docKey: "doc:/tmp/missing.md",
      kind: "markdown",
      title: "甲",
      locator: { unitId: "x" },
      quote: "q",
      revision: "r1",
      capturedAt: "2026-01-01T00:00:00.000Z",
    };
    const ok = await locateCitation(ref);
    expect(ok).toBe(false);
    expect(Object.keys(useStore.getState().tabs).length).toBe(before);
    expect(browserFindMock).not.toHaveBeenCalled();
  });
});

describe("locateCitation — rAF 悬挂兜底（#3407）", () => {
  it("requestAnimationFrame 永不回调时仍在超时内激活页签并返回", async () => {
    const originalRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
    try {
      const t0 = useStore.getState().newBrowserTab("https://raf.example/a");
      useStore.getState().newBrowserTab("https://raf.example/b");
      expect(useStore.getState().activeTabId).not.toBe(t0);

      const started = Date.now();
      const ref = {
        sourceId: "web",
        docKey: "web:https://raf.example/a",
        kind: "web",
        title: "网页",
        locator: { unitId: "sel" },
        quote: "页面选中的证据文本",
        revision: "sha256:" + "a".repeat(64),
        capturedAt: "2026-01-01T00:00:00.000Z",
      };
      const ok = await locateCitation(ref);
      expect(ok).toBe(true);
      expect(useStore.getState().activeTabId).toBe(t0);
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
    }
  });
});
