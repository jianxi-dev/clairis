import { beforeEach, describe, expect, it } from "vitest";
import {
  RAIL_AUTO_SHOW_MIN_WIDTH,
  RAIL_DRAG_PREVIEW_MIN,
  RAIL_HIDDEN_STORAGE_KEY,
  RAIL_SEARCH_TIMES,
  RAIL_SECTIONS,
  RAIL_WIDTH_PX,
  applyPinnedAndRecentOnly,
  clearRailHidden,
  fileTypeChips,
  filterRailItems,
  filterSearchHits,
  filterWorkspaceHits,
  groupWorkspaceHits,
  matchRanges,
  nextRailState,
  normalizeRailState,
  planRailDragRelease,
  readRailHidden,
  resolveActiveSection,
  resolveAutoRailState,
  resolveRailSections,
  splitByRanges,
  timeBucketOf,
  writeRailHidden,
  type RailEvent,
  type RailState,
} from "../lib/railView";
import type { RecentFile, SearchHit } from "../types";
import type { WorkspaceHit } from "../lib/dataSources";

function workspaceHit(patch: Partial<WorkspaceHit>): WorkspaceHit {
  return {
    sourceId: "alpha",
    sourceName: "甲",
    docKey: "alpha::docs/a.md",
    kind: "markdown",
    title: "甲文档",
    relPath: "docs/a.md",
    folderPath: "docs",
    excerpt: "正文里出现关键词。",
    matchedIn: "content",
    score: 0.42,
    ...patch,
  };
}

function file(path: string, title?: string): RecentFile {
  return {
    path,
    title: title ?? (path.split("/").pop() as string),
    openedAt: "2026-01-01T00:00:00.000Z",
  };
}

const SAMPLE: RecentFile[] = [
  file("/u/a.md", "设计笔记"),
  file("/u/b.md", "设计规范"),
  file("/u/c.html", "页面"),
  file("/u/d.html", "设计稿"),
  file("/u/e.txt", "笔记"),
  file("/u/f.pdf", "报告"),
  file("/u/g.png", "截图"),
];

describe("railView —— 常量", () => {
  it("默认栏宽 280px（两态收敛，无边缘条常量）", () => {
    expect(RAIL_WIDTH_PX).toBe(280);
  });

  it("段固定为 现在/收藏/最近/分类", () => {
    expect(RAIL_SECTIONS.map((s) => s.key)).toEqual([
      "now",
      "pinned",
      "recent",
      "category",
    ]);
    expect(RAIL_SECTIONS.map((s) => s.label)).toEqual([
      "现在",
      "收藏",
      "最近",
      "分类",
    ]);
  });
});

describe("railView —— 有源 / 无源段选择", () => {
  it("有源时段 = 资料/最近/收藏/分类，无「现在」", () => {
    const sections = resolveRailSections(true);
    expect(sections.map((s) => s.key)).toEqual([
      "data",
      "recent",
      "pinned",
      "category",
    ]);
    expect(sections.map((s) => s.label)).toEqual([
      "资料",
      "最近",
      "收藏",
      "分类",
    ]);
    expect(sections.some((s) => s.key === "now")).toBe(false);
  });

  it("无源时回退 现在/收藏/最近/分类", () => {
    expect(resolveRailSections(false).map((s) => s.key)).toEqual([
      "now",
      "pinned",
      "recent",
      "category",
    ]);
  });

  it("有源默认段 = 资料；无源默认段 = 最近", () => {
    expect(resolveActiveSection(resolveRailSections(true), "now")).toBe("data");
    expect(resolveActiveSection(resolveRailSections(false), "data")).toBe(
      "now",
    );
  });

  it("railSection 在集合内则原样保留", () => {
    expect(resolveActiveSection(resolveRailSections(true), "pinned")).toBe(
      "pinned",
    );
    expect(resolveActiveSection(resolveRailSections(false), "category")).toBe(
      "category",
    );
  });

  it("pinnedAndRecentOnly 裁掉「现在」但保留资料", () => {
    const filtered = applyPinnedAndRecentOnly(resolveRailSections(true));
    expect(filtered.map((s) => s.key)).toEqual(["data", "recent", "pinned"]);
    expect(
      applyPinnedAndRecentOnly(resolveRailSections(false)).map((s) => s.key),
    ).toEqual(["pinned", "recent"]);
  });
});

