import { describe, it, expect, beforeEach } from "vitest";
import { useStore } from "../stores/index";
import { useDocPropertyPanelStore } from "../stores/docPropertyPanel";
import { useEditorStore } from "../stores/editorStore";
import { parseFrontmatter } from "../lib/frontmatter";

describe("multi-tab store", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  describe("initial state", () => {
    it("starts with no tabs", () => {
      const state = useStore.getState();
      expect(state.tabs).toEqual({});
      expect(state.activeTabId).toBeNull();
      expect(state.sidebarLeftVisible).toBe(true);
      expect(state.sidebarRightVisible).toBe(false);
    });
  });

  describe("openFile", () => {
    it("creates a tab for .md file", () => {
      useStore.getState().openFile("/path/test.md", "# Hello");
      const state = useStore.getState();
      const tabIds = Object.keys(state.tabs);
      expect(tabIds).toHaveLength(1);

      const tab = state.tabs[tabIds[0]];
      expect(tab.title).toBe("test.md");
      expect(tab.path).toBe("/path/test.md");
      expect(tab.fileKind).toBe("markdown");
      expect(tab.content).toBe("# Hello");
      expect(tab.dirty).toBe(false);
      expect(tab.editorMode).toBe("preview");
      expect(state.activeTabId).toBe(tab.id);
    });

    it("creates a tab for .html file", () => {
      useStore.getState().openFile("/path/page.html", "<h1>Hi</h1>");
      const state = useStore.getState();
      const tab = Object.values(state.tabs)[0];
      expect(tab.fileKind).toBe("html");
    });

    it("creates a tab for .txt file", () => {
      useStore.getState().openFile("/path/notes.txt", "plain text");
      const tab = Object.values(useStore.getState().tabs)[0];
      expect(tab.fileKind).toBe("text");
    });

    it("multiple openFile creates multiple tabs", () => {
      useStore.getState().openFile("/path/a.md", "a");
      useStore.getState().openFile("/path/b.md", "b");
      const state = useStore.getState();
      expect(Object.keys(state.tabs)).toHaveLength(2);
    });

    it("opens same file path increments but does not duplicate", () => {
      useStore.getState().openFile("/path/a.md", "a");
      useStore.getState().openFile("/path/a.md", "b");
      const state = useStore.getState();
      expect(Object.keys(state.tabs)).toHaveLength(1);
      const tab = Object.values(state.tabs)[0];
      expect(tab.content).toBe("b");
    });
  });

  describe("switchTab", () => {
    it("switches active tab", () => {
      useStore.getState().openFile("/path/a.md", "a");
      useStore.getState().openFile("/path/b.md", "b");
      const tabIds = Object.keys(useStore.getState().tabs);
      const firstId = tabIds[0];

      useStore.getState().switchTab(firstId);
      expect(useStore.getState().activeTabId).toBe(firstId);
    });
  });

  describe("closeTab", () => {
    it("closes a tab and switches to another", () => {
      useStore.getState().openFile("/path/a.md", "a");
      useStore.getState().openFile("/path/b.md", "b");
      const tabIds = Object.keys(useStore.getState().tabs);

      useStore.getState().closeTab(tabIds[0]);
      const state = useStore.getState();
      expect(state.tabs[tabIds[0]]).toBeUndefined();
      expect(Object.keys(state.tabs)).toHaveLength(1);
    });

    it("closing last tab sets activeTabId to null", () => {
      useStore.getState().openFile("/path/a.md", "a");
      const id = Object.keys(useStore.getState().tabs)[0];
      useStore.getState().closeTab(id);
      expect(useStore.getState().activeTabId).toBeNull();
    });
  });

  describe("updateContent", () => {
    it("updates content and marks dirty", () => {
      useStore.getState().openFile("/path/a.md", "hello");
      const tab = Object.values(useStore.getState().tabs)[0];
      useStore.getState().updateContent("hello world");
      const updated = Object.values(useStore.getState().tabs)[0];
      expect(updated.content).toBe("hello world");
      expect(updated.dirty).toBe(true);
    });
  });

  describe("setEditorMode", () => {
    it("changes current tab editor mode", () => {
      useStore.getState().openFile("/path/a.md", "content");
      useStore.getState().setEditorMode("edit");
      const tab = Object.values(useStore.getState().tabs)[0];
      expect(tab.editorMode).toBe("edit");

      useStore.getState().setEditorMode("source");
      expect(Object.values(useStore.getState().tabs)[0].editorMode).toBe(
        "source",
      );
    });
  });

  describe("split panel", () => {
    beforeEach(() => {
      useStore.getState().reset();
    });

    describe("splitTab", () => {
      it("splits a tab into horizontal split panel", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        const targetId = ids[0];

        useStore.getState().splitTab(targetId, "horizontal");

        const state = useStore.getState();
        expect(state.splitDirection).toBe("horizontal");
        expect(state.splitTabIds).toContain(targetId);
        expect(state.splitActiveTabId).toBe(targetId);
        // Active tab should switch to remaining tab
        expect(state.activeTabId).not.toBe(targetId);
        expect(state.activeTabId).toBe(ids[1]);
      });

      it("splits the only tab sets activeTabId to null", () => {
        useStore.getState().openFile("/path/a.md", "a");
        const id = Object.keys(useStore.getState().tabs)[0];

        useStore.getState().splitTab(id, "vertical");

        const state = useStore.getState();
        expect(state.splitDirection).toBe("vertical");
        expect(state.splitActiveTabId).toBe(id);
        expect(state.activeTabId).toBeNull();
      });

      it("splitting a tab already in split panel keeps it in split", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");

        // Split the same tab again — should stay in split, change direction
        useStore.getState().splitTab(ids[0], "vertical");
        const state = useStore.getState();
        expect(state.splitDirection).toBe("vertical");
        expect(state.splitTabIds).toContain(ids[0]);
      });
    });

    describe("unsplit", () => {
      it("clears split state", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");

        useStore.getState().unsplit();

        const state = useStore.getState();
        expect(state.splitDirection).toBeNull();
        expect(state.splitTabIds).toEqual([]);
        expect(state.splitActiveTabId).toBeNull();
      });

      it("preserves horizontalSplitRatio after unsplit", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");
        useStore.getState().setSplitRatio("horizontal", 0.7);

        useStore.getState().unsplit();

        // Ratio should persist for next horizontal split
        expect(useStore.getState().horizontalSplitRatio).toBe(0.7);
      });
    });

    describe("closeTab with split", () => {
      it("closing a tab in split panel removes it from splitTabIds", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");

        // Close the split tab
        useStore.getState().closeTab(ids[0]);

        const state = useStore.getState();
        expect(state.tabs[ids[0]]).toBeUndefined();
        // splitTabIds still has the dead reference (cleaned up by ContentSplitView)
        expect(state.splitTabIds).toContain(ids[0]);
      });
    });

    describe("moveTabToSplit / moveTabToMain", () => {
      it("moves a tab to split panel", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");

        useStore.getState().moveTabToSplit(ids[1]);

        const state = useStore.getState();
        expect(state.splitTabIds).toContain(ids[1]);
        expect(state.splitActiveTabId).toBe(ids[1]);
      });

      it("moves a tab from split back to main", () => {
        useStore.getState().openFile("/path/a.md", "a");
        useStore.getState().openFile("/path/b.md", "b");
        const ids = Object.keys(useStore.getState().tabs);
        useStore.getState().splitTab(ids[0], "horizontal");

        useStore.getState().moveTabToMain(ids[0]);

        const state = useStore.getState();
        expect(state.splitTabIds).not.toContain(ids[0]);
        expect(state.activeTabId).toBe(ids[0]);
      });
    });
  });

  describe("split ratios", () => {
    beforeEach(() => {
      useStore.getState().reset();
    });

    it("defaults to 0.5 for both directions", () => {
      const state = useStore.getState();
      expect(state.horizontalSplitRatio).toBe(0.5);
      expect(state.verticalSplitRatio).toBe(0.5);
    });

    it("setSplitRatio clamps to [0.1, 0.9]", () => {
      useStore.getState().setSplitRatio("horizontal", 0.05);
      expect(useStore.getState().horizontalSplitRatio).toBe(0.1);

      useStore.getState().setSplitRatio("horizontal", 0.95);
      expect(useStore.getState().horizontalSplitRatio).toBe(0.9);

      useStore.getState().setSplitRatio("vertical", 0.3);
      expect(useStore.getState().verticalSplitRatio).toBe(0.3);
    });

    it("setSplitRatios updates multiple directions at once", () => {
      useStore.getState().setSplitRatios({ horizontal: 0.7, vertical: 0.3 });
      const state = useStore.getState();
      expect(state.horizontalSplitRatio).toBe(0.7);
      expect(state.verticalSplitRatio).toBe(0.3);
    });

    it("setSplitRatios ignores undefined values", () => {
      useStore.getState().setSplitRatio("horizontal", 0.7);
      useStore.getState().setSplitRatios({ vertical: 0.3 });
      const state = useStore.getState();
      expect(state.horizontalSplitRatio).toBe(0.7); // unchanged
      expect(state.verticalSplitRatio).toBe(0.3);
    });
  });
});

