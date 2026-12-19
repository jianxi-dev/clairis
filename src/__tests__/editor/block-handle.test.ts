/**
 * 块手柄纯函数测试（md-orchestration 1.2）。
 *
 * `blockHandleIcon` 钉死块型 → 图标名映射；`moveBlock` 钉死前移 / 后移 / 首尾 /
 * 相邻 / 目标在块内 / 空文档的字节结果；`resolveHandleTarget` 钉死引用容器与
 * 内部块手柄的命中优先级（#2833）。无 DOM、无定时器。
 */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  blockHandleIcon,
  collectHandleSpecs,
  firstRebuildIndex,
  handleKey,
  handleKeysFor,
  isInSummonZone,
  moveBlock,
  resolveHandleTarget,
  shouldShowTrailingAdd,
  trailingAddChanges,
  SUMMON_ZONE_RATIO,
  type HandleTarget,
} from "../../editors/orchestration/block-handle";
import { hasIcon } from "../../editors/icons";

function specsOf(doc: string) {
  return collectHandleSpecs(
    EditorState.create({ doc, extensions: [markdown()] }),
  );
}

function targetsOf(doc: string): HandleTarget[] {
  return specsOf(doc).map((spec) => ({
    block: spec.block,
    kind: spec.kind,
    lineFrom: spec.lineFrom,
    lineTo: spec.lineTo,
  }));
}

function hitAt(doc: string, pos: number): [string, string, number?] | null {
  const hit = resolveHandleTarget(pos, targetsOf(doc));
  if (hit === null) return null;
  return [hit.block.type, hit.kind, hit.lineFrom ?? hit.block.from];
}

