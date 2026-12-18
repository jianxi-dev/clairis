import { beforeEach, describe, expect, it } from "vitest";
import { useStore } from "../../stores/index";

/**
 * 「重新加载」重灌协议（#2829）：
 *  1. force 通道：内容一致也推修订号（编辑器同步 effect 真正重灌）；
 *  2. 非 force 路径维持既有不变量：内容未变不推修订号（避免订阅者空跑）；
 *  3. 重灌后页签回到干净态。
 */
describe("refreshTabContent 重灌协议", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("force=true 时内容一致也推修订号", () => {
    useStore.getState().openFile("/r/a.md", "一样");
    const id = Object.keys(useStore.getState().tabs)[0];
    const before = useStore.getState().tabs[id].contentRevision ?? 0;

    const rev = useStore
      .getState()
      .refreshTabContent(id, "一样", "external", { force: true });

    expect(rev).toBe(before + 1);
    expect(useStore.getState().tabs[id].contentRevision).toBe(before + 1);
  });

  it("默认路径内容未变不推修订号（既有行为不回归）", () => {
    useStore.getState().openFile("/r/a.md", "一样");
    const id = Object.keys(useStore.getState().tabs)[0];
    const before = useStore.getState().tabs[id].contentRevision ?? 0;

    const rev = useStore.getState().refreshTabContent(id, "一样");

    expect(rev).toBe(before);
    expect(useStore.getState().tabs[id].contentRevision).toBe(before);
  });

  it("force 重灌后页签回到干净态且内容被磁盘版本覆盖", () => {
    useStore.getState().openFile("/r/a.md", "内存版");
    const id = Object.keys(useStore.getState().tabs)[0];
    useStore.getState().markTabDirty(id);
    expect(useStore.getState().tabs[id].dirty).toBe(true);

    useStore
      .getState()
      .refreshTabContent(id, "磁盘版", "external", { force: true });

    expect(useStore.getState().tabs[id].content).toBe("磁盘版");
    expect(useStore.getState().tabs[id].dirty).toBe(false);
    expect(useStore.getState().tabs[id].lastWriter).toBe("external");
  });

  it("force 重灌未知页签返回 0", () => {
    expect(
      useStore
        .getState()
        .refreshTabContent("no-such-tab", "x", "external", { force: true }),
    ).toBe(0);
  });
});
