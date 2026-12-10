/**
 * #2379 回归：块对齐写入后编辑态与预览态都生效。
 *
 * 复现文档（issue #2379 附带的 callout-table.md）里，段落被既有围栏包裹：
 *
 *     ::: {.align-center}
 *     塑料袋咖啡机开始了副书记老师咖啡机是
 *     :::
 *     :::
 *     :::
 *
 * Lezer 把「开围栏行 + 正文 + 全部闭合行」解析成**一个** Paragraph 块，
 * 于是 `alignBlock` 走 `toggleBlockAlignmentText` 的「同对齐 → 拆包裹」分支，
 * 只剥掉第一层 `::: {.align-center}` … `:::`，剩余两行 `:::` 留在文档里。
 * 结果：源码里没有 `align-center`，编辑态与预览态都不对齐。
 *
 * 本文件驱动真实链路（EditorView + editorDecorations + blockAt + alignBlock
 * + renderMarkdown），断言编辑态与预览态各一条。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import {
  alignBlock,
  blockAt,
} from "../../editors/orchestration/toolbar-shared";
import { getBlocks } from "../../editors/block-model";
import { renderMarkdown } from "../../renderers/markdown";

function installPolyfills(): void {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(
        () => cb(performance.now()),
        16,
      )) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  }
  if (typeof globalThis.ResizeObserver !== "function") {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
}

/** issue #2379 复现文档的核心片段：三层围栏嵌套。 */
const DOC = [
  "::: {.align-justify}",
  "MD-Bundle 支持多种 Callout 样式和精美的表格排版。",
  ":::sjklfjslfd",
  "  1207",
  "::: {.indent-1}",
  "",
  "",
  "",
  "::: {.align-center}",
  "塑料袋咖啡机开始了副书记老师咖啡机是",
  ":::",
  ":::",
  ":::",
  "",
  "",
].join("\n");

describe("#2379 块对齐写入（真实链路）", () => {
  let parent: HTMLElement;
  let view: EditorView | undefined;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function createEditor(doc: string): EditorView {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    return view;
  }

  it("光标落在被围栏包裹的段落时，块范围覆盖整个围栏（含闭合行）", () => {
    const editor = createEditor(DOC);
    const pos = DOC.indexOf("塑料袋咖啡机开始了");
    const block = blockAt(editor, pos);
    expect(block).not.toBeNull();
    const text = editor.state.doc.sliceString(block!.from, block!.to);
    // 块文本必须含闭合 `:::`，否则写入会留下悬挂围栏。
    expect(text).toContain(":::");
    expect(text.endsWith(":::")).toBe(true);
  });

  it("编辑态：alignBlock(center) 后正文带 cm-align-center，非围栏正文保留", () => {
    const editor = createEditor(DOC);
    const pos = DOC.indexOf("塑料袋咖啡机开始了");
    const block = blockAt(editor, pos);
    expect(block).not.toBeNull();
    alignBlock(editor, block!, "center");

    // 非围栏正文行必须逐字保留（不得被当围栏吞掉）。
    const source = editor.state.doc.toString();
    expect(source).toContain(":::sjklfjslfd");
    expect(source).toContain("MD-Bundle 支持多种 Callout 样式和精美的表格排版。");

    editor.requestMeasure();
    const marks = editor.dom.querySelectorAll(".cm-align-center");
    expect(marks.length).toBeGreaterThan(0);
    const texts = Array.from(marks).map((m) => m.textContent);
    expect(texts).toContain("塑料袋咖啡机开始了副书记老师咖啡机是");

    // QG-4：计算样式必须真的生效（jsdom 不加载 editor.css，注入同款规则）。
    const style = document.createElement("style");
    style.textContent =
      ".cm-align-center{display:block;width:100%;text-align:center}";
    document.head.appendChild(style);
    try {
      const el = editor.dom.querySelector(".cm-align-center");
      expect(el).not.toBeNull();
      expect(getComputedStyle(el!).textAlign).toBe("center");
    } finally {
      style.remove();
    }
  });

  it("切换语义：点左再点左会拆掉外层包裹", () => {
    const editor = createEditor(DOC);
    const pos = DOC.indexOf("塑料袋咖啡机开始了");
    const block = blockAt(editor, pos);
    alignBlock(editor, block!, "left");
    const afterFirst = editor.state.doc.toString();
    expect(afterFirst).toContain("::: {.align-left}");

    const second = blockAt(editor, pos);
    alignBlock(editor, second!, "left");
    const afterSecond = editor.state.doc.toString();
    expect(afterSecond).not.toContain("::: {.align-left}");
    expect(afterSecond).toContain(":::sjklfjslfd");
    expect(afterSecond).toContain("MD-Bundle 支持多种 Callout 样式和精美的表格排版。");
  });

  it("异对齐：点左后预览变 layout-align-left", () => {
    const editor = createEditor(DOC);
    const pos = DOC.indexOf("塑料袋咖啡机开始了");
    const block = blockAt(editor, pos);
    alignBlock(editor, block!, "left");
    const html = renderMarkdown(editor.state.doc.toString());
    expect(html).toContain("layout-align-left");
    expect(html).not.toContain("layout-align-center");
  });

  it("预览态：alignBlock(center) 后的源码渲染出 layout-align-center", () => {
    const editor = createEditor(DOC);
    const pos = DOC.indexOf("塑料袋咖啡机开始了");
    const block = blockAt(editor, pos);
    alignBlock(editor, block!, "center");
    const html = renderMarkdown(editor.state.doc.toString());
    expect(html).toContain("layout-align-center");
  });
});
