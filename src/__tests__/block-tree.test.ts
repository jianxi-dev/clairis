/** 块树核心纯函数单测（change editor-block-tree / 票 #2057）。
 *
 * 覆盖：parseColumns（基础 / 嵌套围栏 / 块级单元）、splitTopLevelBlocks
 * （围栏 / 表格 / 段落边界）、orderedNumber（连续段 + 显式 seq）、normalizeRatios、
 * normalizeColumns（落空栏收缩 / ≤1 栏溶解 / 比例按比例改写）、buildBlockTree
 * （块种类 / 列表深度来自树 / 任务态 / 引用与高亮块内层）。
 */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  buildBlockTree,
  normalizeColumns,
  normalizeRatios,
  orderedNumber,
  parseColumns,
  splitTopLevelBlocks,
} from "../editors/block-tree";

/** 用应用同款 CM6 markdown 解析器构造 state（与 setup.ts 的配置口径一致）。 */
function stateOf(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage })],
  });
}

/** 顶层块种类序列，便于断言。 */
function kinds(nodes: { kind: string }[]): string[] {
  return nodes.map((n) => n.kind);
}

describe("parseColumns", () => {
  it("基础两栏：范围 / 首行 / 单元偏移都是绝对偏移", () => {
    const doc = [
      "before",
      "",
      "::: {.col-2}",
      "左",
      "",
      "右",
      ":::",
      "",
      "after",
    ].join("\n");
    const grids = parseColumns(doc);
    expect(grids).toHaveLength(1);
    const grid = grids[0]!;
    expect(grid.count).toBe(2);
    expect(grid.ratios).toBeNull();
    expect(grid.openText).toBe("::: {.col-2}");
    expect(grid.from).toBe(doc.indexOf("::: {.col-2}"));
    expect(grid.openFrom).toBe(grid.from);
    expect(grid.openTo).toBe(grid.from + "::: {.col-2}".length);
    expect(grid.to).toBe(doc.lastIndexOf(":::") + 3);
    expect(grid.columns).toHaveLength(2);
    const left = grid.columns[0]!.blocks;
    const right = grid.columns[1]!.blocks;
    expect(left).toHaveLength(1);
    expect(right).toHaveLength(1);
    expect(left[0]!.text).toBe("左");
    expect(right[0]!.text).toBe("右");
    expect(left[0]!.from).toBe(doc.indexOf("左"));
    expect(left[0]!.to).toBe(doc.indexOf("左") + 1);
    expect(right[0]!.from).toBe(doc.indexOf("右"));
    expect(doc.slice(left[0]!.from, left[0]!.to)).toBe("左");
  });

  it("cols 属性归一为比例；多出的块并入末栏；缺块补空栏", () => {
    const extra = [
      "::: {.col-2 cols:30,70}",
      "甲",
      "",
      "乙",
      "",
      "丙",
      ":::",
    ].join("\n");
    const grid = parseColumns(extra)[0]!;
    expect(grid.count).toBe(2);
    expect(grid.ratios).toEqual([0.3, 0.7]);
    expect(grid.columns[0]!.blocks.map((b) => b.text)).toEqual(["甲"]);
    expect(grid.columns[1]!.blocks.map((b) => b.text)).toEqual(["乙", "丙"]);

    const short = ["::: {.col-3}", "甲", "", "乙", ":::"].join("\n");
    const g2 = parseColumns(short)[0]!;
    expect(g2.columns).toHaveLength(3);
    expect(g2.columns[2]!.blocks).toEqual([]);
  });

  it("嵌套 ::: 计深度：内层围栏不另成顶层网格，外层到自己的闭合行", () => {
    const doc = [
      "::: {.col-2}",
      "外",
      "",
      "::: {.note}",
      "内",
      ":::",
      "",
      "::: {.col-3}",
      "深",
      ":::",
      "",
      "外二",
      ":::",
    ].join("\n");
    const grids = parseColumns(doc);
    expect(grids).toHaveLength(1);
    const grid = grids[0]!;
    expect(grid.from).toBe(0);
    expect(grid.to).toBe(doc.length);
    expect(grid.count).toBe(2);
    // 内层两个围栏与外二各自成块：块 0 → 栏 0，其余并栏 1。
    expect(grid.columns[0]!.blocks.map((b) => b.text)).toEqual(["外"]);
    expect(grid.columns[1]!.blocks).toHaveLength(3);
    expect(grid.columns[1]!.blocks[0]!.text).toBe("::: {.note}\n内\n:::");
    expect(grid.columns[1]!.blocks[1]!.text).toBe("::: {.col-3}\n深\n:::");
    expect(grid.columns[1]!.blocks[2]!.text).toBe("外二");
  });

  it("非分栏围栏内部的 col 网格不是顶层网格；之后的网格正常返回", () => {
    const nested = [
      "::: {.note}",
      "::: {.col-2}",
      "甲",
      "",
      "乙",
      ":::",
      ":::",
    ].join("\n");
    expect(parseColumns(nested)).toHaveLength(0);

    const after = [
      "::: {.note}",
      "内",
      ":::",
      "",
      "::: {.col-2}",
      "甲",
      "",
      "乙",
      ":::",
    ].join("\n");
    const grids = parseColumns(after);
    expect(grids).toHaveLength(1);
    expect(grids[0]!.openText).toBe("::: {.col-2}");
  });

  it("未闭合围栏不构成网格", () => {
    const doc = ["::: {.col-2}", "甲", ""].join("\n");
    expect(parseColumns(doc)).toHaveLength(0);
  });

  it("块级单元：代码块内部空行不切断；表格空白行不切断", () => {
    const doc = [
      "::: {.col-2}",
      "```js",
      "const a = 1;",
      "",
      "const b = 2;",
      "```",
      "",
      "| A | B |",
      "|---|---|",
      "|   |   |",
      "| 1 | 2 |",
      ":::",
    ].join("\n");
    const grid = parseColumns(doc)[0]!;
    expect(grid.columns).toHaveLength(2);
    const codeCell = grid.columns[0]!.blocks;
    expect(codeCell).toHaveLength(1);
    expect(codeCell[0]!.text).toBe("```js\nconst a = 1;\n\nconst b = 2;\n```");
    const tableCell = grid.columns[1]!.blocks;
    expect(tableCell).toHaveLength(1);
    expect(tableCell[0]!.text).toContain("|   |   |");
    expect(tableCell[0]!.text).toBe(
      "| A | B |\n|---|---|\n|   |   |\n| 1 | 2 |",
    );
  });
});

