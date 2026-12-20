import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { EditorState, Transaction } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { history, undo } from "@codemirror/commands";
import {
  handleMarkdownShortcut,
  smartEnter,
  smartBackspace,
  handleAutoPair,
  handleChinesePair,
  demoteHeading,
  promoteHeading,
  smartInput,
} from "../../editors/smart-input";
import { createTestEditor, type TestEditor } from "./testEditor";
import { insertSlashChar } from "../../editors/slash";
import {
  guardTableWidthsCommentTransaction,
  TABLE_REWRITE,
} from "../../editors/decorations/table-widths-comment";

let editor: TestEditor;

beforeEach(() => {
  editor = createTestEditor();
});

afterEach(() => {
  editor.destroy();
});

/** 带列宽注释守卫的编辑器：真实装配里守卫挂在 editorDecorations() 上。 */
function createGuardedEditor(doc = ""): TestEditor {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        markdown(),
        smartInput(),
        history(),
        guardTableWidthsCommentTransaction(),
      ],
    }),
  });
  return {
    view,
    destroy: () => {
      view.destroy();
      parent.remove();
    },
  };
}

function type(text: string): void {
  editor.view.dispatch({
    changes: { from: 0, insert: text },
    selection: { anchor: text.length },
  });
}

function visibleText(view: EditorView): string {
  return (view.dom as HTMLElement).textContent ?? "";
}

