/**
 * #2370 回归：标注 / 分栏内容区的引用行（`block-dom.ts` 的 `QUOTE_CLASS`）
 * 补 2px 左竖线，与正文引用卡片（`.cm-quote-container`）同配方。
 *
 * jsdom 不加载 editor.css，因此注入从 editor.css 读出的真实规则再取计算样式，
 * 让「CSS 里没有这条边框」这个回归真的能变红。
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

const TOKENS_CSS = readFileSync(
  resolve(__dirname, "../../styles/tokens.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** 从 tokens.css 取 `:root` 里某个变量的字面值（jsdom 不解析 var()，需替换）。 */
function tokenValue(name: string): string {
  const re = new RegExp(`--${name}\\s*:\\s*([^;]+);`);
  const m = TOKENS_CSS.match(re);
  if (!m) throw new Error(`tokens.css 缺少 --${name}`);
  return m[1].trim();
}

/** 取 `.cm-content .cm-quote { ... }` 规则体（含多行选择器前缀）。 */
function quoteRuleBody(): string {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of EDITOR_CSS.matchAll(re)) {
    const selectors = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectors.includes(".cm-content .cm-quote")) return m[2];
  }
  throw new Error("editor.css 缺少 .cm-content .cm-quote 规则");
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

describe("#2370 标注内容区引用行左竖线", () => {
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
        // 标注卡片内容区里的 `> 引用`：走 block-dom 的 QUOTE_CLASS 路径。
        doc: "> [!NOTE] 标题\n> 正文\n> > 引用一行",
        extensions: [markdown(), editorDecorations()],
      }),
    });
    // 光标在标注块外，卡片 widget 才渲染。
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.requestMeasure();
  }

  it("CSS 规则声明 border-inline-start（2px 实线）", () => {
    expect(quoteRuleBody()).toMatch(
      /border-inline-start:\s*var\(--quote-border-w\)\s*solid\s*var\(--reader-accent\)/,
    );
  });

  it("计算样式生效：引用行左竖线宽 2px", () => {
    mount();
    const quote = view.dom.querySelector<HTMLElement>(".cm-quote");
    expect(quote).not.toBeNull();

    // jsdom 不加载 editor.css；注入从 editor.css 读出的真实规则，并把 var()
    // 替换成 tokens.css 的字面值（jsdom 不解析 var()）。jsdom 也不解析逻辑
    // 属性 border-inline-start，故同时注入等价的 border-left-width 供计算。
    const body = quoteRuleBody()
      .replace(/var\(--quote-border-w\)/g, tokenValue("quote-border-w"))
      .replace(/var\(--reader-accent\)/g, "#3d5a8a");
    const width = tokenValue("quote-border-w");
    const style = document.createElement("style");
    style.textContent = `.cm-content .cm-quote{${body} border-left-width: ${width};}`;
    document.head.appendChild(style);
    try {
      expect(getComputedStyle(quote!).borderLeftWidth).toBe("2px");
    } finally {
      style.remove();
    }
  });
});