describe("splitTopLevelBlocks", () => {
  it("空行是段落边界，偏移加 baseOffset", () => {
    const blocks = splitTopLevelBlocks("甲\n乙\n\n丙", 10);
    expect(blocks.map((b) => b.text)).toEqual(["甲\n乙", "丙"]);
    expect(blocks[0]!.from).toBe(10);
    expect(blocks[0]!.to).toBe(13);
    expect(blocks[1]!.from).toBe(15);
    expect(blocks[1]!.to).toBe(16);
  });

  it("围栏代码内部空行不切断；闭合后新起一段", () => {
    const blocks = splitTopLevelBlocks("```js\nA\n\nB\n```\n尾", 0);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.text).toBe("```js\nA\n\nB\n```");
    expect(blocks[1]!.text).toBe("尾");
  });

  it("“``` 与 ~~~ 同字符才闭合”：~~~ 围栏不被 ``` 关闭", () => {
    const blocks = splitTopLevelBlocks("~~~\n```\n\nx", 0);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe("~~~\n```\n\nx");
  });

  it("未闭合围栏直到输入末尾都是一个块", () => {
    const blocks = splitTopLevelBlocks("```\nA\n\nB", 0);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe("```\nA\n\nB");
  });

  it("连续 | 行（含空白观感行与分隔行）是一个表格块，真空行才断开", () => {
    const one = splitTopLevelBlocks(
      "| A |\n|---|\n|   |\n| B |\n --- | --- ",
      0,
    );
    expect(one).toHaveLength(1);
    const two = splitTopLevelBlocks("| A |\n|---|\n\n| B |", 0);
    expect(two).toHaveLength(2);
    expect(two.map((b) => b.text)).toEqual(["| A |\n|---|", "| B |"]);
  });

  it("标题 / 列表 / 引用行开启新块", () => {
    expect(splitTopLevelBlocks("段落\n# 标题", 0).map((b) => b.text)).toEqual([
      "段落",
      "# 标题",
    ]);
    expect(splitTopLevelBlocks("段落\n> 引用", 0).map((b) => b.text)).toEqual([
      "段落",
      "> 引用",
    ]);
    expect(
      splitTopLevelBlocks("文本\n| a | b |", 0).map((b) => b.text),
    ).toEqual(["文本", "| a | b |"]);
  });

  it("紧凑列表（含嵌套与懒续行）是一个块，空行分隔的散项拆开", () => {
    expect(splitTopLevelBlocks("- 甲\n  - 乙子\n- 丙\n文本", 0)).toHaveLength(
      1,
    );
    expect(splitTopLevelBlocks("- 甲\n\n- 乙", 0).map((b) => b.text)).toEqual([
      "- 甲",
      "- 乙",
    ]);
  });

  it("空输入与全空行返回空数组", () => {
    expect(splitTopLevelBlocks("", 0)).toEqual([]);
    expect(splitTopLevelBlocks("\n\n", 5)).toEqual([]);
  });
});

