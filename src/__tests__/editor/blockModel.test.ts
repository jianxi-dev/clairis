/**
 * Block model tests — verifies Lezer AST-based block traversal.
 *
 * getBlocks() walks the top-level children of the document tree.
 * getBlockAt() performs a binary search for position-based lookup.
 */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import {
  getBlocks,
  getBlockAt,
  getNestedBlocks,
} from "../../editors/block-model";

function makeState(doc: string): EditorState {
  return EditorState.create({ doc, extensions: [markdown()] });
}

describe("getBlocks", () => {
  it("returns an empty array for an empty document", () => {
    const state = makeState("");
    expect(getBlocks(state)).toEqual([]);
  });

  it("returns a single paragraph for plain text", () => {
    const state = makeState("hello world");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("paragraph");
    expect(blocks[0].from).toBe(0);
    expect(blocks[0].to).toBe(11);
  });

  it("classifies a standalone image line as an image block", () => {
    const state = makeState("![图片](photo.png)");
    expect(getBlocks(state).map((b) => b.type)).toEqual(["image"]);
  });

  it("路径含空格的图片行文本兜底判定（#2831：中汽导出视频嵌入）", () => {
    const state = makeState(
      "![视频文件](assets/【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001.mp4){width=588}",
    );
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("image");
  });

  it("keeps an image with a width attribute / comment an image block", () => {
    for (const doc of [
      "![图片](photo.png){width=420}",
      "![图片](photo.png)<!--w=420-->",
      "![clip](clip.mp4){width=420}\n",
    ]) {
      expect(getBlocks(makeState(doc)).map((b) => b.type)).toEqual(["image"]);
    }
  });

  it("keeps an inline image inside text as a paragraph", () => {
    const state = makeState("看图 ![图片](photo.png) 结束");
    expect(getBlocks(state).map((b) => b.type)).toEqual(["paragraph"]);
  });

  it("classifies a valid callout blockquote as callout", () => {
    const state = makeState("> [!NOTE] 标题\n> 正文");
    expect(getBlocks(state).map((b) => b.type)).toEqual(["callout"]);
  });

  it("keeps an unknown callout type and a plain blockquote as blockquote", () => {
    const unknown = makeState("> [!FOO] 未知\n> 正文");
    expect(getBlocks(unknown).map((b) => b.type)).toEqual(["blockquote"]);
    const quote = makeState("> 普通引用");
    expect(getBlocks(quote).map((b) => b.type)).toEqual(["blockquote"]);
  });

  it("identifies headings", () => {
    const state = makeState("# Title\n## Subtitle");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe("heading");
    expect(blocks[0].from).toBe(0);
    // Lezer heading node covers "# Title" (7 chars, no trailing newline)
    expect(blocks[0].to).toBe(7);
    expect(blocks[1].type).toBe("heading");
    // Second heading starts after the newline at position 7
    expect(blocks[1].from).toBe(8);
    // "## Subtitle" is 10 chars (positions 8-17), node covers 8-19
    expect(blocks[1].to).toBe(19);
  });

  it("identifies blockquotes", () => {
    const state = makeState("> quoted text");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("blockquote");
    expect(blocks[0].from).toBe(0);
    expect(blocks[0].to).toBe(13);
  });

  it("identifies lists", () => {
    const state = makeState("- item 1\n- item 2");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("list");
  });

  it("identifies heading levels for ATX headings H1-H6", () => {
    const state = makeState(
      "# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6",
    );
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(6);
    for (let i = 0; i < 6; i++) {
      expect(blocks[i].type).toBe("heading");
      expect(blocks[i].level).toBe(i + 1);
    }
  });

  it("identifies heading levels for Setext headings H1-H2", () => {
    const state = makeState("H1\n===\n\nH2\n---");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe("heading");
    expect(blocks[0].level).toBe(1);
    expect(blocks[1].type).toBe("heading");
    expect(blocks[1].level).toBe(2);
  });

  it("reads every block of a document longer than one parse budget", () => {
    const sections = Array.from({ length: 200 }, (_, i) => `Heading ${i}\n===`);
    const state = makeState(sections.join("\n\n"));
    expect(getBlocks(state)).toHaveLength(200);
  });

  it("identifies task list items (bullet)", () => {
    const state = makeState("- [ ] todo\n- [x] done\n- [X] also done");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("task");
    expect(blocks[0].checked).toBe(false); // all items must be checked for true
  });

  it("identifies task list items (ordered)", () => {
    const state = makeState("1. [ ] todo\n2. [x] done");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("task");
    expect(blocks[0].checked).toBe(false);
  });

  it("plain list items remain type list (not task)", () => {
    const state = makeState("- item 1\n- item 2");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("list");
    expect(blocks[0].checked).toBeUndefined();
  });

  it("mixed task and non-task items remain type list", () => {
    const state = makeState("- [ ] todo\n- plain item");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("list");
    expect(blocks[0].checked).toBeUndefined();
  });

  it("single task item classifies as task", () => {
    const state = makeState("- [ ] solo task");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("task");
    expect(blocks[0].checked).toBe(false);
  });

  it("all checked task items yields checked=true", () => {
    const state = makeState("- [x] done\n- [X] also done");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("task");
    expect(blocks[0].checked).toBe(true);
  });

  it("identifies fenced code blocks", () => {
    const state = makeState("```\ncode here\n```");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("fencedCode");
  });

  it("identifies tables", () => {
    // GFM-style table with header separator
    const state = makeState("| A | B |\n| --- | --- |\n| 1 | 2 |");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    // Table is a GFM extension — without the Table extension enabled,
    // the parser treats it as a paragraph. This test documents that.
    expect(blocks[0].type).toBe("paragraph");
  });

  it("identifies thematic breaks", () => {
    const state = makeState("---");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("thematicBreak");
  });

  it("identifies a standalone image as an image block", () => {
    // Images are inline nodes in Lezer's markdown parser; a line that contains
    // only the image is promoted to an image block by getBlocks (#649).
    const state = makeState("![alt](path/to.png)");
    const blocks = getBlocks(state);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe("image");
  });

  it("returns blocks sorted by from-position ascending", () => {
    const state = makeState("# Head\n\nparagraph\n\n> quote");
    const blocks = getBlocks(state);
    expect(blocks.length).toBeGreaterThan(1);
    for (let i = 1; i < blocks.length; i++) {
      expect(blocks[i].from).toBeGreaterThanOrEqual(blocks[i - 1].from);
    }
  });

  it("handles a mixed document with multiple block types", () => {
    const state = makeState(
      "# Title\n\nSome text.\n\n- list item\n\n> quote\n\n```\ncode\n```",
    );
    const blocks = getBlocks(state);
    const types = blocks.map((b) => b.type);
    expect(types).toContain("heading");
    expect(types).toContain("paragraph");
    expect(types).toContain("list");
    expect(types).toContain("blockquote");
    expect(types).toContain("fencedCode");
  });
});

