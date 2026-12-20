// #2834 任务编辑态：Tab 步长（2 空格/级）、Shift+Tab 移除一级、
// 行首退格先退层。真实 EditorView 键序驱动（QG-4）。
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { EditorState, EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  indentList,
  outdentList,
  smartBackspace,
} from "../../editors/smart-input";
import { normalizeTaskListIndent } from "../../lib/taskListIndent";

// jsdom 的 Range 没有 getClientRects；CM6 measure 的 rAF 回调会调用它，
// 缺少时以 unhandled error 拦下 vitest 退出码（见 callout-insert.test.ts）。
if (typeof Range !== "undefined" && !("getClientRects" in Range.prototype)) {
  Object.defineProperty(
    Range.prototype as unknown as { getClientRects: () => DOMRectList },
    "getClientRects",
    { value: () => [] as unknown as DOMRectList, configurable: true },
  );
}

function makeView(doc: string, cursorAt: number): EditorView {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(cursorAt),
    }),
    parent: host,
  });
  return view;
}

describe("#2834 Tab 步长（每级 2 空格）", () => {
  let view: EditorView | undefined;
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(async () => {
    // 清掉挂起的量测 rAF：jsdom 的 Range.getClientRects 未实现，延迟触发
    // 会记为 unhandled error 拦下退出码。destroy 后再等一拍，让已入队的
    // jsdom rAF（setTimeout 驱动）回调跑完。
    view?.destroy();
    view = undefined;
    await new Promise((r) => setTimeout(r, 30));
  });

  it("顶层任务行 Tab 插入 2 空格（原实现插 6 空格）", () => {
    view = makeView("- [ ] 任务一", 9);
    expect(indentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("  - [ ] 任务一");
  });

  it("二级任务行再 Tab 插到 4 空格", () => {
    view = makeView("  - [ ] 任务一", 11);
    expect(indentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("    - [ ] 任务一");
  });

  it("Tab 后光标落在 marker 之后（正文首，不在勾选框前）", () => {
    view = makeView("- [ ] 任务一", 9);
    indentList(view);
    // 新文本 "  - [ ] 任务一"：marker 段 = "  - [ ] "（2 缩进 + 6 marker），
    // 正文首 = 2 + 6 = 8
    expect(view.state.selection.main.head).toBe(8);
  });

  it("Shift+Tab 移除一级 2 空格", () => {
    view = makeView("  - [ ] 任务一", 3);
    expect(outdentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("- [ ] 任务一");
  });

  it("Shift+Tab 后正文中的光标随文本左移，继续输入不会插到 marker 前", () => {
    view = makeView("  - [ ] 任务一", 11);
    expect(outdentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("- [ ] 任务一");
    expect(view.state.selection.main.head).toBe(9);
  });

  it("选中多个同级任务按 Tab：逐行缩进并保留选区范围", () => {
    const doc = "- [ ] 父任务\n- [ ] 二号\n- [ ] 三号";
    view = makeView(doc, 0);
    view.dispatch({ selection: { anchor: 2, head: doc.length } });
    expect(indentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(
      "  - [ ] 父任务\n  - [ ] 二号\n  - [ ] 三号",
    );
    const sel = view.state.selection.main;
    expect(sel.to).toBeGreaterThan(sel.from);
    expect(sel.from).toBe(4);
    expect(sel.to).toBe(doc.length + 6);
  });

  it("选中多个同级任务按 Shift+Tab：逐行退一层并保留选区范围", () => {
    const doc = "  - [ ] 父任务\n  - [ ] 二号\n  - [ ] 三号";
    view = makeView(doc, 0);
    view.dispatch({ selection: { anchor: 4, head: doc.length } });
    expect(outdentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(
      "- [ ] 父任务\n- [ ] 二号\n- [ ] 三号",
    );
    const sel = view.state.selection.main;
    expect(sel.from).toBe(2);
    expect(sel.to).toBe(doc.length - 6);
  });

  it("顶层行 Shift+Tab 无缩进可移除（消费按键不合并）", () => {
    view = makeView("- [ ] 任务一", 3);
    expect(outdentList(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("- [ ] 任务一");
  });
});

describe("#2834 行首退格先退层", () => {
  let view: EditorView | undefined;
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(async () => {
    view?.destroy();
    view = undefined;
    await new Promise((r) => setTimeout(r, 30));
  });

  it("二级正文首退格 → 退为一级（不合并上一行，光标留在正文首）", () => {
    const doc = "- 上一行\n  - [ ] 子任务";
    const lineStart = doc.indexOf("  - [ ]");
    // 光标放在 marker 之后正文首（indentLen=2 + markerLen=6 → +8）
    view = makeView(doc, lineStart + 8);
    expect(smartBackspace(view)).toBe(true);
    const text = view.state.doc.toString();
    expect(text).toContain("- 上一行");
    expect(text).toContain("- [ ] 子任务");
    expect(text).not.toContain("  - [ ] 子任务");
    // 退层后正文首 = 新行首 + markerLen(6)，不再落到列 0 勾选框之前。
    const newLineStart = text.indexOf("- [ ] 子任务");
    expect(view.state.selection.main.head).toBe(newLineStart + 6);
  });

  it("顶级行首（marker 前）退格 → 保持既有合并路径不回归", () => {
    const doc = "- 上一行\n- [ ] 顶层任务";
    const lineStart = doc.indexOf("- [ ]");
    view = makeView(doc, lineStart);
    // 顶层无缩进可退：smartBackspace 不拦截（返回 false 走默认删除）
    expect(smartBackspace(view)).toBe(false);
  });
});

describe("normalizeTaskListIndent — 围栏代码块", () => {
  it("6 空格任务下的 6 空格围栏：fence 内 - [ ] 原样保留、不计深度", () => {
    const doc = "- [ ] a\n      - [ ] b\n      ```js\n      - [ ] c\n      ```";
    const { text, depthByLine } = normalizeTaskListIndent(doc);
    const lines = text.split("\n");
    // fence 开栏 / 内容 / 闭栏三行逐字不变（仍是 6 空格）。
    expect(lines[2]).toBe("      ```js");
    expect(lines[3]).toBe("      - [ ] c");
    expect(lines[4]).toBe("      ```");
    // fence 内行不进 depthByLine；fence 外的 b 仍是 depth 1。
    expect(depthByLine.has(3)).toBe(false);
    expect(depthByLine.get(1)).toBe(1);
    expect(depthByLine.get(0)).toBe(0);
  });

  it("fence 后同类任务行恢复归一化（fence 未吞掉后续列表）", () => {
    const doc =
      "- [ ] a\n      - [ ] b\n      ```js\n      - [ ] c\n      ```\n- [ ] d";
    const { text, depthByLine } = normalizeTaskListIndent(doc);
    const lines = text.split("\n");
    expect(lines[5]).toBe("- [ ] d");
    expect(depthByLine.get(5)).toBe(0);
  });

  it("未闭合围栏：从开栏到文末都原样保留", () => {
    const doc = "- [ ] a\n      - [ ] b\n      ```js\n      - [ ] c";
    const { text, depthByLine } = normalizeTaskListIndent(doc);
    expect(text.split("\n")[3]).toBe("      - [ ] c");
    expect(depthByLine.has(3)).toBe(false);
  });

  it("普通 ≤3 空格围栏仍被识别（不回归）", () => {
    const doc = "- [ ] a\n  ```js\n  - [ ] c\n  ```";
    const { text, depthByLine } = normalizeTaskListIndent(doc);
    expect(text.split("\n")[2]).toBe("  - [ ] c");
    expect(depthByLine.has(2)).toBe(false);
  });
});