describe("blockHandleIcon", () => {
  it("映射表格 / 列表 / 高亮 / 代码 / 图片 / 引用 / 段落 / 分割线 / 任务", () => {
    expect(blockHandleIcon("table")).toBe("TableGridOutlined");
    expect(blockHandleIcon("list")).toBe("DisorderListOutlined");
    expect(blockHandleIcon("callout")).toBe("CalloutOutlined");
    expect(blockHandleIcon("fencedCode")).toBe("CodeblockOutlined");
    expect(blockHandleIcon("codeBlock")).toBe("CodeblockOutlined");
    expect(blockHandleIcon("image")).toBe("ImageOutlined");
    expect(blockHandleIcon("blockquote")).toBe("FormatQuoteOutlined");
    expect(blockHandleIcon("paragraph")).toBe("FormatParagraphOutlined");
    expect(blockHandleIcon("thematicBreak")).toBe("DividerOutlined");
    expect(blockHandleIcon("task")).toBe("TodoOutlined");
  });

  it("图片块按首行引用扩展名区分视频 / 音频 / 图片", () => {
    expect(blockHandleIcon("image", "![clip](assets/clip.mp4)")).toBe(
      "VideoOutlined",
    );
    expect(blockHandleIcon("image", "![clip](assets/clip.webm)")).toBe(
      "VideoOutlined",
    );
    expect(blockHandleIcon("image", "![sound](assets/sound.mp3)")).toBe(
      "AudioOutlined",
    );
    expect(blockHandleIcon("image", "![pic](assets/pic.png)")).toBe(
      "ImageOutlined",
    );
    // 没有图片引用时退回图片图标
    expect(blockHandleIcon("image", "纯文本")).toBe("ImageOutlined");
  });

  it("附件块按首行引用扩展名取附件类图标，不沿用图片图标", () => {
    expect(blockHandleIcon("image", "![doc](assets/spec.pdf)")).toBe(
      "FilePdfOutlined",
    );
    expect(blockHandleIcon("image", "![doc](assets/notes.md)")).toBe(
      "FileMarkdownOutlined",
    );
    expect(blockHandleIcon("image", "![doc](assets/report.docx)")).toBe(
      "FileWordOutlined",
    );
    expect(blockHandleIcon("image", "![doc](assets/bundle.zip)")).toBe(
      "FileZipOutlined",
    );
    // 认不出的扩展名回落通用附件图标，仍不等于图片图标
    expect(blockHandleIcon("image", "![doc](assets/blob.xyz)")).toBe(
      "FileOutlined",
    );
    expect(blockHandleIcon("image", "![doc](assets/blob.xyz)")).not.toBe(
      "ImageOutlined",
    );
    // file 类型走同一映射
    expect(blockHandleIcon("file", "![doc](assets/spec.pdf)")).toBe(
      "FilePdfOutlined",
    );
    expect(blockHandleIcon("file", "纯文本")).toBe("FileOutlined");
  });

  it("标题按首行级别取 H1–H6，不退化成一个把手", () => {
    for (let level = 1; level <= 6; level += 1) {
      const firstLine = `${"#".repeat(level)} 标题`;
      expect(blockHandleIcon("heading", firstLine)).toBe(`H${level}Outlined`);
    }
    // 拿不到首行时不猜
    expect(blockHandleIcon("heading")).toBe("DragHandleOutlined");
  });

  it("列表按首行区分有序 / 无序", () => {
    expect(blockHandleIcon("list", "1. 第一项")).toBe("OrderListOutlined");
    expect(blockHandleIcon("list", "  12. 缩进项")).toBe("OrderListOutlined");
    expect(blockHandleIcon("list", "- 无序项")).toBe("DisorderListOutlined");
  });

  it("有序列表的 ')' 分隔符同样判为有序，不退化成无序", () => {
    expect(blockHandleIcon("list", "1) 第一项")).toBe("OrderListOutlined");
    expect(blockHandleIcon("list", "  12) 缩进项")).toBe("OrderListOutlined");
    expect(blockHandleIcon("list", "1) 第一项")).not.toBe(
      blockHandleIcon("list", "- 无序项"),
    );
  });

  it("htmlBlock / yamlFrontMatter 有明确图标，不再回退拖拽把手", () => {
    expect(blockHandleIcon("htmlBlock")).toBe("CodeOutlined");
    expect(blockHandleIcon("yamlFrontMatter")).toBe("HeaderRowOutlined");
  });

  it("补齐的图标名都是已注册图标（hasIcon）", () => {
    for (const type of ["htmlBlock", "yamlFrontMatter"]) {
      expect(hasIcon(blockHandleIcon(type)), type).toBe(true);
    }
  });

  it("纯高亮块手柄用圆角框图标，标注块仍是 callout 图标", () => {
    expect(blockHandleIcon("callout", "> [!highlight]")).toBe(
      "HighlightBlockOutlined",
    );
    expect(blockHandleIcon("callout", "> [!HIGHLIGHT] 高亮")).toBe(
      "HighlightBlockOutlined",
    );
    expect(blockHandleIcon("callout", "> [!NOTE] 标题")).toBe(
      "CalloutOutlined",
    );
    expect(blockHandleIcon("callout", "> [!tip] 提示")).toBe("CalloutOutlined");
    expect(hasIcon(blockHandleIcon("callout", "> [!highlight]"))).toBe(true);
  });

  it("仍无对应图标的块型退化为拖拽把手", () => {
    for (const type of ["", "unknown"]) {
      expect(blockHandleIcon(type)).toBe("DragHandleOutlined");
    }
  });
});

describe("shouldShowTrailingAdd", () => {
  it("文档末尾非空时显示文末「+」入口", () => {
    expect(shouldShowTrailingAdd("第一段")).toBe(true);
    expect(shouldShowTrailingAdd("第一段\n\n第二段")).toBe(true);
  });

  it("空文档 / 末尾空行不重复出入口", () => {
    expect(shouldShowTrailingAdd("")).toBe(false);
    expect(shouldShowTrailingAdd("第一段\n")).toBe(false);
    expect(shouldShowTrailingAdd("第一段\n\n")).toBe(false);
  });
});

