// #3115：查看器页签 keep-alive。
// 页签切换时查看器常驻挂载（非活动 display:none），关闭页签 / 超 LRU 才释放；
// 视频/音频等全局播放器页签不做常驻。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, cleanup } from "@testing-library/react";
import ContentArea from "../components/Content/ContentArea";
import { useStore } from "../stores/index";
import { mediaPlayer } from "../components/Content/mediaPlayerState";

function tabIdOf(path: string): string {
  const found = Object.values(useStore.getState().tabs).find(
    (t) => t.path === path,
  );
  if (!found) throw new Error(`tab not found: ${path}`);
  return found.id;
}

function wrapper(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-keep-alive-tab="${id}"]`);
}

describe("ContentArea 查看器页签 keep-alive（#3115）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });
  afterEach(() => {
    mediaPlayer.stop();
    cleanup();
  });

  it("切换页签保留查看器 DOM（不重建、不重算 markdown）", () => {
    useStore.getState().openFile("/path/ka-a.md", "# 甲\n\n正文甲");
    const { container } = render(<ContentArea panelId="main" />);
    const idA = tabIdOf("/path/ka-a.md");
    const nodeA = wrapper(container, idA);
    expect(nodeA).toBeTruthy();
    expect(nodeA!.getAttribute("data-keep-alive-active")).toBe("true");
    const proseA = nodeA!.querySelector(".preview-prose");
    expect(proseA).toBeTruthy();

    // 打开第二个页签（成为活动）：A 仍在 DOM，只是隐藏。
    act(() => {
      useStore.getState().openFile("/path/ka-b.md", "# 乙\n\n正文乙");
    });
    const idB = tabIdOf("/path/ka-b.md");
    expect(wrapper(container, idA)).toBe(nodeA);
    expect(
      wrapper(container, idA)!.getAttribute("data-keep-alive-active"),
    ).toBe("false");
    expect(wrapper(container, idA)!.getAttribute("aria-hidden")).toBe("true");
    expect(wrapper(container, idA)!.style.display).toBe("none");
    expect(
      wrapper(container, idB)!.getAttribute("data-keep-alive-active"),
    ).toBe("true");
    expect(wrapper(container, idB)!.style.display).toBe("contents");

    // 切回 A：同一 DOM 节点恢复显示，markdown 未重算（.preview-prose 节点不变）。
    act(() => {
      useStore.getState().switchTab(idA);
    });
    expect(wrapper(container, idA)).toBe(nodeA);
    expect(
      wrapper(container, idA)!.getAttribute("data-keep-alive-active"),
    ).toBe("true");
    expect(wrapper(container, idA)!.querySelector(".preview-prose")).toBe(
      proseA,
    );
    expect(wrapper(container, idB)!.style.display).toBe("none");
  });

  it("关闭页签才释放常驻查看器", () => {
    useStore.getState().openFile("/path/ka-c.md", "# 丙");
    const { container } = render(<ContentArea panelId="main" />);
    act(() => {
      useStore.getState().openFile("/path/ka-d.md", "# 丁");
    });
    const idC = tabIdOf("/path/ka-c.md");
    const idD = tabIdOf("/path/ka-d.md");
    expect(wrapper(container, idC)).toBeTruthy();
    expect(wrapper(container, idD)).toBeTruthy();

    act(() => {
      useStore.getState().closeTab(idC);
    });
    expect(wrapper(container, idC)).toBeNull();
    // 关掉活动页签 D 后剩下的 C 已释放，容器里不再有常驻查看器壳。
    expect(container.querySelectorAll("[data-keep-alive-tab]").length).toBe(1);
    act(() => {
      useStore.getState().closeTab(idD);
    });
    expect(container.querySelectorAll("[data-keep-alive-tab]").length).toBe(0);
  });

  it("LRU 上限：只保留最近访问的 6 个查看器页签（#3203）", () => {
    useStore.getState().openFile("/path/ka-0.md", "# 0");
    const { container } = render(<ContentArea panelId="main" />);
    for (let i = 1; i <= 6; i += 1) {
      act(() => {
        useStore.getState().openFile(`/path/ka-${i}.md`, `# ${i}`);
      });
    }
    const ids = [0, 1, 2, 3, 4, 5, 6].map((i) => tabIdOf(`/path/ka-${i}.md`));
    expect(container.querySelectorAll("[data-keep-alive-tab]").length).toBe(6);
    // 最旧的 0 被淘汰，最近 6 个保留。
    expect(wrapper(container, ids[0])).toBeNull();
    for (const id of ids.slice(1)) {
      expect(wrapper(container, id)).toBeTruthy();
    }
  });

  it("编辑态不渲染预览查看器（活跃查看器类型随模式切换），但先前常驻节点隐藏保留", () => {
    useStore.getState().openFile("/path/ka-e.md", "# 戊\n\n正文");
    const { container } = render(<ContentArea panelId="main" />);
    const idE = tabIdOf("/path/ka-e.md");
    const nodeE = wrapper(container, idE);
    expect(nodeE).toBeTruthy();
    act(() => {
      useStore.getState().setEditorMode("edit");
    });
    // 编辑态：预览查看器不处于 active（隐藏），编辑器容器可见。
    expect(wrapper(container, idE)).toBe(nodeE);
    expect(
      wrapper(container, idE)!.getAttribute("data-keep-alive-active"),
    ).toBe("false");
    const editorBox = container.querySelector<HTMLElement>(
      ".cm-editor-container",
    )!;
    expect(editorBox.style.display).toBe("block");
  });

  it("媒体页签（video）不做 keep-alive：切走即卸载占位、播放器最小化", () => {
    useStore.getState().openFile("/path/ka-v.mp4", "");
    const { container } = render(<ContentArea panelId="main" />);
    const idV = tabIdOf("/path/ka-v.mp4");
    act(() => {
      useStore.getState().openFile("/path/ka-f.md", "# 己");
    });
    // 视频页签不在常驻列表，切走后占位被卸载。
    expect(wrapper(container, idV)).toBeNull();
    expect(container.querySelectorAll("[data-media-preview]").length).toBe(0);
    expect(mediaPlayer.getState().source?.filePath).toBe("/path/ka-v.mp4");
    expect(mediaPlayer.getState().visible).toBe(false);
  });
});
