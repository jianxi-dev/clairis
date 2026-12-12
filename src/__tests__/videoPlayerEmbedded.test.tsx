import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setDecorations: vi.fn(async () => {}),
    setFullscreen: vi.fn(async () => {}),
    isFullscreen: vi.fn(async () => false),
    onResized: vi.fn(async () => () => {}),
  }),
}));

import VideoPlayer from "../components/Content/VideoPlayer";

afterEach(() => cleanup());

const baseProps = {
  filePath: "/tmp/clip.mp4",
  url: "media://localhost/tmp/clip.mp4",
  fileKind: "video" as const,
};

async function renderPlayer(embedded?: boolean) {
  const view = render(<VideoPlayer {...baseProps} embedded={embedded} />);
  await waitFor(() => {
    expect(view.container.querySelector(".art-video-player")).not.toBeNull();
  });
  return view;
}

describe("VideoPlayer 控件显隐：#2455 内嵌态恢复箭头/全屏 / 独立页签保留", () => {
  it("默认（未传 embedded）注册全屏与宽度档", async () => {
    const { container } = await renderPlayer();
    expect(container.querySelector("[data-name='fullscreen']")).not.toBeNull();
    expect(container.querySelector("[data-name='width']")).not.toBeNull();
  });

  it("embedded=false 显式传入同样注册全屏与宽度档", async () => {
    const { container } = await renderPlayer(false);
    expect(container.querySelector("[data-name='fullscreen']")).not.toBeNull();
    expect(container.querySelector("[data-name='width']")).not.toBeNull();
  });

  it("embedded=true 恢复全屏/上一集/下一集，仅隐藏宽度档", async () => {
    const { container } = await renderPlayer(true);
    expect(container.querySelector("[data-name='fullscreen']")).not.toBeNull();
    expect(container.querySelector("[data-name='prev']")).not.toBeNull();
    expect(container.querySelector("[data-name='next']")).not.toBeNull();
    expect(container.querySelector("[data-name='width']")).toBeNull();
    // 保留项仍在
    expect(container.querySelector("[data-name='rate']")).not.toBeNull();
    expect(container.querySelector("[data-name='subtitle']")).not.toBeNull();
    expect(container.querySelector("[data-name='rotate']")).not.toBeNull();
    expect(container.querySelector("[data-name='playlist']")).not.toBeNull();
  });

  it("embedded=true 全屏控件点击进网页全屏态", async () => {
    const { container } = await renderPlayer(true);
    const player = container.querySelector(".art-video-player")!;
    const control = container.querySelector("[data-name='fullscreen']")!;
    fireEvent.click(control);
    await waitFor(() => {
      expect(player.classList.contains("art-fullscreen-web")).toBe(true);
    });
    fireEvent.click(control);
    await waitFor(() => {
      expect(player.classList.contains("art-fullscreen-web")).toBe(false);
    });
  });

  it("独立页签点击全屏控件进入网页全屏态", async () => {
    const { container } = await renderPlayer(false);
    const player = container.querySelector(".art-video-player")!;
    const control = container.querySelector("[data-name='fullscreen']")!;
    fireEvent.click(control);
    await waitFor(() => {
      expect(player.classList.contains("art-fullscreen-web")).toBe(true);
    });
    // 退出全屏，避免 widthMode 残留污染同文件后续用例
    fireEvent.click(control);
    await waitFor(() => {
      expect(player.classList.contains("art-fullscreen-web")).toBe(false);
    });
  });

  it("独立页签宽度档菜单恰好两档", async () => {
    const { container } = await renderPlayer(false);
    fireEvent.click(container.querySelector("[data-name='width']")!);
    const items = container.querySelectorAll(".width-menu-item");
    expect(items).toHaveLength(2);
    expect(Array.from(items).map((el) => el.textContent)).toEqual([
      "满页面宽度",
      "全屏",
    ]);
  });

  it("embedded=true 右键画面不弹菜单（#1862）", async () => {
    const { container } = await renderPlayer(true);
    const player = container.querySelector(".art-video-player")!;
    fireEvent.contextMenu(player);
    const menu = document.querySelector(".art-contextmenus") as HTMLElement;
    expect(menu?.textContent ?? "").not.toContain("全屏");
    // 自定义「全屏」项已移除；ArtPlayer 内置项（Video Info/Close）默认不显示。
    expect(menu ? getComputedStyle(menu).display : "none").toBe("none");
  });
});
