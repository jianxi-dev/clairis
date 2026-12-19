/* 列表嵌套走块树（change editor-block-tree / 票 #2058）。
 *
 * 覆盖：
 * - `listLineDepths`：深度来自 `buildBlockTree` 的树嵌套（ListItemNode.depth），
 *   不是 `floor(indentLen/2)`；行首偏移 → 深度；层级不限制。
 * - `createListDecorations` 的 `depths` 入参：传入时按树深度写 `--list-depth`，
 *   缺省时回落行启发（既有调用方不变）。
 * - Tab/Shift-Tab 列表感知：按 marker 宽度递进/回退、层级不限制、非列表行交回
 *   默认行为；空项回车三态仍成立。
 */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentWithTab, defaultKeymap } from "@codemirror/commands";
import { buildBlockTree } from "../editors/block-tree";
import {
  classifyListLine,
  listLineDepths,
  listOutdentWidth,
} from "../editors/list-number";
import { createListDecorations } from "../editors/decorations/list";
import { smartInput } from "../editors/smart-input";
import { createExtensions } from "../editors/setup";

/** 用应用同款 CM6 markdown 解析器构造 state。 */
function stateOf(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage })],
  });
}

/** 树深度表 → 行文本序列（按文档顺序，便于逐行断言）。 */
function depthSequence(depths: Map<number, number>, doc: string): number[] {
  const out: number[] = [];
  let pos = 0;
  for (const line of doc.split("\n")) {
    if (depths.has(pos)) out.push(depths.get(pos)!);
    pos += [...line].length + 1;
  }
  return out;
}

describe("listLineDepths", () => {
  it("深度来自树嵌套，不是 indentLen/2", () => {
    const doc = ["- 甲", "  - 乙", "    - 丙", "      - 丁", ""].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it("4 空格缩进同样按树深度 1 层（不再按 2 层）", () => {
    const doc = ["- 甲", "    - 乙", "        - 丙", ""].join("\n");
    // 行启发会给出 0/2/4；树深度是 0/1/2。
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([0, 1, 2]);
  });

  it("有序 / 任务 / 混合标记都按树深度", () => {
    const doc = ["1. 甲", "   1. 子甲", "   2. 子乙", "2. 乙", ""].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([
      0, 1, 1, 0,
    ]);
  });

  it("层级不限制：第 7 层记为 6，第 12 层记为 11", () => {
    const doc = [
      "- 1",
      "  - 2",
      "    - 3",
      "      - 4",
      "        - 5",
      "          - 6",
      "            - 7",
      "",
    ].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it("引用里的列表同样产出深度", () => {
    const doc = ["> - 甲", ">   - 乙", ""].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([0, 1]);
  });

  it("空行分隔的 2 空格缩进任务行沿用树深（#2837）", () => {
    const doc = [
      "- 蓝山",
      "- 索拉卡",
      "- 莱克斯顿",
      "",
      "",
      "  - [ ] 上课",
      "  - [ ] 杀戮",
      "  - [ ] 索拉卡",
      "",
      "- [ ] sdlk",
      "- [ ] sdlkf",
      "",
    ].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([
      0, 0, 0, 1, 1, 1, 0, 0,
    ]);
  });

  it("6 空格旧式嵌套任务按归一化层级回落到 depth 1", () => {
    const doc = [
      "- [ ] sdlk",
      "- [ ] sdlkf",
      "      - [ ] ",
      "      - [ ] ",
      "",
    ].join("\n");
    expect(depthSequence(listLineDepths(stateOf(doc)), doc)).toEqual([
      0, 0, 1, 1,
    ]);
  });

  it("6 空格旧式嵌套任务退层宽度为整层（不是残留 2 空格）", () => {
    const state = stateOf("- [ ] sdlkf\n      - [ ] ");
    const line = state.doc.line(2);
    expect(listOutdentWidth(state, line, classifyListLine(line.text))).toBe(6);
  });

  it("6→4 退层宽度为 4（落到父行缩进 0，无残留）", () => {
    const state = stateOf("- [ ] a\n      - [ ] b\n    - [ ] c");
    const line = state.doc.line(3);
    expect(listOutdentWidth(state, line, classifyListLine(line.text))).toBe(4);
  });

  it("6→2 退层宽度为 2（落到父行缩进 0，无残留）", () => {
    const state = stateOf("- [ ] a\n      - [ ] b\n  - [ ] c");
    const line = state.doc.line(3);
    expect(listOutdentWidth(state, line, classifyListLine(line.text))).toBe(2);
  });

  it("2 空格普通层级退层宽度为 2", () => {
    const state = stateOf("- [ ] a\n  - [ ] b");
    const line = state.doc.line(2);
    expect(listOutdentWidth(state, line, classifyListLine(line.text))).toBe(2);
  });

  it("空文档 / 无列表返回空 Map", () => {
    expect(listLineDepths(stateOf(""))).toBeInstanceOf(Map);
    expect(listLineDepths(stateOf("")).size).toBe(0);
    expect(listLineDepths(stateOf("正文\n\n- 甲\n")).size).toBe(1);
  });
});

describe("createListDecorations depths 入参", () => {
  it("传入 depths 时按树深度写 --list-depth", () => {
    const doc = ["- 甲", "    - 乙", ""].join("\n");
    const depths = listLineDepths(stateOf(doc));
    const decorations = createListDecorations(doc, -1, -1, depths);
    const styles = decorations
      .filter((d) => d.value.spec?.attributes?.style)
      .map((d) => d.value.spec.attributes.style as string);
    // 第二行是树深度 1（行启发会给 2）。
    expect(styles).toEqual(["--list-depth: 0;", "--list-depth: 1;"]);
  });

  it("缺省 depths 时回落行启发（既有调用方不变）", () => {
    const doc = ["- 甲", "    - 乙", ""].join("\n");
    const decorations = createListDecorations(doc, -1, -1);
    const styles = decorations
      .filter((d) => d.value.spec?.attributes?.style)
      .map((d) => d.value.spec.attributes.style as string);
    // 行启发：4 空格 → 深度 2。
    expect(styles).toEqual(["--list-depth: 0;", "--list-depth: 2;"]);
  });
});

// --- Tab / Shift-Tab 列表感知 ----------------------------------------------

/** 真实 EditorView（应用编辑态扩展集），驱动真实 keymap。 */
function createView(doc: string): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: createExtensions("markdown"),
    }),
  });
}