describe("nextRailState —— 两态状态机", () => {
  const state = (c: RailState, e: RailEvent) => nextRailState(c, e);

  it("隐藏 + 钉住 → 显示；显示再钉住 → 隐藏", () => {
    expect(state("collapsed", { type: "toggle-pin" })).toBe("pinned");
    expect(state("pinned", { type: "toggle-pin" })).toBe("collapsed");
  });

  it("⌘\\ 在 显示 ↔ 隐藏 之间切换", () => {
    expect(state("pinned", { type: "toggle-key" })).toBe("collapsed");
    expect(state("collapsed", { type: "toggle-key" })).toBe("pinned");
  });

  it("collapse 事件从任意态都回到隐藏", () => {
    for (const c of ["collapsed", "pinned"] as RailState[]) {
      expect(state(c, { type: "collapse" })).toBe("collapsed");
    }
  });
});

describe("normalizeRailState —— 旧持久值归一", () => {
  it("pinned 原样；collapsed 与旧 hover 都归一为 collapsed", () => {
    expect(normalizeRailState("pinned")).toBe("pinned");
    expect(normalizeRailState("collapsed")).toBe("collapsed");
    expect(normalizeRailState("hover")).toBe("collapsed");
    expect(normalizeRailState(undefined)).toBe("collapsed");
    expect(normalizeRailState("unknown")).toBe("collapsed");
  });
});

describe("planRailDragRelease —— 分隔线拖拽松手判定", () => {
  const MIN = 240;

  it("松手 <240 → 收起（collapse）", () => {
    expect(planRailDragRelease(239, MIN)).toBe("collapse");
    expect(planRailDragRelease(0, MIN)).toBe("collapse");
  });

  it("松手 ≥240 → 保持显示并持久化（persist）", () => {
    expect(planRailDragRelease(240, MIN)).toBe("persist");
    expect(planRailDragRelease(280, MIN)).toBe("persist");
    expect(planRailDragRelease(360, MIN)).toBe("persist");
  });

  it("边界：恰好等于 min 判 persist（不收起）", () => {
    expect(planRailDragRelease(MIN, MIN)).toBe("persist");
  });

  it("预览下限为 0：拖到最左仍可预览、不实时收起", () => {
    expect(RAIL_DRAG_PREVIEW_MIN).toBe(0);
  });
});

describe("fileTypeChips —— 分类 chips", () => {
  it("恒为 16 个：全部 + 15 类", () => {
    const chips = fileTypeChips(SAMPLE);
    expect(chips).toHaveLength(16);
    expect(chips[0]).toEqual({ kind: "all", label: "全部", count: 7 });
    expect(chips.map((c) => c.kind)).toEqual([
      "all",
      "markdown",
      "html",
      "text",
      "pdf",
      "video",
      "image",
      "code",
      "audio",
      "xmind",
      "excalidraw",
      "drawio",
      "vsdx",
      "docx",
      "xlsx",
      "pptx",
    ]);
  });

  it("计数与类型严格对应", () => {
    const chips = fileTypeChips(SAMPLE);
    const byKind = new Map(chips.map((c) => [c.kind, c.count]));
    expect(byKind.get("markdown")).toBe(2);
    expect(byKind.get("html")).toBe(2);
    expect(byKind.get("text")).toBe(1);
    expect(byKind.get("pdf")).toBe(1);
    expect(byKind.get("image")).toBe(1);
    expect(byKind.get("video")).toBe(0);
    expect(byKind.get("code")).toBe(0);
    expect(byKind.get("audio")).toBe(0);
  });

  it("空列表也有 16 个 chip，全部计数为 0", () => {
    const chips = fileTypeChips([]);
    expect(chips).toHaveLength(16);
    expect(chips.every((c) => c.count === 0)).toBe(true);
  });
});

describe("filterRailItems —— 过滤 + 命中", () => {
  it("query 为空时全部通过且无命中区间", () => {
    const out = filterRailItems(SAMPLE, { chip: "all", query: "" });
    expect(out).toHaveLength(7);
    expect(out.every((m) => m.ranges.length === 0)).toBe(true);
  });

  it("chip 是严格类型相等：HTML chip 后不含任何非 HTML 条目", () => {
    const out = filterRailItems(SAMPLE, { chip: "html", query: "" });
    expect(out.map((m) => m.item.title)).toEqual(["页面", "设计稿"]);
    expect(out.every((m) => m.item.path.endsWith(".html"))).toBe(true);
  });

  it("query 命中大小写不敏感并给出高亮区间", () => {
    const out = filterRailItems(SAMPLE, { chip: "all", query: "设计" });
    expect(out.map((m) => m.item.title)).toEqual([
      "设计笔记",
      "设计规范",
      "设计稿",
    ]);
    expect(out[0].ranges).toEqual([[0, 2]]);
  });

  it("chip 与 query 叠加：HTML 里搜「设计」只剩设计稿", () => {
    const out = filterRailItems(SAMPLE, { chip: "html", query: "设计" });
    expect(out.map((m) => m.item.title)).toEqual(["设计稿"]);
  });

  it("query 无命中时结果为空", () => {
    expect(
      filterRailItems(SAMPLE, { chip: "all", query: "不存在的词" }),
    ).toHaveLength(0);
  });
});

