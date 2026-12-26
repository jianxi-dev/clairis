/**
 * 块级装饰（简型）测试：分割线 / 链接 / 图片 / mermaid。
 *
 * 移植自 md-bundle `test/decorations-image.test.ts` 与 `test/media-mermaid.test.ts`
 * 的相关用例，并补上「四种块型 × 活跃/非活跃两态」的逐块型断言（红线 5：
 * 显示 = 源码，装饰只影响视图，文档值永不改变）。
 *
 * jsdom 缺 requestAnimationFrame / ResizeObserver，CM6 两者都用。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Range } from "@codemirror/state";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
  type EditorDecorationsOptions,
} from "../../editors/decorations";
import { createHrDecorations } from "../../editors/decorations/hr";
import { createLinkDecorations } from "../../editors/decorations/link";
import {
  classifyMedia,
  createImageDecorations,
  parseImageAttributes,
  parseImageWidth,
  scanImageReference,
  serializeImageAttributes,
  writeImageAttributes,
  applyMediaWidthToText,
  computeResize,
  MAX_IMAGE_WIDTH,
  MIN_IMAGE_WIDTH,
  type ImageResolver,
} from "../../editors/decorations/image";
import { IMAGE_RESIZE_HANDLES } from "../../editors/decorations/imageToolbar";
import {
  classifyFileEmbed,
  embedDescriptionOf,
  migrateLegacyEmbedState,
} from "../../editors/decorations/fileEmbed";
import { createMermaidDecorations } from "../../editors/decorations/mermaid";
import { deselectImage } from "../../editors/decorations/imageToolbar";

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
}

interface WidgetLike {
  eq(other: unknown): boolean;
  toDOM(): HTMLElement;
  ignoreEvent(event?: Event): boolean;
}

function widgetOf(deco: Range<Decoration>): WidgetLike {
  return deco.value.spec.widget;
}

/** 已知图片返回 dataUrl，其余返回 null。 */
const stubResolver: ImageResolver = (path: string) =>
  path === "photo.png" ? "data:image/png;base64,abc123" : null;