function pressTab(view: EditorView, shift: boolean): boolean {
  return runScopeHandlers(
    view,
    new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    }),
    "editor",
  );
}

describe("Tab / Shift-Tab 列表感知", () => {
  it("Tab 在列表行按 marker 宽度递进一层", () => {
    const view = createView("- 甲");
    view.dispatch({ selection: { anchor: 3 } });
    expect(pressTab(view, false)).toBe(true);
    expect(view.state.doc.toString()).toBe("  - 甲");
    view.destroy();
  });

  it("Tab 层级不限制：第 8 次仍继续缩进", () => {
    const view = createView("- 甲");
    view.dispatch({ selection: { anchor: 3 } });
    for (let i = 0; i < 8; i += 1) pressTab(view, false);
    // 8 层 × 2 空格 = 16 空格。
    expect(view.state.doc.toString()).toBe("                - 甲");
    view.destroy();
  });

  it("Shift-Tab 恰好移除一层，不会低于列 0", () => {
    const view = createView("    - 甲");
    view.dispatch({ selection: { anchor: 7 } });
    expect(pressTab(view, true)).toBe(true);
    expect(view.state.doc.toString()).toBe("  - 甲");
    expect(pressTab(view, true)).toBe(true);
    expect(view.state.doc.toString()).toBe("- 甲");
    // 首层再 Shift-Tab：消费掉按键，不产生负缩进。
    expect(pressTab(view, true)).toBe(true);
    expect(view.state.doc.toString()).toBe("- 甲");
    view.destroy();
  });

  it("有序列表 Tab 按视觉一级（2 空格）递进（#2834 与 CSS 1.5em 对齐）", () => {
    const view = createView("1. 甲");
    view.dispatch({ selection: { anchor: 4 } });
    expect(pressTab(view, false)).toBe(true);
    expect(view.state.doc.toString()).toBe("  1. 甲");
    view.destroy();
  });

  it("任务列表 Tab 按视觉一级（2 空格）递进（#2834 与 CSS 1.5em 对齐）", () => {
    const view = createView("- [ ] 甲");
    view.dispatch({ selection: { anchor: 7 } });
    expect(pressTab(view, false)).toBe(true);
    expect(view.state.doc.toString()).toBe("  - [ ] 甲");
    view.destroy();
  });

  it("非列表行 Tab 交回默认 indentMore（不吞键）", () => {
    const view = createView("正文");
    view.dispatch({ selection: { anchor: 2 } });
    // 默认 indentWithTab 仍然生效（返回 true 由默认键位处理）。
    expect(pressTab(view, false)).toBe(true);
    expect(view.state.doc.toString()).toBe("  正文");
    view.destroy();
  });

  it("标题行 Tab 仍是降级，不被列表逻辑抢走", () => {
    const view = createView("# 标题");
    view.dispatch({ selection: { anchor: 4 } });
    expect(pressTab(view, false)).toBe(true);
    expect(view.state.doc.toString()).toBe("## 标题");
    view.destroy();
  });
});

describe("空项回车三态仍成立", () => {
  it("有子项的空项退一层", () => {
    const view = createView("  - \n    - 孙");
    view.dispatch({ selection: { anchor: 4 } });
    // smartEnter 经真实 keymap（Enter）驱动。
    runScopeHandlers(
      view,
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
      "editor",
    );
    expect(view.state.doc.toString()).toBe("- \n    - 孙");
    view.destroy();
  });

  it("无子项的空项退出列表", () => {
    const view = createView("- \n- 兄弟");
    view.dispatch({ selection: { anchor: 2 } });
    runScopeHandlers(
      view,
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
      "editor",
    );
    expect(view.state.doc.toString()).toBe("\n- 兄弟");
    view.destroy();
  });
});

describe("buildBlockTree 仍可直接消费（回归护栏）", () => {
  it("深度语义未变", () => {
    const doc = ["- 甲", "  - 乙", "    - 丙", ""].join("\n");
    const tree = buildBlockTree(stateOf(doc));
    expect(tree[0]!.items![0]!.depth).toBe(0);
    expect(tree[0]!.items![0]!.children[0]!.items![0]!.depth).toBe(1);
  });
});
