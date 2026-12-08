/* 容器内嵌套编辑器原语。
 *
 * 供分栏 / 高亮块等容器把「就地编辑」从 `<textarea>` 升级为复用正文同款 CM6
 * 编辑器（继承任务续行、图片渲染、块级格式）。本文件只做基础层：创建嵌套
 * `EditorView`、挂进宿主、提供句柄；容器的接线（点击打开、提交写回源码、
 * Esc 取消）是后续票。
 *
 * 机制照抄 `nested-editor-probe.test.ts` 已验证可行的做法：扩展集由调用方传入
 * （`extensions`），原语不硬编码正文扩展；装饰必须由调用方在扩展里用
 * `StateField` + `EditorView.decorations.from(f)` 提供——`EditorView.decorations.of`
 * 是静态 facet，在嵌套实例上会崩（见探针注释）。
 */
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { history } from "@codemirror/commands";
import { smartInput } from "./smart-input";
import { slashKeymap } from "./slash";
import {
  editorDecorations,
  type EditorDecorationsOptions,
} from "./decorations";
import { baseEditorExtensions, fenceCodeLanguage } from "./editor-base";

/** `openContainerEditor` 的入参。 */
export interface OpenContainerEditorOptions {
  /** 宿主元素：嵌套视图的 DOM 会挂到它的直接子级。 */
  host: HTMLElement;
  /** 容器内容的初始 Markdown。 */
  doc: string;
  /**
   * 嵌套编辑器的扩展集，由调用方装配（如 `createExtensions("markdown")` 的
   * 子集 + 容器自己的装饰）。原语只负责创建视图，不假设正文扩展。
   */
  extensions: Extension[];
  /**
   * 文档变更的实时回调（每次 `docChanged` 触发，参数为新文档字符串）。
   * 与 `commit()` 二选一：需要边打字边同步（如实时预览）就传它，只在关闭时
   * 取一次值就用 `commit()`。
   */
  onChange?: (doc: string) => void;
}

/**
 * 嵌套编辑器扩展集：正文同款能力（markdown / 智能输入 / 斜杠菜单 / 撤销历史 /
 * 活源码装饰），但**排除** `frontmatterHide` / `quoteContainer`——前者对容器内容
 * 无意义，后者会让容器内容里的 `> ` 行再套一层引用卡片。
 *
 * `columns` 不排：嵌套文档是「正文源码」，分栏要像标注那样在嵌套视图里渲染成
 * 布局（`#2277`）；栏内再嵌分栏由显示态 `renderBlockDom` 兜住，不会 widget 套
 * widget 无限递归。
 *
 * 不装 `floatingToolbar()` / `blockHandle()`：那是正文编辑态专属界面，嵌套在
 * 容器里的就地编辑不需要。
 *
 * `options.disable` 会与 `frontmatterHide` / `quoteContainer` 合并（后两者恒含）。
 */
export function buildContainerEditorExtensions(
  options?: EditorDecorationsOptions,
): Extension[] {
  const disable = new Set([
    "frontmatterHide",
    "quoteContainer",
    ...(options?.disable ?? []),
  ]);
  return [
    ...baseEditorExtensions(),
    markdown({ base: markdownLanguage, codeLanguages: fenceCodeLanguage }),
    smartInput(),
    slashKeymap(),
    history(),
    editorDecorations({ ...options, disable }),
  ];
}

/** `openContainerEditor` 返回的句柄。 */
export interface ContainerEditorHandle {
  /** 嵌套视图实例；`destroy()` 后仍返回同一对象（已失效，仅用于断言）。 */
  getView(): EditorView;
  /** 把焦点放进嵌套视图。 */
  focus(): void;
  /** 取当前文档字符串（提交路径）。 */
  commit(): string;
  /** 取消：不回调、直接销毁。 */
  cancel(): void;
  /** 销毁嵌套视图并摘掉宿主内的 DOM；重复调用安全。 */
  destroy(): void;
  /** 视图是否仍在宿主内活着。 */
  isOpen(): boolean;
}

/**
 * 在 `host` 内打开一个嵌套 CM6 编辑器，文档为 `doc`。
 *
 * 宿主 DOM 归调用方所有：本函数只在 `host` 下追加视图 DOM，`destroy()` 时
 * 移除自己追加的那部分，不动宿主的其它子节点。
 */
export function openContainerEditor(
  options: OpenContainerEditorOptions,
): ContainerEditorHandle {
  const { host, doc, extensions, onChange } = options;
  let open = true;

  const destroy = (): void => {
    if (!open) return;
    open = false;
    view.destroy();
    // CM6 的 destroy 会把自己追加的 DOM 摘掉；宿主里若还有残留（异常路径）
    // 一并清掉，保证宿主回到打开前的子节点集合。
    if (view.dom.parentElement === host) view.dom.remove();
  };

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc,
      extensions: [
        ...extensions,
        ...(onChange
          ? [
              EditorView.updateListener.of((update) => {
                if (update.docChanged) onChange(update.state.doc.toString());
              }),
            ]
          : []),
      ],
    }),
  });

  return {
    getView: () => view,
    focus: () => view.focus(),
    commit: () => view.state.doc.toString(),
    cancel: () => destroy(),
    destroy,
    isOpen: () => open && view.dom.isConnected,
  };
}
