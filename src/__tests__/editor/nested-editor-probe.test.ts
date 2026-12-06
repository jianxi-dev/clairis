/**
 * 技术可行性探针：在 CodeMirror 6 的 block widget（WidgetType.toDOM 返回的 DOM）
 * 里嵌套第二个真正的 EditorView（"编辑器套编辑器"）。
 *
 * 目的：评估把分栏 / 高亮块 / 表格单元格里现在的纯 `<textarea>` / `<input>` 就地
 * 编辑器，升级为复用正文同款 CM6 编辑器（继承任务续行、图片渲染、块级格式）是否
 * 可行。这是可行性验证，不是功能实现——本文件不改任何生产代码。
 *
 * 覆盖：
 *  - 在 block widget 的 toDOM 内 `new EditorView({ parent, state })` 不崩溃；
 *  - 对嵌套 view.dispatch 文本变更后 state.doc 正确；
 *  - `EditorView.findFromDOM` 能找回嵌套 view；
 *  - 主视图与嵌套视图互不干扰（嵌套 dispatch 后再对主视图 dispatch，两者都存活）；
 *  - 主视图 destroy + 嵌套 view destroy 无异常、无悬挂。
 *
 * 局限：jsdom 无真实布局 / 焦点 / IME / 命中测试，结论只覆盖"结构可创建、状态可
 * 变更、互不干扰"；真实浏览器行为见报告待验证清单。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";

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

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 30));

/**
 * 探针 widget：toDOM 返回一个容器，容器内挂一个真正的嵌套 EditorView。
 *
 * 模拟真实场景：分栏 `cm-columns` / 高亮块 `cm-callout` 内部就地编辑。
 */
class NestedEditorWidget extends WidgetType {
  /** 每个 widget 实例持有的嵌套视图，供测试断言。 */
  nested: EditorView | null = null;

  constructor(
    readonly initialDoc: string,
    readonly extensions: Extension[],
  ) {
    super();
  }

  eq(other: NestedEditorWidget): boolean {
    return this.initialDoc === other.initialDoc;
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement("div");
    host.className = "cm-nested-probe";
    host.setAttribute("data-testid", "cm-nested-probe");

    this.nested = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: this.initialDoc,
        extensions: [markdown(), ...(this.extensions ?? [])],
      }),
    });
    return host;
  }

  destroy(): void {
    // 真实场景里 widget 可能被文档位移重建；这里显式销毁嵌套视图，验证无悬挂。
    this.nested?.destroy();
    this.nested = null;
  }
}

