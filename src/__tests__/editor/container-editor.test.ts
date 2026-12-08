/**
 * 容器内嵌套编辑器基础层测试。
 *
 * 被测对象是 `openContainerEditor` 原语：在给定宿主 DOM 内创建一个真正的嵌套
 * CM6 `EditorView`，文档为该容器内容 Markdown，并把视图 DOM 挂进宿主。机制照抄
 * `nested-editor-probe.test.ts` 已验证可行的做法（StateField + `decorations.from`，
 * 不用 `EditorView.decorations.of` 静态 facet）。
 *
 * 覆盖：
 *  - 创建后宿主内出现嵌套视图 DOM，`getView()` 句柄可用、文档正确；
 *  - 嵌套视图 dispatch 后 `commit()` 返回当前文档；
 *  - `onChange` 实时回调在文档变更时触发；
 *  - `destroy()` 拆视图并摘掉宿主内的 DOM，`isOpen()` 转 false，重复调用幂等；
 *  - `disable` 透传：`buildDecorationSet` 跳过 `"columns"` 与 `"frontmatterHide"`。
 *
 * 局限：jsdom 无真实布局 / 焦点 / IME / 命中测试，只覆盖结构、状态与销毁；真实
 * 浏览器行为（焦点、输入法、嵌套视图与主视图的事件边界）是后续票的验收范围。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
  type EditorDecorationsOptions,
} from "../../editors/decorations";
import {
  buildContainerEditorExtensions,
  openContainerEditor,
} from "../../editors/container-editor";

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

describe("openContainerEditor", () => {
  let host: HTMLElement;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    resetDecorationGuards();
  });

  it("在宿主内创建嵌套 EditorView 并挂上 DOM", () => {
    const handle = openContainerEditor({
      host,
      doc: "嵌套内容",
      extensions: [markdown()],
    });

    expect(handle.isOpen()).toBe(true);
    const view = handle.getView();
    expect(view).toBeInstanceOf(EditorView);
    expect(view.dom.parentElement).toBe(host);
    expect(host.querySelector(".cm-editor")).not.toBeNull();
    expect(view.state.doc.toString()).toBe("嵌套内容");
    expect(EditorView.findFromDOM(view.dom)).toBe(view);
  });

  it("commit() 返回嵌套视图当前文档", () => {
    const handle = openContainerEditor({
      host,
      doc: "初值",
      extensions: [markdown()],
    });
    const view = handle.getView();

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "改后" },
    });

    expect(handle.commit()).toBe("改后");
  });

  it("onChange 实时回调在文档变更时触发", () => {
    const onChange = vi.fn();
    const handle = openContainerEditor({
      host,
      doc: "初值",
      extensions: [markdown()],
      onChange,
    });
    const view = handle.getView();

    view.dispatch({ changes: { from: 2, insert: "!" } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("初值!");
    expect(handle.commit()).toBe("初值!");
  });

  it("destroy() 拆视图并摘掉宿主内 DOM，isOpen() 转 false", () => {
    const handle = openContainerEditor({
      host,
      doc: "内容",
      extensions: [markdown()],
    });
    const view = handle.getView();

    handle.destroy();

    expect(handle.isOpen()).toBe(false);
    expect(view.dom.isConnected).toBe(false);
    expect(host.querySelector(".cm-editor")).toBeNull();
    expect(host.childNodes).toHaveLength(0);
  });

  it("重复 destroy() 幂等", () => {
    const handle = openContainerEditor({
      host,
      doc: "内容",
      extensions: [markdown()],
    });

    expect(() => {
      handle.destroy();
      handle.destroy();
    }).not.toThrow();
    expect(handle.isOpen()).toBe(false);
  });

  it("focus() 可调用（jsdom 不实现 CM6 焦点管理，只验证不抛错）", () => {
    const handle = openContainerEditor({
      host,
      doc: "内容",
      extensions: [markdown()],
    });

    expect(() => handle.focus()).not.toThrow();
    handle.destroy();
  });
});

describe("EditorDecorationsOptions.disable", () => {
  let parent: HTMLElement;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
    resetDecorationGuards();
  });

  function createEditor(doc: string, options?: EditorDecorationsOptions) {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations(options)],
      }),
    });
  }

  const DOC = [
    "---",
    "title: 隐藏我",
    "---",
    "",
    "::: {.col-2}",
    "甲",
    "",
    "乙",
    "",
    ":::",
    "",
    "正文",
  ].join("\n");

  it("disable 缺省时按原样装配（frontmatter 隐藏 + 分栏 widget 都出现）", () => {
    const view = createEditor(DOC, { frontmatterHide: { hide: true } });
    view.requestMeasure();

    // frontmatter 被隐藏：整块由 replace 装饰覆盖，源码不出现在可见层。
    expect(view.dom.textContent).not.toContain("title: 隐藏我");
    // 分栏围栏被 widget 替换成布局容器。
    expect(view.dom.querySelector(".cm-columns")).not.toBeNull();
    view.destroy();
  });

  it("disable 含 frontmatterHide 时不隐藏 frontmatter 源码", () => {
    const view = createEditor(DOC, {
      disable: new Set(["frontmatterHide"]),
      frontmatterHide: { hide: true },
    });
    view.requestMeasure();

    expect(view.dom.textContent).toContain("title: 隐藏我");
    view.destroy();
  });

  it("disable 含 columns 时不渲染分栏 widget", () => {
    const view = createEditor(DOC, { disable: new Set(["columns"]) });
    view.requestMeasure();

    expect(view.dom.querySelector(".cm-columns")).toBeNull();
    // 分栏围栏源码保持可见（未被 widget 替换）。
    expect(view.dom.textContent).toContain("::: {.col-2}");
    view.destroy();
  });

  it("disable 同时含两者时两者都被跳过", () => {
    const view = createEditor(DOC, {
      disable: new Set(["columns", "frontmatterHide"]),
      frontmatterHide: { hide: true },
    });
    view.requestMeasure();

    expect(view.dom.querySelector(".cm-columns")).toBeNull();
    expect(view.dom.textContent).toContain("title: 隐藏我");
    view.destroy();
  });
});

describe("嵌套编辑器装饰（buildContainerEditorExtensions）", () => {
  let host: HTMLElement;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    resetDecorationGuards();
  });

  it("分栏在嵌套视图里渲染成布局容器（不显示 `:::` 源码）", () => {
    const handle = openContainerEditor({
      host,
      doc: "::: {.col-2}\n左栏\n\n右栏\n:::",
      extensions: buildContainerEditorExtensions(),
    });
    const view = handle.getView();
    view.requestMeasure();

    const columns = view.dom.querySelector(".cm-columns");
    expect(columns).not.toBeNull();
    expect(columns?.querySelectorAll(".cm-column")).toHaveLength(2);
    expect(view.dom.textContent).not.toContain(":::");
    handle.destroy();
  });

  it("引用卡片不在嵌套视图里递归（`> ` 行保持源码）", () => {
    const handle = openContainerEditor({
      host,
      doc: "> 引用一行",
      extensions: buildContainerEditorExtensions(),
    });
    const view = handle.getView();
    view.requestMeasure();

    expect(view.dom.querySelector(".cm-quote-container")).toBeNull();
    handle.destroy();
  });
});

/**
 * 嵌套视图里的表格：单元格按压必须经 `view.dom` 委托收到（widget 在 mousedown
 * 捕获期被 CM6 重建，逐节点监听器随旧节点分离）。这是 bug4 的回归契约。
 */
describe("嵌套视图里的表格单元格", () => {
  let host: HTMLElement;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    resetDecorationGuards();
  });

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 40));
  }

  it("按压单元格后松手打开单元格输入层", async () => {
    const handle = openContainerEditor({
      host,
      doc: "| A | B |\n| --- | --- |\n| 甲 | 乙 |",
      extensions: buildContainerEditorExtensions(),
    });
    const view = handle.getView();
    view.requestMeasure();

    const cell = view.dom.querySelector<HTMLElement>(
      'td[data-row="0"][data-col="0"]',
    );
    expect(cell).not.toBeNull();

    cell!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await nextFrame();

    expect(
      view.dom.querySelector(".cm-table-cell-input"),
    ).not.toBeNull();
    handle.destroy();
  });
});
