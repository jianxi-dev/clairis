/**
 * #2288：对 `<u>…</u>` 内/相交选区加粗、斜体、删除线，必须包在整个 `<u>` 元素外，
 * 不能把分隔符塞进 `<u>` 内部产生 `***` 畸形 run。
 */
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import {
  resolveSelectionMarks,
  toggleWrap,
  wrappedMarkRange,
} from "../../editors/orchestration/toolbar-shared";

function selectAndWrap(
  doc: string,
  from: number,
  to: number,
  before: string,
  after: string,
): string {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: from, head: to },
    }),
  });
  toggleWrap(view, before, after);
  const next = view.state.doc.toString();
  view.destroy();
  parent.remove();
  return next;
}

describe("wrappedMarkRange", () => {
  it("扩到整个 <u> 元素（选区只覆盖内容）", () => {
    const doc = "前<u>下划线</u>后";
    const from = doc.indexOf("下划线");
    expect(wrappedMarkRange(doc, from, from + 3, "**", "**")).toEqual({
      from: doc.indexOf("<u"),
      to: doc.indexOf("</u>") + "</u>".length,
      open: "**",
      close: "**",
    });
  });

  it("斜体在 **…** 内改用 _…_", () => {
    const doc = "**粗体**";
    expect(wrappedMarkRange(doc, 2, 4, "*", "*")).toEqual({
      from: 2,
      to: 4,
      open: "_",
      close: "_",
    });
  });

  it("无 <u> 且不在 ** 内时原样返回", () => {
    expect(wrappedMarkRange("正文", 0, 2, "**", "**")).toEqual({
      from: 0,
      to: 2,
      open: "**",
      close: "**",
    });
  });

  it("非标记对（如 ` 与 <u>）不触发扩展", () => {
    const doc = "<u>下划线</u>";
    expect(wrappedMarkRange(doc, 3, 6, "`", "`")).toEqual({
      from: 3,
      to: 6,
      open: "`",
      close: "`",
    });
  });
});

describe("toggleWrap 与 <u> 组合（#2288）", () => {
  it("加粗：结果为 **<u>下划线</u>**，无 ***", () => {
    const doc = "前<u>下划线</u>后";
    const from = doc.indexOf("下划线");
    const next = selectAndWrap(doc, from, from + 3, "**", "**");
    expect(next).toBe("前**<u>下划线</u>**后");
    expect(next).not.toContain("***");
  });

  it("斜体：结果为 *<u>下划线</u>*，无 ***", () => {
    const doc = "前<u>下划线</u>后";
    const from = doc.indexOf("下划线");
    const next = selectAndWrap(doc, from, from + 3, "*", "*");
    expect(next).toBe("前*<u>下划线</u>*后");
    expect(next).not.toContain("***");
  });

  it("删除线：结果为 ~~<u>下划线</u>~~", () => {
    const doc = "前<u>下划线</u>后";
    const from = doc.indexOf("下划线");
    const next = selectAndWrap(doc, from, from + 3, "~~", "~~");
    expect(next).toBe("前~~<u>下划线</u>~~后");
  });

  it("斜体在 **…** 内改用 _…_，得 **_粗体_**", () => {
    const doc = "**粗体**";
    const next = selectAndWrap(doc, 2, 4, "*", "*");
    expect(next).toBe("**_粗体_**");
    expect(next).not.toContain("***");
  });

  it("切换拆绑：对同一 <u> 选区再加粗两次回到原文", () => {
    const doc = "前<u>下划线</u>后";
    const from = doc.indexOf("下划线");
    const first = selectAndWrap(doc, from, from + 3, "**", "**");
    const inner = first.indexOf("下划线");
    const second = selectAndWrap(first, inner, inner + 3, "**", "**");
    expect(second).toBe(doc);
  });

  it("普通选区（无 <u>）行为不变", () => {
    expect(selectAndWrap("正文", 0, 2, "**", "**")).toBe("**正文**");
  });
});

