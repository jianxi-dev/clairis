import { Compartment, type Extension } from "@codemirror/state";
import type { FileKind } from "../types";
import { history } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { EditorView } from "@codemirror/view";
import { editorDecorations } from "./decorations";
import { baseEditorExtensions, fenceCodeLanguage } from "./editor-base";

export { baseEditorExtensions, fenceCodeLanguage } from "./editor-base";
import type { EditorDecorationsOptions } from "./decorations";
import { smartInput } from "./smart-input";
import { slashKeymap } from "./slash";
import { floatingToolbar } from "./orchestration/floating-toolbar";
import { horizontalToolbar } from "./orchestration/horizontal-toolbar";

export const decorCompartment = new Compartment();

/**
 * 撤销历史隔层（#321）。
 *
 * 每个面板只有一个 EditorView，却服务多个页签；历史是 EditorState 的一部分，
 * 不清空的话 A 页签的编辑会让 B 页签的 Ctrl+Z 退回 A 的内容。切页签时由
 * ContentArea 做「摘掉再装回」的重配置来清空它：`history()` 每次返回的是
 * 同一个 StateField 实例，只 reconfigure 成另一个 `history()` 会走
 * StateField 的 reconfigure 分支、原样保留旧值，历史不会重置；必须先
 * reconfigure 成 `[]` 让字段地址消失，再装回才会重新 `create()`。
 */
export const historyCompartment = new Compartment();

/**
 * 编辑态扩展集。
 *
 * 装配模型（见 `decorations/index.ts`）：StateField 按活跃块两态构建，IME
 * 组合期与指针冻结期有守卫，不再整篇重建。保留函数名，调用方（ContentArea
 * 与 source 模式切换）无需改动。
 *
 * 选区工具条与块工具条（shell-editor-batch5 D16）也挂在这里：它们是编辑态
 * 专属界面，随 `decorCompartment` 在 edit / source 之间切换，避免在
 * ContentArea 的装配里再开一个工具条隔层。
 */
export function fullDecorations(
  options?: EditorDecorationsOptions,
): Extension[] {
  return [editorDecorations(options), floatingToolbar()];
}

/** Common base extensions shared by all file kinds */
function commonExtensions(): Extension[] {
  return [
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        // Content sync is handled by ContentArea's listener
      }
    }),
  ];
}

/**
 * Create editor extensions based on file kind.
 */
export function createExtensions(fileKind: FileKind): Extension[] {
  const base = [
    ...baseEditorExtensions(),
    historyCompartment.of(history()),
    ...commonExtensions(),
  ];

  switch (fileKind) {
    case "markdown":
      return [
        ...base,
        markdown({ base: markdownLanguage, codeLanguages: fenceCodeLanguage }),
        smartInput(),
        // 斜杠菜单：`Prec.high` 绑定优先于 defaultKeymap，菜单关闭时全部返回 false。
        slashKeymap(),
        decorCompartment.of(fullDecorations()),
      ];
    case "html":
      return [...base, html(), horizontalToolbar({ language: "html" })];
    case "text":
      return base; // Plain text, no language extension
    default:
      return base;
  }
}

// Legacy function — kept for backward compat, delegates to createExtensions("markdown")
export function createEditorSetup(): Extension[] {
  return createExtensions("markdown");
}
