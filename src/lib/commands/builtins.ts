import { registerCommand } from "./registry";

export const INSERT_SNIPPET_ID = "insert-snippet";

/**
 * 第一条声明式命令：把选区替换为引用片段。
 * 目录（commands.default.json）已登记；这里只提供执行体。
 */
registerCommand({
  id: INSERT_SNIPPET_ID,
  label: "插入片段",
  icon: "quote",
  scope: "editor",
  // 片段是 HTML 引用块：只在 HTML 编辑器出现，避免在 CSS/Python/JSON 里插入错语言内容。
  when: ({ language }) => language === "html",
  run: ({ view }) => {
    if (!view) return false;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to) || "在此写你的内容";
    const insert = `<blockquote><p>片段：${selected}</p></blockquote>\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length },
    });
    view.focus();
    return true;
  },
});