describe("markdown shortcuts", () => {
  it("converts '# ' to heading and caret stays inside block", () => {
    type("# ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
    expect(editor.view.state.selection.main.head).toBe(0);
  });

  it("converts '## ' to H2 and caret stays inside block", () => {
    type("## ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
    expect(editor.view.state.selection.main.head).toBe(0);
  });

  it("converts '###### ' to H6", () => {
    type("###### ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("bare '#' without space does NOT convert", () => {
    type("#");
    expect(handleMarkdownShortcut(editor.view)).toBe(false);
    expect(editor.view.state.doc.toString()).toBe("#");
  });

  it("converts '> ' to blockquote", () => {
    type("> ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("> ");
  });

  it("converts '``` ' to code fence", () => {
    type("``` ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("```\n\n```");
  });

  it("returns false for non-shortcut text", () => {
    type("hello ");
    expect(handleMarkdownShortcut(editor.view)).toBe(false);
  });

  it("converts '- [ ] ' to task item (not plain bullet)", () => {
    type("- [ ] ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
    expect(editor.view.state.selection.main.head).toBe(0);
  });

  it("converts '- [x] ' to checked task item", () => {
    type("- [x] ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
    expect(editor.view.state.selection.main.head).toBe(0);
  });

  it("converts '> [!tip]- ' to collapsible callout with caret in content", () => {
    type("> [!tip]- ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("> [!tip]-\n> ");
    expect(editor.view.state.selection.main.head).toBe(12);
  });

  it("converts '> [!tip]+ ' to expanded collapsible callout", () => {
    type("> [!tip]+ ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("> [!tip]+\n> ");
  });

  it("preserves the attribute block when folding a callout", () => {
    type("> [!NOTE]+{bg=green border=red} ");
    expect(handleMarkdownShortcut(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe(
      "> [!NOTE]+{bg=green border=red}\n> ",
    );
  });
});

describe("heading promote/demote", () => {
  it("Tab demotes H1 to H2", () => {
    type("# Title");
    expect(demoteHeading(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("## Title");
  });

  it("Tab demotes a heading created via shortcut (marker stripped)", () => {
    type("# ");
    handleMarkdownShortcut(editor.view);
    expect(editor.view.state.doc.toString()).toBe("");
    expect(demoteHeading(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("## ");
  });

  it("demote is clamped at H6", () => {
    type("###### Title");
    expect(demoteHeading(editor.view)).toBe(false);
    expect(editor.view.state.doc.toString()).toBe("###### Title");
  });

  it("Shift+Tab promotes H2 to H1", () => {
    type("## Title");
    expect(promoteHeading(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("# Title");
  });

  it("promote is clamped at H1", () => {
    type("# Title");
    expect(promoteHeading(editor.view)).toBe(false);
    expect(editor.view.state.doc.toString()).toBe("# Title");
  });

  it("returns false on a non-heading line", () => {
    type("plain text");
    expect(demoteHeading(editor.view)).toBe(false);
    expect(promoteHeading(editor.view)).toBe(false);
  });
});

describe("smart enter", () => {
  it("continues a bullet list", () => {
    type("- item");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- item\n- ");
  });

  it("continues an ordered list with incrementing number", () => {
    type("1. item");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("1. item\n2. ");
  });

  it("exits list on empty item", () => {
    type("- ");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("continues a blockquote", () => {
    type("> quoted text");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("> quoted text\n> ");
  });

  it("exits blockquote on empty line", () => {
    type("> ");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("preserves indentation in code block", () => {
    const doc = "```\n    indented code\n```";
    editor.view.dispatch({
      changes: { from: 0, insert: doc },
      selection: { anchor: doc.indexOf("code") + 4 },
    });
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toContain("\n    \n");
  });

  it("returns false for non-list paragraph", () => {
    type("Hello world");
    expect(smartEnter(editor.view)).toBe(false);
  });
});

describe("空项回车三态", () => {
  it("有子项的空项退一层，列表项数不变", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "  - \n    - 孙" },
      selection: { anchor: 4 },
    });
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- \n    - 孙");
  });

  it("首层有子项的空项退出列表，子项留在原位", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "- \n  - 子" },
      selection: { anchor: 2 },
    });
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("\n  - 子");
  });

  it("无子项的空项退出列表成为段落", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "- \n- 兄弟" },
      selection: { anchor: 2 },
    });
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("\n- 兄弟");
  });

  it("有子项的空任务项同样退一层", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "  - [ ] \n    - 孙" },
      selection: { anchor: 8 },
    });
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- [ ] \n    - 孙");
  });

  it("非空项续写同级新项（既有行为）", () => {
    type("- 甲");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- 甲\n- ");
  });
});

describe("列表行内回车（#2228）", () => {
  // 真实 keymap 驱动：行内 Enter 必须由 smartEnter 接管，不能交回
  // markdown 的 insertNewlineContinueMarkup（它会在光标处劈行）。
  function pressEnter(view: EditorView): boolean {
    return runScopeHandlers(
      view,
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
      "editor",
    );
  }

  function setCursor(view: EditorView, anchor: number): void {
    view.dispatch({ selection: { anchor } });
  }

  it("第 3 层无序项文字中间回车：不劈行，新行标记在文字前", () => {
    const doc = "- 甲\n  - 乙\n    - 丙";
    editor.view.dispatch({ changes: { from: 0, insert: doc } });
    const line = editor.view.state.doc.lineAt(17);
    // 光标放在「丙」之前（行内，非行尾）。
    setCursor(editor.view, line.from + 6);
    expect(pressEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe(
      "- 甲\n  - 乙\n    - 丙\n    - ",
    );
    // 光标落在新行标记之后。
    expect(editor.view.state.selection.main.head).toBe(24);
  });

  it("第 3 层无序项文字中间回车后输入：文字跟在新标记后", () => {
    const doc = "- lskdf\n  - skd\n    - slkdjf";
    editor.view.dispatch({ changes: { from: 0, insert: doc } });
    const line = editor.view.state.doc.lineAt(28);
    setCursor(editor.view, line.from + 6);
    pressEnter(editor.view);
    editor.view.dispatch({ changes: { from: 35, insert: "skldfj" } });
    expect(editor.view.state.doc.toString()).toBe(
      "- lskdf\n  - skd\n    - slkdjf\n    - skldfj",
    );
  });

  it("第 2 层无序项文字中间回车同样不劈行（防回归）", () => {
    const doc = "- 甲\n  - 乙";
    editor.view.dispatch({ changes: { from: 0, insert: doc } });
    const line = editor.view.state.doc.lineAt(9);
    setCursor(editor.view, line.from + 4);
    expect(pressEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- 甲\n  - 乙\n  - ");
  });

  it("第 1 层无序项文字中间回车同样不劈行（防回归）", () => {
    editor.view.dispatch({ changes: { from: 0, insert: "- 甲" } });
    setCursor(editor.view, 2);
    expect(pressEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- 甲\n- ");
  });

  it("第 3 层有序项文字中间回车：编号递增且不劈行", () => {
    const doc = "1. 甲\n   1. 乙\n      1. 丙";
    editor.view.dispatch({ changes: { from: 0, insert: doc } });
    const line = editor.view.state.doc.lineAt(23);
    setCursor(editor.view, line.from + 8);
    expect(pressEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe(
      "1. 甲\n   1. 乙\n      1. 丙\n      2. ",
    );
  });

  it("第 3 层任务项文字中间回车：新项未勾选且不劈行", () => {
    const doc = "- [ ] 甲\n  - [ ] 乙\n    - [ ] 丙";
    editor.view.dispatch({ changes: { from: 0, insert: doc } });
    const line = editor.view.state.doc.lineAt(29);
    setCursor(editor.view, line.from + 10);
    expect(pressEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe(
      "- [ ] 甲\n  - [ ] 乙\n    - [ ] 丙\n    - [ ] ",
    );
  });

  it("非列表行文字中间回车仍交回默认行为", () => {
    editor.view.dispatch({ changes: { from: 0, insert: "Hello world" } });
    setCursor(editor.view, 5);
    expect(pressEnter(editor.view)).toBe(false);
  });
});

describe("任务项回车（#106）", () => {
  it("续写未勾选的任务项", () => {
    type("- [ ] 第一件");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- [ ] 第一件\n- [ ] ");
  });

  it("已勾选的任务项续写为新未勾选项", () => {
    type("- [x] 已经做完");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("- [x] 已经做完\n- [ ] ");
  });

  it("`*` 与 `+` 前缀同样续写", () => {
    type("* [ ] 星号");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("* [ ] 星号\n* [ ] ");
  });

  it("空任务项回车退出列表且不留空格", () => {
    type("- [ ] ");
    expect(smartEnter(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });
});

describe("smart backspace", () => {
  it("removes list marker at start of empty list item", () => {
    type("- ");
    expect(smartBackspace(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("removes ordered list marker at start of empty item", () => {
    type("1. ");
    expect(smartBackspace(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("removes blockquote marker at start of empty quote", () => {
    type("> ");
    expect(smartBackspace(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("");
  });

  it("demotes an H2 heading to H1 at the start of the line", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "## Title" },
      selection: { anchor: 0 },
    });
    expect(smartBackspace(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("# Title");
  });

  it("drops an H1 heading to a paragraph at the start of the line", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "# Title" },
      selection: { anchor: 0 },
    });
    expect(smartBackspace(editor.view)).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("Title");
  });

  it("returns false for non-empty content", () => {
    type("- item");
    expect(smartBackspace(editor.view)).toBe(false);
  });
});

describe("列宽注释行守卫（#2726，事务级）", () => {
  const COMMENT = "<!-- table-widths: 40,35,25 -->";
  const TABLE = ["| A | B | C |", "| --- | --- | --- |", "| 1 | 2 | 3 |"].join(
    "\n",
  );

  function setDoc(doc: string, anchor: number): void {
    guarded.view.dispatch({
      changes: { from: 0, insert: doc },
      selection: { anchor },
    });
  }

  /** 注释行上方空行的行首偏移。 */
  function blankAboveComment(doc: string): number {
    const commentStart = doc.indexOf("<!--");
    return doc.lastIndexOf("\n", commentStart - 1);
  }

  /** 派发一次「删除 [from, to)」事务（模拟默认 Backspace/Delete/选区删除）。 */
  function dispatchDelete(from: number, to = from): void {
    guarded.view.dispatch({
      changes: { from, to },
      selection: { anchor: from },
      userEvent: "delete.backward",
    });
  }

  /** 模拟默认 Backspace：删掉 from 前一个字符（含跨行边界）。 */
  function dispatchBackspace(at: number): void {
    dispatchDelete(at - 1, at);
  }

  function dispatchForwardDelete(at: number): void {
    guarded.view.dispatch({
      changes: { from: at, to: at + 1 },
      selection: { anchor: at },
      userEvent: "delete.forward",
    });
  }

  let guarded: TestEditor;

  beforeEach(() => {
    guarded = createGuardedEditor();
  });

  afterEach(() => {
    guarded.destroy();
  });

  it("删注释上方空行：允许，注释仍独占一行", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    setDoc(doc, blankAboveComment(doc));
    dispatchBackspace(blankAboveComment(doc));
    const after = guarded.view.state.doc.toString();
    expect(after).toBe(`# 标题\n${COMMENT}\n\n${TABLE}`);
    expect(after.split("\n")).toContain(COMMENT);
  });

  it("表格上方两个空行：逐行删除都生效，注释仍独占一行", () => {
    const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
    setDoc(doc, doc.indexOf("\n\n\n") + 1);
    dispatchBackspace(doc.indexOf("\n\n\n") + 1);
    const first = guarded.view.state.doc.toString();
    expect(first).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
    dispatchBackspace(first.indexOf("\n\n<!--") + 1);
    const second = guarded.view.state.doc.toString();
    expect(second).toBe(`# 标题\n${COMMENT}\n\n${TABLE}`);
    expect(second.split("\n")).toContain(COMMENT);
  });

  it("表格上方三个空行：紧邻注释的空行也能删掉（#2726 回归）", () => {
    const doc = `# 标题\n\n\n\n${COMMENT}\n\n${TABLE}`;
    setDoc(doc, doc.indexOf("\n\n\n\n") + 3);
    dispatchBackspace(doc.indexOf("\n\n\n\n") + 3);
    const after = guarded.view.state.doc.toString();
    expect(after).toBe(`# 标题\n\n\n${COMMENT}\n\n${TABLE}`);
    expect(after.split("\n")).toContain(COMMENT);
  });

  it("连按退格把注释并入标题：注释行保持独占、不被合并", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    const commentStart = doc.indexOf("<!--");
    setDoc(doc, commentStart);
    dispatchBackspace(commentStart);
    const after = guarded.view.state.doc.toString();
    expect(after).toBe(doc);
    expect(after.split("\n")).toContain(COMMENT);
  });

  it("光标在注释与表格之间空行退格：注释保持独立成行", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    const commentEnd = doc.indexOf("-->", doc.indexOf("<!--")) + 3;
    const blank = doc.indexOf("\n", commentEnd) + 1;
    setDoc(doc, blank);
    dispatchBackspace(blank);
    const after = guarded.view.state.doc.toString();
    expect(after.split("\n")).toContain(COMMENT);
  });

  it("选中注释行删除：注释不被删掉", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    const from = doc.indexOf("<!--");
    const to = doc.indexOf("-->", from) + 3;
    setDoc(doc, from);
    dispatchDelete(from, to);
    expect(guarded.view.state.doc.toString()).toBe(doc);
  });

  it("选中含注释的跨行区间删除：注释不被删掉", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    const from = doc.indexOf("标题");
    const to = doc.indexOf("-->", doc.indexOf("<!--")) + 3;
    setDoc(doc, from);
    dispatchDelete(from, to);
    const after = guarded.view.state.doc.toString();
    expect(after.split("\n")).toContain(COMMENT);
    expect(after).not.toContain("标题");
  });

  it("注释行行首退格（并上行）：注释不被合并", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    const from = doc.indexOf("<!--");
    setDoc(doc, from);
    dispatchBackspace(from);
    expect(guarded.view.state.doc.toString()).toBe(doc);
  });

  it("Delete 删紧邻注释的空行：空行删掉、注释仍独占（#2726 第四轮）", () => {
    const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
    const blank = doc.indexOf("\n\n\n") + 2;
    setDoc(doc, blank);
    dispatchForwardDelete(blank);
    const after = guarded.view.state.doc.toString();
    expect(after).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
    expect(after.split("\n")).toContain(COMMENT);
  });

  it("Delete 逐行删表格上方两个空行：与 Backspace 一致", () => {
    const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
    const first = doc.indexOf("\n\n\n") + 2;
    setDoc(doc, first);
    dispatchForwardDelete(first);
    const afterFirst = guarded.view.state.doc.toString();
    expect(afterFirst).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
    const second = afterFirst.indexOf("\n\n<!--") + 1;
    dispatchForwardDelete(second);
    const afterSecond = guarded.view.state.doc.toString();
    expect(afterSecond).toBe(`# 标题\n${COMMENT}\n\n${TABLE}`);
    expect(afterSecond.split("\n")).toContain(COMMENT);
  });

  it("Delete 删注释行本身（首行）：注释不被删掉", () => {
    const doc = `${COMMENT}\n${TABLE}`;
    setDoc(doc, 0);
    dispatchForwardDelete(0);
    expect(guarded.view.state.doc.toString()).toBe(doc);
  });

  it("普通空行退格不受守卫影响（回归）", () => {
    const doc = "# 标题\n\n正文";
    setDoc(doc, 5);
    dispatchBackspace(5);
    expect(guarded.view.state.doc.toString()).toBe("# 标题\n正文");
  });

  it("程序化整篇同步（addToHistory:false）不被旧文档列宽注释污染", () => {
    const old = `<!-- table-widths: 40,35,25 -->\n\n正文\n\n${TABLE}`;
    guarded = createGuardedEditor(old);
    const next = "---\ncreated: 2026-12-20\nupdated: 2026-12-20\n---\n\n";
    guarded.view.dispatch({
      changes: { from: 0, to: old.length, insert: next },
      selection: { anchor: next.length },
      annotations: Transaction.addToHistory.of(false),
    });
    // 新建文档从带列宽注释的旧文档切过来时，旧注释不得被「保护」进新文档；
    // 否则首行被隐藏注释占位，表现为「第一行不能编辑、按字母不跳行」。
    expect(guarded.view.state.doc.toString()).toBe(next);
    expect(guarded.view.state.doc.toString()).not.toContain("table-widths");
    // 同步不进历史：一次撤销不能把新文档内容清回旧状态。
    expect(undo(guarded.view)).toBe(false);
    expect(guarded.view.state.doc.toString()).toBe(next);
  });

  it("撤销用户全选删除：正文与列宽注释都原样恢复（不过滤 undo 事务）", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}\n\n尾段`;
    guarded = createGuardedEditor(doc);
    guarded.view.dispatch({
      changes: { from: 0, to: doc.length },
      selection: { anchor: 0 },
      userEvent: "delete.backward",
    });
    // 普通删除仍保护注释不被删掉。
    expect(guarded.view.state.doc.toString()).toContain(COMMENT);
    expect(guarded.view.state.doc.toString()).not.toContain("尾段");
    expect(undo(guarded.view)).toBe(true);
    expect(guarded.view.state.doc.toString()).toBe(doc);
  });

  it("表格自身重写（TABLE_REWRITE 注解）放行，注释行可被更新", () => {
    const doc = `${COMMENT}\n${TABLE}`;
    setDoc(doc, 0);
    guarded.view.dispatch({
      changes: {
        from: 0,
        to: doc.length,
        insert: doc.replace("40,35,25", "50,25,25"),
      },
      annotations: TABLE_REWRITE.of(true),
    });
    expect(guarded.view.state.doc.toString()).toContain(
      "<!-- table-widths: 50,25,25 -->",
    );
  });
});

describe("auto-pairing", () => {
  it("wraps selection with bold markers", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "Hello world" },
      selection: { anchor: 0, head: 5 },
    });
    expect(handleAutoPair(editor.view, "**")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("**Hello** world");
  });

  it("wraps selection with inline code", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "some code here" },
      selection: { anchor: 5, head: 9 },
    });
    expect(handleAutoPair(editor.view, "`")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("some `code` here");
  });

  it("wraps selection with dollar signs (math)", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "E = mc^2" },
      selection: { anchor: 0, head: 8 },
    });
    expect(handleAutoPair(editor.view, "$")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("$E = mc^2$");
  });

  it("wraps selection with brackets (link)", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "click here" },
      selection: { anchor: 0, head: 5 },
    });
    expect(handleAutoPair(editor.view, "[")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("[click] here");
  });

  it("creates image link with ![]", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "alt text" },
      selection: { anchor: 0, head: 8 },
    });
    expect(handleAutoPair(editor.view, "![")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("![alt text](url)");
  });

  it("inserts pair at cursor when no selection, caret centred", () => {
    type("hello");
    expect(handleAutoPair(editor.view, "**")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("hello****");
    expect(editor.view.state.selection.main.head).toBe(7);
  });

  it("returns false for unregistered character", () => {
    type("hello");
    expect(handleAutoPair(editor.view, "#")).toBe(false);
  });
});