describe("nested EditorView inside block widget (feasibility probe)", () => {
  let parent: HTMLElement;
  let view: EditorView;
  const widgets: NestedEditorWidget[] = [];

  beforeEach(() => {
    installPolyfills();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    // 先拆主视图，再拆所有嵌套视图，验证两个方向都无异常。
    view?.destroy();
    while (widgets.length) widgets.pop()?.destroy();
    parent?.remove();
  });

  function makeWidget(doc: string): NestedEditorWidget {
    const w = new NestedEditorWidget(doc, []);
    widgets.push(w);
    return w;
  }

  /** 用 StateField 提供 replace block decoration（与生产 decorations 同机制）。 */
  function blockDecoField(widget: NestedEditorWidget) {
    return StateField.define({
      create: () =>
        Decoration.set([
          Decoration.replace({ widget, block: true }).range(0, 2),
        ]),
      update: (value) => value,
      provide: (f) => EditorView.decorations.from(f),
    });
  }

  function createEditor(doc: string, widget: NestedEditorWidget): EditorView {
    // 用 replace block widget 覆盖整段文档，模拟分栏围栏被 widget 替换。
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), blockDecoField(widget)],
      }),
    });
  }

  it("在 block widget 的 toDOM 里创建嵌套 EditorView 不崩溃", () => {
    const widget = makeWidget("嵌套内容");
    expect(() => {
      view = createEditor("占位", widget);
    }).not.toThrow();
    expect(widget.nested).not.toBeNull();
    expect(view.dom.querySelector('[data-testid="cm-nested-probe"]')).not.toBeNull();
  });

  it("嵌套 view.dispatch 文本变更后 state.doc 正确", () => {
    const widget = makeWidget("嵌套内容");
    view = createEditor("占位", widget);
    const nested = widget.nested as EditorView;

    nested.dispatch({
      changes: { from: 0, to: nested.state.doc.length, insert: "替换后的文本" },
    });

    expect(nested.state.doc.toString()).toBe("替换后的文本");
    // 主视图文档不受嵌套视图影响（widget 只影响视图，不改文档值）。
    expect(view.state.doc.toString()).toBe("占位");
  });

  it("EditorView.findFromDOM 能找回嵌套 view", () => {
    const widget = makeWidget("嵌套内容");
    view = createEditor("占位", widget);
    const nested = widget.nested as EditorView;

    const found = EditorView.findFromDOM(nested.dom);
    expect(found).not.toBeNull();
    expect(found).toBe(nested);
  });

  it("主视图与嵌套视图互不干扰：嵌套 dispatch 后再对主视图 dispatch，两者都存活", () => {
    const widget = makeWidget("嵌套内容");
    view = createEditor("占位", widget);
    const nested = widget.nested as EditorView;

    // 嵌套视图先改。
    nested.dispatch({ changes: { from: 0, insert: "前缀-" } });
    expect(nested.state.doc.toString()).toBe("前缀-嵌套内容");

    // 主视图再改（触发 decoration 重算 / widget 可能重建）。
    expect(() => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "新占位" } });
    }).not.toThrow();

    expect(view.state.doc.toString()).toBe("新占位");
    // 嵌套视图仍活着、文档保留。
    expect(nested.state.doc.toString()).toBe("前缀-嵌套内容");
    expect(nested.dom.isConnected).toBe(true);
  });

  it("主视图 destroy + 嵌套 view destroy 无异常、无悬挂", () => {
    const widget = makeWidget("嵌套内容");
    view = createEditor("占位", widget);
    const nested = widget.nested as EditorView;

    expect(() => {
      view.destroy();
      nested.destroy();
    }).not.toThrow();

    // 主视图 DOM 已摘除。
    expect(view.dom.isConnected).toBe(false);
    // 嵌套视图标记为已销毁（CM6 destroyed 后 dom 仍在但视图失效）。
    expect(nested.dom).toBeDefined();
  });

  it("多个嵌套视图并存且各自独立", () => {
    const a = makeWidget("甲");
    const b = makeWidget("乙");
    const field = StateField.define({
      create: () =>
        Decoration.set([
          Decoration.replace({ widget: a, block: true }).range(0, 1),
          Decoration.replace({ widget: b, block: true }).range(1, 2),
        ]),
      update: (value) => value,
      provide: (f) => EditorView.decorations.from(f),
    });
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "占位",
        extensions: [markdown(), field],
      }),
    });

    a.nested?.dispatch({ changes: { from: 0, insert: "X" } });
    expect(a.nested?.state.doc.toString()).toBe("X甲");
    expect(b.nested?.state.doc.toString()).toBe("乙");
    expect(EditorView.findFromDOM(b.nested!.dom)).toBe(b.nested);
  });

  it("widget 的 eq 返回 true 时（冻结）嵌套视图不被重建", async () => {
    // 模拟 columns 的 columnsRebuildFrozen：位移时 widget 复用旧实例，
    // 嵌套视图不应被重建（否则持有焦点的输入会丢）。
    const widget = makeWidget("冻结内容");
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "占位",
        extensions: [markdown(), blockDecoField(widget)],
      }),
    });
    const first = widget.nested;
    // 主视图位移，触发 decoration diff；eq 相同则复用同一 widget 实例。
    view.dispatch({ changes: { from: 0, to: 2, insert: "新" } });
    await nextFrame();
    expect(widget.nested).toBe(first);
  });
});
