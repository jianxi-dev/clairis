/**
 * 容器内嵌视频同引擎（video-embed-artplayer / #2256）。
 *
 * 契约（design.md D2）：标注 / 表格单元格 / 分栏内的 MD 视频不再造原生
 * `<video>`，改出与顶层视频块同形的占位（`data-media-slot` / `data-media-src` /
 * `data-media-from`），由 1.1 的注册层（mediaSlot.ts）统一扫描注册到
 * mediaPlayer，MediaPlayerHost 的 embedded 分支覆盖。
 *
 * 这里只验公共缝：`renderBlockDom` 的 video 分支出占位、不带原生 video；
 * 占位注册 / 卸载走 `syncEditMediaSlots`。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { renderBlockDom } from "../../editors/decorations/block-dom";
import {
  syncEditMediaSlots,
  resetEditMediaSlotsForTest,
} from "../../editors/decorations/mediaSlot";
import { mediaPlayer } from "../../components/Content/mediaPlayerState";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";

function installPolyfills(): void {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16)) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  }
  if (typeof globalThis.ResizeObserver === "function") {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
}

const WIDGET_OPTIONS = {
  resolveEmbed: (path: string) => ({
    url: `media://localhost/tmp/${path}`,
    filePath: `/tmp/${path}`,
    docPath: "/tmp/doc.md",
  }),
  paneId: "pane-1",
};

const OPTIONS = {
  resolveEmbed: (path: string) => ({
    url: `media://localhost/tmp/${path}`,
    filePath: `/tmp/${path}`,
    docPath: "/tmp/doc.md",
  }),
  paneId: "pane-1",
};

describe("容器内嵌视频占位（#2256）", () => {
  beforeEach(() => {
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
  });

  afterEach(() => {
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
  });

  it("视频行输出占位容器，不再造原生 <video>", () => {
    const el = renderBlockDom("![clip](assets/clip.mp4)", OPTIONS);
    const slot = el.querySelector<HTMLElement>("[data-media-slot]");
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-kind")).toBe("video");
    expect(slot!.getAttribute("data-media-src")).toBe(
      "media://localhost/tmp/assets/clip.mp4",
    );
    expect(slot!.getAttribute("data-media-slot")).toBe("pane-1");
    // 块级 key：容器内偏移（这里是 0）。
    expect(slot!.getAttribute("data-media-from")).toBe("0");
    // 不再有原生 video（第二套引擎）。
    expect(el.querySelector("video")).toBeNull();
  });

  it("音频仍走原生 <audio>（本票不含音频）", () => {
    const el = renderBlockDom("![song](assets/song.mp3)", OPTIONS);
    expect(el.querySelector("audio")).not.toBeNull();
    expect(el.querySelector("[data-media-slot]")).toBeNull();
  });

  it("解析失败：视频出显式占位 poster，不崩溃", () => {
    const el = renderBlockDom("![clip](assets/clip.mp4)", {
      ...OPTIONS,
      resolveEmbed: () => null,
    });
    expect(el.querySelector("video")).toBeNull();
    const placeholder = el.querySelector("[data-media-poster='true']");
    expect(placeholder).not.toBeNull();
  });

  it("占位注册到 mediaPlayer（embedded + paneId + slotKey）", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.replaceChildren(renderBlockDom("![clip](assets/clip.mp4)", OPTIONS));

    const seen = syncEditMediaSlots(host);
    expect(seen.has("pane-1@0")).toBe(true);
    const src = mediaPlayer
      .getState()
      .sources.find((s) => s.paneId === "pane-1");
    expect(src).toBeTruthy();
    expect(src!.embedded).toBe(true);
    expect(src!.slotKey).toBe("0");
    expect(src!.url).toBe("media://localhost/tmp/assets/clip.mp4");
    host.remove();
  });

  it("占位移除时卸载（minimize，与预览态同口径：保持播放、移出视口）", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.replaceChildren(renderBlockDom("![clip](assets/clip.mp4)", OPTIONS));
    syncEditMediaSlots(host);
    const src = mediaPlayer
      .getState()
      .sources.find((s) => s.paneId === "pane-1");
    expect(src).toBeTruthy();
    const key = `pane-1@${src!.slotKey}`;
    expect(mediaPlayer.getState().visibility[key]).toBe(true);

    host.replaceChildren();
    syncEditMediaSlots(host);
    expect(mediaPlayer.getState().visibility[key]).toBe(false);
    host.remove();
  });

  it("容器内多行视频各持一个源（from 区分）", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.replaceChildren(
      renderBlockDom(
        "![a](assets/a.mp4)\n\n![b](assets/b.mp4)",
        OPTIONS,
      ),
    );
    syncEditMediaSlots(host);
    const paneSources = mediaPlayer
      .getState()
      .sources.filter((s) => s.paneId === "pane-1");
    expect(paneSources).toHaveLength(2);
    // 第二处媒体 run 的局部偏移 = 20（`![a](assets/a.mp4)` 17 字 + 2 换行 + 1）。
    expect(new Set(paneSources.map((s) => s.slotKey))).toEqual(
      new Set(["0", "20"]),
    );
    host.remove();
  });
});

describe("容器 widget 内嵌视频接线（#2256）", () => {
  let parent: HTMLElement;
  let view: EditorView | null = null;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    parent.remove();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
  });

  function makeView(doc: string): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations(WIDGET_OPTIONS)],
      }),
    });
  }

  it("标注内容内视频出占位并注册（paneId + from = 容器块起点 + 局部）", () => {
    view = makeView("> [!NOTE] 标题\n> ![clip](assets/clip.mp4)\n");
    const slot = view.dom.querySelector<HTMLElement>(
      ".cm-callout-content [data-media-slot]",
    );
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-src")).toBe(
      "media://localhost/tmp/assets/clip.mp4",
    );
    expect(slot!.getAttribute("data-media-slot")).toBe("pane-1");
    // 容器块起点 + 局部偏移；非空即可，具体值由 base+local 决定。
    expect(slot!.getAttribute("data-media-from")).not.toBe(null);
    expect(view.dom.querySelector(".cm-callout-content video")).toBeNull();
  });

  it("分栏内容内视频出占位并注册", () => {
    view = makeView(
      "::: {.col-2}\n![clip](assets/clip.mp4)\n\n第二栏\n:::",
    );
    const slot = view.dom.querySelector<HTMLElement>(
      ".cm-column-body [data-media-slot]",
    );
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-slot")).toBe("pane-1");
    expect(view.dom.querySelector(".cm-column-body video")).toBeNull();
  });

  it("表格单元格内视频出占位并注册（此前表格未传 options，退化为链接文本）", () => {
    view = makeView("| a | b |\n| --- | --- |\n| ![clip](assets/clip.mp4) | 文字 |");
    const slot = view.dom.querySelector<HTMLElement>(
      ".cm-table-cell-text [data-media-slot]",
    );
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-slot")).toBe("pane-1");
    expect(view.dom.querySelector(".cm-table-cell-text video")).toBeNull();
  });

  it("三个容器路径的占位都能被注册层扫描到", () => {
    view = makeView(
      [
        "> [!NOTE] 标注",
        "> ![a](assets/a.mp4)",
        "",
        "::: {.col-2}",
        "![b](assets/b.mp4)",
        "",
        "第二栏",
        ":::",
        "",
        "| c | d |",
        "| --- | --- |",
        "| ![c](assets/c.mp4) | 文字 |",
      ].join("\n"),
    );
    // 伴生插件首帧扫描是异步的；直接调注册层验证覆盖。
    const seen = syncEditMediaSlots(view.dom);
    const paneSources = mediaPlayer
      .getState()
      .sources.filter((s) => s.paneId === "pane-1");
    expect(paneSources.length).toBeGreaterThanOrEqual(3);
    for (const src of paneSources) {
      expect(seen.has(`pane-1@${src.slotKey}`)).toBe(true);
    }
  });

  /**
   * #2322 根因 2：占位 DOM 晚于首帧宏任务落地（首帧后异步插入的 widget），
   * 且此后无 docChanged / viewportChanged 事务。旧实现只在 setTimeout(0) 扫
   * 一次 → 该占位永不注册（编辑态选中框内空白）。注册层须由 MutationObserver
   * 捕获新增占位并补注册。
   */
  it("首帧后异步插入的占位也会被注册（MutationObserver 兜底，#2322）", async () => {
    view = makeView("第一行正文\n");
    // 等首帧扫描（setTimeout(0) + rAF 双帧）跑完，此时文档无媒体占位。
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(
      mediaPlayer.getState().sources.filter((s) => s.paneId === "pane-1"),
    ).toHaveLength(0);

    // 首帧之后异步插入一个媒体占位 widget（不派发任何 CM 事务）。
    const late = renderBlockDom("![late](assets/late.mp4)", WIDGET_OPTIONS);
    view.dom.appendChild(late);

    // MutationObserver 回调是微任务：等它落地。
    await new Promise((resolve) => setTimeout(resolve, 40));
    const sources = mediaPlayer
      .getState()
      .sources.filter((s) => s.paneId === "pane-1");
    expect(sources).toHaveLength(1);
    expect(sources[0].slotKey).toBe("0");
    expect(sources[0].url).toBe("media://localhost/tmp/assets/late.mp4");
  });
});