describe("chinese punctuation pairing", () => {
  it("pairs 「 with 」, caret centred", () => {
    type("hello");
    expect(handleChinesePair(editor.view, "「")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("hello「」");
    expect(editor.view.state.selection.main.head).toBe(6);
  });

  it("pairs （ with ）", () => {
    type("hello");
    expect(handleChinesePair(editor.view, "（")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("hello（）");
  });

  it("pairs 【 with 】", () => {
    type("hello");
    expect(handleChinesePair(editor.view, "【")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("hello【】");
  });

  it("wraps selection with chinese brackets", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "hello world" },
      selection: { anchor: 0, head: 5 },
    });
    expect(handleChinesePair(editor.view, "「")).toBe(true);
    expect(editor.view.state.doc.toString()).toBe("「hello」 world");
  });

  it("returns false for non-chinese character", () => {
    type("hello");
    expect(handleChinesePair(editor.view, "(")).toBe(false);
  });
});

describe("auto-pairing via real inputHandler", () => {
  function input(view: EditorView, text: string): void {
    const { from, to } = view.state.selection.main;
    const handlers = view.state.facet(EditorView.inputHandler);
    const insert = () =>
      view.state.update({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
    const handled = handlers.some((h) => h(view, from, to, text, insert));
    if (!handled) {
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
      });
    }
  }

  it("* typed twice stays literal ** with caret after (#1012)", () => {
    input(editor.view, "*");
    input(editor.view, "*");
    expect(editor.view.state.doc.toString()).toBe("**");
    expect(editor.view.state.selection.main.head).toBe(2);
  });

  it("typing **加粗** through the real inputHandler keeps the source (#1012)", () => {
    for (const ch of ["*", "*", "加", "粗", "*", "*"]) input(editor.view, ch);
    expect(editor.view.state.doc.toString()).toBe("**加粗**");
    expect(editor.view.state.selection.main.head).toBe(6);
  });

  it("* still wraps a selection with **", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "加粗" },
      selection: { anchor: 0, head: 2 },
    });
    input(editor.view, "*");
    expect(editor.view.state.doc.toString()).toBe("**加粗**");
  });

  it("lone ! does not insert ![](", () => {
    input(editor.view, "!");
    expect(editor.view.state.doc.toString()).toBe("!");
  });

  it("! then [ inserts ![|](url)", () => {
    input(editor.view, "!");
    input(editor.view, "[");
    expect(editor.view.state.doc.toString()).toContain("![");
    expect(editor.view.state.doc.toString()).toContain("](url)");
  });

  it("` pairs with caret between", () => {
    input(editor.view, "`");
    expect(editor.view.state.doc.toString()).toBe("``");
    expect(editor.view.state.selection.main.head).toBe(1);
  });

  it("$ pairs with caret between", () => {
    input(editor.view, "$");
    expect(editor.view.state.doc.toString()).toBe("$$");
    expect(editor.view.state.selection.main.head).toBe(1);
  });

  it("[ pairs to [] with caret between", () => {
    input(editor.view, "[");
    expect(editor.view.state.doc.toString()).toBe("[]");
    expect(editor.view.state.selection.main.head).toBe(1);
  });

  it("「 pairs to 「」", () => {
    input(editor.view, "「");
    expect(editor.view.state.doc.toString()).toBe("「」");
  });

  it("（ pairs to （）", () => {
    input(editor.view, "（");
    expect(editor.view.state.doc.toString()).toBe("（）");
  });

  it("` wraps selected text", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "abc" },
      selection: { anchor: 0, head: 3 },
    });
    input(editor.view, "`");
    expect(editor.view.state.doc.toString()).toBe("`abc`");
  });

  it("[ wraps selected text", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "link" },
      selection: { anchor: 0, head: 4 },
    });
    input(editor.view, "[");
    expect(editor.view.state.doc.toString()).toBe("[link]");
  });

  it("「 wraps selected text", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "text" },
      selection: { anchor: 0, head: 4 },
    });
    input(editor.view, "「");
    expect(editor.view.state.doc.toString()).toBe("「text」");
  });
});

