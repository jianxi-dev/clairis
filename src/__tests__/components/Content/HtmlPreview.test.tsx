import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import HtmlPreview from "../../../components/Content/HtmlPreview";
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