describe("orderedNumber", () => {
  it("自动项在连续段内从 1 递增", () => {
    const sibs = [{ ordered: true }, { ordered: true }, { ordered: true }];
    expect(sibs.map((_, i) => orderedNumber(sibs, i))).toEqual([1, 2, 3]);
  });

  it("显式 seq 重定 run 起点（E-45）", () => {
    const sibs = [{ ordered: true, seq: 5 }, { ordered: true }];
    expect(orderedNumber(sibs, 0)).toBe(5);
    expect(orderedNumber(sibs, 1)).toBe(6);

    const restart = [
      { ordered: true },
      { ordered: true },
      { ordered: true, seq: 1 },
      { ordered: true },
    ];
    expect(restart.map((_, i) => orderedNumber(restart, i))).toEqual([
      1, 2, 1, 2,
    ]);
  });

  it("非有序兄弟打断 run，编号回到 1", () => {
    const sibs = [{ ordered: true }, { ordered: false }, { ordered: true }];
    expect(orderedNumber(sibs, 0)).toBe(1);
    expect(orderedNumber(sibs, 2)).toBe(1);
  });

  it("非有序项或越界下标返回 0（调用方自行兜底显示）", () => {
    expect(orderedNumber([{ ordered: false }], 0)).toBe(0);
    expect(orderedNumber([{ ordered: true }], -1)).toBe(0);
    expect(orderedNumber([{ ordered: true }], 99)).toBe(0);
    expect(orderedNumber([], 0)).toBe(0);
  });
});

