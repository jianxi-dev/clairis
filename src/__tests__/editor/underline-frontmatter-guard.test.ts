/**
 * #2358：编辑态对选区应用行内格式（下划线/颜色/粗体/斜体）时，选区若包含
 * 或从文档头部（frontmatter 区）开始，`<u>`/`<span>` 会写到 frontmatter
 * 及选区之外，导致文档破坏、frontmatter 重复、孤立 `</u>`。
 *
 * 所有行内格式动作在派发前把作用区间夹到 frontmatter 结束之后；区间完全
 * 落在 frontmatter 内时直接 no-op。
 */
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { frontmatterEndOf } from "../../lib/frontmatter";
import {
  toggleRangeSpan,
  toggleWrap,
} from "../../editors/orchestration/toolbar-shared";
import { underlinePatchText } from "../../editors/orchestration/floating-toolbar";

const DOC = "---\ntitle: t\n---\nhello world";
const FM = "---\ntitle: t\n---\n";

function viewWith(doc: string, from: number, to: number): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({
    parent,
    state: EditorState.create({ doc, selection: { anchor: from, head: to } }),
  });
}

function balanceOf(text: string): boolean {
  const opens = (text.match(/<u(?:\s[^>]*)?>/g) ?? []).length;
  const closes = (text.match(/<\/u>/g) ?? []).length;
  return opens === closes;
}

describe("frontmatterEndOf", () => {
  it("返回闭合 --- 行及尾随换行之后", () => {
    expect(frontmatterEndOf(DOC)).toBe(FM.length);
  });

  it("无 frontmatter 返回 0", () => {
    expect(frontmatterEndOf("hello world")).toBe(0);
  });
});

describe("#2358 行内格式不写进 frontmatter", () => {
  it("选区覆盖全文：下划线只包正文，frontmatter 逐字节不变", () => {
    const next = underlinePatchText(DOC, 0, DOC.length, { color: "#f0000e" });
    expect(next.startsWith(FM)).toBe(true);
    expect(next.slice(FM.length)).toBe(
      '<u style="text-decoration-color:#f0000e;--u-color:#f0000e">hello world</u>',
    );
    expect(balanceOf(next)).toBe(true);
  });

  it("选区从 0 开始到正文中段：frontmatter 不变，标签成对", () => {
    const bodyStart = FM.length;
    const next = underlinePatchText(DOC, 0, bodyStart + 5, { style: "wavy" });
    expect(next.startsWith(FM)).toBe(true);
    expect(next.slice(FM.length)).toBe(
      '<u style="text-decoration-style:wavy">hello</u> world',
    );
    expect(balanceOf(next)).toBe(true);
  });

  it("选区完全在 frontmatter 内：原样返回", () => {
    expect(
      underlinePatchText(DOC, 0, FM.length - 1, { color: "#f0000e" }),
    ).toBe(DOC);
    expect(underlinePatchText(DOC, 2, 8, "restore")).toBe(DOC);
  });

  it("restore 也只作用于正文", () => {
    const doc = `${FM}<u>hello</u> world`;
    const next = underlinePatchText(doc, 0, doc.length, "restore");
    expect(next).toBe(`${FM}hello world`);
  });

  it("命中分支：选区在已有 <u> 之后，frontmatter 与旧 <u> 逐字保留", () => {
    const doc = `${FM}前文<u>已线</u>后文`;
    const selFrom = doc.indexOf("后文");
    const next = underlinePatchText(doc, selFrom, doc.length, {
      style: "wavy",
    });
    expect(next).toBe(
      `${FM}前文<u>已线</u><u style="text-decoration-style:wavy">后文</u>`,
    );
  });

  it("命中分支：selFrom 落在已有 <u> 内部，frontmatter 不被包且标签闭合完整", () => {
    const doc = `${FM}前文<u>已线中段</u>后文`;
    const selFrom = doc.indexOf("中段");
    const next = underlinePatchText(doc, selFrom, doc.length, {
      style: "wavy",
    });
    expect(next).toBe(
      `${FM}前文<u>已线</u><u style="text-decoration-style:wavy">中段</u><u style="text-decoration-style:wavy">后文</u>`,
    );
    expect((next.match(/<u(?:\s[^>]*)?>/g) ?? []).length).toBe(
      (next.match(/<\/u>/g) ?? []).length,
    );
  });

  it("restore：选区在已有 <u> 之后，旧 <u> 与 frontmatter 不动", () => {
    const doc = `${FM}前文<u>已线</u>后文`;
    const selFrom = doc.indexOf("后文");
    const next = underlinePatchText(doc, selFrom, doc.length, "restore");
    expect(next).toBe(doc);
  });
});

describe("#2358 toggleWrap / toggleRangeSpan 夹取", () => {
  it("toggleWrap 粗体：frontmatter 不变，仅正文被包", () => {
    const view = viewWith(DOC, 0, DOC.length);
    toggleWrap(view, "**", "**");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next.startsWith(FM)).toBe(true);
    expect(next.slice(FM.length)).toBe("**hello world**");
  });

  it("toggleWrap 选区完全在 frontmatter 内：不动文档", () => {
    const view = viewWith(DOC, 2, 8);
    toggleWrap(view, "**", "**");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next).toBe(DOC);
  });

  it("toggleWrap 空选区在文档开头（无 frontmatter）：正常插入包裹", () => {
    const view = viewWith("hello", 0, 0);
    toggleWrap(view, "**", "**");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next).toBe("****hello");
  });

  it("toggleWrap 空选区在正文首字符（rawFrom === fmEnd）：插入包裹，frontmatter 不变", () => {
    const view = viewWith(DOC, FM.length, FM.length);
    toggleWrap(view, "**", "**");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next.startsWith(FM)).toBe(true);
    expect(next.slice(FM.length)).toBe("****hello world");
  });

  it("toggleWrap 空选区严格在 frontmatter 内：不动文档", () => {
    const view = viewWith(DOC, 2, 2);
    toggleWrap(view, "**", "**");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next).toBe(DOC);
  });

  it("toggleRangeSpan 颜色：frontmatter 不变，仅正文被包", () => {
    const view = viewWith(DOC, 0, DOC.length);
    toggleRangeSpan(view, "mdb-color-red", "mdb-color");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next.startsWith(FM)).toBe(true);
    expect(next.slice(FM.length)).toBe(
      '<span class="mdb-color-red">hello world</span>',
    );
  });

  it("toggleRangeSpan 选区完全在 frontmatter 内：不动文档", () => {
    const view = viewWith(DOC, 2, 8);
    toggleRangeSpan(view, "mdb-color-red", "mdb-color");
    const next = view.state.doc.toString();
    view.destroy();
    expect(next).toBe(DOC);
  });
});