describe("trailingAddChanges", () => {
  it("在文末补一个空段并把光标放进新空段", () => {
    expect(trailingAddChanges("第一段")).toEqual({
      from: 3,
      to: 3,
      insert: "\n\n",
      cursor: 5,
    });
  });

  it("多段文档同样只补一个空段", () => {
    expect(trailingAddChanges("A\n\nB")).toEqual({
      from: 4,
      to: 4,
      insert: "\n\n",
      cursor: 6,
    });
  });
});

describe("isInSummonZone", () => {
  // `.cm-content` 宽 1000px，左缘在 200：召唤区 = [200, 450]。
  const rect = { left: 200, width: 1000 };

  it("左缘 25% 内返回 true", () => {
    expect(SUMMON_ZONE_RATIO).toBe(0.25);
    expect(isInSummonZone(200, rect)).toBe(true);
    expect(isInSummonZone(300, rect)).toBe(true);
    expect(isInSummonZone(450, rect)).toBe(true);
  });

  it("超过左缘 25% 返回 false", () => {
    expect(isInSummonZone(451, rect)).toBe(false);
    expect(isInSummonZone(900, rect)).toBe(false);
    expect(isInSummonZone(1199, rect)).toBe(false);
  });

  it("左缘之外（负坐标）也算召唤区内", () => {
    expect(isInSummonZone(100, rect)).toBe(true);
  });
});

describe("moveBlock", () => {
  // "A\n\nB\n\nC"：A=[0,1) B=[3,4) C=[6,7)
  const DOC = "A\n\nB\n\nC";

  it("前移：把最后一块移到最前", () => {
    expect(moveBlock(DOC, { from: 6, to: 7 }, { from: 0 })).toBe("C\n\nA\n\nB");
  });

  it("后移：把第一块移到最后", () => {
    expect(moveBlock(DOC, { from: 0, to: 1 }, { from: DOC.length })).toBe(
      "B\n\nC\n\nA",
    );
  });

  it("首尾：第一块与最后一块互换", () => {
    expect(moveBlock(DOC, { from: 0, to: 1 }, { from: DOC.length })).toBe(
      "B\n\nC\n\nA",
    );
    expect(moveBlock(DOC, { from: 6, to: 7 }, { from: 0 })).toBe("C\n\nA\n\nB");
  });

  it("相邻：移到紧邻块之前不改变顺序", () => {
    // A 移到 B 之前：A 本就在 B 之前。
    expect(moveBlock(DOC, { from: 0, to: 1 }, { from: 3 })).toBe(DOC);
    // C 移到 B 之前：C 本就在 B 之后。
    expect(moveBlock(DOC, { from: 6, to: 7 }, { from: 3 })).toBe("A\n\nC\n\nB");
  });

  it("目标在块内返回原文", () => {
    expect(moveBlock(DOC, { from: 3, to: 4 }, { from: 3 })).toBe(DOC);
    expect(moveBlock(DOC, { from: 0, to: 1 }, { from: 0 })).toBe(DOC);
  });

  it("空文档返回空串", () => {
    expect(moveBlock("", { from: 0, to: 0 }, { from: 0 })).toBe("");
  });

  it("空块返回原文", () => {
    expect(moveBlock(DOC, { from: 2, to: 2 }, { from: 0 })).toBe(DOC);
  });

  it("目标越界时夹到文档末尾", () => {
    expect(moveBlock(DOC, { from: 0, to: 1 }, { from: 999 })).toBe(
      "B\n\nC\n\nA",
    );
  });

  it("两段交换：第二段移到第一段之前", () => {
    const doc = "第一段\n\n第二段";
    expect(moveBlock(doc, { from: 5, to: 8 }, { from: 0 })).toBe(
      "第二段\n\n第一段",
    );
  });

  it("保留块内多行与其它块的内容", () => {
    const doc = "one\ntwo\n\nthree";
    // "one\ntwo" = [0,7)，"three" = [9,14)
    expect(moveBlock(doc, { from: 9, to: 14 }, { from: 0 })).toBe(
      "three\n\none\ntwo",
    );
  });

  it("局部重排：只动被移动块与接缝，未移动部分逐字节保留", () => {
    // A 与 B 之间多空行、C 块尾双空格、文档末尾换行；移动中间的 B 到最前。
    const doc = "A\n\n\n\nB\n\nC  \n";
    const result = moveBlock(doc, { from: 5, to: 6 }, { from: 0 });
    expect(result).toBe("B\n\nA\n\n\n\nC  \n");
    // 未移动块文本 + 块间多空行 + 块尾双空格 + 文末换行，逐字节等于操作前。
    expect(result.slice(result.indexOf("A"))).toBe("A\n\n\n\nC  \n");
    expect(result).toContain("A\n\n\n\nC  ");
    expect(result.endsWith("C  \n")).toBe(true);
  });

  it("局部重排：移动首块到末尾，文末换行保留到新文档末尾", () => {
    const doc = "A\n\nB\n\n\n\nC  \n";
    const result = moveBlock(doc, { from: 0, to: 1 }, { from: doc.length });
    expect(result).toBe("B\n\n\n\nC  \n\nA\n");
    expect(result).toContain("B\n\n\n\nC  ");
  });
});