describe("normalizeRatios", () => {
  it("百分比与任意正值都归一到累加 ≈ 1", () => {
    expect(normalizeRatios([50, 50])).toEqual([0.5, 0.5]);
    expect(normalizeRatios([20, 30, 50])).toEqual([0.2, 0.3, 0.5]);
    expect(normalizeRatios([100])).toEqual([1]);
    const third = normalizeRatios([1, 1, 1])!;
    expect(third.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });

  it("非有限正数列表返回 null", () => {
    expect(normalizeRatios([0, 0])).toBeNull();
    expect(normalizeRatios([])).toBeNull();
    expect(normalizeRatios([-1, 2])).toBeNull();
    expect(normalizeRatios([Number.NaN, 1])).toBeNull();
    expect(normalizeRatios([Number.POSITIVE_INFINITY, 2])).toBeNull();
    expect(normalizeRatios([50, 0])).toBeNull();
  });
});

describe("normalizeColumns", () => {
  it("落空栏收缩围栏并按比例改写 cols", () => {
    const doc = ["::: {.col-3 cols:20,30,50}", "甲", "", "乙", ":::"].join(
      "\n",
    );
    const grid = parseColumns(doc)[0]!;
    expect(normalizeColumns(doc, grid)).toBe(
      ["::: {.col-2 cols:40,60}", "", "甲", "", "乙", "", ":::"].join("\n"),
    );
  });

  it("比例改写用最大余数法取整且和恰为 100", () => {
    const doc = ["::: {.col-3 cols:10,20,30}", "甲", "", "乙", ":::"].join(
      "\n",
    );
    const grid = parseColumns(doc)[0]!;
    expect(normalizeColumns(doc, grid)).toBe(
      ["::: {.col-2 cols:33,67}", "", "甲", "", "乙", "", ":::"].join("\n"),
    );
  });

  it("无 cols 属性的收缩网格保持等分（不新增属性）", () => {
    const doc = ["::: {.col-3}", "甲", "", "乙", ":::"].join("\n");
    const grid = parseColumns(doc)[0]!;
    expect(normalizeColumns(doc, grid)).toBe(
      ["::: {.col-2}", "", "甲", "", "乙", "", ":::"].join("\n"),
    );
  });

  it("残余 ≤1 栏溶解围栏：栏内块按原顺序平铺", () => {
    const doc = ["::: {.col-2}", "甲", ":::"].join("\n");
    expect(normalizeColumns(doc, parseColumns(doc)[0]!)).toBe("甲");

    // 多空栏 + 一个内容栏同样溶解
    const five = ["::: {.col-5}", "甲", ":::"].join("\n");
    expect(normalizeColumns(five, parseColumns(five)[0]!)).toBe("甲");
  });

  it("col-1 网格直接溶解", () => {
    const doc = ["::: {.col-1}", "甲", ":::"].join("\n");
    expect(normalizeColumns(doc, parseColumns(doc)[0]!)).toBe("甲");
  });

  it("全空网格溶解为空串", () => {
    const doc = ["::: {.col-3}", ":::"].join("\n");
    expect(normalizeColumns(doc, parseColumns(doc)[0]!)).toBe("");
  });

  it("无空栏可删时返回 null（含溢出块归并的场景）", () => {
    const plain = ["::: {.col-2}", "甲", "", "乙", ":::"].join("\n");
    expect(normalizeColumns(plain, parseColumns(plain)[0]!)).toBeNull();

    const extra = ["::: {.col-2}", "甲", "", "乙", "", "丙", ":::"].join("\n");
    expect(normalizeColumns(extra, parseColumns(extra)[0]!)).toBeNull();
  });

  it("溶解结果可直接替换原文网格区间", () => {
    const doc = ["前文", "", "::: {.col-2}", "甲", ":::", "", "后文"].join(
      "\n",
    );
    const grid = parseColumns(doc)[0]!;
    const replacement = normalizeColumns(doc, grid)!;
    expect(doc.slice(0, grid.from) + replacement + doc.slice(grid.to)).toBe(
      "前文\n\n甲\n\n后文",
    );
  });

  it("grid 与文本不匹配（越界）时返回 null", () => {
    const doc = ["::: {.col-2}", "甲", ":::"].join("\n");
    const grid = parseColumns(doc)[0]!;
    expect(normalizeColumns("短", grid)).toBeNull();
    const bad = { ...grid, to: 9999 };
    expect(normalizeColumns(doc, bad)).toBeNull();
  });
});

describe("buildBlockTree", () => {
  it("顶层块种类与标题级别", () => {
    const doc = [
      "# 一级标题",
      "",
      "正文段落",
      "",
      "| A | B |",
      "|---|---|",
      "",
      "1. 有序项",
      "",
      "> 引用",
      "",
      "---",
      "",
      "```js",
      "x",
      "```",
    ].join("\n");
    const tree = buildBlockTree(stateOf(doc));
    expect(kinds(tree)).toEqual([
      "heading",
      "paragraph",
      "table",
      "list",
      "blockquote",
      "thematicBreak",
      "fencedCode",
    ]);
    expect(tree[0]!.level).toBe(1);
    const list = tree[3]!;
    expect(list.ordered).toBe(true);
    expect(list.items).toHaveLength(1);
    expect(list.items![0]!.depth).toBe(0);
  });

  it("嵌套深度来自树（顶层 0，逐层 +1）", () => {
    const doc = ["- 甲", "  - 乙子", "    - 丙孙", ""].join("\n");
    const tree = buildBlockTree(stateOf(doc));
    expect(tree).toHaveLength(1);
    const top = tree[0]!;
    expect(top.kind).toBe("list");
    expect(top.items![0]!.depth).toBe(0);
    const sub = top.items![0]!.children[0]!;
    expect(sub.kind).toBe("list");
    expect(sub.items![0]!.depth).toBe(1);
    const subsub = sub.items![0]!.children[0]!;
    expect(subsub.kind).toBe("list");
    expect(subsub.items![0]!.depth).toBe(2);
  });

  it("任务列表：全任务项归 task，checked 看是否全勾", () => {
    const mixed = ["- [ ] 甲", "- [x] 乙", ""].join("\n");
    const t1 = buildBlockTree(stateOf(mixed))[0]!;
    expect(t1.kind).toBe("task");
    expect(t1.checked).toBe(false);

    const all = ["- [x] 甲", "- [x] 乙", ""].join("\n");
    const t2 = buildBlockTree(stateOf(all))[0]!;
    expect(t2.kind).toBe("task");
    expect(t2.checked).toBe(true);

    const notAll = ["- [x] 甲", "- 乙", ""].join("\n");
    expect(buildBlockTree(stateOf(notAll))[0]!.kind).toBe("list");
  });

  it("引用拆内层块，高亮块归 callout", () => {
    const quote = ["> 甲", ">", "> 乙", ""].join("\n");
    const q = buildBlockTree(stateOf(quote))[0]!;
    expect(q.kind).toBe("blockquote");
    expect(kinds(q.children!)).toEqual(["paragraph", "paragraph"]);

    const callout = ["> [!note] 注释", "> 正文", ""].join("\n");
    const c = buildBlockTree(stateOf(callout))[0]!;
    expect(c.kind).toBe("callout");
    expect(c.children!.length).toBeGreaterThan(0);
  });

  it("独占一行图片归 image；条目内层块进 children", () => {
    const doc = ["![图](a.png)", ""].join("\n");
    expect(buildBlockTree(stateOf(doc))[0]!.kind).toBe("image");

    const item = ["- 甲", "  - 乙子", ""].join("\n");
    const tree = buildBlockTree(stateOf(item))[0]!;
    expect(tree.items![0]!.children[0]!.kind).toBe("list");
  });
});
