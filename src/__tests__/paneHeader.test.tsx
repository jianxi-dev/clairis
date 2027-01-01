import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { moveItem, reorderLeafTabs, type PaneLayout } from "../lib/paneTree";
import { nextPaneMode } from "../lib/paneHeaderMenu";
import { toMenuItem, type MenuItem } from "../lib/dataSurfaces/loader";

const HERE = dirname(fileURLToPath(import.meta.url));
const defaultMenus = JSON.parse(
  readFileSync(
    resolve(HERE, "../../src-tauri/src/resources/menus.default.json"),
    "utf8",
  ),
);

describe("moveItem（页签拖拽换位的纯逻辑）", () => {
  it("把元素移动到目标终态下标", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
  });

  it("原位返回等值副本，越界下标被钳制", () => {
    const arr = ["a", "b"];
    const same = moveItem(arr, 0, 0);
    expect(same).toEqual(arr);
    expect(same).not.toBe(arr);
    expect(moveItem(arr, 9, 0)).toEqual(arr);
    expect(moveItem(arr, 0, 9)).toEqual(["b", "a"]);
  });
});

describe("reorderLeafTabs", () => {
  const leaf: PaneLayout = {
    type: "leaf",
    id: "main",
    tabs: ["t1", "t2", "t3"],
    activeTabId: "t2",
    editorMode: "preview",
  };

  it("顺序与拖放目标严格相等且保留活动页签", () => {
    const next = reorderLeafTabs(leaf, "main", 0, 2);
    expect(next).not.toBe(leaf);
    if (next.type !== "leaf") throw new Error("应为 leaf");
    expect(next.tabs).toEqual(["t2", "t3", "t1"]);
    expect(next.activeTabId).toBe("t2");
  });

  it("原位 / 未知 leaf 返回原树引用（取消无副作用）", () => {
    expect(reorderLeafTabs(leaf, "main", 1, 1)).toBe(leaf);
    expect(reorderLeafTabs(leaf, "nope", 0, 1)).toBe(leaf);
  });
});

describe("格头 ⋯ 菜单（数据面默认源对账）", () => {
  const paneItems = () =>
    (defaultMenus.items as unknown[])
      .map((raw) => toMenuItem(raw))
      .filter((i): i is MenuItem => i !== null && i.group === "pane-header")
      .sort((a, b) => a.order - b.order);

  it("恰好 9 项且预览/编辑切换排在源码模式之前", () => {
    expect(paneItems().map((i) => i.label)).toEqual([
      "新建文件",
      "新建 Excalidraw 白板",
      "新建 Drawio 图",
      "右分",
      "下分",
      "预览/编辑",
      "源码模式",
      "演示",
      "关闭此格",
    ]);
  });

  it("每项都带图标，且不含全屏项与文件级动作", () => {
    for (const item of paneItems()) {
      expect(item.icon).toBeTruthy();
    }
    const labels = paneItems().map((i) => i.label);
    expect(labels).not.toContain("全屏");
    expect(labels).not.toContain("导出");
    expect(labels).not.toContain("刷新");
    expect(labels).not.toContain("打开文件位置");
    expect(paneItems().map((i) => i.icon)).not.toContain("expand");
  });
});

describe("导出能力清单（数据面默认源对账）", () => {
  const exportItems = () =>
    (defaultMenus.items as unknown[])
      .map((raw) => toMenuItem(raw))
      .filter((i): i is MenuItem => i !== null && i.group === "export-submenu")
      .sort((a, b) => a.order - b.order);

  it("恰好 6 项且顺序为 Word/.mdpkg/图片/PDF/HTML/ZIP", () => {
    expect(exportItems().map((i) => i.label)).toEqual([
      "Word",
      ".mdpkg",
      "图片",
      "PDF",
      "HTML",
      "ZIP",
    ]);
  });

  it("不含打印（打印是同级的独立菜单项）", () => {
    expect(exportItems().map((i) => i.action)).not.toContain("print");
  });
});

describe("nextPaneMode（格头模式图标）", () => {
  it("只在预览↔编辑间切换", () => {
    expect(nextPaneMode("preview")).toBe("edit");
    expect(nextPaneMode("edit")).toBe("preview");
    expect(nextPaneMode("source")).toBe("preview");
  });

  it("任何输入都不会切到源码", () => {
    for (const mode of ["preview", "edit", "source"] as const) {
      expect(nextPaneMode(mode)).not.toBe("source");
    }
  });
});
