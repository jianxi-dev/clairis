/**
 * #2383 回归：编辑态高亮块头部（emoji 与标题）间距对齐预览态。
 *
 * 预览态 `.preview-content .callout-title` 用 `gap: 0.5em`；编辑态
 * `.cm-content .cm-callout-header` 曾写 `gap: 0`，导致图标与标题贴死。
 *
 * jsdom 不加载 editor.css，因此注入从 editor.css 读出的真实规则再取计算样式，
 * 让「CSS 里就是 0」这个回归真的能变红。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";

const EDITOR_CSS = readFileSync(
  resolve(__dirname, "../../styles/editor.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** 取 `.cm-content .cm-callout-header { ... }` 规则体（含多行选择器前缀）。 */
function calloutHeaderRuleBody(): string {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of EDITOR_CSS.matchAll(re)) {
    const selectors = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectors.includes(".cm-content .cm-callout-header")) return m[2];
  }
  throw new Error("editor.css 缺少 .cm-content .cm-callout-header 规则");
}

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

describe("#2383 编辑态高亮块头部间距", () => {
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

  function mount(): void {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "> [!NOTE] 标题\n> 内容",
        extensions: [markdown(), editorDecorations()],
      }),
    });
    // 光标在高亮块外，卡片 widget 才渲染。
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.requestMeasure();
  }

  it("CSS 规则声明 gap: 0.5em（与预览态一致）", () => {
    expect(calloutHeaderRuleBody()).toMatch(/gap:\s*0\.5em/);
  });

  it("计算样式生效：头部 gap 为 0.5em", () => {
    mount();
    const header = view.dom.querySelector<HTMLElement>(".cm-callout-header");
    expect(header).not.toBeNull();

    // jsdom 不加载 editor.css；注入从 editor.css 读出的真实规则。
    const style = document.createElement("style");
    style.textContent = `.cm-content .cm-callout-header{${calloutHeaderRuleBody()}}`;
    document.head.appendChild(style);
    try {
      expect(getComputedStyle(header!).gap).toBe("0.5em");
    } finally {
      style.remove();
    }
  });
});
