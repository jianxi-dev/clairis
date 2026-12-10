/**
 * #2384：标注（callout）颜色弹窗定位回归。
 *
 * 触发路径与真实使用一致：pointerdown 落在 `.cm-callout` 卡片（非控件）→
 * floatingToolbar 的 showCalloutBar → createCalloutBar → 点击「颜色」按钮 →
 * openColorPopup 写 `wrap.style.left`。断言走内联样式（jsdom 不排版）。
 *
 * 三条断言：水平居中于按钮、右缘 clamp、左缘 clamp。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import { floatingToolbar } from "../../editors/orchestration/floating-toolbar";

const DOC = "> [!NOTE] 标题\n> 正文";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
}

const VIEWPORT = 1000;
const PANEL_WIDTH = 232;

/** 恢复被 stub 的 getBoundingClientRect。 */
let originalGBCR: typeof Element.prototype.getBoundingClientRect;

beforeEach(() => {
  originalGBCR = Element.prototype.getBoundingClientRect;
  // jsdom 视口默认 1024；固定成 1000 让 clamp 边界可预期。
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: VIEWPORT,
  });
  Object.defineProperty(window, "innerHeight", {
    writable: true,
    configurable: true,
    value: 800,
  });
});

afterEach(() => {
  Element.prototype.getBoundingClientRect = originalGBCR;
  document.body.replaceChildren();
  resetDecorationGuards();
});

function rect(partial: Partial<Rect>): Rect {
  const left = partial.left ?? 0;
  const top = partial.top ?? 0;
  const width = partial.width ?? 0;
  const height = partial.height ?? 0;
  return {
    left,
    top,
    width,
    height,
    right: partial.right ?? left + width,
    bottom: partial.bottom ?? top + height,
  };
}

function stubRect(el: Element, r: Rect): void {
  el.getBoundingClientRect = () =>
    ({
      ...r,
      x: r.left,
      y: r.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

/** 打开颜色弹窗，返回面板元素。 */
async function openColorPopup(btnLeft: number): Promise<HTMLElement> {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: DOC,
      extensions: [markdown(), editorDecorations(), floatingToolbar()],
    }),
  });
  // 光标移出卡片，避免选区揭示压掉装饰。
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  view.requestMeasure();

  const card = view.dom.querySelector<HTMLElement>(".cm-callout");
  expect(card).not.toBeNull();

  // 卡片 rect：让「颜色」按钮落在指定左缘。
  stubRect(card!, rect({ left: btnLeft, top: 20, width: 200, height: 120 }));

  // 1) pointerdown 落在卡片空白区（非控件）→ 显示工具条。
  card!.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
  );

  const bar = document.querySelector<HTMLElement>('[data-testid="callout-color-bar"]');
  expect(bar).not.toBeNull();

  const colorButton = bar!.querySelector<HTMLElement>(
    '[data-testid="callout-color-entry"]',
  );
  expect(colorButton).not.toBeNull();

  // 2) 按钮 rect：宽 24，左缘 = 卡片左缘 + 20。
  const btnRect = rect({
    left: btnLeft + 20,
    top: 30,
    width: 24,
    height: 24,
  });
  stubRect(colorButton!, btnRect);

  // 3) 面板先入 DOM 再量宽（沿用现有「先渲染再定位」两段式）。
  colorButton!.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
  );
  colorButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  const panel = document.querySelector<HTMLElement>(
    '[data-testid="callout-color-panel"]',
  );
  expect(panel).not.toBeNull();
  // jsdom 无排版：offsetWidth 为 0，回落常量 232。
  Object.defineProperty(panel!, "offsetWidth", {
    writable: true,
    configurable: true,
    value: PANEL_WIDTH,
  });

  view.destroy();
  parent.remove();
  return panel!;
}

describe("callout 颜色弹窗定位（#2384）", () => {
  it("水平居中于「颜色」按钮", async () => {
    const panel = await openColorPopup(400);
    // 按钮中心 = 420 + 24/2 = 432；面板左缘 = 432 - 232/2 = 316。
    expect(panel.style.left).toBe("316px");
  });

  it("按钮贴近右缘时 clamp 在视口内", async () => {
    const panel = await openColorPopup(940);
    // 居中值 = 960 + 12 - 116 = 856；右缘 clamp = 1000 - 232 - 8 = 760。
    expect(panel.style.left).toBe("760px");
  });

  it("按钮贴近左缘时 clamp 到安全边距", async () => {
    const panel = await openColorPopup(0);
    // 居中值 = 20 + 12 - 116 = -84 → clamp 到 8。
    expect(panel.style.left).toBe("8px");
  });
});
