import { beforeEach, describe, expect, it } from "vitest";
import {
  hasExplicitDocPropertyChoice,
  normalizeDocPropertyVariant,
  useDocPropertyPanelStore,
} from "../../stores/docPropertyPanel";

describe("docPropertyVariant 全局偏好状态机", () => {
  beforeEach(() => {
    window.localStorage.removeItem("biaoyue.docPropertyVariant.explicit");
    useDocPropertyPanelStore.setState({
      preference: null,
      fallback: "B",
      narrow: false,
      variant: "B",
      paletteRequest: null,
    });
  });

  it("归一化只接受 A / B", () => {
    expect(normalizeDocPropertyVariant("A")).toBe("A");
    expect(normalizeDocPropertyVariant("B")).toBe("B");
    expect(normalizeDocPropertyVariant("list")).toBeNull();
    expect(normalizeDocPropertyVariant(null)).toBeNull();
    expect(normalizeDocPropertyVariant(undefined)).toBeNull();
  });

  it("#2291：窄窗 / 宽窗生效形态恒为 B", () => {
    useDocPropertyPanelStore.getState().applyLoadedPreference(null, "B");
    useDocPropertyPanelStore.getState().setNarrow(true);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().setNarrow(false);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(useDocPropertyPanelStore.getState().preference).toBeNull();
  });

  it("#2291：手动切换后窄窗不再覆盖（形态恒 B）", () => {
    useDocPropertyPanelStore.getState().setVariant("A");
    useDocPropertyPanelStore.getState().setNarrow(true);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().setNarrow(false);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
  });

  it("#2291：配置加载保留偏好与默认字段，生效形态恒 B", () => {
    useDocPropertyPanelStore.getState().setVariant("A");
    useDocPropertyPanelStore.getState().applyLoadedPreference("B", "A");
    expect(useDocPropertyPanelStore.getState().preference).toBe("B");
    expect(useDocPropertyPanelStore.getState().fallback).toBe("A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().applyLoadedPreference(null, "B");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(useDocPropertyPanelStore.getState().preference).toBeNull();
  });

  it("#1147：无显式选择标记时，存储偏好不生效", () => {
    useDocPropertyPanelStore.getState().applyLoadedPreference("B", "A");
    expect(useDocPropertyPanelStore.getState().preference).toBeNull();
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().setNarrow(true);
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(useDocPropertyPanelStore.getState().preference).toBeNull();
  });

  it("#1147：显式切换写入标记，后续加载承认存储偏好", () => {
    useDocPropertyPanelStore.getState().toggleVariant();
    expect(hasExplicitDocPropertyChoice()).toBe(true);
    useDocPropertyPanelStore.getState().applyLoadedPreference("B", "A");
    expect(useDocPropertyPanelStore.getState().preference).toBe("B");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
  });

  it("#2291：窄窗启动配置回填后形态仍 B", () => {
    useDocPropertyPanelStore.getState().setNarrow(true);
    useDocPropertyPanelStore.getState().applyLoadedPreference(null, "A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(useDocPropertyPanelStore.getState().preference).toBeNull();
  });

  it("#2291：非法形态值被拒绝且保持原状态", () => {
    useDocPropertyPanelStore.getState().setVariant("B");
    useDocPropertyPanelStore.getState().setVariant("stacked" as unknown as "A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(useDocPropertyPanelStore.getState().preference).toBe("B");
  });

  it("paletteRequest：请求写入 docKey 与递增 seq", () => {
    const { requestPalette } = useDocPropertyPanelStore.getState();
    requestPalette("tab-a");
    const first = useDocPropertyPanelStore.getState().paletteRequest;
    expect(first?.docKey).toBe("tab-a");
    requestPalette("tab-b");
    const second = useDocPropertyPanelStore.getState().paletteRequest;
    expect(second?.docKey).toBe("tab-b");
    expect(second?.seq).toBeGreaterThan(first?.seq ?? 0);
  });

  it("paletteRequest：消费只清匹配 seq，陈旧 seq 不动当前请求", () => {
    const { requestPalette, consumePaletteRequest } =
      useDocPropertyPanelStore.getState();
    requestPalette("tab-a");
    const first = useDocPropertyPanelStore.getState().paletteRequest!;
    requestPalette("tab-b");
    const second = useDocPropertyPanelStore.getState().paletteRequest!;
    consumePaletteRequest(first.seq);
    expect(useDocPropertyPanelStore.getState().paletteRequest).toEqual(second);
    consumePaletteRequest(second.seq);
    expect(useDocPropertyPanelStore.getState().paletteRequest).toBeNull();
  });

  it("#2291：toggle 写偏好但生效形态恒 B", () => {
    const store = useDocPropertyPanelStore.getState();
    store.toggleVariant();
    expect(useDocPropertyPanelStore.getState().preference).toBe("A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    useDocPropertyPanelStore.getState().toggleVariant();
    expect(useDocPropertyPanelStore.getState().preference).toBe("A");
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
  });
});