describe("block decorations", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    parent?.remove();
    deselectImage();
    resetDecorationGuards();
  });

  function createEditor(
    doc: string,
    options?: EditorDecorationsOptions,
  ): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations(options)],
      }),
    });
  }

  function placeCursor(pos: number): void {
    view.dispatch({ selection: { anchor: pos } });
    view.requestMeasure();
  }

  // --- 分割线 -------------------------------------------------------------

  describe("hr decoration", () => {
    it("styles an inactive thematic break and hides its markers", () => {
      view = createEditor("---\n\nParagraph");
      placeCursor(6);

      expect(view.dom.querySelector(".cm-thematic-break")).not.toBeNull();
      expect(view.dom.querySelector(".cm-content")?.textContent).not.toContain(
        "---",
      );
    });

    it("reveals the raw `---` when the cursor enters the hr line", () => {
      view = createEditor("---\n\nParagraph");
      placeCursor(1);

      expect(view.dom.querySelector(".cm-thematic-break")).toBeNull();
      expect(view.dom.querySelector(".cm-content")?.textContent).toContain(
        "---",
      );
    });

    it("matches `***`, `___`, `----` and spaced forms, but not mixed runs", () => {
      expect(createHrDecorations("***")).toHaveLength(2);
      expect(createHrDecorations("___")).toHaveLength(2);
      expect(createHrDecorations("----")).toHaveLength(2);
      expect(createHrDecorations("- - -")).toHaveLength(2);
      expect(createHrDecorations("-*-")).toHaveLength(0);
      expect(createHrDecorations("--")).toHaveLength(0);
    });

    it("preserves the document value", () => {
      view = createEditor("---\n\nParagraph");
      expect(view.state.doc.toString()).toBe("---\n\nParagraph");
    });
  });

  // --- 链接 ---------------------------------------------------------------

  describe("link decoration", () => {
    it("hides the brackets and URL of an inactive link", () => {
      view = createEditor("[文字](https://example.com)\n\nParagraph");
      placeCursor(35);

      const link = view.dom.querySelector(".cm-link");
      expect(link).not.toBeNull();
      expect(link?.textContent).toBe("文字");
      expect(link?.classList.contains("cm-block-active")).toBe(false);
      const text = view.dom.querySelector(".cm-content")?.textContent ?? "";
      expect(text).not.toContain("https://example.com");
      expect(text).not.toContain("](");
    });

    it("keeps the raw source visible when the cursor enters the link", () => {
      view = createEditor("[文字](https://example.com)");
      placeCursor(1);

      const link = view.dom.querySelector(".cm-link.cm-block-active");
      expect(link).not.toBeNull();
      expect(link?.textContent).toBe("文字");
      const text = view.dom.querySelector(".cm-content")?.textContent ?? "";
      expect(text).toContain("[文字](https://example.com)");
    });

    it("skips links inside fenced code, tables and mermaid blocks", () => {
      expect(createLinkDecorations("```\n[a](b)\n```")).toHaveLength(0);
      expect(createLinkDecorations("| [a](b) |\n| --- |")).toHaveLength(0);
      expect(createLinkDecorations("```mermaid\n[a](b)\n```")).toHaveLength(0);
    });

    it("does not treat an image reference as a link", () => {
      expect(createLinkDecorations("![alt](photo.png)")).toHaveLength(0);
    });

    it("preserves the document value", () => {
      view = createEditor("[文字](https://example.com)");
      expect(view.state.doc.toString()).toBe("[文字](https://example.com)");
    });
  });

  // --- 图片 ---------------------------------------------------------------

  describe("image decoration", () => {
    it("renders an img widget for a resolved image", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const widget = view.dom.querySelector(".cm-image-widget");
      expect(widget).not.toBeNull();
      const img = widget?.querySelector("img");
      expect(img?.getAttribute("src")).toBe("data:image/png;base64,abc123");
      expect(img?.getAttribute("alt")).toBe("alt text");
    });

    it("falls back to an explicit placeholder when the resolver returns null", () => {
      view = createEditor("![alt text](unknown.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const widget = view.dom.querySelector(".cm-image-widget");
      expect(widget).not.toBeNull();
      expect(widget?.querySelector("img")).toBeNull();
      expect(widget?.textContent).toContain("[图片: unknown.png]");
      const placeholder = widget?.querySelector(".cm-media-placeholder");
      expect(placeholder?.getAttribute("data-testid")).toBe("media-unresolved");
      expect(placeholder?.getAttribute("data-media-kind")).toBe("image");
    });

    it("falls back to text when no resolver is injected", () => {
      view = createEditor("![alt text](photo.png)");
      placeCursor(view.state.doc.length);

      expect(view.dom.querySelector(".cm-image-widget")?.textContent).toContain(
        "[图片: photo.png]",
      );
    });

    it("passes the `./`-prefixed path verbatim to the resolver", () => {
      const seen: string[] = [];
      const resolver: ImageResolver = (path) => {
        seen.push(path);
        return path.replace(/^\.\//, "") === "photo.png"
          ? "data:image/png;base64,abc123"
          : null;
      };

      view = createEditor("![dot](./photo.png)", { resolveImage: resolver });
      placeCursor(view.state.doc.length);

      expect(seen).toContain("./photo.png");
      expect(
        view.dom.querySelector(".cm-image-widget img")?.getAttribute("src"),
      ).toBe("data:image/png;base64,abc123");
      expect(view.state.doc.toString()).toBe("![dot](./photo.png)");
    });

    it("rounds the img via clip-path and uses the theme surface, not a dark fill", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const widget = view.dom.querySelector(
        ".cm-image-widget",
      ) as HTMLElement | null;
      const img = widget?.querySelector("img") as HTMLElement | null;
      expect(img?.style.clipPath).toBe("inset(0 round var(--media-radius))");
      expect(widget?.style.backgroundColor).toBe("var(--app-surface)");
      expect(widget?.style.overflow).toBe("");
      expect(widget?.style.borderRadius).toBe("");
    });

    it("does not create a widget for images inside code fences", () => {
      view = createEditor("```\n![alt text](photo.png)\n```", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      expect(view.dom.querySelector(".cm-image-widget")).toBeNull();
    });

    it("前导空格不影响媒体引用渲染，真缩进代码仍抑制", () => {
      view = createEditor("    ![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);
      expect(view.dom.querySelector(".cm-image-widget")).not.toBeNull();

      view = createEditor("    const x = ![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);
      expect(view.dom.querySelector(".cm-image-widget")).toBeNull();
    });

    it("上方插入文字后图片 img 与 src 仍在（widget 复用不丢媒体节点）", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const before = view.dom.querySelector(
        ".cm-image-widget img",
      ) as HTMLImageElement | null;
      expect(before?.getAttribute("src")).toBe("data:image/png;base64,abc123");

      // 在图片上方插入一行：图片 run 的 from 漂移，命中 updateDOM 复用分支。
      view.dispatch({ changes: { from: 0, insert: "标题\n\n" } });
      view.requestMeasure();

      const after = view.dom.querySelector(
        ".cm-image-widget img",
      ) as HTMLImageElement | null;
      expect(after).not.toBeNull();
      expect(after?.getAttribute("src")).toBe("data:image/png;base64,abc123");
      expect(after?.getAttribute("alt")).toBe("alt text");
      const widget = view.dom.querySelector(
        ".cm-image-widget",
      ) as HTMLElement | null;
      expect(widget?.dataset.imageFrom).toBe(String("标题\n\n".length));
    });

    it("点击选中图片：data-selected + 4 个角点，工具条 10 按钮", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
      widget.click();

      expect(widget.dataset.selected).toBe("true");
      expect(widget.querySelectorAll(".cm-image-corner")).toHaveLength(4);
      const toolbar = document.querySelector<HTMLElement>(
        '[data-testid="img-toolbar"]',
      );
      expect(toolbar).not.toBeNull();
      expect(toolbar!.querySelectorAll("button")).toHaveLength(10);
    });

    it("工具条动作按 from / path / alt 调用注入回调", () => {
      const calls: string[] = [];
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
        onImageAi: (path, alt) => calls.push(`ai:${path}:${alt}`),
        onImageComment: (from) => calls.push(`comment:${from}`),
        onImageAlign: (from, align) => calls.push(`align:${from}:${align}`),
        onImageCut: (from) => calls.push(`cut:${from}`),
        onImageCopy: (from) => calls.push(`copy:${from}`),
        onImageDelete: (from) => calls.push(`delete:${from}`),
      });
      placeCursor(view.state.doc.length);

      (view.dom.querySelector(".cm-image-widget") as HTMLElement).click();

      const click = (testid: string): void => {
        (
          document.querySelector(`[data-testid="${testid}"]`) as HTMLElement
        ).click();
      };
      click("img-toolbar-ai");
      click("img-toolbar-comment");
      click("img-toolbar-align-left");
      click("img-toolbar-cut");
      click("img-toolbar-copy");
      click("img-toolbar-delete");

      expect(calls).toEqual([
        "ai:photo.png:alt text",
        "comment:0",
        "align:0:left",
        "cut:0",
        "copy:0",
        "delete:0",
      ]);
    });

    it("缺省回调的按钮禁用（含裁剪）", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      (view.dom.querySelector(".cm-image-widget") as HTMLElement).click();

      const crop = document.querySelector<HTMLButtonElement>(
        '[data-testid="img-toolbar-crop"]',
      );
      expect(crop?.disabled).toBe(true);
      expect(crop?.title).toBe("裁剪");
      const copy = document.querySelector<HTMLButtonElement>(
        '[data-testid="img-toolbar-copy"]',
      );
      expect(copy?.disabled).toBe(true);
    });

    it("点击外部取消选中并移除工具条", () => {
      view = createEditor("![alt text](photo.png)", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
      widget.click();
      expect(widget.dataset.selected).toBe("true");

      document.body.click();

      expect(widget.dataset.selected).toBe("false");
      expect(document.querySelector('[data-testid="img-toolbar"]')).toBeNull();
    });

    it("选中图片被删除后工具条自动移除", async () => {
      view = createEditor("![alt text](photo.png)\n", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);

      (view.dom.querySelector(".cm-image-widget") as HTMLElement).click();
      expect(
        document.querySelector('[data-testid="img-toolbar"]'),
      ).not.toBeNull();

      view.dispatch({ changes: { from: 0, to: view.state.doc.length } });

      await vi.waitFor(() => {
        expect(
          document.querySelector('[data-testid="img-toolbar"]'),
        ).toBeNull();
      });
    });

    it("视频块输出占位容器（#2254：挂 ArtPlayer 覆盖层，不再造原生 video）", () => {
      const decos = createImageDecorations(
        "![clip](clip.mp4)",
        () => "media://localhost/tmp/clip.mp4",
        undefined,
        undefined,
        "pane-1",
      );
      expect(decos).toHaveLength(1);
      const dom = widgetOf(decos[0]).toDOM();
      expect(dom.classList.contains("cm-media-widget")).toBe(true);
      expect(dom.classList.contains("cm-media-video")).toBe(true);
      // 占位带注册所需 data 属性；播放器由 MediaPlayerHost 覆盖，不在 widget 内。
      expect(dom.getAttribute("data-media-slot")).toBe("pane-1");
      expect(dom.getAttribute("data-media-src")).toBe(
        "media://localhost/tmp/clip.mp4",
      );
      expect(dom.getAttribute("data-media-from")).toBe("0");
      expect(dom.querySelector("video")).toBeNull();
      expect(dom.querySelector(".cm-media-placeholder")).toBeNull();
    });

    it("解析失败：视频出显式占位，不再写原始相对路径（#903）", () => {
      const dom = widgetOf(
        createImageDecorations("![clip](clip.mp4)")[0],
      ).toDOM();
      expect(dom.querySelector("video")).toBeNull();
      const placeholder = dom.querySelector(".cm-media-placeholder");
      expect(placeholder?.getAttribute("data-testid")).toBe("media-unresolved");
      expect(placeholder?.getAttribute("data-media-kind")).toBe("video");
      expect(placeholder?.textContent).toContain("[视频: clip.mp4]");
    });

    it("视频容器带 media-kind / 默认居中 / 属性块宽度与对齐生效", () => {
      const resolve = (): string => "media://localhost/tmp/clip.mp4";
      const plain = widgetOf(
        createImageDecorations("![clip](clip.mp4)", resolve)[0],
      ).toDOM();
      expect(plain.dataset.mediaKind).toBe("video");
      expect(plain.dataset.align).toBe("center");
      expect(plain.style.width).toBe("");

      const sized = widgetOf(
        createImageDecorations(
          "![clip](clip.mp4){width=420 align=left}",
          resolve,
        )[0],
      ).toDOM();
      expect(sized.dataset.align).toBe("left");
      expect(sized.style.width).toBe("420px");
      expect(sized.dataset.width).toBe("420");
    });

    it("文件卡片接入样式面板：media-from / 默认左对齐 / 宽度生效", () => {
      const dom = widgetOf(
        createImageDecorations("![archive](archive.zip)")[0],
      ).toDOM();
      expect(dom.dataset.mediaKind).toBe("file");
      expect(dom.dataset.mediaFrom).toBe("0");
      expect(dom.dataset.align).toBe("left");

      const sized = widgetOf(
        createImageDecorations(
          "![archive](archive.zip){width=420 align=right}",
        )[0],
      ).toDOM();
      expect(sized.dataset.align).toBe("right");
      expect(sized.style.width).toBe("420px");
      expect(sized.dataset.width).toBe("420");
    });

    it("renders an attachment card for a non-image, non-video extension", () => {
      const dom = widgetOf(
        createImageDecorations("![archive](archive.zip)")[0],
      ).toDOM();
      expect(dom.classList.contains("cm-media-file")).toBe(true);
      expect(dom.dataset.testid).toBe("media-attachment");
      expect(dom.querySelector("a")).toBeNull();
      const icon = dom.querySelector("svg[data-icon]");
      expect(icon?.getAttribute("data-icon")).toBe("text");
      const name = dom.querySelector('[data-testid="media-attachment-name"]');
      expect(name?.textContent).toBe("archive.zip");
      const size = dom.querySelector('[data-testid="media-attachment-size"]');
      expect(size).not.toBeNull();
    });

    it("pdf / md / html 引用渲染为内嵌 widget，不退化成文件卡片", () => {
      for (const [ref, kind] of [
        ["![report](report.pdf)", "pdf"],
        ["![note](note.md)", "md"],
        ["![page](page.html)", "html"],
        ["![web](https://example.com/page.html)", "html"],
      ] as const) {
        const dom = widgetOf(createImageDecorations(ref)[0]).toDOM();
        expect(dom.classList.contains("cm-embed-widget")).toBe(true);
        expect(dom.dataset.embedKind).toBe(kind);
        expect(dom.querySelector(".cm-media-file")).toBeNull();
      }
    });

    it("行内代码里的图片 / 内嵌语法不生成 widget（#3255）", () => {
      const doc = "- [ ] `![alt](x.excalidraw)` 内嵌块\n";
      expect(createImageDecorations(doc)).toHaveLength(0);
      const inline = "前缀 `![图](photo.png)` 后缀";
      expect(createImageDecorations(inline, stubResolver)).toHaveLength(0);
      // 独占段的真实引用仍生成 widget（不误伤）。
      expect(createImageDecorations("![白板](demo.excalidraw)\n")).toHaveLength(
        1,
      );
    });

    it("无扩展名的远程引用不再当网页 iframe，退化为图片 widget（#2543）", () => {
      const url = "https://cdn.feishu.cn/x?code=abc";
      const dom = widgetOf(
        createImageDecorations(`![图](${url})`, (p) => p)[0],
      ).toDOM();
      expect(dom.classList.contains("cm-image-widget")).toBe(true);
      const img = dom.querySelector("img");
      expect(img).not.toBeNull();
      expect(img!.getAttribute("src")).toBe(url);
      expect(dom.classList.contains("cm-embed-widget")).toBe(false);
    });

    it("旧两态值迁移到三态：name → card、content → embed、未知 → embed", () => {
      expect(migrateLegacyEmbedState("name")).toBe("card");
      expect(migrateLegacyEmbedState("content")).toBe("embed");
      expect(migrateLegacyEmbedState("card")).toBe("embed");
      expect(migrateLegacyEmbedState("")).toBe("embed");
    });

    it("描述副标题取值：alt → title → 类型描述；全空返回类型描述", () => {
      expect(embedDescriptionOf("md", "会议记录", null)).toBe("会议记录");
      expect(embedDescriptionOf("pdf", "", "年度报告")).toBe("年度报告");
      expect(embedDescriptionOf("md", "", null)).toBe("Markdown 文档");
      expect(embedDescriptionOf("pdf", "", null)).toBe("PDF 文档");
      expect(embedDescriptionOf("html", "", null)).toBe("HTML 页面");
      expect(embedDescriptionOf("web", "", null)).toBe("网页");
    });

    it("内嵌 widget 头部：类型图标 + 文件名主标题 + 描述副标题", () => {
      const dom = widgetOf(
        createImageDecorations("![记录](note.md)")[0],
      ).toDOM();
      expect(dom.querySelector(".cm-embed-name svg[data-icon]")).not.toBeNull();
      expect(dom.querySelector(".cm-embed-name-text")?.textContent).toBe(
        "note.md",
      );
      expect(dom.querySelector(".cm-embed-name-desc")?.textContent).toBe(
        "记录",
      );
      expect(dom.dataset.embedState).toBe("embed");
      expect(dom.dataset.embedPath).toBe("note.md");
    });

    it("classifies media by extension, mirroring the preview renderer", () => {
      expect(classifyMedia("clip.mp4")).toBe("video");
      expect(classifyMedia("clip.webm")).toBe("video");
      expect(classifyMedia("song.mp3")).toBe("audio");
      expect(classifyMedia("song.m4a")).toBe("audio");
      expect(classifyMedia("report.pdf")).toBe("file");
      expect(classifyMedia("archive.zip?v=2")).toBe("file");
      expect(classifyMedia("x.png")).toBe("image");
      expect(classifyMedia("photo.JPEG")).toBe("image");
      expect(classifyMedia("no-extension")).toBe("image");
    });

    it("内嵌白板引用分类为 excalidraw（含 .excalidraw.md / .svg / .png 容器）", () => {
      expect(classifyFileEmbed("demo.excalidraw")).toBe("excalidraw");
      expect(classifyFileEmbed("demo.excalidraw.md")).toBe("excalidraw");
      expect(classifyFileEmbed("assets/demo.excalidraw")).toBe("excalidraw");
      expect(classifyFileEmbed("demo.EXCALIDRAW")).toBe("excalidraw");
      expect(classifyFileEmbed("demo.excalidraw.svg")).toBe("excalidraw");
      expect(classifyFileEmbed("demo.excalidraw.png")).toBe("excalidraw");
      expect(classifyFileEmbed("demo.md")).toBe("md");
    });

    it("白板内嵌 widget 头部描述取 alt / 类型描述", () => {
      expect(embedDescriptionOf("excalidraw", "示意图", null)).toBe("示意图");
      expect(embedDescriptionOf("excalidraw", "", null)).toBe("白板");
    });

    it("reads a persisted `<!--w=N-->` width after the image", () => {
      expect(parseImageWidth("![a](b.png)<!--w=320-->", 11)).toBe(320);
      expect(parseImageWidth("![a](b.png)<!--w=1-->", 11)).toBeNull();
      expect(parseImageWidth("![a](b.png)", 11)).toBeNull();
    });

    it("preserves the document value", () => {
      const original = "Some text ![alt](photo.png) more text";
      view = createEditor(original, { resolveImage: stubResolver });
      expect(view.state.doc.toString()).toBe(original);
    });
  });

  // --- 图片属性块 ---------------------------------------------------------

  describe("image attribute block", () => {
    it("parses width/height/align/crop and ignores unknown keys", () => {
      expect(
        parseImageAttributes(
          "width=920 height=600 align=left crop=10,20,300,400",
        ),
      ).toEqual({
        width: 920,
        height: 600,
        align: "left",
        crop: [10, 20, 300, 400],
      });
      expect(parseImageAttributes("width=10 unknown=x height=20")).toEqual({
        width: 10,
        height: 20,
        align: null,
        crop: null,
      });
      expect(parseImageAttributes("align=diagonal crop=1,2,3")).toEqual({
        width: null,
        height: null,
        align: null,
        crop: null,
      });
    });

    it("serializes attributes in a stable order", () => {
      expect(
        serializeImageAttributes({
          width: 920,
          height: 600,
          align: "left",
          crop: [10, 20, 300, 400],
        }),
      ).toBe("{width=920 height=600 align=left crop=10,20,300,400}");
      expect(
        serializeImageAttributes({
          width: null,
          height: null,
          align: null,
          crop: null,
        }),
      ).toBe("");
    });

    it("scans a parenthesized path without stopping at the inner paren", () => {
      const md = "![a](assets/image%20(1).png)";
      const ref = scanImageReference(md, 0);
      expect(ref?.path).toBe("assets/image%20(1).png");
      expect(ref?.end).toBe(md.length);
      expect(ref?.attrText).toBeNull();
    });

    it("scans an angle-wrapped path with spaces and parens", () => {
      const ref = scanImageReference("![a](<path with spaces (1).png>)", 0);
      expect(ref?.path).toBe("path with spaces (1).png");
      expect(ref?.title).toBeNull();
    });

    it("scans an attribute block after the closing paren", () => {
      const md = "![a](b.png){width=920 height=600}";
      const ref = scanImageReference(md, 0);
      expect(ref?.end).toBe("![a](b.png)".length);
      expect(ref?.attrText).toBe("width=920 height=600");
      expect(ref?.attrStart).toBe("![a](b.png)".length);
      expect(ref?.attrEnd).toBe(md.length);
    });

    it("scans an optional title before the closing paren", () => {
      const ref = scanImageReference('![a](b.png "title")', 0);
      expect(ref?.path).toBe("b.png");
      expect(ref?.title).toBe("title");
    });

    it("scans a bare path with spaces (Obsidian tolerance, unbracketed)", () => {
      const name =
        "【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001 - 【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk.mp4";
      const md = `![${name}](assets/${name}){width=863}`;
      const ref = scanImageReference(md, 0);
      expect(ref?.path).toBe(`assets/${name}`);
      expect(ref?.end).toBe(`![${name}](assets/${name})`.length);
      expect(ref?.attrText).toBe("width=863");
      expect(ref?.title).toBeNull();
    });

    it("bare path with spaces keeps a quoted title out of the path", () => {
      const ref = scanImageReference('![a](assets/a b.png "title")', 0);
      expect(ref?.path).toBe("assets/a b.png");
      expect(ref?.title).toBe("title");
    });

    it("bare path with spaces still rejects a cross-line reference", () => {
      expect(scanImageReference("![a](b.png\nnext line)", 0)).toBeNull();
    });

    it("reads a legacy comment width", () => {
      expect(parseImageWidth("![a](b.png)<!--w=635-->", 11)).toBe(635);
      expect(parseImageWidth("![a](b.png)", 11)).toBeNull();
    });

    it("writer replaces a legacy comment with an attribute block", () => {
      view = createEditor("![a](b.png)<!--w=635-->");
      placeCursor(view.state.doc.length);
      const ok = writeImageAttributes(view, 0, {
        width: 700,
        height: null,
        align: null,
        crop: null,
      });
      expect(ok).toBe(true);
      expect(view.state.doc.toString()).toBe("![a](b.png){width=700}");
    });

    it("writer preserves existing height/align/crop", () => {
      view = createEditor("![a](b.png){width=100 height=50 align=left}");
      placeCursor(view.state.doc.length);
      const ok = writeImageAttributes(view, 0, {
        width: 200,
        height: 50,
        align: "left",
        crop: null,
      });
      expect(ok).toBe(true);
      expect(view.state.doc.toString()).toBe(
        "![a](b.png){width=200 height=50 align=left}",
      );
    });

    it("applyMediaWidthToText 写入视频宽度并保留 align（#2456）", () => {
      const md = "![clip](<assets/clip.mp4>){align=left}";
      const next = applyMediaWidthToText(md, 0, 837);
      expect(next).toBe("![clip](<assets/clip.mp4>){width=837 align=left}");
    });

    it("applyMediaWidthToText 无属性块时追加 {width=…}（#2456）", () => {
      expect(applyMediaWidthToText("![clip](clip.mp4)\n", 0, 640)).toBe(
        "![clip](clip.mp4){width=640}\n",
      );
    });

    it("applyMediaWidthToText 引用起点非 0 时定位正确（#2456）", () => {
      const md = "前文\n\n![clip](clip.mp4)\n";
      const from = md.indexOf("![");
      expect(applyMediaWidthToText(md, from, 500)).toBe(
        "前文\n\n![clip](clip.mp4){width=500}\n",
      );
    });

    it("applyMediaWidthToText 非媒体引用返回 null（#2456）", () => {
      expect(applyMediaWidthToText("普通文本\n", 0, 500)).toBeNull();
    });

    it("widget hides the attribute block so neither is visible", () => {
      view = createEditor("![a](photo.png){width=920}", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);
      expect(view.dom.querySelector(".cm-image-widget")).not.toBeNull();
      const text = view.dom.querySelector(".cm-content")?.textContent ?? "";
      expect(text).not.toContain("width=920");
      expect(text).not.toContain("{");
    });

    it("widget applies the attribute width to the img", () => {
      view = createEditor("![a](photo.png){width=920}", {
        resolveImage: stubResolver,
      });
      placeCursor(view.state.doc.length);
      const img = view.dom.querySelector(".cm-image-widget img");
      expect(img?.getAttribute("data-width")).toBe("920");
    });

    it("widget keeps a parenthesized path intact", () => {
      const md = "![a](assets/image%20(1).png){width=920}";
      view = createEditor(md, {
        resolveImage: (p) =>
          p === "assets/image%20(1).png" ? "data:image/png;base64,abc" : null,
      });
      placeCursor(view.state.doc.length);
      const img = view.dom.querySelector(".cm-image-widget img");
      expect(img?.getAttribute("src")).toBe("data:image/png;base64,abc");
      expect(img?.getAttribute("data-width")).toBe("920");
      expect(view.state.doc.toString()).toBe(md);
    });
  });

  // --- mermaid ------------------------------------------------------------

  describe("mermaid decoration", () => {
    const DOC = "```mermaid\ngraph TD;\n```";
    const hydrate = () =>
      vi.fn(async (_root: HTMLElement, _theme: "dark" | "light") => {});

    it("replaces an inactive mermaid block across its whole line range", () => {
      const decos = createMermaidDecorations(DOC, -1, -1, hydrate());
      expect(decos).toHaveLength(1);
      expect(decos[0].from).toBe(0);
      expect(decos[0].to).toBe(DOC.length);
      expect(decos[0].value.spec.block).toBe(true);
    });

    it("emits nothing for the active block (source stays editable)", () => {
      expect(
        createMermaidDecorations(DOC, 0, DOC.length, hydrate()),
      ).toHaveLength(0);
    });

    it("handles tilde fences and ignores non-mermaid or unlabelled fences", () => {
      expect(
        createMermaidDecorations(
          "~~~mermaid\ngraph TD;\n~~~",
          -1,
          -1,
          hydrate(),
        ),
      ).toHaveLength(1);
      expect(
        createMermaidDecorations("```ts\nlet x = 1;\n```", -1, -1, hydrate()),
      ).toHaveLength(0);
      expect(
        createMermaidDecorations("```\nplain\n```", -1, -1, hydrate()),
      ).toHaveLength(0);
    });

    it("emits nothing when no hydrator is injected", () => {
      expect(createMermaidDecorations(DOC, -1, -1)).toHaveLength(0);
    });

    it("hands clicks to the editor so the cursor can enter the block", () => {
      const widget = widgetOf(
        createMermaidDecorations(DOC, -1, -1, hydrate())[0],
      );
      expect(widget.ignoreEvent()).toBe(false);
    });

    it("shows the diagram widget when inactive and reveals the source when active", () => {
      const hydrator = hydrate();
      // 末尾带一段正文：光标落在正文里时围栏块非活跃（出图），
      // 光标进围栏块时活跃（源码可见）。光标本就在块内时不可能「非活跃」。
      const docWithTail = `${DOC}\n\n正文`;
      view = createEditor(docWithTail, { hydrateMermaid: hydrator });
      placeCursor(docWithTail.length - 1);

      expect(view.dom.querySelector(".cm-mermaid-block")).not.toBeNull();
      expect(
        view.dom.querySelector(".cm-content")?.textContent ?? "",
      ).not.toContain("```mermaid");
      expect(hydrator).toHaveBeenCalled();
      const root = hydrator.mock.calls[0]?.[0];
      expect(root).toBeInstanceOf(HTMLElement);
      expect(root?.classList.contains("cm-mermaid-block")).toBe(true);

      placeCursor(1);
      const activeText =
        view.dom.querySelector(".cm-content")?.textContent ?? "";
      expect(activeText).toContain("```mermaid");
      expect(activeText).toContain("graph TD;");
    });

    it("does not label a mermaid fence with the code language widget", () => {
      view = createEditor(DOC, { hydrateMermaid: hydrate() });
      placeCursor(view.state.doc.length);

      expect(view.dom.querySelector(".cm-fenced-code-language")).toBeNull();
    });

    it("survives a hydrator that rejects or throws", () => {
      const rejecting = vi.fn(async () => {
        throw new Error("boom");
      });
      view = createEditor(DOC, { hydrateMermaid: rejecting });
      expect(() => placeCursor(view.state.doc.length)).not.toThrow();

      view.destroy();
      const throwing = (() => {
        throw new Error("sync boom");
      }) as unknown as () => Promise<void>;
      view = createEditor(DOC, { hydrateMermaid: throwing });
      expect(() => placeCursor(view.state.doc.length)).not.toThrow();
    });

    it("preserves the document value", () => {
      view = createEditor(DOC, { hydrateMermaid: hydrate() });
      expect(view.state.doc.toString()).toBe(DOC);
    });
  });

  // --- 逐块型两态矩阵 -----------------------------------------------------

  describe("per-block-type active / inactive matrix", () => {
    const cases: Array<{
      name: string;
      doc: string;
      inactivePos: number;
      activePos: number;
      inactiveQuery: string;
      activeQuery: string;
      activeSelector?: string;
      options?: EditorDecorationsOptions;
    }> = [
      {
        name: "hr",
        doc: "---\n\nParagraph",
        inactivePos: 6,
        activePos: 1,
        inactiveQuery: ".cm-thematic-break",
        activeQuery: ".cm-thematic-break",
      },
      {
        name: "link",
        doc: "[文字](https://example.com)\n\nParagraph",
        inactivePos: 32,
        activePos: 2,
        inactiveQuery: ".cm-link:not(.cm-block-active)",
        activeQuery: ".cm-link",
        activeSelector: ".cm-link.cm-block-active",
      },
      {
        name: "image",
        doc: "![alt](photo.png)\n\nParagraph",
        inactivePos: 24,
        activePos: 2,
        inactiveQuery: ".cm-image-widget",
        activeQuery: ".cm-image-widget",
        activeSelector: ".cm-image-widget",
        options: { resolveImage: stubResolver },
      },
      {
        name: "mermaid",
        doc: "```mermaid\ngraph TD;\n```\n\nParagraph",
        inactivePos: 32,
        activePos: 1,
        inactiveQuery: ".cm-mermaid-block",
        activeQuery: ".cm-mermaid-block",
        options: { hydrateMermaid: async () => {} },
      },
    ];

    for (const c of cases) {
      it(`${c.name}: renders in the inactive state`, () => {
        view = createEditor(c.doc, c.options);
        placeCursor(c.inactivePos);
        expect(view.dom.querySelector(c.inactiveQuery)).not.toBeNull();
        expect(view.state.doc.toString()).toBe(c.doc);
      });

      it(`${c.name}: drops the rendered form in the active state`, () => {
        view = createEditor(c.doc, c.options);
        placeCursor(c.activePos);
        if (c.activeSelector) {
          expect(view.dom.querySelector(c.activeSelector)).not.toBeNull();
        } else {
          expect(view.dom.querySelector(c.activeQuery)).toBeNull();
        }
        expect(view.state.doc.toString()).toBe(c.doc);
      });
    }
  });

  // --- 缩放几何（#2546） ---------------------------------------------------

  describe("computeResize 等比缩放", () => {
    const specOf = (handle: string) =>
      IMAGE_RESIZE_HANDLES.find((candidate) => candidate.handle === handle)!;

    it("角把手按给定比例等比缩放（无裁剪图用原图比例）", () => {
      const se = specOf("se");
      // 原图 2000×1400（ratio 10/7），拖大 → 两轴同比例。
      const grown = computeResize(se, 200, 140, 2000 / 1400, 100, 100);
      expect(grown.width).toBeGreaterThan(200);
      expect(grown.height).toBeGreaterThan(140);
      expect(grown.width / grown.height).toBeCloseTo(2000 / 1400, 5);
    });

    it("裁剪图用裁剪矩形比例，不用原图比例", () => {
      const se = specOf("se");
      // 原图 2000×1400，裁剪可见区 400×400（ratio 1）。
      // 若误用原图比例，高度会按 10/7 推导 → 扩到原图高（#2546）。
      const cropped = computeResize(se, 200, 200, 400 / 400, 100, 100);
      expect(cropped.width).toBeGreaterThan(200);
      expect(cropped.height).toBeGreaterThan(200);
      expect(cropped.width / cropped.height).toBeCloseTo(1, 5);
    });

    it("向内拖减小，向外拖增大（e 把手）", () => {
      const e = specOf("e");
      const grown = computeResize(e, 200, 140, 10 / 7, 80, 0);
      const shrunk = computeResize(e, 200, 140, 10 / 7, -80, 0);
      expect(grown.width).toBeGreaterThan(200);
      expect(shrunk.width).toBeLessThan(200);
      expect(shrunk.width).toBeGreaterThanOrEqual(MIN_IMAGE_WIDTH);
    });

    it("宽度触界时从高度反推，比例不丢", () => {
      const se = specOf("se");
      const maxed = computeResize(se, 200, 140, 10 / 7, 5000, 5000);
      expect(maxed.width).toBeLessThanOrEqual(MAX_IMAGE_WIDTH);
      expect(maxed.width / maxed.height).toBeCloseTo(10 / 7, 5);
    });

    it("高度触界时从高度反推宽度，比例保持不塌缩", () => {
      const se = specOf("se");
      // 起点 1000×500（ratio 2），拖大到高度触 MAX：宽度反推为 MAX*2 → 夹到 MAX。
      const next = computeResize(se, 1000, 500, 2, 5000, 5000);
      expect(next.height).toBeLessThanOrEqual(MAX_IMAGE_WIDTH);
      expect(next.width).toBeLessThanOrEqual(MAX_IMAGE_WIDTH);
      expect(next.width / next.height).toBeCloseTo(2, 5);
    });

    it("起点未触界时拖大可一直放大（默认宽度受约束后的高度起点）", () => {
      const se = specOf("se");
      // 正文列宽 1080、ratio 10/7 → 起点 1080×756，拖大不触界，宽度可增。
      const next = computeResize(se, 1080, 756, 10 / 7, 200, 200);
      expect(next.width).toBeGreaterThan(1080);
      expect(next.width / next.height).toBeCloseTo(10 / 7, 5);
    });

    it("ratio 非正时退回可见盒比例", () => {
      const se = specOf("se");
      const next = computeResize(se, 200, 100, 0, 50, 50);
      expect(next.width / next.height).toBeCloseTo(2, 5);
    });
  });

  // --- 文档值不变量 -------------------------------------------------------

  describe("document value invariant", () => {
    it("never changes the doc value across all block decoration types", () => {
      const original = [
        "# Heading",
        "",
        "---",
        "",
        "A [link](https://example.com) and ![img](photo.png).",
        "",
        "```mermaid",
        "graph TD;",
        "```",
      ].join("\n");

      view = createEditor(original, {
        resolveImage: stubResolver,
        hydrateMermaid: async () => {},
      });
      expect(view.state.doc.toString()).toBe(original);
    });
  });
});
