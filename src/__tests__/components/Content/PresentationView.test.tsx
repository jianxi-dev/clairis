import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import PresentationView from "../../../components/Content/PresentationView";
import { paginateSlides } from "../../../lib/presentation/paginate";
import type { PresentationSlide } from "../../../lib/presentation/paginate";

const SLIDES: PresentationSlide[] = [
  { index: 0, markdown: "# 第一页\n\n甲" },
  { index: 1, markdown: "## 第二页\n\n乙" },
  { index: 2, markdown: "第三页正文" },
];

afterEach(() => {
  cleanup();
});

describe("PresentationView", () => {
  it("渲染当前页 HTML，页码为 n / N", () => {
    const { container } = render(
      <PresentationView slides={SLIDES} currentIndex={1} />,
    );
    const slide = container.querySelector('[data-testid="presentation-slide"]');
    expect(slide?.innerHTML).toContain("<h2");
    expect(slide?.textContent).toContain("第二页");
    expect(slide?.textContent).not.toContain("第一页");
    expect(
      container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("2 / 3");
  });

  it("复用 renderMarkdown：callout / 链接 / 图片属性与预览态同管线", () => {
    const markdown = [
      "> [!NOTE] 提示",
      "> 正文",
      "",
      "[链接](https://example.com)",
      "",
      "![图](a.png){width=320}",
    ].join("\n");
    const slides = paginateSlides(markdown);
    const { container } = render(
      <PresentationView slides={slides} currentIndex={0} />,
    );
    const slide = container.querySelector('[data-testid="presentation-slide"]');
    expect(slide?.querySelector(".callout")).not.toBeNull();
    const link = slide?.querySelector("a");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(slide?.querySelector("img")).not.toBeNull();
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", () => {
    const { container } = render(
      <PresentationView slides={SLIDES} currentIndex={0} />,
    );
    expect(container.querySelector('[contenteditable="true"]')).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector(".cm-content")).toBeNull();
    expect(container.querySelector("textarea, input[type=text]")).toBeNull();
  });

  it("零执行：script 与内联事件属性被 sanitize 剥离", () => {
    const markdown =
      '<script>window.__x=1</script>\n\n<div onclick="alert(1)">正文</div>';
    const slides = paginateSlides(markdown);
    const { container } = render(
      <PresentationView slides={slides} currentIndex={0} />,
    );
    const slide = container.querySelector('[data-testid="presentation-slide"]');
    expect(slide?.querySelector("script")).toBeNull();
    expect(slide?.querySelector("[onclick]")).toBeNull();
  });

  it("越界 index 夹取到末页", () => {
    const { container } = render(
      <PresentationView slides={SLIDES} currentIndex={99} />,
    );
    const slide = container.querySelector('[data-testid="presentation-slide"]');
    expect(slide?.textContent).toContain("第三页正文");
    expect(
      container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("3 / 3");
  });

  it("负 index 夹取到首页", () => {
    const { container } = render(
      <PresentationView slides={SLIDES} currentIndex={-5} />,
    );
    const slide = container.querySelector('[data-testid="presentation-slide"]');
    expect(slide?.textContent).toContain("第一页");
    expect(
      container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("1 / 3");
  });

  it("空 slides 显示空态，页码 0 / 0", () => {
    const { container } = render(
      <PresentationView slides={[]} currentIndex={0} />,
    );
    expect(
      container.querySelector('[data-testid="presentation-empty"]')
        ?.textContent,
    ).toBe("无内容可演示");
    expect(
      container.querySelector('[data-testid="presentation-slide"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("0 / 0");
  });

  it("resolveMedia 透传给渲染管线", () => {
    const resolveMedia = vi.fn(() => "media://resolved/a.png");
    const slides = paginateSlides("![图](a.png)");
    const { container } = render(
      <PresentationView
        slides={slides}
        currentIndex={0}
        resolveMedia={resolveMedia}
      />,
    );
    expect(resolveMedia).toHaveBeenCalledWith("a.png");
    const img = container.querySelector(
      '[data-testid="presentation-slide"] img',
    );
    expect(img?.getAttribute("src")).toBe("media://resolved/a.png");
  });
});