describe("red line 5: rendered text equals source", () => {
  it("heading shortcut keeps rendered text equal to source", () => {
    type("# ");
    handleMarkdownShortcut(editor.view);
    editor.view.dispatch({
      changes: { from: 0, insert: "标题" },
      selection: { anchor: 2 },
    });
    expect(editor.view.state.doc.toString()).toBe("标题");
    expect(visibleText(editor.view)).toBe("标题");
  });

  it("task item shortcut keeps rendered text equal to source", () => {
    type("- [ ] ");
    handleMarkdownShortcut(editor.view);
    editor.view.dispatch({
      changes: { from: 0, insert: "待办" },
      selection: { anchor: 2 },
    });
    expect(editor.view.state.doc.toString()).toBe("待办");
    expect(visibleText(editor.view)).toBe("待办");
  });

  // bug2 排查锁：英文与中文任务行回车都必须续行，不得清空当前行。
  it("英文任务行回车续出同级任务项，不清空当前行", () => {
    type("- [ ] abc");
    smartEnter(editor.view);
    expect(editor.view.state.doc.toString()).toBe("- [ ] abc\n- [ ] ");
  });

  it("中文任务行回车续出同级任务项", () => {
    type("- [ ] 甲");
    smartEnter(editor.view);
    expect(editor.view.state.doc.toString()).toBe("- [ ] 甲\n- [ ] ");
  });

  it("list continuation keeps rendered text equal to source", () => {
    type("- item");
    smartEnter(editor.view);
    expect(editor.view.state.doc.toString()).toBe("- item\n- ");
    editor.view.dispatch({
      changes: { from: 9, insert: "second" },
      selection: { anchor: 15 },
    });
    expect(editor.view.state.doc.toString()).toBe("- item\n- second");
    expect(visibleText(editor.view)).toBe("- item- second");
  });

  it("auto-pair insertion keeps rendered text equal to source", () => {
    const handlers = editor.view.state.facet(EditorView.inputHandler);
    const insert = () =>
      editor.view.state.update({
        changes: { from: 0, to: 0, insert: "「" },
        selection: { anchor: 1 },
      });
    handlers.some((h) => h(editor.view, 0, 0, "「", insert));
    editor.view.dispatch({
      changes: { from: 1, insert: "引用" },
      selection: { anchor: 3 },
    });
    expect(editor.view.state.doc.toString()).toBe("「引用」");
    expect(visibleText(editor.view)).toBe("「引用」");
  });

  it("heading demote keeps rendered text equal to source", () => {
    type("# 标题");
    demoteHeading(editor.view);
    expect(editor.view.state.doc.toString()).toBe("## 标题");
    expect(visibleText(editor.view)).toBe("## 标题");
  });
});