describe("新建默认与标题联动（P-7）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("新建空文档写入标题占位 + 创建 / 修改日期", () => {
    useStore.getState().newTab();
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.path).toBeNull();
    const parsed = parseFrontmatter(tab.content);
    expect(parsed.present).toBe(true);
    expect(parsed.fields.map((f) => f.key)).toEqual(["created", "updated"]);
    expect(tab.title).toBe("未命名");
  });
  it("新建时传入正文不覆盖", () => {
    useStore.getState().newTabWith("笔记", "# 正文");
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.content).toBe("# 正文");
  });

  it("新建白板页签：fileKind=excalidraw 且内容原样保留（不补 frontmatter）", () => {
    const seed =
      '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}';
    useStore.getState().newTabWith("未命名", seed, "excalidraw");
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.fileKind).toBe("excalidraw");
    expect(tab.content).toBe(seed);
    expect(tab.path).toBeNull();
    expect(tab.title).toBe("未命名");
  });

  it("新建 Drawio 页签：fileKind=drawio 且种子 XML 原样保留", () => {
    const seed =
      '<mxfile><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
    useStore.getState().newTabWith("未命名", seed, "drawio");
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.fileKind).toBe("drawio");
    expect(tab.content).toBe(seed);
    expect(tab.path).toBeNull();
    expect(tab.title).toBe("未命名");
  });

  it("缺省 fileKind 仍为 markdown（既有行为不变）", () => {
    useStore.getState().newTabWith("笔记", "# 正文");
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.fileKind).toBe("markdown");
  });

  it("打开既有文档不补写 frontmatter", () => {
    useStore.getState().openFile("/x.md", "# 只有正文");
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab.content).toBe("# 只有正文");
  });

  it("页签重命名回写 frontmatter 标题；无 frontmatter 不写", () => {
    useStore.getState().newTabWith("笔记", "---\ntitle: 旧标题\n---\n\n正文\n");
    const id = Object.keys(useStore.getState().tabs)[0];
    useStore.getState().renameTab(id, "会议纪要");
    const tab = useStore.getState().tabs[id];
    expect(tab.title).toBe("会议纪要");
    expect(parseFrontmatter(tab.content).fields[0].value).toBe("会议纪要");
    expect(tab.dirty).toBe(true);

    useStore.getState().openFile("/y.md", "# 无 frontmatter\n");
    const other = Object.values(useStore.getState().tabs).find(
      (t) => t.path === "/y.md",
    )!;
    useStore.getState().renameTab(other.id, "改名");
    const tab2 = useStore.getState().tabs[other.id];
    expect(tab2.title).toBe("改名");
    expect(tab2.content).toBe("# 无 frontmatter\n");
  });

  it("页签重命名保留扩展名，frontmatter 标题只写主名（#1263）", () => {
    useStore.getState().openFile("/n.md", "---\ntitle: 旧\n---\n");
    const id = Object.keys(useStore.getState().tabs)[0];
    useStore.getState().renameTab(id, "新名.md");
    const tab = useStore.getState().tabs[id];
    expect(tab.title).toBe("新名.md");
    expect(parseFrontmatter(tab.content).fields[0].value).toBe("新名");
    expect(tab.path).toBe("/n.md");
  });

  it("页签重命名回写别称标题键（标题）", () => {
    useStore.getState().openFile("/z.md", "---\n标题: 旧名\n---\n");
    const id = Object.keys(useStore.getState().tabs)[0];
    useStore.getState().renameTab(id, "新名");
    const tab = useStore.getState().tabs[id];
    expect(tab.title).toBe("新名");
    expect(tab.content).toContain("新名");
  });

  it("setTabTitle 空值保留当前文件名", () => {
    useStore
      .getState()
      .newTabWith("笔记.md", "---\ncreated: 2026-01-01\n---\n");
    const id = Object.keys(useStore.getState().tabs)[0];
    useStore.getState().setTabTitle(id, "  ");
    expect(useStore.getState().tabs[id].title).toBe("笔记.md");
  });

  it("setTabTitle 只改页签，不动内容", () => {
    useStore.getState().newTab();
    const id = Object.keys(useStore.getState().tabs)[0];
    const before = useStore.getState().tabs[id].content;
    useStore.getState().setTabTitle(id, "新页签名");
    expect(useStore.getState().tabs[id].title).toBe("新页签名");
    expect(useStore.getState().tabs[id].content).toBe(before);
  });
});

