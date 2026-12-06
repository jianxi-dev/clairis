/**
 * 分栏布局装饰测试（移植自 md-bundle `src/decorations/columns.ts`，无独立上游测试）。
 *
 * 覆盖：`::: {.col-N}` 渲染成多栏 widget、原始 `:::` 标记隐藏、`cols:` 宽度、
 * 空块仍渲染 N 个占位栏、点击栏正文开就地编辑器并写回源码。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import {
  createColumnsDecorations,
  openColumnContextMenu,
} from "../../editors/decorations/columns";
import {
  isSlashMenuOpen,
  slashKeymap,
  slashMenuApply,
  slashMenuClose,
  slashMenuSelectNext,
  type SlashCommand,
} from "../../editors/slash";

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
  // jsdom 的 Range 没有 getClientRects；嵌套 CM6 视图的 measure 会调用它，
  // 缺失时抛未捕获异常并让整个 run 失败。
  if (typeof Range !== "undefined" && !("getClientRects" in Range.prototype)) {
    Object.defineProperty(
      Range.prototype as unknown as { getClientRects: () => DOMRectList },
      "getClientRects",
      { value: () => [] as unknown as DOMRectList },
    );
  }
}

interface WidgetLike {
  toDOM(): HTMLElement;
}

function widgetOf(deco: { value: Decoration }): WidgetLike {
  return deco.value.spec.widget as unknown as WidgetLike;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 30));

/**
 * 模拟真实失焦：焦点移到容器外（jsdom 里 dispatchEvent 不会自动移焦点，且
 * CM6 的 updateState 会把焦点抢回仍挂着的 contentDOM）。
 */
function blurOutOf(nested: EditorView): void {
  const outside = document.createElement("input");
  document.body.appendChild(outside);
  outside.focus();
  nested.dom.dispatchEvent(new FocusEvent("blur", { bubbles: true, relatedTarget: outside }));
}

describe("columns decoration", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    parent?.remove();
    resetDecorationGuards();
  });

  function createEditor(doc: string): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
  }

  function placeCursor(pos: number): void {
    view.dispatch({ selection: { anchor: pos } });
    view.requestMeasure();
  }

  it("把 `::: {.col-2}` 渲染成两栏 widget", () => {
    const doc = "::: {.col-2}\n左\n\n右\n:::";
    view = createEditor(doc);
    placeCursor(doc.length);

    const columns = view.dom.querySelector('[data-testid="cm-columns"]');
    expect(columns).not.toBeNull();
    expect(columns?.classList.contains("cm-columns-2")).toBe(true);
    expect(columns?.querySelectorAll(".cm-column")).toHaveLength(2);
  });

  it("非活跃块隐藏原始 `:::` 标记", () => {
    const doc = "::: {.col-2}\n左\n\n右\n:::";
    view = createEditor(doc);
    placeCursor(doc.length);

    const text = view.dom.querySelector(".cm-content")?.textContent ?? "";
    expect(text).not.toContain(":::");
    expect(text).not.toContain("{.col-2}");
    expect(text).toContain("左");
    expect(text).toContain("右");
  });

  it("空块也渲染 N 个占位栏", () => {
    const doc = "::: {.col-3}\n:::";
    view = createEditor(doc);
    placeCursor(doc.length);

    const columns = view.dom.querySelector('[data-testid="cm-columns"]');
    expect(columns?.querySelectorAll(".cm-column")).toHaveLength(3);
  });

  it("声明 cols: 时按百分比分配栏宽", () => {
    const doc = "::: {.col-2 cols:40,60}\n左\n\n右\n:::";
    const decos = createColumnsDecorations(doc);
    expect(decos).toHaveLength(1);
    const dom = widgetOf(decos[0]).toDOM();
    const cols = dom.querySelectorAll<HTMLElement>(".cm-column");
    expect(cols[0]?.style.flex).toBe("0 0 calc(40% - 8px)");
    expect(cols[1]?.style.flex).toBe("0 0 calc(60% - 8px)");
  });

  it("未声明 cols: 时等分", () => {
    const doc = "::: {.col-2}\n左\n\n右\n:::";
    const decos = createColumnsDecorations(doc);
    const dom = widgetOf(decos[0]).toDOM();
    const cols = dom.querySelectorAll<HTMLElement>(".cm-column");
    expect(cols[0]?.style.flex).toBe("0 0 calc(50% - 8px)");
    expect(cols[1]?.style.flex).toBe("0 0 calc(50% - 8px)");
  });

  it("忽略没有 .col-N 的围栏 div", () => {
    expect(createColumnsDecorations("::: {.note}\n内容\n:::").length).toBe(0);
    expect(createColumnsDecorations("普通段落").length).toBe(0);
    // 未闭合的围栏不渲染。
    expect(createColumnsDecorations("::: {.col-2}\n左").length).toBe(0);
  });

  it("保留文档值（widget 只影响视图）", () => {
    const doc = "::: {.col-2}\n左\n\n右\n:::";
    view = createEditor(doc);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("点击栏正文开嵌套编辑器，提交写回源码", async () => {
    const doc = "::: {.col-2}\n左\n\n右\n:::";
    view = createEditor(doc);
    placeCursor(doc.length);

    const body = view.dom.querySelector<HTMLElement>(
      '.cm-column[data-col="0"] .cm-column-body',
    );
    expect(body).not.toBeNull();
    body?.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );

    const el = view.dom.querySelector('[data-testid="cm-column-editor"]');
    expect(el).not.toBeNull();
    const nested = EditorView.findFromDOM(el as HTMLElement);
    expect(nested).not.toBeNull();
    expect(nested?.state.doc.toString()).toBe("左");

    nested?.dispatch({ changes: { from: 0, to: 1, insert: "新左" } });
    // 失焦提交：嵌套视图失去焦点即落定。
    blurOutOf(nested!);
    await nextFrame();

    expect(view.state.doc.toString()).toContain("新左");
  });
});

