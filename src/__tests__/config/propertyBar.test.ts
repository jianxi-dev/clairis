import { describe, expect, it, beforeEach, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

import { normalizePropertyBar } from "../../lib/propertyBarConfig";
import { useDocPropertyPanelStore } from "../../stores/docPropertyPanel";

describe("文档属性面板配置归一化", () => {
  it("缺省回落默认值且无告警", () => {
    const { config, warnings } = normalizePropertyBar(undefined);
    expect(config).toEqual({
      displayStyle: "list",
      displayDefault: { preview: "show", edit: "show" },
      newDocVisible: false,
    });
    expect(warnings).toEqual([]);
  });

  it("保留合法枚举", () => {
    const { config, warnings } = normalizePropertyBar({
      displayStyle: "dual",
      displayDefault: { preview: "collapse", edit: "hide" },
      newDocVisible: false,
    });
    expect(config.displayStyle).toBe("dual");
    expect(config.displayDefault).toEqual({
      preview: "collapse",
      edit: "hide",
    });
    expect(config.newDocVisible).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("未知枚举忽略并聚合告警", () => {
    const { config, warnings } = normalizePropertyBar({
      displayStyle: "stacked",
      displayDefault: { preview: "fold", edit: "show" },
      newDocVisible: true,
    });
    expect(config.displayStyle).toBe("list");
    expect(config.displayDefault.preview).toBe("show");
    expect(config.displayDefault.edit).toBe("show");
    expect(warnings).toHaveLength(2);
    const aggregated = warnings.join("；");
    expect(aggregated).toContain("显示样式");
    expect(aggregated).toContain("预览默认显隐");
  });

  it("非布尔 newDocVisible 回落默认", () => {
    const { config } = normalizePropertyBar({
      displayStyle: "list",
      displayDefault: { preview: "show", edit: "show" },
      newDocVisible: "yes" as unknown as boolean,
    });
    expect(config.newDocVisible).toBe(false);
  });
});

describe("#2291 形态收口：存储字段保留、生效形态固定 B", () => {
  beforeEach(() => {
    window.localStorage.removeItem("biaoyue.docPropertyVariant.explicit");
    useDocPropertyPanelStore.setState({
      preference: null,
      fallback: "A",
      narrow: false,
      variant: "B",
      paletteRequest: null,
    });
  });

  it("docPropertyVariant / displayStyle 存储字段保留（归一化不丢、不改写）", () => {
    const { config } = normalizePropertyBar({
      displayStyle: "dual",
      displayDefault: { preview: "show", edit: "show" },
      newDocVisible: true,
    });
    // 字段仍在配置对象里，旧值原样保留（不迁移成别的值）。
    expect(Object.keys(config)).toContain("displayStyle");
    expect(config.displayStyle).toBe("dual");
  });

  it("旧偏好 A + legacy 默认 list 启动仍为 B", () => {
    window.localStorage.setItem("biaoyue.docPropertyVariant.explicit", "1");
    useDocPropertyPanelStore.getState().applyLoadedPreference("A", "A");
    expect(useDocPropertyPanelStore.getState().preference).toBe("A");
    expect(useDocPropertyPanelStore.getState().fallback).toBe("A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
  });

  it("窄窗切换不改变生效形态（仍 B）", () => {
    useDocPropertyPanelStore.getState().setNarrow(true);
    expect(useDocPropertyPanelStore.getState().narrow).toBe(true);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().setNarrow(false);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
  });
});
