// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  EVIDENCE_UNIT_KINDS,
  MAX_EVIDENCE_PACK_BYTES,
  MAX_EVIDENCE_UNIT_BYTES,
  byteLength,
  buildEvidencePack,
  isValidEvidenceId,
  makeEvidenceUnit,
  makeSourceRef,
  normalizeEvidencePack,
  splitMarkdownUnits,
  toEvidenceCard,
  truncateUtf8,
  type EvidenceUnit,
} from "../lib/agent/evidence";
import {
  captureContextSnapshot,
  getEditorViewForSnapshot,
  locateSelection,
  readDomSelectionText,
  snapshotSourceRef,
  truncateUtf8Bytes,
  type ContextSnapshot,
} from "../lib/agent/contextSnapshot";
import { getEditorView, setEditorView } from "../editors/editorRef";
import { useAiEntryStore, __resetAiSession } from "../hooks/useAiEntry";
import { useStore } from "../stores/index";

function ref(path = "/tmp/a.md") {
  return makeSourceRef({
    path,
    title: "甲笔记",
    kind: "markdown",
    revision: "r1",
    quote: "摘录",
  });
}

function unit(id: string, text: string, kind?: EvidenceUnit["unitKind"]): EvidenceUnit {
  return makeEvidenceUnit({
    evidenceId: id,
    sourceRef: ref(),
    unitKind: kind ?? "paragraph",
    text,
  });
}