describe("smartInput extension", () => {
  it("returns an array of extensions", () => {
    expect(Array.isArray(smartInput())).toBe(true);
  });
});

describe("全角标点归一（E-13）", () => {
  /** 模拟一次真实键入：userEvent 必须是 input.*，否则过滤器按程序化变更跳过。 */
  function typeAt(pos: number, text: string): number {
    let transactions = 0;
    const listener = EditorView.updateListener.of((update) => {
      if (update.docChanged) transactions += 1;
    });
    void listener;
    editor.view.dispatch({
      changes: { from: pos, insert: text },
      selection: { anchor: pos + text.length },
      userEvent: "input.type",
    });
    return transactions;
  }

  it("全角逗号落成半角，不开菜单", () => {
    typeAt(0, "你好，世界");
    expect(editor.view.state.doc.toString()).toBe("你好,世界");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("全角斜杠原样保留、不唤起菜单", async () => {
    typeAt(0, "／");
    await Promise.resolve();
    expect(editor.view.state.doc.toString()).toBe("／");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("全角斜杠在词中保持原样", () => {
    typeAt(0, "a／b");
    expect(editor.view.state.doc.toString()).toBe("a／b");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("顿号原样保留、不唤起菜单", async () => {
    typeAt(0, "、");
    await Promise.resolve();
    expect(editor.view.state.doc.toString()).toBe("、");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("围栏代码块内保留全角", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "正文\n\n```\n\n```\n" },
    });
    const fencePos = editor.view.state.doc.toString().indexOf("```") + 4;
    typeAt(fencePos, "，");
    expect(editor.view.state.doc.toString()).toContain("```\n，");
  });

  it("行内代码内保留全角", () => {
    editor.view.dispatch({ changes: { from: 0, insert: "`x`" } });
    // 插到反引号内部（`x` 的 x 之前）
    typeAt(1, "，");
    expect(editor.view.state.doc.toString()).toBe("`，x`");
  });

  it("一次 undo 回到键入前（单事务，不产生两条历史）", () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "",
        extensions: [markdown(), smartInput(), history()],
      }),
    });
    view.dispatch({
      changes: { from: 0, insert: "，" },
      selection: { anchor: 1 },
      userEvent: "input.type",
    });
    expect(view.state.doc.toString()).toBe(",");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("");
    view.destroy();
    parent.remove();
  });
});

