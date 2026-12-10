/**
 * 占位消失的卸载分流（#2376 / #2254）。
 *
 * 标注 / 容器内的编辑态视频占位注册到 mediaPlayer 后，占位从 DOM 消失有两类
 * 成因：源所属文档已关闭（残留画面 / 声音，须 destroy）与占位短暂出 DOM 后装回
 * （模式切换重配装饰 / 键入重排，须 minimize 保留实例续播）。注册层按源
 * filePath 是否仍在打开的页签里分流。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderBlockDom } from "../editors/decorations/block-dom";
import {
  syncEditMediaSlots,
  resetEditMediaSlotsForTest,
} from "../editors/decorations/mediaSlot";
import { mediaPlayer } from "../components/Content/mediaPlayerState";
import { useStore } from "../stores/index";

const OPTIONS = {
  resolveEmbed: (path: string) => ({
    url: `media://localhost/tmp/${path}`,
    filePath: `/tmp/${path}`,
    docPath: "/tmp/doc.md",
  }),
  paneId: "pane-1",
};

const OPEN_DOC_PATH = "/tmp/doc.md";

function openDoc(path: string): void {
  useStore.getState().openFile(path, "![clip](assets/clip.mp4)\n");
}

beforeEach(() => {
  resetEditMediaSlotsForTest();
  mediaPlayer.stop();
  useStore.setState({ tabs: {}, activeTabId: null });
  document.body.innerHTML = "";
});

afterEach(() => {
  resetEditMediaSlotsForTest();
  mediaPlayer.stop();
  useStore.setState({ tabs: {}, activeTabId: null });
  document.body.innerHTML = "";
});

describe("占位消失的卸载分流（#2376 / #2254）", () => {
  it("mediaPlayer.destroy(key) 移除源并清可见性", () => {
    mediaPlayer.show({
      filePath: "/tmp/clip.mp4",
      url: "media://localhost/tmp/clip.mp4",
      fileKind: "video",
      paneId: "pane-1",
      embedded: true,
      slotKey: "0",
    });
    const key = "pane-1@0";
    expect(mediaPlayer.getState().sources).toHaveLength(1);
    expect(mediaPlayer.getState().visibility[key]).toBe(true);
    mediaPlayer.destroy(key);
    expect(mediaPlayer.getState().sources).toHaveLength(0);
    expect(mediaPlayer.getState().visibility[key]).toBeUndefined();
  });

  it("文档已关闭（占位整批消失）→ 销毁源", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.replaceChildren(renderBlockDom("![clip](assets/clip.mp4)", OPTIONS));
    syncEditMediaSlots(host);
    expect(
      mediaPlayer.getState().sources.find((s) => s.paneId === "pane-1"),
    ).toBeTruthy();

    host.replaceChildren();
    syncEditMediaSlots(host);
    expect(
      mediaPlayer.getState().sources.find((s) => s.paneId === "pane-1"),
    ).toBeFalsy();
    host.remove();
  });

  it("文档仍打开（占位短暂出 DOM）→ minimize 保留源，占位装回后续播", () => {
    openDoc(OPEN_DOC_PATH);
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.replaceChildren(renderBlockDom("![clip](assets/clip.mp4)", OPTIONS));
    syncEditMediaSlots(host);
    const key = "pane-1@0";
    expect(mediaPlayer.getState().visibility[key]).toBe(true);

    // 模拟模式切换 / 键入重排：占位短暂出 DOM。
    host.replaceChildren();
    syncEditMediaSlots(host);
    expect(
      mediaPlayer.getState().sources.find((s) => s.paneId === "pane-1"),
    ).toBeTruthy();
    expect(mediaPlayer.getState().visibility[key]).toBe(false);

    // 占位装回：show 同源，可见性恢复、实例不重建。
    host.replaceChildren(renderBlockDom("![clip](assets/clip.mp4)", OPTIONS));
    syncEditMediaSlots(host);
    expect(mediaPlayer.getState().visibility[key]).toBe(true);
    host.remove();
  });

  it("多源时 destroy 非末源：lastKey 不变；destroy 末源：lastKey 回退、currentTime 归零", () => {
    const a = {
      filePath: "/tmp/a.mp4",
      url: "media://localhost/tmp/a.mp4",
      fileKind: "video" as const,
      paneId: "pane-1",
      embedded: true,
      slotKey: "0",
    };
    const b = {
      filePath: "/tmp/b.mp4",
      url: "media://localhost/tmp/b.mp4",
      fileKind: "video" as const,
      paneId: "pane-1",
      embedded: true,
      slotKey: "20",
    };
    mediaPlayer.show(a);
    mediaPlayer.show(b);
    mediaPlayer.setCurrentTime("pane-1@20", 12.5);
    expect(mediaPlayer.getState().source?.filePath).toBe("/tmp/b.mp4");
    expect(mediaPlayer.getState().currentTime).toBe(12.5);

    mediaPlayer.destroy("pane-1@0");
    expect(mediaPlayer.getState().sources).toHaveLength(1);
    expect(mediaPlayer.getState().source?.filePath).toBe("/tmp/b.mp4");
    expect(mediaPlayer.getState().currentTime).toBe(12.5);

    mediaPlayer.destroy("pane-1@20");
    expect(mediaPlayer.getState().sources).toHaveLength(0);
    expect(mediaPlayer.getState().currentTime).toBe(0);
  });
});