describe("evidence — 证据单元与证据包", () => {
  it("键集严格六项", () => {
    const value = unit("ev-1", "正文");
    expect(Object.keys(value).sort()).toEqual([
      "evidenceId",
      "gaps",
      "score",
      "sourceRef",
      "text",
      "unitKind",
    ]);
    expect(value).not.toHaveProperty("truncated");
  });

  it("unitKind 闭集", () => {
    expect([...EVIDENCE_UNIT_KINDS].sort()).toEqual(
      [
        "heading",
        "paragraph",
        "table",
        "list",
        "sheet-range",
        "page",
        "selection",
      ].sort(),
    );
  });

  it("evidenceId 口径", () => {
    expect(isValidEvidenceId("ev-1")).toBe(true);
    expect(isValidEvidenceId("ev-1.2_3-4")).toBe(true);
    expect(isValidEvidenceId("ev-")).toBe(false);
    expect(isValidEvidenceId("ev-a/b")).toBe(false);
    expect(isValidEvidenceId("EV-1")).toBe(false);
  });

  it("单证据超 8192 截断带标识", () => {
    const big = "字".repeat(5000);
    const pack = normalizeEvidencePack([unit("ev-1", big)]);
    expect(byteLength(pack.units[0].text)).toBeLessThanOrEqual(
      MAX_EVIDENCE_UNIT_BYTES,
    );
    expect(pack.units[0].text.endsWith("…[truncated]")).toBe(true);
    expect(pack.truncated).toBe(true);
    expect(pack.units[0].gaps.join()).toContain("truncated");
  });

  it("toEvidenceCard 超长文本截断带标识且键集固定", () => {
    const big = toEvidenceCard(unit("ev-1", "字".repeat(5000)));
    expect(byteLength(big.text)).toBeLessThanOrEqual(MAX_EVIDENCE_UNIT_BYTES);
    expect(big.text.endsWith("…[truncated]")).toBe(true);
    expect(big.gaps.join()).toContain("truncated");
    expect(Object.keys(big)).toEqual([
      "evidenceId",
      "sourceRef",
      "unitKind",
      "text",
      "score",
      "gaps",
      "capturedAt",
      "revision",
    ]);
  });

  it("整包超 40960 截断并标记，整包序列化不超限", () => {
    const big = "字".repeat(5000);
    const units = Array.from({ length: 12 }, (_, i) => unit(`ev-${i + 1}`, big));
    const pack = normalizeEvidencePack(units);
    expect(pack.truncated).toBe(true);
    expect(pack.totalBytes).toBeLessThanOrEqual(MAX_EVIDENCE_PACK_BYTES);
    expect(byteLength(JSON.stringify(pack))).toBeLessThanOrEqual(
      MAX_EVIDENCE_PACK_BYTES,
    );
    expect(pack.units.length).toBeLessThan(12);
    expect(pack.gaps.join()).toContain("truncated");
  });

  it("score 钳制 / 去重 / 非法 id", () => {
    const a = { ...unit("ev-1", "甲"), score: 2.5 };
    const b = { ...unit("ev-1", "乙"), score: -1 };
    const pack = normalizeEvidencePack([a, b, unit("bad", "丙")]);
    expect(pack.units).toHaveLength(1);
    expect(pack.units[0].score).toBe(1);
    expect(pack.truncated).toBe(true);
    expect(pack.gaps.join()).toContain("invalid-evidence-id");
  });

  it("buildEvidencePack 有选区时产出 selection 单元", () => {
    const pack = buildEvidencePack({
      sourceRef: ref(),
      selection: { from: 0, to: 3, text: "选区文本" },
      docText: "选区文本正文",
    });
    expect(pack.units[0].unitKind).toBe("selection");
    expect(pack.units[0].evidenceId).toBe("ev-1");
    expect(pack.units[0].text).toBe("选区文本");
  });

  it("buildEvidencePack 无选区时切 heading/paragraph", () => {
    const pack = buildEvidencePack({
      sourceRef: ref(),
      docText: "# 标题\n\n第一段。\n\n## 二标题\n\n第二段。",
    });
    expect(pack.units[0].unitKind).toBe("heading");
    expect(pack.units.map((u) => u.unitKind)).toContain("paragraph");
    expect(pack.units[0].evidenceId).toBe("ev-1");
  });

  it("splitMarkdownUnits 无标题时全部 paragraph", () => {
    const blocks = splitMarkdownUnits("甲\n乙\n\n丙");
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((b) => b.unitKind === "paragraph")).toBe(true);
  });

  it("toEvidenceCard 带 capturedAt 与顶层 revision", () => {
    const card = toEvidenceCard(unit("ev-1", "正文"));
    expect(card.capturedAt).toBeTruthy();
    expect(card.revision).toBe("r1");
    expect(card.sourceRef.revision).toBe("r1");
  });

  it("truncateUtf8 在边界处截断", () => {
    const cut = truncateUtf8("字".repeat(100), 10);
    expect(cut.truncated).toBe(true);
    expect(byteLength(cut.text)).toBeLessThanOrEqual(10);
    expect(() => new TextDecoder().decode(new TextEncoder().encode(cut.text))).not.toThrow();
  });
});

