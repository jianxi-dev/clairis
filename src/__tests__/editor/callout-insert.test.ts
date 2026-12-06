/**
 * 高亮块正文统一斜杠菜单（#743）。
 *
 * 真实 EditorView 路径：按正文开嵌套 CM6 编辑器，键入 `/` 由嵌套视图自带的
 * `slashKeymap()` 处理（查询模式，替换 `/query`）；「+」手柄走非查询模式
 * （在嵌套光标处零宽插入）。失焦 commit 后落文档；Esc 回滚不留 `/` 残留。
 * 独立片段菜单退役（A-4.6），片段表映射为统一命令（A-4.4）。
 *
 * jsdom 缺 requestAnimationFrame / ResizeObserver，CM6 两者都用。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import { openCalloutContextMenu } from "../../editors/decorations/callout";
import { getCalloutSlashCommands } from "../../editors/decorations/callout-insert";
import { slashMenuApply, slashMenuClose } from "../../editors/slash";

function installPolyfills(): void {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(
        () => cb(performance.now()),
        16,
      )) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  }
  if (typeof globalThis.ResizeObserver !== "function") {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
  // jsdom 的 Range 没有 getClientRects；嵌套 CM6 视图的 measure 会调用它。
  if (typeof Range !== "undefined" && !("getClientRects" in Range.prototype)) {
    Object.defineProperty(
      Range.prototype as unknown as { getClientRects: () => DOMRectList },
      "getClientRects",
      { value: () => [] as unknown as DOMRectList },
    );
  }
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 30));

/**
 * 模拟真实失焦：把焦点移出容器（jsdom 里 dispatchEvent 不会自动移焦点）。
 *
 * outside 必须保持连接：失焦守卫延迟到下一帧判定，届时 activeElement 必须是
 * 容器外的真实元素（body / null 会被当成重渲染瞬态而不提交）。afterEach 统一清理。
 */
function blurOutOf(nested: EditorView): void {
  nested.contentDOM.blur();
  const outside = document.createElement("input");
  document.body.appendChild(outside);
  outside.focus();
  nested.dom.dispatchEvent(new FocusEvent("blur", { bubbles: true, relatedTarget: outside }));
}

describe("callout editor slash context (#743)", () => {
  let parent: HTMLElement;
  let view: EditorView;

  const DOC = "> [!NOTE] 标题\n> 正文\n\n段落";

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    parent?.remove();
    resetDecorationGuards();
  });

  /** 走真实入口：按压正文打开嵌套编辑器，返回嵌套视图。 */
  async function openEditor(): Promise<EditorView> {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: DOC,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    view.requestMeasure();
    const content = view.dom.querySelector<HTMLElement>(".cm-callout-content");
    expect(content).not.toBeNull();
    content?.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    await nextFrame();
    const el = view.dom.querySelector<HTMLElement>(
      '[data-testid="cm-callout-editor"]',
    );
    expect(el).not.toBeNull();
    const nested = EditorView.findFromDOM(el as HTMLElement);
    expect(nested).not.toBeNull();
    return nested as EditorView;
  }

  /** 确定性行内命令：insert 固定文本，不依赖媒体选择器。 */
  const inlineCommand = {
    id: "test-inline",
    label: "测试行内",
    inline: true,
    insert: () => ({ from: 0, to: 0, text: "测试片段" }),
  };

  it("片段表映射为统一斜杠命令（A-4.4）", () => {
    const commands = getCalloutSlashCommands();
    expect(commands.length).toBeGreaterThan(0);
    const link = commands.find((cmd) => cmd.id === "callout-snippet-link");
    expect(link?.label).toBe("链接");
    expect(link?.insert?.(EditorState.create({})).text).toBe("[](url)");
  });

  it("斜杠触发：词首输入 / 打开菜单、焦点留在嵌套视图、主文档逐字节不变", async () => {
    const nested = await openEditor();
    expect(nested.state.doc.toString()).toBe("正文");

    nested.dispatch({ selection: { anchor: 0 } });
    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "/",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(view.dom.querySelectorAll(".mdb-slash-menu")).toHaveLength(1);
    expect(document.activeElement).toBe(nested.contentDOM);
    // 过滤词活在嵌套文档里，主文档不动。
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it("嵌套视图自带任务续行：Enter 续写新任务项，不提交", async () => {
    const nested = await openEditor();
    nested.dispatch({
      changes: { from: 0, to: nested.state.doc.length, insert: "- [ ] 甲" },
      selection: { anchor: 7 },
    });

    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(nested.state.doc.toString()).toBe("- [ ] 甲\n- [ ] ");
    // Enter 不是提交键：主文档仍逐字节不变。
    expect(view.state.doc.toString()).toBe(DOC);
  });

  it("失焦提交：嵌套文档按 `> ` 前缀写回源码", async () => {
    const nested = await openEditor();
    nested.dispatch({
      changes: { from: 0, to: 1, insert: "新" },
      selection: { anchor: 2 },
    });
    blurOutOf(nested);
    await nextFrame();

    expect(view.state.doc.toString()).toBe("> [!NOTE] 标题\n> 新文\n\n段落");
    // 提交后嵌套编辑器拆除。
    expect(
      view.dom.querySelector('[data-testid="cm-callout-editor"]'),
    ).toBeNull();
  });

  it("把手模式：applyText 在嵌套光标处零宽插入，commit 后落文档", async () => {
    const nested = await openEditor();
    nested.dispatch({
      changes: { from: 0, to: 2, insert: "正文内容" },
      selection: { anchor: 2 },
    });

    openCalloutContextMenu(view, nested, nested.dom, [inlineCommand]);
    expect(slashMenuApply(view)).toBe(true);
    expect(nested.state.doc.toString()).toBe("正文测试片段内容");

    blurOutOf(nested);
    await nextFrame();
    expect(view.state.doc.toString()).toBe(
      "> [!NOTE] 标题\n> 正文测试片段内容\n\n段落",
    );
  });

  it("「+」手柄：点击打开同一菜单（把手模式），焦点留在嵌套视图", async () => {
    const nested = await openEditor();
    const handle = view.dom.querySelector<HTMLElement>(
      ".cm-callout-add-handle",
    );
    expect(handle).not.toBeNull();
    handle?.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );

    expect(view.dom.querySelectorAll(".mdb-slash-menu")).toHaveLength(1);
    expect(document.activeElement).toBe(nested.contentDOM);
    // 把手模式无斜杠可回滚：Esc 不改嵌套文档。
    expect(slashMenuClose(view)).toBe(true);
    expect(nested.state.doc.toString()).toBe("正文");
    expect(nested.state.doc.toString()).not.toContain("/");
  });

  it("独立片段菜单 DOM 不出现（A-4.6）", async () => {
    const nested = await openEditor();
    nested.dispatch({ selection: { anchor: 0 } });
    nested.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "/",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(view.dom.querySelectorAll(".mdb-slash-menu")).toHaveLength(1);
    expect(view.dom.querySelectorAll(".cm-callout-insert-menu")).toHaveLength(
      0,
    );
    expect(
      view.dom.querySelector('[data-testid="cm-callout-insert-menu"]'),
    ).toBeNull();
  });
});
