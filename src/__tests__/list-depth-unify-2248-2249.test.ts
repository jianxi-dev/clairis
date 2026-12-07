/* 列表深度口径统一 + 层级不限制（#2248 / #2249）。
 *
 * 覆盖：
 * - `listLineDepths` 不再封顶 6：4 空格与 2 空格缩进都产出同一树深序列，
 *   第 12 层仍记为 11。
 * - `createListDecorations` 的深度来自树（`depths` 入参），并给行写内联
 *   `--list-depth` 自定义属性；缺省 `depths` 时回落行启发（既有调用方不变）。
 * - `createContentLineElement`（标注 / 分栏 / 表格单元格共用 DOM 孪生）按
 *   树的 marker 位置剥前缀，4 空格缩进下不残留 `-`，并写同一个 `--list-depth`。
 * - `smart-input` Tab 不再有深度上限：第 12 层仍可继续缩进。
 * - `computeOrderedNumbers` 计数器不再受 7 档限制：第 12 层有序项各自计数。
 */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  computeOrderedNumbers,
  listLineDepths,
} from "../editors/list-number";
import {
  createContentLineElement,
  createListDecorations,
} from "../editors/decorations/list";
import { createExtensions } from "../editors/setup";

function stateOf(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage })],
  });
}

function depthSequence(depths: Map<number, number>, doc: string): number[] {
  const out: number[] = [];
  let pos = 0;
  for (const line of doc.split("\n")) {
    if (depths.has(pos)) out.push(depths.get(pos)!);
    pos += [...line].length + 1;
  }
  return out;
}

/** 4 空格一层的 12 层嵌套。 */
const DOC_4S_12 = [
  "- L1",
  "    - L2",
  "        - L3",
  "            - L4",
  "                - L5",
  "                    - L6",
  "                        - L7",
  "                            - L8",
  "                                - L9",
  "                                    - L10",
  "                                        - L11",
  "                                            - L12",
  "",
].join("\n");

/** 2 空格一层的 12 层嵌套。 */
const DOC_2S_12 = [
  "- L1",
  "  - L2",
  "    - L3",
  "      - L4",
  "        - L5",
  "          - L6",
  "            - L7",
  "              - L8",
  "                - L9",
  "                  - L10",
  "                    - L11",
  "                      - L12",
  "",
].join("\n");

const EXPECTED_12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

describe("listLineDepths 不限制层级", () => {
  it("4 空格缩进 12 层：树深 0..11，不封顶 6", () => {
    expect(depthSequence(listLineDepths(stateOf(DOC_4S_12)), DOC_4S_12)).toEqual(
      EXPECTED_12,
    );
  });

  it("2 空格缩进 12 层：与 4 空格同一树深序列", () => {
    expect(depthSequence(listLineDepths(stateOf(DOC_2S_12)), DOC_2S_12)).toEqual(
      EXPECTED_12,
    );
  });

  it("4 空格 3 层与 2 空格 3 层树深一致", () => {
    const four = ["- 甲", "    - 乙", "        - 丙", ""].join("\n");
    const two = ["- 甲", "  - 乙", "    - 丙", ""].join("\n");
    expect(depthSequence(listLineDepths(stateOf(four)), four)).toEqual([0, 1, 2]);
    expect(depthSequence(listLineDepths(stateOf(two)), two)).toEqual([0, 1, 2]);
  });
});

describe("createListDecorations 深度属性", () => {
  it("给每行写内联 --list-depth，值等于树深", () => {
    const doc = ["- 甲", "    - 乙", "        - 丙", ""].join("\n");
    const decorations = createListDecorations(
      doc,
      -1,
      -1,
      listLineDepths(stateOf(doc)),
    );
    const styles = decorations
      .filter((d) => d.value.spec?.attributes?.style)
      .map((d) => d.value.spec.attributes.style as string);
    expect(styles).toEqual([
      "--list-depth: 0;",
      "--list-depth: 1;",
      "--list-depth: 2;",
    ]);
  });

  it("缺省 depths 时仍回落行启发（既有调用方不变）", () => {
    const doc = ["- 甲", "    - 乙", ""].join("\n");
    const decorations = createListDecorations(doc, -1, -1);
    const styles = decorations
      .filter((d) => d.value.spec?.attributes?.style)
      .map((d) => d.value.spec.attributes.style as string);
    // 行启发：4 空格 → 深度 2。
    expect(styles).toEqual(["--list-depth: 0;", "--list-depth: 2;"]);
  });
});

describe("createContentLineElement 按树深剥前缀", () => {
  it("4 空格缩进下不残留 `-`，深度属性正确", () => {
    const el = createContentLineElement("    - 丙", undefined, 2);
    expect(el.textContent).toBe("丙");
    expect(el.getAttribute("style")).toContain("--list-depth: 2");
  });

  it("2 空格缩进下同样不残留标记", () => {
    const el = createContentLineElement("  - 乙", undefined, 1);
    expect(el.textContent).toBe("乙");
    expect(el.getAttribute("style")).toContain("--list-depth: 1");
  });

  it("有序项 4 空格缩进：序号后直接是正文", () => {
    const el = createContentLineElement("    2. 丙", 2, 2);
    expect(el.textContent).toBe("2. 丙");
    expect(el.querySelector(".cm-list-marker")?.textContent).toBe("2. ");
  });

  it("任务项 4 空格缩进：复选框后直接是正文", () => {
    const el = createContentLineElement("    - [x] 丙", undefined, 2);
    expect(el.textContent).toBe("丙");
    expect(el.classList.contains("cm-task-done")).toBe(true);
  });

  it("普通行不受影响", () => {
    const el = createContentLineElement("正文", undefined, 0);
    expect(el.textContent).toBe("正文");
    expect(el.getAttribute("style")).toBeNull();
  });
});

describe("computeOrderedNumbers 不限制层级", () => {
  it("第 12 层的有序项各自从 1 起计数", () => {
    const lines = ["            1. 甲", "            1. 乙"];
    const entries = computeOrderedNumbers(lines);
    expect(entries.map((e) => e.number)).toEqual([1, 2]);
    expect(entries.every((e) => e.depth === 6)).toBe(true);
  });
});

describe("Tab 不限制层级", () => {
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

  function pressTab(view: EditorView): boolean {
    return runScopeHandlers(
      view,
      new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      }),
      "editor",
    );
  }

  it("第 12 次 Tab 仍继续缩进（无上限）", () => {
    const view = createView("- 甲");
    view.dispatch({ selection: { anchor: 3 } });
    for (let i = 0; i < 12; i += 1) pressTab(view);
    // 12 层 × 2 空格 = 24 空格。
    expect(view.state.doc.toString()).toBe(
      "                        - 甲",
    );
    view.destroy();
  });
});