describe("matchRanges / splitByRanges", () => {
  it("同一词多次命中全部给出", () => {
    expect(matchRanges("abABab", "ab")).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
    ]);
  });

  it("切片段：命中区间包上 hit 标记，其余原样", () => {
    expect(splitByRanges("设计笔记", [[0, 2]])).toEqual([
      { text: "设计", hit: true },
      { text: "笔记", hit: false },
    ]);
    expect(splitByRanges("无命中", [])).toEqual([
      { text: "无命中", hit: false },
    ]);
  });
});

function hit(
  path: string,
  title: string,
  excerpt: string,
  openedAt: string,
): SearchHit {
  return { path, title, excerpt, openedAt, matchedIn: "content" };
}

const NOW = new Date(2026, 0, 10, 12, 0, 0).getTime();
const TODAY = new Date(2026, 0, 10, 9, 0, 0).toISOString();
const WEEK = new Date(2026, 0, 7, 9, 0, 0).toISOString();
const OLDER = new Date(2026, 0, 1, 9, 0, 0).toISOString();

const HITS: SearchHit[] = [
  hit("/u/Documents/架构笔记.md", "架构笔记", "…正文片段包含关键词…", TODAY),
  hit("/u/Documents/会议纪要.md", "会议纪要", "关键词出现在这里。", OLDER),
  hit("/u/Desktop/页面.html", "页面", "HTML 里的关键词。", WEEK),
];

describe("timeBucketOf —— 时间段归类", () => {
  it("今天 / 本周 / 更早按本地日期边界划分", () => {
    expect(timeBucketOf(TODAY, NOW)).toBe("today");
    expect(timeBucketOf(WEEK, NOW)).toBe("week");
    expect(timeBucketOf(OLDER, NOW)).toBe("older");
  });

  it("无法解析的时间归入更早", () => {
    expect(timeBucketOf("not-a-date", NOW)).toBe("older");
  });

  it("时间段 chips 恒为 全部/今天/本周/更早", () => {
    expect(RAIL_SEARCH_TIMES.map((t) => t.key)).toEqual([
      "all",
      "today",
      "week",
      "older",
    ]);
    expect(RAIL_SEARCH_TIMES.map((t) => t.label)).toEqual([
      "全部",
      "今天",
      "本周",
      "更早",
    ]);
  });
});

describe("filterSearchHits —— 本机检索过滤", () => {
  it("类型 chip 严格过滤", () => {
    const out = filterSearchHits(HITS, {
      chip: "markdown",
      time: "all",
      query: "关键词",
    });
    expect(out.map((m) => m.hit.title)).toEqual(["架构笔记", "会议纪要"]);
    const html = filterSearchHits(HITS, {
      chip: "html",
      time: "all",
      query: "关键词",
    });
    expect(html.map((m) => m.hit.title)).toEqual(["页面"]);
  });

  it("时间段过滤：今天只剩架构笔记，更早只剩会议纪要", () => {
    const today = filterSearchHits(HITS, {
      chip: "all",
      time: "today",
      query: "关键词",
      now: NOW,
    });
    expect(today.map((m) => m.hit.title)).toEqual(["架构笔记"]);
    const older = filterSearchHits(HITS, {
      chip: "all",
      time: "older",
      query: "关键词",
      now: NOW,
    });
    expect(older.map((m) => m.hit.title)).toEqual(["会议纪要"]);
  });

  it("标题与片段各自计算高亮区间", () => {
    const out = filterSearchHits(HITS, {
      chip: "all",
      time: "all",
      query: "关键词",
    });
    expect(out).toHaveLength(3);
    const first = out[0];
    expect(first.ranges).toEqual([]);
    expect(first.excerptRanges.length).toBeGreaterThan(0);
    expect(
      first.hit.excerpt.slice(
        first.excerptRanges[0][0],
        first.excerptRanges[0][1],
      ),
    ).toBe("关键词");
  });

  it("query 为空时全部通过且区间为空", () => {
    const out = filterSearchHits(HITS, { chip: "all", time: "all", query: "" });
    expect(out).toHaveLength(3);
    expect(out.every((m) => m.ranges.length === 0)).toBe(true);
    expect(out.every((m) => m.excerptRanges.length === 0)).toBe(true);
  });

  it("query 在结果里无命中时剔除该条（防御）", () => {
    const out = filterSearchHits(HITS, {
      chip: "all",
      time: "all",
      query: "不存在的词",
    });
    expect(out).toHaveLength(0);
  });
});

