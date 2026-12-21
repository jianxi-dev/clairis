import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import HtmlPreview, {
  EXTERNAL_SETTLE_MS,
} from "../../../components/Content/HtmlPreview";
import { rewriteHtmlPaths } from "../../../renderers";

vi.mock("../../../utils/tauri", () => ({
  isTauriEnv: () => true,
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

vi.mock("../../../renderers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../renderers")>();
  return {
    ...actual,
    rewriteHtmlPaths: vi.fn(actual.rewriteHtmlPaths),
  };
});

describe("HtmlPreview", () => {
  beforeEach(() => {
    vi.mocked(rewriteHtmlPaths).mockClear();
  });

  it("live 分支不调用 rewriteHtmlPaths，且 zoom=1 时不写 zoom 样式", () => {
    const { container } = render(
      <HtmlPreview
        content={"<!DOCTYPE html><body><p>hi</p></body>"}
        filePath="/tmp/a.html"
        live
        zoom={1}
      />,
    );
    const frame = container.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(rewriteHtmlPaths).not.toHaveBeenCalled();
    expect(frame!.style.zoom).toBe("");
    expect(frame!.getAttribute("src")).toContain("asset://");
  });

  it("非 live 分支仍构建 srcdoc 并调用 rewriteHtmlPaths", () => {
    const { container } = render(
      <HtmlPreview
        content={'<img src="a.png">'}
        filePath="/tmp/a.html"
        zoom={1}
      />,
    );
    const frame = container.querySelector("iframe");
    expect(rewriteHtmlPaths).toHaveBeenCalledTimes(1);
    expect(frame!.getAttribute("srcdoc")).toBeTruthy();
  });

  it("zoom !== 1 时写 zoom 样式", () => {
    const { container } = render(
      <HtmlPreview
        content={"<!DOCTYPE html><body><p>hi</p></body>"}
        filePath="/tmp/a.html"
        live
        zoom={1.5}
      />,
    );
    const frame = container.querySelector("iframe");
    expect(frame!.style.zoom).toBe("1.5");
  });
});

describe("HtmlPreview 加载骨架（#276）", () => {
  it("加载期显示骨架，iframe load 后移除", () => {
    const { container } = render(
      <HtmlPreview
        content={"<!DOCTYPE html><body><p>hi</p></body>"}
        filePath="/tmp/a.html"
        live
        zoom={1}
      />,
    );
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    const frame = container.querySelector("iframe");
    expect(frame).not.toBeNull();
    fireEvent.load(frame!);
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
  });

  it("骨架无脉冲动画类（#2946：静态占位，不淡入淡出）", () => {
    const { container } = render(
      <HtmlPreview
        content={"<!DOCTYPE html><body><p>hi</p></body>"}
        filePath="/tmp/a.html"
        live
        zoom={1}
      />,
    );
    const skeleton = container.querySelector(
      '[data-testid="html-preview-skeleton"]',
    );
    expect(skeleton).not.toBeNull();
    expect(skeleton!.classList.contains("animate-pulse")).toBe(false);
  });

  it("加载态可见（含文案）：骨架内有 spinner 与「正在加载 HTML 预览…」文案，容器 role=status + aria-live=polite", () => {
    const { container } = render(
      <HtmlPreview
        content={"<!DOCTYPE html><body><p>hi</p></body>"}
        filePath="/tmp/a.html"
        live
        zoom={1}
      />,
    );
    const skeleton = container.querySelector(
      '[data-testid="html-preview-skeleton"]',
    );
    expect(skeleton).not.toBeNull();
    const text = container.querySelector(
      '[data-testid="html-preview-loading-text"]',
    );
    expect(text).not.toBeNull();
    expect(text!.textContent).toBe("正在加载 HTML 预览…");
    expect(skeleton!.getAttribute("role")).toBe("status");
    expect(skeleton!.getAttribute("aria-live")).toBe("polite");
    expect(skeleton!.getAttribute("aria-hidden")).toBeNull();
  });

  it("非 live 分支同样有骨架，load 后移除", () => {
    const { container } = render(
      <HtmlPreview content={"<p>x</p>"} filePath="/tmp/a.html" />,
    );
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    fireEvent.load(container.querySelector("iframe")!);
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
  });

  it("load 后加载文案一并消失", () => {
    const { container } = render(
      <HtmlPreview content={"<p>x</p>"} filePath="/tmp/a.html" />,
    );
    expect(
      container.querySelector('[data-testid="html-preview-loading-text"]'),
    ).not.toBeNull();
    fireEvent.load(container.querySelector("iframe")!);
    expect(
      container.querySelector('[data-testid="html-preview-loading-text"]'),
    ).toBeNull();
  });
});

describe("HtmlPreview 外链 2s 超时降级（#3043 / A-22）", () => {
  beforeEach(() => {
    vi.mocked(rewriteHtmlPaths).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const FALLBACK = '[data-testid="html-preview-fallback"]';
  const MAIN = 'iframe[title="HTML 预览"]';

  function renderLive(content: string, filePath = "/tmp/a.html") {
    return render(
      <HtmlPreview content={content} filePath={filePath} live zoom={1} />,
    );
  }

  it("超时值为常量 2000ms（不写魔法数）", () => {
    expect(EXTERNAL_SETTLE_MS).toBe(2000);
  });

  it("外链 >2s 未就绪：2s 后骨架移除，叠加禁脚本 srcdoc 正文层（正文可读）", () => {
    vi.useFakeTimers();
    const { container } = renderLive(
      '<html><body><p>正文</p><link rel="stylesheet" href="https://cdn.example.com/tailwind.css"></body></html>',
    );
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();
    const frame = container.querySelector(MAIN);
    expect(frame).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS - 1);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="html-preview-loading-text"]'),
    ).toBeNull();

    const fallback = container.querySelector(FALLBACK);
    expect(fallback).not.toBeNull();
    expect(fallback!.tagName).toBe("IFRAME");
    const doc = fallback!.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("正文");
    expect(doc).toContain("script-src 'none'");

    // 安全模型不变：正文先行层禁脚本；live 主 iframe 仍在且保留脚本权限。
    expect(fallback!.getAttribute("sandbox")).toBe(
      "allow-same-origin allow-popups",
    );
    expect(container.querySelector(MAIN)).toBe(frame);
    expect(frame!.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-popups",
    );
    expect(frame!.getAttribute("src")).toContain("asset://");
    expect(rewriteHtmlPaths).toHaveBeenCalled();
  });

  it("外链在 2s 内就绪：load 即移除骨架，不创建降级层、不提前重写 srcdoc", () => {
    vi.useFakeTimers();
    const { container } = renderLive("<html><body><p>正文</p></body></html>");
    fireEvent.load(container.querySelector(MAIN)!);
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(rewriteHtmlPaths).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS + 100);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(rewriteHtmlPaths).not.toHaveBeenCalled();
  });

  it("降级层出现后外链到达（load）：撤掉降级层、骨架不回来、主 iframe 不重建", () => {
    vi.useFakeTimers();
    const { container } = renderLive("<html><body><p>正文</p></body></html>");
    const frame = container.querySelector(MAIN);
    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS);
    });
    expect(container.querySelector(FALLBACK)).not.toBeNull();
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();

    fireEvent.load(frame!);
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    expect(container.querySelector(MAIN)).toBe(frame);
  });

  it("非 live（srcdoc）分支同样 2s 超时降级，且不叠加第二个降级层", () => {
    vi.useFakeTimers();
    const { container } = render(
      <HtmlPreview content={"<p>x</p>"} filePath="/tmp/a.html" />,
    );
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(container.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("切文件重新进入加载态：新文件重新计时，降级层用新正文且不沿用旧超时", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <HtmlPreview
        content={"<p>旧正文</p>"}
        filePath="/tmp/a.html"
        live
        zoom={1}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS);
    });
    expect(container.querySelector(FALLBACK)).not.toBeNull();
    expect(container.querySelector(FALLBACK)!.getAttribute("srcdoc")).toContain(
      "旧正文",
    );

    act(() => {
      rerender(
        <HtmlPreview
          content={"<p>新正文</p>"}
          filePath="/tmp/b.html"
          live
          zoom={1}
        />,
      );
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(EXTERNAL_SETTLE_MS - 1);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).not.toBeNull();
    expect(container.querySelector(FALLBACK)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(
      container.querySelector('[data-testid="html-preview-skeleton"]'),
    ).toBeNull();
    const doc = container.querySelector(FALLBACK)?.getAttribute("srcdoc");
    expect(doc).toContain("新正文");
    expect(doc).not.toContain("旧正文");
  });
});
