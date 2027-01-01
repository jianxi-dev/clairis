import { registerCommand } from "./registry";
import { useStore } from "../../stores/index";
import { DRAWIO_SEED_XML } from "../../components/Content/DrawioViewer";

export const INSERT_SNIPPET_ID = "insert-snippet";

/** 新建 Excalidraw 白板的种子场景 JSON（与 Rust `ensure_scene_json` 契约一致）。 */
const EXCALIDRAW_SEED = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [],
  appState: {},
  files: {},
});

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

registerCommand({
  id: "new-excalidraw-file",
  label: "新建 Excalidraw 白板",
  icon: "excalidraw",
  scope: "global",
  run: () => {
    useStore.getState().newTabWith("未命名", EXCALIDRAW_SEED, "excalidraw");
    return true;
  },
});

registerCommand({
  id: "new-drawio-file",
  label: "新建 Drawio 图",
  icon: "drawio",
  scope: "global",
  run: () => {
    useStore.getState().newTabWith("未命名", DRAWIO_SEED_XML, "drawio");
    return true;
  },
});