describe("getBlockAt", () => {
  it("returns null for an empty block array", () => {
    expect(getBlockAt(0, [])).toBeNull();
  });

  it("finds the block containing a position", () => {
    const state = makeState("# Title\n\nparagraph");
    const blocks = getBlocks(state);
    const block = getBlockAt(5, blocks);
    expect(block).not.toBeNull();
    expect(block!.type).toBe("heading");
  });

  it("returns null for a position before all blocks", () => {
    const state = makeState("hello");
    const blocks = getBlocks(state);
    // Position -1 is before all blocks
    expect(getBlockAt(-1, blocks)).toBeNull();
  });

  it("returns null for a position after all blocks", () => {
    const state = makeState("hello");
    const blocks = getBlocks(state);
    // Position 100 is past the end
    expect(getBlockAt(100, blocks)).toBeNull();
  });

  it("finds the correct block at a boundary position", () => {
    const state = makeState("# Head\n\npara");
    const blocks = getBlocks(state);
    // Position at the very start of the second block
    const block = getBlockAt(blocks[1].from, blocks);
    expect(block).not.toBeNull();
    expect(block!.type).toBe("paragraph");
  });

  it("returns the last block for a position inside the last block", () => {
    const state = makeState("hello");
    const blocks = getBlocks(state);
    // Position 4 is inside the paragraph [0, 5)
    const block = getBlockAt(4, blocks);
    expect(block).not.toBeNull();
    expect(block!.type).toBe("paragraph");
  });
});