describe("toggleWrap 粗斜体两种顺序（#2469）", () => {
  it("先斜体后加粗：写出 **_…_**，无三连星号", () => {
    const doc = "先把";
    const italic = selectAndWrap(doc, 0, 2, "*", "*");
    expect(italic).toBe("*先把*");
    const both = selectAndWrap(italic, 1, 3, "**", "**");
    expect(both).toBe("**_先把_**");
    expect(both).not.toContain("***");
  });

  it("先加粗后斜体：写出 **_…_**，与上一顺序等价", () => {
    const doc = "先把";
    const bold = selectAndWrap(doc, 0, 2, "**", "**");
    expect(bold).toBe("**先把**");
    const both = selectAndWrap(bold, 2, 4, "*", "*");
    expect(both).toBe("**_先把_**");
    expect(both).not.toContain("***");
  });
});

describe("下划线局部格式只影响选中段（#1220 回访）", () => {
  it("局部斜体：只把选中段拆出加斜体，整段下划线其余文字不变斜体", () => {
    const doc = "前<u>甲乙丙丁</u>后";
    const from = doc.indexOf("乙");
    const next = selectAndWrap(doc, from, doc.indexOf("丙") + 1, "*", "*");
    expect(next).toBe("前<u>甲</u>*<u>乙丙</u>*<u>丁</u>后");
    expect(next).not.toBe("前*<u>甲乙丙丁</u>*后");
  });

  it("局部加粗后再点斜体：加粗与斜体都只落在选中段", () => {
    const doc = "前<u>甲乙丙丁</u>后";
    const bolded = selectAndWrap(
      doc,
      doc.indexOf("乙"),
      doc.indexOf("丙") + 1,
      "**",
      "**",
    );
    expect(bolded).toBe("前<u>甲</u>**<u>乙丙</u>**<u>丁</u>后");
    const from = bolded.indexOf("乙");
    const both = selectAndWrap(bolded, from, from + 2, "*", "*");
    expect(both).toBe("前<u>甲</u>**_<u>乙丙</u>_**<u>丁</u>后");
    expect(both).not.toContain("***");
  });

  it("组合态再点斜体：只撤选中段的斜体，保留加粗与其余下划线", () => {
    const doc = "前<u>甲</u>**_<u>乙丙</u>_**<u>丁</u>后";
    const from = doc.indexOf("乙");
    const next = selectAndWrap(doc, from, from + 2, "*", "*");
    expect(next).toBe("前<u>甲</u>**<u>乙丙</u>**<u>丁</u>后");
  });

  it("组合态再点加粗：只撤选中段的加粗，保留斜体与其余下划线", () => {
    const doc = "前<u>甲</u>**_<u>乙丙</u>_**<u>丁</u>后";
    const from = doc.indexOf("乙");
    const next = selectAndWrap(doc, from, from + 2, "**", "**");
    expect(next).toBe("前<u>甲</u>_<u>乙丙</u>_<u>丁</u>后");
  });

  it("外层加粗内局部斜体：只拆选中段并回退为 HTML 组合，不把整段下划线变斜体", () => {
    const doc = "前**<u>甲乙丙丁</u>**后";
    const from = doc.indexOf("乙");
    const next = selectAndWrap(doc, from, doc.indexOf("丙") + 1, "*", "*");
    expect(next).toBe(
      "前<strong><u>甲</u><em><u>乙丙</u></em><u>丁</u></strong>后",
    );
  });

  it("整段下划线内容全选时仍保持整段格式（先加粗后斜体）", () => {
    const doc = "前<u>甲乙丙丁</u>后";
    const from = doc.indexOf("甲乙丙丁");
    const bold = selectAndWrap(doc, from, from + 4, "**", "**");
    expect(bold).toBe("前**<u>甲乙丙丁</u>**后");
    const inner = bold.indexOf("甲乙丙丁");
    const both = selectAndWrap(bold, inner, inner + 4, "*", "*");
    expect(both).toBe("前**_<u>甲乙丙丁</u>_**后");
  });

  it("组合态整段选区再点斜体/加粗：分别只拆斜体/加粗", () => {
    const doc = "前**_<u>甲乙丙丁</u>_**后";
    const from = doc.indexOf("甲乙丙丁");
    expect(selectAndWrap(doc, from, from + 4, "*", "*")).toBe(
      "前**<u>甲乙丙丁</u>**后",
    );
    expect(selectAndWrap(doc, from, from + 4, "**", "**")).toBe(
      "前_<u>甲乙丙丁</u>_后",
    );
  });

  it("先斜体整段再点加粗：合并成 **_…_**", () => {
    const doc = "前*<u>甲乙丙丁</u>*后";
    const from = doc.indexOf("甲乙丙丁");
    const next = selectAndWrap(doc, from, from + 4, "**", "**");
    expect(next).toBe("前**_<u>甲乙丙丁</u>_**后");
  });

  it("跨下划线右边界选区：选中段斜体，下划线文本保持完整且标签闭合", () => {
    const doc = "前<u>甲乙丙丁</u>后";
    const next = selectAndWrap(doc, doc.indexOf("丙"), doc.length, "*", "*");
    expect(next).toBe("前<u>甲乙</u>*<u>丙丁</u>后*");
    expect((next.match(/<u>/g) ?? []).length).toBe(
      (next.match(/<\/u>/g) ?? []).length,
    );
  });

  it("跨下划线左边界选区：只斜体选中段，右侧下划线不被整体斜体", () => {
    const doc = "前<u>甲乙丙丁</u>后";
    const next = selectAndWrap(doc, 0, doc.indexOf("甲") + 1, "*", "*");
    expect(next).toBe("*前<u>甲</u>*<u>乙丙丁</u>后");
  });
});

