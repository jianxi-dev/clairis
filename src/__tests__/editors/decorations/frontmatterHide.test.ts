import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { selectAll } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  bodyStartAfterBlankLines,
  createFrontmatterHideDecorations,
  findFrontmatterBlock,
  frontmatterSelectionFix,
  frontmatterTouchesSelection,
} from "../../../editors/decorations/frontmatterHide";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../../editors/decorations";

const DOC = `---
title: 甲
tags:
  - 乙
count: 3
---

# 正文
`;

describe("findFrontmatterBlock", () => {
  it("定位块起止，bodyStart 停在围栏换行后（不吞空行）", () => {
    const block = findFrontmatterBlock(DOC);
    expect(block).not.toBeNull();
    expect(DOC.slice(block!.start, block!.blockEnd)).toBe(
      `---\ntitle: 甲\ntags:\n  - 乙\ncount: 3\n---`,
    );
    expect(DOC[block!.bodyStart]).toBe("\n");
  });

  it("无 frontmatter / 空块返回 null", () => {
    expect(findFrontmatterBlock("# 正文\n")).toBeNull();
    expect(findFrontmatterBlock("---\n---\n")).toBeNull();
  });

  it("容忍 BOM 前缀", () => {
    const block = findFrontmatterBlock("\uFEFF---\na: 1\n---\n\n正文\n");
    expect(block).not.toBeNull();
    expect(block!.start).toBe(0);
    expect(block!.bodyStart).toBeGreaterThan(block!.blockEnd);
  });
});

describe("frontmatterTouchesSelection", () => {
  it("光标严格落入块内算命中，块边界与正文首字符不算", () => {
    const block = findFrontmatterBlock(DOC)!;
    expect(
      frontmatterTouchesSelection(
        EditorState.create({ doc: DOC, selection: { anchor: 1 } }),
        block,
      ),
    ).toBe(true);
    expect(
      frontmatterTouchesSelection(
        EditorState.create({ doc: DOC, selection: { anchor: 0 } }),
        block,
      ),
    ).toBe(false);
    expect(
      frontmatterTouchesSelection(
        EditorState.create({
          doc: DOC,
          selection: { anchor: block.bodyStart },
        }),
        block,
      ),
    ).toBe(false);
  });

  it("选区跨过块边界算命中", () => {
    const block = findFrontmatterBlock(DOC)!;
    expect(
      frontmatterTouchesSelection(
        EditorState.create({
          doc: DOC,
          selection: { anchor: block.blockEnd - 1, head: block.bodyStart + 1 },
        }),
        block,
      ),
    ).toBe(true);
  });
});

describe("createFrontmatterHideDecorations", () => {
  it("选项缺省 / hide:false 不产生装饰", () => {
    const state = EditorState.create({ doc: DOC });
    expect(createFrontmatterHideDecorations(state)).toBeNull();
    expect(createFrontmatterHideDecorations(state, { hide: false })).toBeNull();
  });

  it("非 embed：整块替换到正文起点（无 widget）", () => {
    const state = EditorState.create({
      doc: DOC,
      selection: { anchor: DOC.length },
    });
    const block = findFrontmatterBlock(DOC)!;
    const result = createFrontmatterHideDecorations(state, { hide: true })!;
    expect(result.from).toBe(0);
    expect(result.to).toBe(block.bodyStart);
    const replace = result.decorations.find((d) => !d.value.spec.widget);
    expect(replace!.from).toBe(0);
    expect(replace!.to).toBe(block.bodyStart);
  });

  it("embedPanel：整块替换为属性面板宿主块 widget（展开/折叠同一宿主）", () => {
    const state = EditorState.create({
      doc: DOC,
      selection: { anchor: DOC.length },
    });
    const block = findFrontmatterBlock(DOC)!;
    const result = createFrontmatterHideDecorations(state, {
      hide: true,
      embedPanel: true,
    })!;
    expect(result.from).toBe(0);
    expect(result.to).toBe(block.bodyStart);
    const widget = result.decorations.find((d) => d.value.spec.widget);
    expect(widget).toBeDefined();
    expect(widget!.value.spec.block).toBe(true);
    expect(widget!.from).toBe(0);
    expect(widget!.to).toBe(block.bodyStart);
    const el = widget!.value.spec.widget!.toDOM();
    expect(el.className).toBe("cm-dpb-embed");
    expect(el.dataset.testid).toBe("doc-property-host");
  });

  it("光标落入块内时不隐藏（防编辑盲区）", () => {
    const state = EditorState.create({ doc: DOC, selection: { anchor: 4 } });
    expect(
      createFrontmatterHideDecorations(state, { hide: true, embedPanel: true }),
    ).toBeNull();
  });

  // #2391：⌘A 全选（选区 0..doc.length）覆盖 frontmatter 区间，隐藏装饰被撤销、
  // 源码块亮出。全选是程序化选区，不是「用户显式落入块内」，不应触发揭示。
  it("#2391：全选覆盖 frontmatter 时仍隐藏（不揭示源码）", () => {
    const state = EditorState.create({
      doc: DOC,
      selection: { anchor: 0, head: DOC.length },
    });
    const result = createFrontmatterHideDecorations(state, {
      hide: true,
      embedPanel: true,
    });
    expect(result).not.toBeNull();
    expect(result!.from).toBe(0);
  });

  // #2392：双击落点 0 经 groupAt 取到 frontmatter 首行（0..3），同样不应揭示。
  it("#2392：双击落点 0 取首行时不揭示源码", () => {
    const state = EditorState.create({
      doc: DOC,
      selection: { anchor: 0, head: 3 },
    });
    const result = createFrontmatterHideDecorations(state, {
      hide: true,
      embedPanel: true,
    });
    expect(result).not.toBeNull();
    expect(frontmatterTouchesSelection(state, findFrontmatterBlock(DOC)!)).toBe(
      false,
    );
  });
});

