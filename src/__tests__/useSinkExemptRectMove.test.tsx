// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import { useRef } from "react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => true }));

import { useSinkExemptRect } from "../hooks/useSinkExemptRect";

function Probe({ left }: { left: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useSinkExemptRect("probe-move-3403", ref, true);
  return (
    <div
      ref={ref}
      data-probe
      style={{
        position: "absolute",
        left: `${left}px`,
        top: "8px",
        width: "80px",
        height: "30px",
      }}
    />
  );
}

describe("useSinkExemptRect 位置变化重推（#3403）", () => {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const style = this.style;
      const left = Number.parseFloat(style.left || "0") || 0;
      const top = Number.parseFloat(style.top || "0") || 0;
      const width = Number.parseFloat(style.width || "0") || 0;
      const height = Number.parseFloat(style.height || "0") || 0;
      return {
        x: left,
        y: top,
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        toJSON: () => ({}),
      } as DOMRect;
    };
  });

  afterEach(() => {
    cleanup();
    HTMLElement.prototype.getBoundingClientRect = originalRect;
  });

  it("元素仅移动（style.left 变化、尺寸不变）时重新登记豁免 rect", async () => {
    const { rerender } = render(<Probe left={10} />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "browser_probe_exempt",
        expect.objectContaining({
          source: "probe-move-3403",
          active: true,
          x: 10,
        }),
      );
    });

    rerender(<Probe left={120} />);
    await waitFor(() => {
      const calls = invokeMock.mock.calls.filter(
        ([cmd, args]) =>
          cmd === "browser_probe_exempt" &&
          (args as { x?: number; active?: boolean }).active === true &&
          (args as { x?: number }).x === 120,
      );
      expect(calls.length).toBeGreaterThan(0);
    });
  });
});
