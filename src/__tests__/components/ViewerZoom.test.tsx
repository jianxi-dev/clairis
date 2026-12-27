import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import {
  ViewerZoomBar,
  clampViewerZoom,
  useViewerZoom,
} from "../../components/Content/ViewerZoom";
import { clearViewerSessionMemory } from "../../lib/viewerZoomMemory";

function Harness({ sessionKey }: { sessionKey?: string }) {
  const zoom = useViewerZoom(sessionKey);
  return (
    <div>
      <div ref={zoom.attachContainer} data-testid="zoom-surface" />
      <ViewerZoomBar
        zoom={zoom.zoom}
        onZoomIn={zoom.zoomIn}
        onZoomOut={zoom.zoomOut}
        onReset={zoom.reset}
      />
    </div>
  );
}

afterEach(() => {
  cleanup();
});

describe("ViewerZoom 查看器缩放通道", () => {
  it("preview-scale 事件（⌘+/-/0）驱动缩放值：放大 110%、缩小回 100%、0 复位", () => {
    const { getByTestId } = render(<Harness />);
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("110%");
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: -1 }));
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("121%");
    act(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 0 }));
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
  });

  it("工具条按钮 + / − / 百分比复位", () => {
    const { getByTestId } = render(<Harness />);
    fireEvent.click(getByTestId("viewer-zoom-in"));
    expect(getByTestId("viewer-zoom-value").textContent).toBe("110%");
    fireEvent.click(getByTestId("viewer-zoom-out"));
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
    fireEvent.click(getByTestId("viewer-zoom-in"));
    fireEvent.click(getByTestId("viewer-zoom-value"));
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
  });

  it("Ctrl/⌘ + 滚轮在内容容器上缩放并阻止默认", () => {
    const { getByTestId } = render(<Harness />);
    const surface = getByTestId("zoom-surface");
    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      surface.dispatchEvent(wheel);
    });
    expect(wheel.defaultPrevented).toBe(true);
    expect(getByTestId("viewer-zoom-value").textContent).toBe("110%");
    act(() => {
      surface.dispatchEvent(
        new WheelEvent("wheel", {
          deltaY: 100,
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("100%");
  });

  it("缩放边界夹紧在 50%–300%", () => {
    expect(clampViewerZoom(0.1)).toBe(0.5);
    expect(clampViewerZoom(9)).toBe(3);
    expect(clampViewerZoom(1.25)).toBe(1.25);
  });

  it("按页签会话键保留缩放：切走再回来保持，关闭清理后回到 100%", () => {
    const first = render(<Harness sessionKey="tab-zoom-a" />);
    fireEvent.click(first.getByTestId("viewer-zoom-in"));
    expect(first.getByTestId("viewer-zoom-value").textContent).toBe("110%");
    first.unmount();

    const second = render(<Harness sessionKey="tab-zoom-a" />);
    expect(second.getByTestId("viewer-zoom-value").textContent).toBe("110%");
    second.unmount();

    // 另一个页签不串用
    const other = render(<Harness sessionKey="tab-zoom-b" />);
    expect(other.getByTestId("viewer-zoom-value").textContent).toBe("100%");
    other.unmount();

    // 关页签后重新打开同一文件 → 记忆已清，回到 100%
    clearViewerSessionMemory("tab-zoom-a");
    const reopened = render(<Harness sessionKey="tab-zoom-a" />);
    expect(reopened.getByTestId("viewer-zoom-value").textContent).toBe("100%");
  });

  it("preview-scale 带 paneId 时只由该窗格的查看器消费（分屏隔离）", () => {
    const paneA = render(
      <div data-pane-id="pane-a">
        <Harness sessionKey="tab-a" />
      </div>,
    );
    const paneB = render(
      <div data-pane-id="pane-b">
        <Harness sessionKey="tab-b" />
      </div>,
    );
    const zoomA = within(paneA.container).getByTestId("viewer-zoom-value");
    const zoomB = within(paneB.container).getByTestId("viewer-zoom-value");
    expect(zoomA.textContent).toBe("100%");
    expect(zoomB.textContent).toBe("100%");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("preview-scale", {
          detail: { delta: 1, paneId: "pane-a" },
        }),
      );
    });
    expect(zoomA.textContent).toBe("110%");
    expect(zoomB.textContent).toBe("100%");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("preview-scale", {
          detail: { delta: 1, paneId: "pane-b" },
        }),
      );
    });
    expect(zoomA.textContent).toBe("110%");
    expect(zoomB.textContent).toBe("110%");
  });
});
