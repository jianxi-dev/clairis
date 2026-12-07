import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

import { useEditorStore } from "../../stores/editorStore";

describe("选区工具条默认形态", () => {
  it("未配置时默认胶囊（selection-toolbar-v2 D1）", () => {
    useEditorStore.getState().reset();
    expect(useEditorStore.getState().config.selectionToolbar ?? "capsule").toBe(
      "capsule",
    );
  });

  it("轮盘仍可显式选中", () => {
    useEditorStore.getState().reset();
    useEditorStore.getState().setConfig({ selectionToolbar: "roulette" });
    expect(useEditorStore.getState().config.selectionToolbar).toBe("roulette");
  });
});