describe("词首逗号归一为斜杠（#768）", () => {
  function input(view: EditorView, text: string): void {
    const { from, to } = view.state.selection.main;
    const handlers = view.state.facet(EditorView.inputHandler);
    const insert = () =>
      view.state.update({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        userEvent: "input.type",
      });
    const handled = handlers.some((h) => h(view, from, to, text, insert));
    if (!handled) {
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + text.length },
        userEvent: "input.type",
      });
    }
  }

  it("词首半角逗号落成斜杠并打开菜单", () => {
    input(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("/");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });

  it("词首全角逗号落成斜杠并打开菜单", () => {
    input(editor.view, "，");
    expect(editor.view.state.doc.toString()).toBe("/");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });

  it("空白后的逗号同样归一", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "   " },
      selection: { anchor: 3 },
    });
    input(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("   /");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });

  it("词中半角逗号不归一、不打开菜单", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "你好" },
      selection: { anchor: 2 },
    });
    input(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("你好,");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("词中全角逗号落成半角、不打开菜单", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "你好" },
      selection: { anchor: 2 },
    });
    input(editor.view, "，");
    expect(editor.view.state.doc.toString()).toBe("你好,");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("围栏代码块内逗号不转换", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "```\n\n```" },
      selection: { anchor: 4 },
    });
    input(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("```\n,\n```");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("菜单已开时逗号作为查询字符不转换", () => {
    insertSlashChar(editor.view);
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
    input(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("/,");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });
});