describe("handleKey", () => {
  it("由序号 + 块型 + 图标名组成", () => {
    expect(handleKey(0, "paragraph", "FormatParagraphOutlined")).toBe(
      "0:paragraph:FormatParagraphOutlined",
    );
    expect(handleKey(2, "heading", "H1Outlined")).toBe("2:heading:H1Outlined");
  });
});

describe("handleKeysFor", () => {
  it("纯内容输入 / 删除不改变 key（段落图标与首行文本无关）", () => {
    const before = handleKeysFor([
      { type: "paragraph", firstLine: "第一段" },
      { type: "paragraph", firstLine: "第二段" },
    ]);
    const after = handleKeysFor([
      { type: "paragraph", firstLine: "第一段连续输入十个字" },
      { type: "paragraph", firstLine: "第二段删掉几个字" },
    ]);
    expect(after).toEqual(before);
  });

  it("块型变化改变 key（段落 → 标题）", () => {
    const before = handleKeysFor([{ type: "paragraph", firstLine: "标题" }]);
    const after = handleKeysFor([{ type: "heading", firstLine: "# 标题" }]);
    expect(after).not.toEqual(before);
  });

  it("标题级别 / 列表有序无序 / 图片媒体类型参与 key", () => {
    expect(handleKeysFor([{ type: "heading", firstLine: "# 甲" }])).not.toEqual(
      handleKeysFor([{ type: "heading", firstLine: "## 甲" }]),
    );
    expect(handleKeysFor([{ type: "list", firstLine: "- 甲" }])).not.toEqual(
      handleKeysFor([{ type: "list", firstLine: "1. 甲" }]),
    );
    expect(
      handleKeysFor([{ type: "image", firstLine: "![a](a.png)" }]),
    ).not.toEqual(handleKeysFor([{ type: "image", firstLine: "![a](a.mp4)" }]));
  });

  it("序号参与 key：同型同图标的不同块不共用 key", () => {
    expect(handleKeysFor([{ type: "paragraph", firstLine: "甲" }])[0]).not.toBe(
      handleKeysFor([
        { type: "paragraph", firstLine: "甲" },
        { type: "paragraph", firstLine: "乙" },
      ])[1],
    );
  });

  it("trailing 键可区分于普通块与空行手柄", () => {
    const keys = handleKeysFor([
      { type: "paragraph", firstLine: "第一段" },
      { type: "", firstLine: "", kind: "empty" },
      { type: "", firstLine: "", kind: "trailing" },
    ]);
    expect(keys[2]).toBe("2:trailing:AddOutlined");
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("纯输入不改变 trailing 键（不触发重建）", () => {
    const before = handleKeysFor([
      { type: "paragraph", firstLine: "第一段" },
      { type: "", firstLine: "", kind: "trailing" },
    ]);
    const after = handleKeysFor([
      { type: "paragraph", firstLine: "第一段连续输入十个字" },
      { type: "", firstLine: "", kind: "trailing" },
    ]);
    expect(after).toEqual(before);
  });
});

describe("firstRebuildIndex", () => {
  const keys = (...list: string[]) => list;

  it("键逐位一致且数量相同返回 -1（纯输入只重算几何）", () => {
    expect(firstRebuildIndex(keys("a", "b", "c"), keys("a", "b", "c"))).toBe(
      -1,
    );
  });

  it("插入：返回插入位置，其后重建", () => {
    expect(
      firstRebuildIndex(keys("a", "b", "c"), keys("a", "x", "b", "c")),
    ).toBe(1);
  });

  it("删除：返回删除位置", () => {
    expect(firstRebuildIndex(keys("a", "b", "c"), keys("a", "c"))).toBe(1);
  });

  it("块型变化：返回该块位置", () => {
    expect(firstRebuildIndex(keys("a", "b", "c"), keys("a", "B", "c"))).toBe(1);
  });

  it("尾部追加：返回旧长度", () => {
    expect(firstRebuildIndex(keys("a", "b"), keys("a", "b", "c"))).toBe(2);
  });

  it("尾部删除：返回新长度", () => {
    expect(firstRebuildIndex(keys("a", "b", "c"), keys("a", "b"))).toBe(2);
  });

  it("空 → 有：从 0 重建", () => {
    expect(firstRebuildIndex(keys(), keys("a"))).toBe(0);
  });
});

describe("resolveHandleTarget 引用容器优先级（#2833）", () => {
  it("引用首行段落命中引用容器（容器与首行同贴卡片左上角）", () => {
    // "> 甲\n> 乙"：blockquote=[0,7) 首行 0，段落行 [0,3) 与 [4,7)。
    expect(hitAt("> 甲\n> 乙", 0)).toEqual(["blockquote", "block", 0]);
  });

  it("引用内第二段命中嵌套段落行手柄（#917：嵌套块可独立操作）", () => {
    expect(hitAt("> 甲\n> 乙", 4)).toEqual(["paragraph", "line", 4]);
  });

  it("引用内标题行命中引用容器", () => {
    // "> ## 标题\n> 正文"：标题行 [0,7) 是容器首行。
    expect(hitAt("> ## 标题\n> 正文", 0)).toEqual(["blockquote", "block", 0]);
  });

  it("引用内标题之后的段落命中嵌套段落行手柄", () => {
    expect(hitAt("> ## 标题\n> 正文", 8)).toEqual(["paragraph", "line", 8]);
  });

  it("引用内任务列表行命中任务行手柄（不被外层引用抢走）", () => {
    // "> - [ ] a"：blockquote=[0,9)，list 行 [0,9)。
    expect(hitAt("> - [ ] a", 0)).toEqual(["list", "line", 0]);
    expect(hitAt("> - [ ] a", 5)).toEqual(["list", "line", 0]);
  });

  it("引用内无序列表行命中列表行手柄", () => {
    expect(hitAt("> - 甲\n> - 乙", 0)).toEqual(["list", "line", 0]);
    expect(hitAt("> - 甲\n> - 乙", 6)).toEqual(["list", "line", 6]);
  });

  it("引用内围栏代码块命中代码块手柄", () => {
    // "> ```js\n> code\n> ```"：fencedCode=[2,20)。
    expect(hitAt("> ```js\n> code\n> ```", 2)).toEqual([
      "fencedCode",
      "block",
      2,
    ]);
    expect(hitAt("> ```js\n> code\n> ```", 10)).toEqual([
      "fencedCode",
      "block",
      2,
    ]);
  });

  it("引用内嵌套引用命中内层引用容器", () => {
    // "> > 嵌套"：外层 [0,6)，内层 [2,6)。
    expect(hitAt("> > 嵌套", 2)).toEqual(["blockquote", "block", 2]);
  });

  it("引用内表格：首行命中引用容器，后续行命中嵌套段落行手柄", () => {
    // "> | A | B |\n> | --- | --- |\n> | 1 | 2 |"：Lezer 把引用内表格解析成
    // paragraph（表格 widget 是渲染层画的），所以没有独立 table 块手柄；
    // 首行与容器同贴卡片顶部 → 命中容器，后续行保持嵌套段落行手柄。
    const doc = "> | A | B |\n> | --- | --- |\n> | 1 | 2 |";
    expect(hitAt(doc, 0)).toEqual(["blockquote", "block", 0]);
    expect(hitAt(doc, 12)).toEqual(["paragraph", "line", 12]);
    expect(hitAt(doc, 28)).toEqual(["paragraph", "line", 28]);
  });

  it("引用外的段落行不受引用容器影响", () => {
    expect(hitAt("普通段落", 0)).toEqual(["paragraph", "line", 0]);
  });

  it("引用块之后的同文档段落命中自身行手柄", () => {
    // "> 引用" 占 4 字节，空行 2 字节 → 段落从 6 起。
    const doc = "> 引用\n\n普通段落";
    expect(hitAt(doc, 0)).toEqual(["blockquote", "block", 0]);
    expect(hitAt(doc, 6)).toEqual(["paragraph", "line", 6]);
  });

  it("引用内第二段（非首行）命中嵌套段落行手柄，不被容器抢走", () => {
    // "> 甲\n> 乙"：第二行 lineFrom=4，与容器首行 0 不同 → 保持嵌套行手柄。
    expect(hitAt("> 甲\n> 乙", 4)).toEqual(["paragraph", "line", 4]);
  });
});

describe("collectHandleSpecs 连续高亮块拆分与宽表命中", () => {
  it("连续 [!TYPE] 高亮块按卡片拆手柄，各自命中自身卡片", () => {
    const doc =
      "> [!highlight] 上课了\n> 内容一\n> [!TIP] 提示\n> 内容二\n> [!QUESTION] 询问\n> 内容三";
    const tipsAt = doc.indexOf("> [!TIP]");
    const questionAt = doc.indexOf("> [!QUESTION]");
    const callouts = specsOf(doc).filter(
      (spec) => spec.block.type === "callout",
    );
    expect(callouts).toHaveLength(3);
    expect(callouts.map((spec) => spec.block.from)).toEqual([
      0,
      tipsAt,
      questionAt,
    ]);
    const targets = targetsOf(doc);
    for (const [header, content] of [
      [0, "内容一"],
      [tipsAt, "内容二"],
      [questionAt, "内容三"],
    ] as const) {
      const hit = resolveHandleTarget(
        doc.indexOf(content, header) + 1,
        targets,
      );
      expect(hit?.block.type).toBe("callout");
      expect(hit?.block.from).toBe(header);
    }
  });

  it("表格带列宽注释时命中区从注释行起，落在表格 widget 起点也能命中", () => {
    const doc =
      "<!-- table-widths: 50,50 -->\n<!-- table-widths: 60,40 -->\n| A | B |\n| --- | --- |\n| 1 | 2 |";
    const commentAt = doc.indexOf("<!-- table-widths: 60,40 -->");
    const specs = collectHandleSpecs(
      EditorState.create({
        doc,
        extensions: [markdown({ base: markdownLanguage })],
      }),
    );
    const table = specs.find((spec) => spec.block.type === "table");
    expect(table?.block.hitFrom).toBe(commentAt);
    const hit = resolveHandleTarget(
      commentAt,
      specs.map((spec) => ({
        block: spec.block,
        kind: spec.kind,
        lineFrom: spec.lineFrom,
        lineTo: spec.lineTo,
      })),
    );
    expect(hit?.block.type).toBe("table");
  });
});