describe("frontmatterSelectionFix", () => {
  it("未激活隐藏 / 无块返回 null", () => {
    const state = EditorState.create({ doc: DOC, selection: { anchor: 4 } });
    expect(frontmatterSelectionFix(state, null)).toBeNull();
    expect(frontmatterSelectionFix(state, { hide: false })).toBeNull();
    expect(
      frontmatterSelectionFix(
        EditorState.create({ doc: "# 正文\n", selection: { anchor: 2 } }),
        { hide: true },
      ),
    ).toBeNull();
  });

  it("光标在块外不迁移", () => {
    const block = findFrontmatterBlock(DOC)!;
    const state = EditorState.create({
      doc: DOC,
      selection: { anchor: block.bodyStart },
    });
    expect(frontmatterSelectionFix(state, { hide: true })).toBeNull();
  });

  it("光标/选区落入块内迁到正文首行（跳过块后空行，不再停在隐藏边界）", () => {
    const block = findFrontmatterBlock(DOC)!;
    const expected = bodyStartAfterBlankLines(DOC, block.bodyStart);
    const caret = EditorState.create({ doc: DOC, selection: { anchor: 4 } });
    expect(frontmatterSelectionFix(caret, { hide: true })).toEqual({
      anchor: expected,
    });
    const selection = EditorState.create({
      doc: DOC,
      selection: { anchor: block.blockEnd - 1, head: block.bodyStart + 1 },
    });
    expect(frontmatterSelectionFix(selection, { hide: true })).toEqual({
      anchor: expected,
    });
  });
});

describe("#2391 真实 EditorView：⌘A 全选不揭示 frontmatter", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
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
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: DOC,
        extensions: [
          markdown(),
          editorDecorations({
            frontmatterHide: { hide: true, embedPanel: true },
          }),
        ],
      }),
    });
    view.requestMeasure();
  });

  afterEach(() => {
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  it("派发 selectAll（⌘A 同一命令）后 frontmatter 源码仍被隐藏、面板宿主仍在", () => {
    expect(selectAll(view)).toBe(true);
    expect(view.state.selection.main.from).toBe(0);
    expect(view.state.selection.main.to).toBe(DOC.length);
    view.requestMeasure();
    expect(view.dom.textContent).not.toContain("title: 甲");
    expect(view.dom.querySelector(".cm-dpb-embed")).not.toBeNull();
  });
});

describe("bodyStartAfterBlankLines（#2719 新建光标落点）", () => {
  it("跳过块后连续空行，落正文第一行行首", () => {
    const text =
      "---\ncreated: 2026-12-15\nupdated: 2026-12-15\n---\n\n\n# 正文\n";
    const block = findFrontmatterBlock(text)!;
    expect(bodyStartAfterBlankLines(text, block.bodyStart)).toBe(
      text.indexOf("# 正文"),
    );
  });

  it("正文紧邻块（无空行）时落块后首行行首", () => {
    const text = "---\ncreated: 2026-12-15\n---\n# 正文\n";
    const block = findFrontmatterBlock(text)!;
    expect(bodyStartAfterBlankLines(text, block.bodyStart)).toBe(
      text.indexOf("# 正文"),
    );
  });

  it("正文为空时落文档末尾", () => {
    const text = "---\ncreated: 2026-12-15\nupdated: 2026-12-15\n---\n\n";
    const block = findFrontmatterBlock(text)!;
    expect(bodyStartAfterBlankLines(text, block.bodyStart)).toBe(text.length);
  });
});

describe("空正文新建文档：隐藏块边界光标钳到可编辑首行", () => {
  const EMPTY = "---\ncreated: 2026-12-20\nupdated: 2026-12-20\n---\n\n";
  it("selection 落到 bodyStart（widget 块边界）时自动迁到文档末尾可编辑行", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: EMPTY,
        extensions: [
          markdown(),
          editorDecorations({
            frontmatterHide: { hide: true, embedPanel: true },
          }),
        ],
      }),
    });
    const block = findFrontmatterBlock(EMPTY)!;
    view.dispatch({ selection: { anchor: block.bodyStart } });
    expect(view.state.selection.main.anchor).toBe(EMPTY.length);
    // 再落到块内/起始边界也被钳到可编辑行
    view.dispatch({ selection: { anchor: 0 } });
    expect(view.state.selection.main.anchor).toBe(EMPTY.length);
    view.destroy();
    parent.remove();
  });
});
