// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import Presentation from "../../../components/Content/Presentation";
import type { PresentationSlide } from "../../../lib/presentation/paginate";

const SLIDES: PresentationSlide[] = [
  { index: 0, markdown: "# 第一页\n\n甲" },
  { index: 1, markdown: "## 第二页\n\n乙" },
  { index: 2, markdown: "第三页正文" },
];

function setup(slides: PresentationSlide[] = SLIDES, onClose = vi.fn()) {
  const utils = render(<Presentation slides={slides} onClose={onClose} />);
  const indicator = () =>
    utils.container.querySelector(
      '[data-testid="presentation-page-indicator"]',
    );
  return { ...utils, indicator, onClose };
}

function currentText(container: HTMLElement): string {
  return (
    container.querySelector('[data-testid="presentation-slide"]')
      ?.textContent ?? ""
  );
}

afterEach(cleanup);

describe("Presentation 键盘翻页", () => {
  it("→ / 空格 / PageDown 翻到下一页", () => {
    const { container, indicator } = setup();
    expect(indicator()?.textContent).toBe("1 / 3");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(indicator()?.textContent).toBe("2 / 3");
    expect(currentText(container)).toContain("第二页");

    fireEvent.keyDown(window, { key: " " });
    expect(indicator()?.textContent).toBe("3 / 3");

    fireEvent.keyDown(window, { key: "PageDown" });
    expect(indicator()?.textContent).toBe("3 / 3");
  });

  it("← / PageUp 翻到上一页", () => {
    const { indicator } = setup();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(indicator()?.textContent).toBe("3 / 3");

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(indicator()?.textContent).toBe("2 / 3");

    fireEvent.keyDown(window, { key: "PageUp" });
    expect(indicator()?.textContent).toBe("1 / 3");
  });

  it("Home 回首页、End 到末页", () => {
    const { indicator } = setup();
    fireEvent.keyDown(window, { key: "End" });
    expect(indicator()?.textContent).toBe("3 / 3");

    fireEvent.keyDown(window, { key: "Home" });
    expect(indicator()?.textContent).toBe("1 / 3");
  });

  it("边界夹取：首页再 ← 停住，末页再 → 停住（不循环）", () => {
    const { indicator } = setup();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(indicator()?.textContent).toBe("1 / 3");

    fireEvent.keyDown(window, { key: "PageUp" });
    expect(indicator()?.textContent).toBe("1 / 3");

    fireEvent.keyDown(window, { key: "End" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(indicator()?.textContent).toBe("3 / 3");

    fireEvent.keyDown(window, { key: "PageDown" });
    expect(indicator()?.textContent).toBe("3 / 3");
  });

  it("Esc 触发 onClose，不自行改状态", () => {
    const onClose = vi.fn();
    const { indicator } = setup(SLIDES, onClose);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(indicator()?.textContent).toBe("1 / 3");
  });

  it("无关键不拦截：不 preventDefault、不改变页码", () => {
    const { indicator } = setup();
    const event = new KeyboardEvent("keydown", {
      key: "a",
      bubbles: true,
      cancelable: true,
    });
    const prevented = !window.dispatchEvent(event);
    expect(prevented).toBe(false);
    expect(indicator()?.textContent).toBe("1 / 3");
  });

  it("initialIndex 生效并越界夹取", () => {
    const { unmount } = setup();
    unmount();
    const a = render(
      <Presentation slides={SLIDES} onClose={vi.fn()} initialIndex={99} />,
    );
    expect(
      a.container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("3 / 3");
    cleanup();
    const b = render(
      <Presentation slides={SLIDES} onClose={vi.fn()} initialIndex={1} />,
    );
    expect(
      b.container.querySelector('[data-testid="presentation-page-indicator"]')
        ?.textContent,
    ).toBe("2 / 3");
  });
});

describe("Presentation 卸载清理", () => {
  it("卸载后监听移除：按键不再改变已卸载的页码", () => {
    const { unmount, indicator } = setup();
    expect(indicator()?.textContent).toBe("1 / 3");
    unmount();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    // 卸载后无监听，不再有页码节点。
    expect(
      document.querySelector('[data-testid="presentation-page-indicator"]'),
    ).toBeNull();
  });
});

describe("Presentation 演讲者视图", () => {
  it("默认关闭；按 s 开启，显示备注与下一页", () => {
    const { container, indicator } = setup();
    expect(
      container.querySelector('[data-testid="presentation-speaker"]'),
    ).toBeNull();

    fireEvent.keyDown(window, { key: "s" });
    const speaker = container.querySelector(
      '[data-testid="presentation-speaker"]',
    );
    expect(speaker).not.toBeNull();
    expect(speaker?.textContent).toContain("第一页");
    expect(speaker?.textContent).toContain("第二页");
    expect(indicator()?.textContent).toBe("1 / 3");
  });

  it("演讲者视图随翻页更新下一页预览", () => {
    const { container } = setup();
    fireEvent.keyDown(window, { key: "s" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    const speaker = container.querySelector(
      '[data-testid="presentation-speaker"]',
    );
    expect(speaker?.textContent).toContain("第二页");
    expect(speaker?.textContent).toContain("第三页正文");
    expect(speaker?.textContent).not.toContain("第一页");
  });

  it("末页时演讲者视图显示已是末页", () => {
    const { container } = setup();
    fireEvent.keyDown(window, { key: "s" });
    fireEvent.keyDown(window, { key: "End" });
    const speaker = container.querySelector(
      '[data-testid="presentation-speaker"]',
    );
    expect(speaker?.textContent).toContain("已是末页");
  });

  it("⌘S 不触发演讲者视图（修饰键放行）", () => {
    const { container } = setup();
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    expect(
      container.querySelector('[data-testid="presentation-speaker"]'),
    ).toBeNull();
  });
});
