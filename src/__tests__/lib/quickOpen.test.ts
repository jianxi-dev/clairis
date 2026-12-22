import { describe, expect, it, vi } from "vitest";
import {
  buildQuickItems,
  evaluateContexts,
  type QuickContextSnapshot,
} from "../../lib/quickOpen";
import type { Tab } from "../../types";

function tab(id: string, title: string, path: string): Tab {
  return {
    id,
    title,
    path,
    fileKind: "markdown",
    content: "",
    dirty: false,
    editorMode: "preview",
    scrollPos: 0,
    contentHeight: 0,
  };
}

const COMMANDS = [
  {
    key: "cmd:grid",
    label: "网格概览",
    hint: "⌘⇧\\",
    icon: "grid" as const,
    run: vi.fn(),
  },
  {
    key: "cmd:settings",
    label: "设置",
    hint: "⌘,",
    icon: "settings" as const,
    run: vi.fn(),
  },
];

describe("buildQuickItems", () => {
  it("空查询返回页签 + 最近 + 命令全量", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/lib/甲.md") },
      [{ path: "/lib/乙.md", title: "乙.md", openedAt: "", excerpt: "" }],
      COMMANDS,
      "",
    );
    expect(items.map((i) => i.kind)).toEqual([
      "tab",
      "recent",
      "command",
      "command",
    ]);
  });

  it("最近文件与页签同路径时去重", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/lib/甲.md") },
      [
        { path: "/lib/甲.md", title: "甲.md", openedAt: "", excerpt: "" },
        { path: "/lib/乙.md", title: "乙.md", openedAt: "", excerpt: "" },
      ],
      [],
      "",
    );
    const recents = items.filter((i) => i.kind === "recent");
    expect(recents).toHaveLength(1);
    expect(recents[0]).toMatchObject({ path: "/lib/乙.md" });
  });

  it("按 title 子串过滤（大小写不敏感）", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "Alpha.md", "/lib/a.md") },
      [],
      [],
      "alpha",
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "tab", tabId: "t1" });
  });

  it("按 path 子串过滤", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/docs/甲.md") },
      [],
      [],
      "/docs/",
    );
    expect(items).toHaveLength(1);
  });

  it("无命中返回空数组", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/lib/甲.md") },
      [],
      COMMANDS,
      "不存在关键字",
    );
    expect(items).toHaveLength(0);
  });

  it("命令按 label 过滤", () => {
    const items = buildQuickItems({}, [], COMMANDS, "设置");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "command", key: "cmd:settings" });
  });

  it("> 前缀只搜命令，不含文件/页签条目", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/lib/甲.md") },
      [{ path: "/lib/乙.md", title: "乙.md", openedAt: "", excerpt: "" }],
      COMMANDS,
      ">设置",
    );
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.kind === "command")).toBe(true);
  });

  it("> 单独前缀只返回命令，不含页签与最近文件", () => {
    const items = buildQuickItems(
      { t1: tab("t1", "甲.md", "/lib/甲.md") },
      [{ path: "/lib/乙.md", title: "乙.md", openedAt: "", excerpt: "" }],
      COMMANDS,
      ">",
    );
    expect(items).toHaveLength(COMMANDS.length);
    expect(items.every((item) => item.kind === "command")).toBe(true);
  });

  it("> 前缀剥离后按命令 label 过滤", () => {
    const items = buildQuickItems({}, [], COMMANDS, ">网格");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "command", key: "cmd:grid" });
  });

  it("命令副标题缺省回落 label", () => {
    const items = buildQuickItems(
      {},
      [],
      [{ key: "cmd:x", label: "无描述", hint: "", icon: "grid", run: vi.fn() }],
      "",
    );
    expect(items[0]).toMatchObject({ kind: "command", subtitle: "无描述" });
  });

  it("命令副标题取 description", () => {
    const items = buildQuickItems(
      {},
      [],
      [
        {
          key: "cmd:x",
          label: "有描述",
          description: "描述文本",
          hint: "",
          icon: "grid",
          run: vi.fn(),
        },
      ],
      "",
    );
    expect(items[0]).toMatchObject({ subtitle: "描述文本" });
  });

  it("命令匹配覆盖 description 与 keywords", () => {
    const items = buildQuickItems(
      {},
      [],
      [
        {
          key: "cmd:x",
          label: "网格概览",
          description: "打开网格",
          keywords: ["overview"],
          hint: "",
          icon: "grid",
          run: vi.fn(),
        },
      ],
      "overview",
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "command", key: "cmd:x" });
  });
});