describe("resolveSelectionMarks（#2728 真机根因）", () => {
  it("选区只含 **…** 内部文字时仍判定加粗", () => {
    const doc = "**加粗源**";
    expect(resolveSelectionMarks(doc, 2, 5).bold).toBe(true);
  });

  it("选区只含 <u>…</u> 内部文字时仍判定下划线并带线型/线色", () => {
    const doc =
      '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">波浪</u>';
    const m = resolveSelectionMarks(
      doc,
      doc.indexOf("波浪"),
      doc.indexOf("波浪") + 2,
    );
    expect(m.underline).toBe(true);
    expect(m.underlineStyle).toBe("wavy");
    expect(m.underlineColor).toBe("#f0000e");
  });

  it("选区在标记外时不误判", () => {
    const doc = "**加粗** 普通";
    const plain = doc.indexOf("普通");
    expect(resolveSelectionMarks(doc, plain, plain + 2).bold).toBe(false);
  });

  it("***…*** 同时判定加粗与斜体", () => {
    const doc = "***粗斜**";
    expect(resolveSelectionMarks(doc, 3, 5).bold).toBe(true);
  });

  it("嵌套 <u> 取最内层线型", () => {
    const doc =
      '<u style="text-decoration-style:solid">外<u style="text-decoration-style:dashed">内</u>外</u>';
    const m = resolveSelectionMarks(
      doc,
      doc.indexOf("内"),
      doc.indexOf("内") + 1,
    );
    expect(m.underlineStyle).toBe("dashed");
  });

  it("HTML 语义标签也计入加粗/斜体/删除线激活态", () => {
    const doc = "<strong><u>粗</u></strong><em>斜</em><del>删</del>";
    const bold = resolveSelectionMarks(
      doc,
      doc.indexOf("粗"),
      doc.indexOf("粗") + 1,
    );
    expect(bold.bold).toBe(true);
    const italic = resolveSelectionMarks(
      doc,
      doc.indexOf("斜"),
      doc.indexOf("斜") + 1,
    );
    expect(italic.italic).toBe(true);
    const strike = resolveSelectionMarks(
      doc,
      doc.indexOf("删"),
      doc.indexOf("删") + 1,
    );
    expect(strike.strike).toBe(true);
  });

  it("删除线 / 行内代码按相交判定", () => {
    const doc = "~~删~~ 与 `码`";
    expect(resolveSelectionMarks(doc, 1, 2).strike).toBe(true);
    expect(
      resolveSelectionMarks(doc, doc.indexOf("码"), doc.indexOf("码") + 1).code,
    ).toBe(true);
  });
});