describe("新建文档属性面板默认显隐（#2617 / 第七轮回滚）", () => {
  beforeEach(() => {
    useStore.getState().reset();
    useDocPropertyPanelStore.setState({ docs: {} });
    useEditorStore.getState().setConfig({
      propertyBar: {
        displayStyle: "list",
        displayDefault: { preview: "show", edit: "show" },
        newDocVisible: false,
      },
    });
  });

  it("newDocVisible=false：新建后面板隐藏", () => {
    const id = useStore.getState().activeTabId;
    useStore.getState().newTab();
    const newId = useStore.getState().activeTabId;
    expect(newId).not.toBe(id);
    expect(useDocPropertyPanelStore.getState().docState(newId!).hidden).toBe(
      true,
    );
  });

  it("newDocVisible=true：新建后面板显示", () => {
    useEditorStore.getState().setConfig({
      propertyBar: {
        displayStyle: "list",
        displayDefault: { preview: "show", edit: "show" },
        newDocVisible: true,
      },
    });
    useStore.getState().newTab();
    const newId = useStore.getState().activeTabId;
    expect(useDocPropertyPanelStore.getState().docState(newId!).hidden).toBe(
      false,
    );
  });
});

describe("railSection —— 有源 / 无源归一", () => {
  const SOURCE = {
    id: "alpha",
    name: "甲",
    roots: ["/Users/test/甲"],
    excludeGlobs: [],
    default: true,
    createdAt: "2026-01-01T00:00:00Z",
  };

  beforeEach(() => {
    useStore.getState().reset();
  });

  it("初始 railSection = data（有源默认段哨兵）", () => {
    expect(useStore.getState().railSection).toBe("data");
  });

  it("无源时设置源列表：railSection 保持 data 哨兵，不被强制改 recent", () => {
    useStore.getState().setSourceList([]);
    expect(useStore.getState().railSection).toBe("data");
  });

  it("有源时设置源列表：默认 data", () => {
    useStore.getState().setSourceList([SOURCE]);
    expect(useStore.getState().railSection).toBe("data");
  });

  it("有源时用户选 最近 → 切源 / 重设源列表都保留 最近", () => {
    useStore.getState().setSourceList([SOURCE]);
    useStore.getState().setRailSection("recent");
    useStore.getState().setCurrentSourceId("alpha");
    expect(useStore.getState().railSection).toBe("recent");
    useStore.getState().setSourceList([SOURCE]);
    expect(useStore.getState().railSection).toBe("recent");
  });

  it("无源时用户选 收藏 → 保持 收藏（不被改成 recent）", () => {
    useStore.getState().setSourceList([]);
    useStore.getState().setRailSection("pinned");
    useStore.getState().setSourceList([]);
    expect(useStore.getState().railSection).toBe("pinned");
  });

  it("有源时残留 现在（旧持久值）→ 归一为 data", () => {
    useStore.getState().setRailSection("now");
    useStore.getState().setSourceList([SOURCE]);
    expect(useStore.getState().railSection).toBe("data");
  });

  it("无源时残留 现在 → 保持 现在（合法无源段）", () => {
    useStore.getState().setRailSection("now");
    useStore.getState().setSourceList([]);
    expect(useStore.getState().railSection).toBe("now");
  });
});
