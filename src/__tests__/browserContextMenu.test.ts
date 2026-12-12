// 右键菜单动作集（BR-15）：按目标分组的纯函数判据（置灰/裁剪）。
import { describe, expect, it } from "vitest";
import { contextMenuItems } from "../lib/browserContextMenu";

const base = { x: 10, y: 20 };

describe("contextMenuItems", () => {
  it("链接目标：新页签打开 + 复制链接地址，无导航项", () => {
    const items = contextMenuItems({ ...base, linkUrl: "https://a.com", imgSrc: null, selection: null }, true, true);
    expect(items.map((i) => i.id)).toEqual(["open-tab", "copy-link"]);
    expect(items[0].copyText).toBe("https://a.com");
    expect(items[0].action).toBe("open-tab");
    expect(items[1].action).toBe("copy");
  });

  it("图片目标：复制图片地址", () => {
    const items = contextMenuItems({ ...base, linkUrl: null, imgSrc: "https://a.com/p.png", selection: null }, true, true);
    expect(items.map((i) => i.id)).toEqual(["copy-image"]);
    expect(items[0].copyText).toBe("https://a.com/p.png");
  });

  it("选区目标：复制选区", () => {
    const items = contextMenuItems({ ...base, linkUrl: null, imgSrc: null, selection: "选中文字" }, true, true);
    expect(items.map((i) => i.id)).toEqual(["copy-selection"]);
    expect(items[0].copyText).toBe("选中文字");
  });

  it("空白目标：后退/前进/刷新，按栈态置灰", () => {
    const items = contextMenuItems({ ...base, linkUrl: null, imgSrc: null, selection: null }, true, false);
    expect(items.map((i) => i.id)).toEqual(["back", "forward", "reload"]);
    expect(items[0].disabled).toBe(false);
    expect(items[1].disabled).toBe(true);
    expect(items[2].disabled).toBeUndefined();
  });

  it("栈顶空白：后退也置灰", () => {
    const items = contextMenuItems({ ...base, linkUrl: null, imgSrc: null, selection: null }, false, false);
    expect(items.filter((i) => i.id === "back")[0].disabled).toBe(true);
    expect(items.filter((i) => i.id === "forward")[0].disabled).toBe(true);
  });
});
