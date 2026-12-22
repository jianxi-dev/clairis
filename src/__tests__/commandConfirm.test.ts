import { describe, expect, it, beforeEach, vi } from "vitest";
import { useCommandConfirmStore } from "../stores/commandConfirm";

describe("commandConfirm store（票 1.4 / S5）", () => {
  beforeEach(() => {
    useCommandConfirmStore.getState().cancel();
  });

  it("confirm 先清 pending 再跑 run：run 抛错后 pending 为 null（不卡死）", () => {
    const run = vi.fn(() => {
      throw new Error("执行失败");
    });
    useCommandConfirmStore.getState().ask({
      label: "演示命令",
      pluginLabel: "demo-pack",
      confirmation: "确定？",
      run,
    });

    // 状态先清：即使 run 抛错，pending 也已是 null（确认卡不会卡死）。
    expect(() => useCommandConfirmStore.getState().confirm()).toThrow("执行失败");
    expect(useCommandConfirmStore.getState().pending).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("confirm 正常执行后 pending 清空", () => {
    const run = vi.fn();
    useCommandConfirmStore.getState().ask({
      label: "演示命令",
      pluginLabel: "demo-pack",
      confirmation: "确定？",
      run,
    });

    useCommandConfirmStore.getState().confirm();
    expect(useCommandConfirmStore.getState().pending).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("cancel 不执行 run", () => {
    const run = vi.fn();
    useCommandConfirmStore.getState().ask({
      label: "演示命令",
      pluginLabel: "demo-pack",
      confirmation: "确定？",
      run,
    });

    useCommandConfirmStore.getState().cancel();
    expect(useCommandConfirmStore.getState().pending).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});