describe("getNestedBlocks", () => {
  it("引用块的每个直接子块都成嵌套块", () => {
    const state = makeState("> 第一段\n>\n> ## 小标题\n");
    const [quote] = getBlocks(state);
    expect(quote.type).toBe("blockquote");
    const nested = getNestedBlocks(state, quote);
    expect(nested.map((b) => b.type)).toEqual(["paragraph", "heading"]);
    expect(nested[0].from).toBeGreaterThan(quote.from);
    expect(nested.every((b) => b.to <= quote.to)).toBe(true);
  });

  it("列表项跳过首段，只枚举其下的结构块", () => {
    const state = makeState(
      "- 条目文本\n\n  ```js\n  const a = 1;\n  ```\n\n  > 嵌套引用\n",
    );
    const [list] = getBlocks(state);
    expect(list.type).toBe("list");
    const nested = getNestedBlocks(state, list);
    expect(nested.map((b) => b.type)).toEqual(["fencedCode", "blockquote"]);
  });

  it("高亮块不拆嵌套块（卡片是一个整体）", () => {
    const state = makeState("> [!NOTE] 标题\n> 卡片正文\n");
    const [callout] = getBlocks(state);
    expect(callout.type).toBe("callout");
    expect(getNestedBlocks(state, callout)).toEqual([]);
  });

  it("嵌套纯任务列表任务化（#2831 对账 #6：中汽二级任务显示无序列表图标）", () => {
    const state = makeState(
      "- 外层条目\n\n  - [ ] 数量咖啡机\n  - [x] 上课两地分居\n",
    );
    const [list] = getBlocks(state);
    expect(list.type).toBe("list");
    const nested = getNestedBlocks(state, list);
    const taskBlocks = nested.filter((b) => b.type === "task");
    expect(taskBlocks).toHaveLength(1);
    expect(taskBlocks[0].checked).toBe(false);
  });

  it("路径含空格的视频行按图片分类（#2831 对账 #6：中汽视频显示文本图标）", () => {
    const state = makeState(
      "![视频文件](assets/【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001.mp4){width=588}",
    );
    const [block] = getBlocks(state);
    expect(block.type).toBe("image");
  });

  it("非容器块返回空数组", () => {
    const state = makeState("普通段落");
    const [para] = getBlocks(state);
    expect(getNestedBlocks(state, para)).toEqual([]);
  });

  it("嵌套纯任务列表任务化（#2831：二级任务手柄图标）", () => {
    const state = makeState(
      "- 条目文本\n\n  - [ ] 子任务一\n  - [x] 子任务二\n",
    );
    const [list] = getBlocks(state);
    expect(list.type).toBe("list");
    const nested = getNestedBlocks(state, list);
    const taskBlock = nested.find((b) => b.type === "task");
    expect(taskBlock).toBeDefined();
    expect(taskBlock!.checked).toBe(false);
  });

  it("嵌套混合列表保持 list（与顶层口径一致）", () => {
    const state = makeState("- 条目文本\n\n  - [ ] 子任务\n  - 普通项\n");
    const [list] = getBlocks(state);
    const nested = getNestedBlocks(state, list);
    expect(nested.map((b) => b.type)).toContain("list");
    expect(nested.map((b) => b.type)).not.toContain("task");
  });
});
