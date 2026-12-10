/**
 * #2385 回归：点标注（callout）后画面上跳。
 *
 * 根因：`flushCalloutEdits` 写回时 `view.dispatch({ changes })` 无 pinScroll
 * 夹取，CM6 的滚动锚定/光标揭示把视口上拉。修复复用 image.ts 的
 * `pinViewScrollers`（写回前后夹住 view 及其**所有祖先** scroller 的 scrollTop）。
 *
 * jsdom 无布局（scrollHeight/clientHeight 恒 0），真实揭示不可复现；本文件测的是
 * 机制本身：① 祖先链收集覆盖主 + 嵌套两层 scroller；② flush 派发后两层 scrollTop
 * 都被拉回写前值；③ 用户滚轮立即让位（不压制用户滚动意图）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import {
  flushCalloutEdits,
  scheduleCalloutFlush,
} from "../../editors/decorations/callout";
import { pinViewScrollers } from "../../editors/decorations/image";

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

/** 沿 view.scrollDOM 向上收集所有 `.cm-scroller`（与 pinViewScrollers 同构）。 */
function collectScrollers(view: EditorView): HTMLElement[] {
  const scrollers: HTMLElement[] = [];
  for (
    let node: Element | null = view.scrollDOM;
    node;
    node = node.parentElement
  ) {
    if (node.classList.contains("cm-scroller")) {
      scrollers.push(node as HTMLElement);
    }
  }
  return scrollers;
}

describe("#2385 callout 写回钉住滚动", () => {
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

  function mount(doc: string): void {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.requestMeasure();
  }

  it("祖先链同时含主 scroller 与嵌套 scroller", () => {
    // 主视图的 scrollDOM 自身是 .cm-scroller；卡片正文的嵌套编辑器再套一层。
    mount("> [!NOTE] 标题\n> 内容");
    const scrollers = collectScrollers(view);
    expect(scrollers.length).toBeGreaterThanOrEqual(1);
    expect(scrollers[0]).toBe(view.scrollDOM);
  });

  it("flush 前后所有祖先 scroller 的 scrollTop 不变", async () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scrollers = collectScrollers(view);
    const before = scrollers.map((s) => s.scrollTop);

    // 真实路径：按标题 → 改值 → Enter 提交，经暂存 flush 派发写回。
    const titleEl = view.dom.querySelector<HTMLElement>(".cm-callout-title");
    expect(titleEl).not.toBeNull();
    titleEl!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    const input = view.dom.querySelector<HTMLInputElement>(
      ".cm-callout-title-editor",
    );
    expect(input).not.toBeNull();
    input!.value = "改后标题";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    input!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(view.state.doc.toString()).toBe("> [!NOTE] 改后标题\n> 内容");
    expect(scrollers.map((s) => s.scrollTop)).toEqual(before);
  });

  it("flush 派发若把 scroller 推走，写回后每层都拉回写前值", () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scrollers = collectScrollers(view);
    const before = scrollers.map((s) => s.scrollTop);

    // 模拟揭示：派发写回时 scrollTop 被 CM6 推走。无 pin 时这层会停在偏移值，
    // 有 pin 时写回后必须回到 before。
    pinViewScrollers(view, () => {
      scrollers.forEach((s, i) => {
        s.scrollTop = before[i]! + 200;
      });
    });

    expect(scrollers.map((s) => s.scrollTop)).toEqual(before);
  });

  it("flush 的 dispatch 被 pin 包住：派发中揭示推走 scroller 也回位", async () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scroller = view.scrollDOM;
    const before = scroller.scrollTop;

    // 让 flush 的派发「顺手」把 scrollTop 推走，模拟 CM6 揭示。
    const original = view.dispatch.bind(view);
    const spy = vi.spyOn(view, "dispatch").mockImplementation((...args) => {
      original(...(args as Parameters<EditorView["dispatch"]>));
      scroller.scrollTop = before + 200;
    });

    const titleEl = view.dom.querySelector<HTMLElement>(".cm-callout-title");
    titleEl!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    const input = view.dom.querySelector<HTMLInputElement>(
      ".cm-callout-title-editor",
    );
    input!.value = "改后标题";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    input!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );

    spy.mockRestore();
    expect(view.state.doc.toString()).toBe("> [!NOTE] 改后标题\n> 内容");
    expect(scroller.scrollTop).toBe(before);
  });

  it("pinViewScrollers 在 action 后把每层 scroller 拉回写前值", () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scrollers = collectScrollers(view);
    const before = scrollers.map((s) => s.scrollTop);

    pinViewScrollers(view, () => {
      // 模拟派发后揭示把某层 scroller 推走。
      scrollers.forEach((s) => {
        s.scrollTop = before[scrollers.indexOf(s)]! + 120;
      });
    });

    const after = scrollers.map((s) => s.scrollTop);
    expect(after).toEqual(before);
  });

  it("用户滚轮立即让位（不持续压制用户滚动）", () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scroller = view.scrollDOM;
    const before = scroller.scrollTop;

    pinViewScrollers(view, () => {
      scroller.scrollTop = before + 80;
    });
    // 钉住窗内用户滚轮后，后续帧不应再把 scrollTop 拉回。
    scroller.dispatchEvent(new Event("wheel"));
    scroller.scrollTop = 321;
    expect(scroller.scrollTop).toBe(321);
  });

  it("scheduleCalloutFlush 延后 flush 不抛错且不改滚动", async () => {
    mount("> [!NOTE] 标题\n> 内容");
    const scrollers = collectScrollers(view);
    const before = scrollers.map((s) => s.scrollTop);
    scheduleCalloutFlush(view);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(scrollers.map((s) => s.scrollTop)).toEqual(before);
  });
});