describe("evaluateContexts —— when 求值（票 1.2 / 设计 D6）", () => {
  const base: QuickContextSnapshot = {
    scene: "workspace",
    hasSelection: false,
    activeTabKind: "markdown",
    editorMode: "edit",
  };

  it("always 恒可用且无原因", () => {
    expect(evaluateContexts(["always"], base)).toEqual({
      enabled: true,
      reason: "",
    });
  });

  it("缺省 contexts 视为恒可用", () => {
    expect(evaluateContexts(undefined, base)).toEqual({
      enabled: true,
      reason: "",
    });
    expect(evaluateContexts([], base)).toEqual({ enabled: true, reason: "" });
  });

  it("selection：无选中文本禁用并给出原因", () => {
    expect(evaluateContexts(["selection"], base)).toEqual({
      enabled: false,
      reason: "先选中文本",
    });
  });

  it("selection：有选中文本可用", () => {
    expect(
      evaluateContexts(["selection"], { ...base, hasSelection: true }),
    ).toEqual({ enabled: true, reason: "" });
  });

  it("editor：活动页签是浏览器时禁用并给出原因", () => {
    expect(
      evaluateContexts(["editor"], { ...base, activeTabKind: "browser" }),
    ).toEqual({ enabled: false, reason: "需在编辑器页签" });
  });

  it("editor：活动页签是文档时可用", () => {
    expect(evaluateContexts(["editor"], base)).toEqual({
      enabled: true,
      reason: "",
    });
  });

  it("browser：活动页签是浏览器时可用，否则禁用并给出原因", () => {
    expect(
      evaluateContexts(["browser"], { ...base, activeTabKind: "browser" }),
    ).toEqual({ enabled: true, reason: "" });
    expect(evaluateContexts(["browser"], base)).toEqual({
      enabled: false,
      reason: "需在浏览器页签",
    });
  });

  it("workspace：scene 为 workspace 时可用，否则禁用并给出原因", () => {
    expect(evaluateContexts(["workspace"], base)).toEqual({
      enabled: true,
      reason: "",
    });
    expect(
      evaluateContexts(["workspace"], { ...base, scene: "settings" }),
    ).toEqual({ enabled: false, reason: "需在工作中" });
  });

  it("document：有活动文档页签时可用，无页签或浏览器页签时禁用", () => {
    expect(evaluateContexts(["document"], base)).toEqual({
      enabled: true,
      reason: "",
    });
    expect(
      evaluateContexts(["document"], { ...base, activeTabKind: null }),
    ).toEqual({ enabled: false, reason: "需打开文档" });
    expect(
      evaluateContexts(["document"], { ...base, activeTabKind: "browser" }),
    ).toEqual({ enabled: false, reason: "需打开文档" });
  });

  it("未知 context 字符串视为不满足", () => {
    expect(
      evaluateContexts(["nonsense" as never], base).enabled,
    ).toBe(false);
    expect(evaluateContexts(["nonsense" as never], base).reason).not.toBe("");
  });

  it("多 contexts 全部满足才可用；任一不满足取先声明者的原因", () => {
    expect(
      evaluateContexts(["always", "selection"], base).enabled,
    ).toBe(false);
    expect(
      evaluateContexts(["selection", "always"], base).reason,
    ).toBe("先选中文本");
    expect(
      evaluateContexts(["editor", "selection"], {
        ...base,
        hasSelection: true,
      }),
    ).toEqual({ enabled: true, reason: "" });
  });
});