/**
 * 分栏内容区斜杠上下文（#742）。
 *
 * 嵌套视图自带 `slashKeymap()`：键入 `/` 由它自己处理（查询模式，替换 `/query`）；
 * 「+」手柄走非查询模式（在光标处零宽插入）。命令集与单元格同款行内过滤，这里
 * 注入确定性命令验证写回与 commit 落点。
 */
describe("columns editor slash context (#742)", () => {
  let parent: HTMLElement;
  let view: EditorView;

  /** 已是 commit 规范形的文档：空编辑 commit 后逐字节不变。 */
  const DOC = "::: {.col-2}\n\n左\n\n右\n\n:::";

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    parent?.remove();
    resetDecorationGuards();
  });

  function createEditor(doc: string): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations(), slashKeymap()],
      }),
    });
  }

  /** 走真实入口：按压栏正文打开嵌套编辑器。 */
  function openEditor(): EditorView {
    const body = view.dom.querySelector<HTMLElement>(
      '.cm-column[data-col="0"] .cm-column-body',
    );
    expect(body).not.toBeNull();
    body?.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    const el = view.dom.querySelector('[data-testid="cm-column-editor"]');
    expect(el).not.toBeNull();
    return EditorView.findFromDOM(el as HTMLElement) as EditorView;
  }

  /** 确定性行内命令：insert 固定文本，不依赖媒体选择器。 */
  const inlineCommand: SlashCommand = {
    id: "test-inline",
    label: "测试行内",
    inline: true,
    insert: () => ({ from: 0, to: 0, text: "测试片段" }),
  };

  it("斜杠触发：词首输入 / 打开菜单、焦点留在嵌套视图、文档逐字节不变", () => {
    view = createEditor(DOC);
    const nested = openEditor();
    expect(nested.state.doc.toString()).toBe("左");

    // 光标移到词首（行首）再键入 /：斜杠菜单只在词首触发，与正文同款。
    nested.dispatch({ selection: { anchor: 0 } });
    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "/",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(view.dom.querySelectorAll(".mdb-slash-menu")).toHaveLength(1);
    expect(document.activeElement).toBe(nested.contentDOM);
    // 过滤词活在嵌套文档里，主文档不动。
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it("斜杠模式：applyText 替换 /query，commit 后源码含插入值、其余字节不变", async () => {
    view = createEditor(DOC);
    const nested = openEditor();
    nested.dispatch({ selection: { anchor: 0 } });
    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "/",
        bubbles: true,
        cancelable: true,
      }),
    );

    // 键入 / 后菜单由嵌套视图自己的 slashKeymap 打开（查询模式）。
    expect(isSlashMenuOpen(nested)).toBe(true);
    // 首行是「标题」分组入口（有子菜单），移到下一行 leaf 再应用。
    slashMenuSelectNext(nested);
    expect(slashMenuApply(nested)).toBe(true);
    expect(nested.state.doc.toString()).toBe("> 左");

    blurOutOf(nested);
    await nextFrame();
    expect(view.state.doc.toString()).toBe("::: {.col-2}\n\n> 左\n\n右\n\n:::");
  });

  it("Esc 取消：嵌套文档回滚到打开前，无 / 残留", () => {
    view = createEditor(DOC);
    const nested = openEditor();
    nested.dispatch({ selection: { anchor: 0 } });
    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "/",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(isSlashMenuOpen(nested)).toBe(true);
    expect(slashMenuClose(nested)).toBe(true);
    expect(nested.state.doc.toString()).toBe("左");
    expect(nested.state.doc.toString()).not.toContain("/");
  });

  it("把手模式：applyText 在光标处零宽插入（无斜杠可替换）", async () => {
    view = createEditor(DOC);
    const nested = openEditor();
    nested.dispatch({ selection: { anchor: 1 } });

    openColumnContextMenu(view, nested, nested.dom, [inlineCommand]);
    expect(slashMenuApply(view)).toBe(true);
    expect(nested.state.doc.toString()).toBe("左测试片段");

    blurOutOf(nested);
    await nextFrame();
    expect(view.state.doc.toString()).toBe(
      "::: {.col-2}\n\n左测试片段\n\n右\n\n:::",
    );
  });

  it("「+」手柄：点击打开同一菜单（把手模式），焦点留在嵌套视图", () => {
    view = createEditor(DOC);
    const handle = view.dom.querySelector<HTMLElement>(
      ".cm-columns-add-handle",
    );
    expect(handle).not.toBeNull();
    handle?.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );

    expect(view.dom.querySelectorAll(".mdb-slash-menu")).toHaveLength(1);
    const el = view.dom.querySelector('[data-testid="cm-column-editor"]');
    expect(el).not.toBeNull();
    const nested = EditorView.findFromDOM(el as HTMLElement) as EditorView;
    expect(document.activeElement).toBe(nested.contentDOM);
    // 把手模式无斜杠可回滚：Esc 不改嵌套文档。
    expect(slashMenuClose(view)).toBe(true);
    expect(nested.state.doc.toString()).toBe("左");
    expect(nested.state.doc.toString()).not.toContain("/");
  });
});
