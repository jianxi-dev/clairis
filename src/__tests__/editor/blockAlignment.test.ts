import { describe, expect, it } from "vitest";
import {
  blockAlignmentOf,
  clearBlockAlignment,
  clearBlockAlignmentText,
  expandToOuterAlignment,
  toggleBlockAlignment,
  toggleBlockAlignmentText,
} from "../../editors/orchestration/block-alignment";

describe("blockAlignmentOf", () => {
  it("读出左/中/右对齐", () => {
    expect(blockAlignmentOf("::: {.align-left}\n正文\n:::")).toBe("left");
    expect(blockAlignmentOf("::: {.align-center}\n正文\n:::")).toBe("center");
    expect(blockAlignmentOf("::: {.align-right}\n正文\n:::")).toBe("right");
  });

  it("容忍开标记后的空白与闭合标记后的空白", () => {
    expect(blockAlignmentOf("::: {.align-center}  \n正文\n:::  ")).toBe(
      "center",
    );
  });

  it("没有对齐标记 / 半截包裹返回 null", () => {
    expect(blockAlignmentOf("正文")).toBeNull();
    expect(blockAlignmentOf("::: {.align-center}\n正文")).toBeNull();
    expect(blockAlignmentOf("::: {.note}\n正文\n:::")).toBeNull();
  });
});

describe("toggleBlockAlignmentText", () => {
  it("无包裹 → 新包一层", () => {
    expect(toggleBlockAlignmentText("正文", "center")).toBe(
      "::: {.align-center}\n正文\n:::",
    );
  });

  it("同对齐 → 拆掉包裹（切换取消）", () => {
    expect(
      toggleBlockAlignmentText("::: {.align-center}\n正文\n:::", "center"),
    ).toBe("正文");
  });

  it("异对齐 → 换类名，内容不变", () => {
    expect(
      toggleBlockAlignmentText("::: {.align-center}\n正文\n:::", "right"),
    ).toBe("::: {.align-right}\n正文\n:::");
  });

  it("多行内容原样保留", () => {
    expect(toggleBlockAlignmentText("第一行\n第二行", "left")).toBe(
      "::: {.align-left}\n第一行\n第二行\n:::",
    );
  });

  it("空块原样返回", () => {
    expect(toggleBlockAlignmentText("", "center")).toBe("");
  });
});

describe("clearBlockAlignmentText", () => {
  it("拆掉包裹", () => {
    expect(clearBlockAlignmentText("::: {.align-right}\n正文\n:::")).toBe(
      "正文",
    );
  });

  it("没有包裹原样返回", () => {
    expect(clearBlockAlignmentText("正文")).toBe("正文");
  });
});

describe("toggleBlockAlignment / clearBlockAlignment（文档级）", () => {
  const DOC = "# 标题\n\n正文段落\n\n结尾\n";

  it("只改目标块，其余字节逐字不变", () => {
    const from = DOC.indexOf("正文段落");
    const to = from + "正文段落".length;
    expect(toggleBlockAlignment(DOC, from, to, "center")).toBe(
      "# 标题\n\n::: {.align-center}\n正文段落\n:::\n\n结尾\n",
    );
  });

  it("往返：应用后再应用同对齐回到原文", () => {
    const from = DOC.indexOf("正文段落");
    const to = from + "正文段落".length;
    const applied = toggleBlockAlignment(DOC, from, to, "center")!;
    const blockFrom = applied.indexOf("::: {.align-center}");
    const blockTo = applied.lastIndexOf(":::") + 3;
    expect(toggleBlockAlignment(applied, blockFrom, blockTo, "center")).toBe(
      DOC,
    );
  });

  it("清除对齐回到原文", () => {
    const from = DOC.indexOf("正文段落");
    const to = from + "正文段落".length;
    const applied = toggleBlockAlignment(DOC, from, to, "center")!;
    const blockFrom = applied.indexOf("::: {.align-center}");
    const blockTo = applied.lastIndexOf(":::") + 3;
    expect(clearBlockAlignment(applied, blockFrom, blockTo)).toBe(DOC);
  });

  it("范围非法 / 空块原样返回", () => {
    expect(toggleBlockAlignment(DOC, 5, 5, "center")).toBe(DOC);
    expect(clearBlockAlignment(DOC, 0, 0)).toBe(DOC);
  });
});

describe("expandToOuterAlignment", () => {
  it("无外层围栏返回 null", () => {
    const doc = "# 标题\n\n正文段落\n\n结尾\n";
    const from = doc.indexOf("正文段落");
    expect(expandToOuterAlignment(doc, from, from + 4)).toBeNull();
  });

  it("内层 center 外层 justify：扩到最外层开栏行首与配对闭合行尾", () => {
    const doc = [
      "::: {.align-justify}",
      "外层正文",
      "::: {.align-center}",
      "内层正文",
      ":::",
      ":::",
      "",
      "后续正文",
    ].join("\n");
    const from = doc.indexOf("内层正文");
    const range = expandToOuterAlignment(doc, from, from + 4);
    expect(range).not.toBeNull();
    expect(doc.slice(range!.from, range!.to)).toBe(
      "::: {.align-justify}\n外层正文\n::: {.align-center}\n内层正文\n:::\n:::",
    );
  });

  it("多层 bare ::: 闭合：栈配对找到最外层闭合", () => {
    const doc = [
      "::: {.align-justify}",
      "::: {.align-center}",
      "内层正文",
      ":::",
      ":::",
      ":::",
      "",
      "后续正文",
    ].join("\n");
    const from = doc.indexOf("内层正文");
    const range = expandToOuterAlignment(doc, from, from + 4);
    // 两个开栏（justify / center），三个闭合行：前两个配对内层与外层，
    // 第三个是外层 justify 的闭合 → 上界落在它。
    expect(doc.slice(range!.from, range!.to)).toBe(
      "::: {.align-justify}\n::: {.align-center}\n内层正文\n:::\n:::",
    );
  });

  it("未闭合时只扩到 blockTo 所在行尾，不吞块后正文", () => {
    const doc = ["::: {.align-justify}", "外层正文", "内层正文", "", "后续正文"].join(
      "\n",
    );
    const from = doc.indexOf("内层正文");
    const range = expandToOuterAlignment(doc, from, from + 4);
    expect(doc.slice(range!.from, range!.to)).toBe(
      "::: {.align-justify}\n外层正文\n内层正文",
    );
  });

  it("frontmatter 边界：--- 之上不再扩展", () => {
    const doc = [
      "---",
      "title: x",
      "---",
      "::: {.align-justify}",
      "正文",
      ":::",
    ].join("\n");
    const from = doc.indexOf("正文");
    const range = expandToOuterAlignment(doc, from, from + 2);
    expect(doc.slice(range!.from, range!.to)).toBe(
      "::: {.align-justify}\n正文\n:::",
    );
  });
});
