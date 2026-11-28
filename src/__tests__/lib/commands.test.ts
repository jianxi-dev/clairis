import { describe, expect, it } from "vitest";
import type { EditorView } from "@codemirror/view";
import { INSERT_SNIPPET_ID } from "../../lib/commands/builtins";
import {
  executeCommand,
  hasCommand,
  isCommandEnabled,
} from "../../lib/commands/registry";

function viewStub(doc: string, from: number, to: number) {
  const calls: Array<Record<string, any>> = [];
  const view = {
    state: {
      selection: { main: { from, to } },
      sliceDoc: (a: number, b: number) => doc.slice(a, b),
    },
    dispatch: (spec: Record<string, any>) => calls.push(spec),
    focus: () => {},
  } as unknown as EditorView;
  return { view, calls };
}

describe("命令注册表", () => {
  it("未登记 id 返回 false 且不产生编辑", () => {
    const { view, calls } = viewStub("abc", 0, 3);
    expect(executeCommand("unknown-command", { view })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("insert-snippet 把选区替换为引用片段", () => {
    const { view, calls } = viewStub("hello", 0, 5);
    expect(hasCommand(INSERT_SNIPPET_ID)).toBe(true);
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "html" })).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.changes).toEqual({
      from: 0,
      to: 5,
      insert: "<blockquote><p>片段：hello</p></blockquote>\n",
    });
  });

  it("insert-snippet 只在 HTML 编辑器启用", () => {
    const { view, calls } = viewStub("hello", 0, 5);
    expect(isCommandEnabled(INSERT_SNIPPET_ID, { view, language: "css" })).toBe(false);
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "css" })).toBe(false);
    expect(calls).toHaveLength(0);
    expect(isCommandEnabled(INSERT_SNIPPET_ID, { view, language: "html" })).toBe(true);
  });

  it("空选区插入模板", () => {
    const { view, calls } = viewStub("", 0, 0);
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "html" })).toBe(true);
    expect(calls[0]?.changes.insert).toContain("片段：在此写你的内容");
  });
});