describe("filterWorkspaceHits —— 源内检索过滤", () => {
  it("类型 chip 严格过滤", () => {
    const hits = [
      workspaceHit({ relPath: "docs/a.md", title: "甲文档" }),
      workspaceHit({
        sourceId: "beta",
        sourceName: "乙",
        docKey: "beta::页面.html",
        kind: "html",
        title: "页面",
        relPath: "页面.html",
        folderPath: "",
      }),
    ];
    const out = filterWorkspaceHits(hits, {
      chip: "markdown",
      query: "关键词",
    });
    expect(out.map((m) => m.hit.title)).toEqual(["甲文档"]);
  });

  it("标题与片段各自计算高亮区间", () => {
    const out = filterWorkspaceHits([workspaceHit({ title: "甲文档" })], {
      chip: "all",
      query: "关键词",
    });
    expect(out).toHaveLength(1);
    expect(out[0].ranges).toEqual([]);
    expect(out[0].excerptRanges.length).toBeGreaterThan(0);
  });

  it("query 在标题与片段都无命中时剔除该条", () => {
    const out = filterWorkspaceHits([workspaceHit({ excerpt: "无关内容" })], {
      chip: "all",
      query: "不存在的词",
    });
    expect(out).toHaveLength(0);
  });

  it("query 为空时全部通过且区间为空", () => {
    const out = filterWorkspaceHits([workspaceHit({})], {
      chip: "all",
      query: "",
    });
    expect(out).toHaveLength(1);
    expect(out[0].ranges).toEqual([]);
  });
});

describe("groupWorkspaceHits —— 全源分组", () => {
  it("按 sourceId 分组并保留命中顺序", () => {
    const matches = filterWorkspaceHits(
      [
        workspaceHit({ sourceId: "alpha", sourceName: "甲", relPath: "a.md" }),
        workspaceHit({
          sourceId: "beta",
          sourceName: "乙",
          docKey: "beta::b.md",
          relPath: "b.md",
          folderPath: "",
        }),
        workspaceHit({ sourceId: "alpha", sourceName: "甲", relPath: "c.md" }),
      ],
      { chip: "all", query: "" },
    );

    const groups = groupWorkspaceHits(matches);

    expect(groups.map((g) => g.sourceId)).toEqual(["alpha", "beta"]);
    expect(groups[0].sourceName).toBe("甲");
    expect(groups[0].matches.map((m) => m.hit.relPath)).toEqual([
      "a.md",
      "c.md",
    ]);
  });

  it("空输入 → 空分组", () => {
    expect(groupWorkspaceHits([])).toEqual([]);
  });
});

describe("railView —— 自动默认态（data-sources-local-index / design D6）", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("阈值常量 960（唯一来源是 CSS token）", () => {
    expect(RAIL_AUTO_SHOW_MIN_WIDTH).toBe(960);
  });

  it("≥960 且有源 → pinned", () => {
    expect(resolveAutoRailState(960, true, false, false)).toBe("pinned");
    expect(resolveAutoRailState(1440, true, false, false)).toBe("pinned");
  });

  it("≥960 且无源但首进 → pinned", () => {
    expect(resolveAutoRailState(1200, false, true, false)).toBe("pinned");
  });

  it("<960 → collapsed（即使有源 / 首进）", () => {
    expect(resolveAutoRailState(959, true, false, false)).toBe("collapsed");
    expect(resolveAutoRailState(800, false, true, false)).toBe("collapsed");
  });

  it("≥960 且无源且非首进 → collapsed", () => {
    expect(resolveAutoRailState(1200, false, false, false)).toBe("collapsed");
  });

  it("手动隐藏记忆优先于自动显示", () => {
    expect(resolveAutoRailState(1440, true, false, true)).toBe("collapsed");
    expect(resolveAutoRailState(1440, false, true, true)).toBe("collapsed");
  });

  it("railHidden 键读写：write → read=true；clear → read=false", () => {
    expect(readRailHidden()).toBe(false);
    writeRailHidden();
    expect(localStorage.getItem(RAIL_HIDDEN_STORAGE_KEY)).toBe("1");
    expect(readRailHidden()).toBe(true);
    clearRailHidden();
    expect(localStorage.getItem(RAIL_HIDDEN_STORAGE_KEY)).toBeNull();
    expect(readRailHidden()).toBe(false);
  });

  it('脏值降级：非 "1" 视为未隐藏', () => {
    localStorage.setItem(RAIL_HIDDEN_STORAGE_KEY, "true");
    expect(readRailHidden()).toBe(false);
  });
});