describe("IME 组合提交逗号归一（#825）", () => {
  /** 组合提交：start → 组合态内落字 → end，与真实输入法顺序一致。 */
  function imeCommit(view: EditorView, text: string): void {
    const el = view.contentDOM;
    el.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    const head = view.state.selection.main.head;
    view.dispatch({
      changes: { from: head, insert: text },
      selection: { anchor: head + text.length },
      userEvent: "input.type",
    });
    el.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: text }),
    );
  }

  it("组合提交全角逗号归一为斜杠并打开菜单", () => {
    imeCommit(editor.view, "，");
    expect(editor.view.state.doc.toString()).toBe("/");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });

  it("组合提交半角逗号同样归一", () => {
    imeCommit(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("/");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).not.toBeNull();
  });

  it("组合提交词中逗号不归一、不打开菜单", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "你好" },
      selection: { anchor: 2 },
    });
    imeCommit(editor.view, "，");
    expect(editor.view.state.doc.toString()).toBe("你好,");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("组合提交代码块内逗号不归一", () => {
    editor.view.dispatch({
      changes: { from: 0, insert: "```\n\n```" },
      selection: { anchor: 4 },
    });
    imeCommit(editor.view, ",");
    expect(editor.view.state.doc.toString()).toBe("```\n,\n```");
    expect(editor.view.dom.querySelector(".mdb-slash-menu")).toBeNull();
  });

  it("归一后 slashPos 正确：输入 f 过滤到分栏", () => {
    imeCommit(editor.view, "，");
    editor.view.dispatch({
      changes: { from: 1, insert: "f" },
      selection: { anchor: 2 },
      userEvent: "input.type",
    });
    const labels = Array.from(
      editor.view.dom.querySelectorAll(".mdb-slash-item-label"),
    ).map((el) => el.textContent);
    expect(labels).toContain("分栏");
    expect(labels).toContain("1 栏");
  });
});