describe("contextSnapshot — 快照捕获", () => {
  beforeEach(() => {
    setEditorView("main", null);
    setEditorView("other", null);
  });

  it("getEditorViewForSnapshot 无回退：面板不存在返回 null", () => {
    setEditorView("main", fakeView("main 文档") as never);
    expect(getEditorViewForSnapshot("main")).not.toBeNull();
    expect(getEditorViewForSnapshot("absent")).toBeNull();
  });

  it("captureContextSnapshot 含 ≥5 个必需键", () => {
    const view = fakeView("# 标题\n\n正文段落。");
    setEditorView("main", view as never);
    const snapshot = captureContextSnapshot({
      panelId: "main",
      tab: fakeTab(),
    });
    expect(snapshot).not.toBeNull();
    for (const key of [
      "panelId",
      "tabId",
      "activeTabId",
      "path",
      "baseRevision",
      "selection",
      "beforeText",
    ]) {
      expect(snapshot).toHaveProperty(key);
    }
    expect(snapshot?.panelId).toBe("main");
    expect(snapshot?.baseRevision).toBe("r1");
    expect(snapshot?.beforeText).toContain("正文段落");
  });

  it("优先 DOM 选区文本", () => {
    const view = fakeView("正文段落在这里");
    setEditorView("main", view as never);
    const snapshot = captureContextSnapshot({
      panelId: "main",
      tab: fakeTab(),
      domSelectionText: "段落",
    });
    expect(snapshot?.beforeText).toBe("段落");
    expect(snapshot?.selection.from).toBe(2);
    expect(snapshot?.selection.to).toBe(4);
  });

  it("beforeText 超 8192 截断", () => {
    const view = fakeView("字".repeat(5000));
    setEditorView("main", view as never);
    const snapshot = captureContextSnapshot({ panelId: "main", tab: fakeTab() });
    expect(byteLength(snapshot?.beforeText ?? "")).toBeLessThanOrEqual(8192);
  });

  it("locateSelection 找不到时回落 0..len", () => {
    expect(locateSelection("abc", "zz")).toEqual({ from: 0, to: 2 });
    expect(locateSelection("abc", "b")).toEqual({ from: 1, to: 2 });
  });

  it("truncateUtf8Bytes 边界安全", () => {
    const cut = truncateUtf8Bytes("字".repeat(100), 10);
    expect(cut.truncated).toBe(true);
    expect(byteLength(cut.text)).toBeLessThanOrEqual(10);
  });

  it("readDomSelectionText 无选区时返回空串", () => {
    window.getSelection()?.removeAllRanges();
    expect(readDomSelectionText()).toBe("");
  });

  it("快照冻结：编辑后 baseRevision 不变且对象不可变", () => {
    const view = fakeView("原文");
    setEditorView("main", view as never);
    const snapshot = captureContextSnapshot({ panelId: "main", tab: fakeTab() });
    const frozen = snapshot as ContextSnapshot;
    // 模拟后续编辑（store 内容变化不影响已冻结快照）。
    expect(frozen.baseRevision).toBe("r1");
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.selection)).toBe(true);
    expect(() => {
      (frozen as { baseRevision: string }).baseRevision = "r2";
    }).toThrow();
    expect(getEditorView("main")).not.toBeNull();
  });

  it("临时句柄文档：sourceId = local-doc，句柄 id 仅在 tab.documentHandle.id", () => {
    useStore.getState().setSourceList([]);
    const tab = fakeTab();
    const snapshot = captureContextSnapshot({ panelId: "main", tab });
    expect(snapshot?.sourceId).toBe("local-doc");
    expect(snapshot?.docKey).toBe("doc:/tmp/a.md");
    expect(JSON.stringify(snapshot)).not.toContain("h1");
    expect(Object.values(snapshot ?? {}).includes("h1")).toBe(false);
    expect(tab.documentHandle?.id).toBe("h1");
    const ref = snapshotSourceRef(snapshot!, tab);
    expect(ref.sourceId).toBe("local-doc");
    expect(ref.docKey).toBe("doc:/tmp/a.md");
  });

  it("源内文档：sourceId = 真实源 id，docKey = <source_id>:<rel_path>", () => {
    useStore.getState().setSourceList([
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/alpha"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);
    const tab = {
      ...fakeTab(),
      path: "/Users/test/alpha/docs/笔记.md",
      documentHandle: {
        id: "h-9",
        canonicalPath: "/Users/test/alpha/docs/笔记.md",
        identity: "dev:1",
        revision: "r1",
        readonly: true,
      },
    };
    const snapshot = captureContextSnapshot({ panelId: "main", tab });
    expect(snapshot?.sourceId).toBe("alpha");
    expect(snapshot?.docKey).toBe("alpha:docs/笔记.md");
    expect(JSON.stringify(snapshot)).not.toContain("h-9");
    expect(Object.values(snapshot ?? {}).includes("h-9")).toBe(false);
    expect(tab.documentHandle?.id).toBe("h-9");
    const ref = snapshotSourceRef(snapshot!, tab);
    expect(ref.sourceId).toBe("alpha");
    expect(ref.docKey).toBe("alpha:docs/笔记.md");
  });

  it("最长 root 前缀胜出（嵌套源）", () => {
    useStore.getState().setSourceList([
      {
        id: "outer",
        name: "外",
        roots: ["/Users/test"],
        excludeGlobs: [],
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "inner",
        name: "内",
        roots: ["/Users/test/alpha"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);
    const tab = {
      ...fakeTab(),
      path: "/Users/test/alpha/笔记.md",
      documentHandle: {
        id: "h-2",
        canonicalPath: "/Users/test/alpha/笔记.md",
        identity: "dev:1",
        revision: "r1",
        readonly: true,
      },
    };
    const snapshot = captureContextSnapshot({ panelId: "main", tab });
    expect(snapshot?.sourceId).toBe("inner");
    expect(snapshot?.docKey).toBe("inner:笔记.md");
  });

  it("归档源不参与归属（回落 local-doc）", () => {
    useStore.getState().setSourceList([
      {
        id: "gone",
        name: "归档",
        roots: ["/Users/test/alpha"],
        excludeGlobs: [],
        archivedAt: "2026-01-02T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ]);
    const tab = {
      ...fakeTab(),
      path: "/Users/test/alpha/笔记.md",
      documentHandle: {
        id: "h-3",
        canonicalPath: "/Users/test/alpha/笔记.md",
        identity: "dev:1",
        revision: "r1",
        readonly: true,
      },
    };
    const snapshot = captureContextSnapshot({ panelId: "main", tab });
    expect(snapshot?.sourceId).toBe("local-doc");
    expect(snapshot?.docKey).toBe("doc:/Users/test/alpha/笔记.md");
  });

  it("makeSourceRef 接受真实 sourceId / docKey", () => {
    const ref = makeSourceRef({
      path: "/x/a.md",
      title: "甲",
      kind: "markdown",
      revision: "r1",
      sourceId: "alpha",
      docKey: "alpha:a.md",
    });
    expect(ref.sourceId).toBe("alpha");
    expect(ref.docKey).toBe("alpha:a.md");
  });
});

describe("useAiEntry — 快照与证据卡状态", () => {
  beforeEach(() => {
    __resetAiSession();
    useAiEntryStore.setState({
      sessions: {
        default: {
          id: "default",
          title: "新对话",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          messages: [],
        },
      },
      activeSessionId: "default",
      evidenceCards: [],
      evidenceLoading: false,
    });
  });

  it("captureSnapshot 无活动页签时返回 null", () => {
    expect(useAiEntryStore.getState().captureSnapshot()).toBeNull();
  });

  it("证据卡动作在非 Tauri 环境优雅 no-op", async () => {
    await useAiEntryStore.getState().loadEvidenceCards();
    expect(useAiEntryStore.getState().evidenceCards).toEqual([]);
    await useAiEntryStore
      .getState()
      .saveEvidenceCard(unit("ev-1", "正文"));
    await useAiEntryStore.getState().deleteEvidenceCard("ev-1");
    expect(useAiEntryStore.getState().evidenceLoading).toBe(false);
  });
});

function fakeView(doc: string) {
  return {
    state: {
      doc: { toString: () => doc, length: doc.length },
      selection: { main: { from: 0, to: 0 } },
    },
  };
}

function fakeTab() {
  return {
    id: "t1",
    title: "甲笔记",
    path: "/tmp/a.md",
    fileKind: "markdown" as const,
    content: "# 标题\n\n正文段落。",
    dirty: false,
    editorMode: "preview" as const,
    scrollPos: 0,
    contentHeight: 0,
    contentRevision: 1,
    documentHandle: {
      id: "h1",
      canonicalPath: "/tmp/a.md",
      identity: "dev:1",
      revision: "r1",
      readonly: true,
    },
  };
}
