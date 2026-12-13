import { describe, expect, it, vi, beforeEach } from "vitest";
import defaultUnderlineStyles from "../../../src-tauri/src/resources/underline-styles.default.json";
import {
  getSurfaceWarnings,
  getUnderlineStyles,
  resetSurfaces,
  setSurfaces,
} from "../../lib/dataSurfaces/store";
import {
  parseSurfaces,
  toUnderlineStyle,
  type SurfacePayload,
} from "../../lib/dataSurfaces/loader";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

function underlinePayload(
  overrides: Partial<SurfacePayload> = {},
): SurfacePayload {
  return {
    id: "underline-styles",
    items: defaultUnderlineStyles.items as SurfacePayload["items"],
    warnings: [],
    ...overrides,
  };
}

describe("下划线预设面（underline-styles）", () => {
  beforeEach(() => resetSurfaces());

  it("默认集合 8 条且与默认源逐值一致", () => {
    const items = defaultUnderlineStyles.items as { id: string }[];
    expect(items).toHaveLength(8);
    setSurfaces([underlinePayload()]);
    const styles = getUnderlineStyles();
    expect(styles).toHaveLength(8);
    expect(styles.map((s) => s.id)).toEqual([
      "solid",
      "dashed",
      "dotted",
      "wavy",
      "hollow-dot",
      "filled-dot",
      "sketch-pencil",
      "sketch-marker",
    ]);
    expect(styles.every((s) => s.color === "")).toBe(true);
    expect(getSurfaceWarnings("underline-styles")).toEqual([]);
  });

  it("toUnderlineStyle 合法项通过、缺省 color 回落空串", () => {
    expect(
      toUnderlineStyle({
        id: "x",
        label: "X",
        style: "wavy",
        color: "#c2410c",
      }),
    ).toEqual({ id: "x", label: "X", style: "wavy", color: "#c2410c" });
    expect(toUnderlineStyle({ id: "x", label: "X", style: "solid" })).toEqual({
      id: "x",
      label: "X",
      style: "solid",
      color: "",
    });
  });

  it("toUnderlineStyle 未知 style / 非法 color / 缺字段返回 null", () => {
    expect(
      toUnderlineStyle({ id: "x", label: "X", style: "rainbow" }),
    ).toBeNull();
    expect(
      toUnderlineStyle({ id: "x", label: "X", style: "solid", color: "red" }),
    ).toBeNull();
    expect(
      toUnderlineStyle({ id: "x", label: "X", style: "solid", color: "#ff" }),
    ).toBeNull();
    expect(toUnderlineStyle({ label: "X", style: "solid" })).toBeNull();
    expect(toUnderlineStyle({ id: "x", style: "solid" })).toBeNull();
    expect(toUnderlineStyle(null)).toBeNull();
  });

  it("面数据改名生效：消费端按面渲染", () => {
    const items = (
      defaultUnderlineStyles.items as { id: string; label: string }[]
    ).map((item) => (item.id === "wavy" ? { ...item, label: "水波" } : item));
    setSurfaces([underlinePayload({ items })]);
    const styles = getUnderlineStyles();
    expect(styles).toHaveLength(8);
    expect(styles.find((s) => s.id === "wavy")?.label).toBe("水波");
  });

  it("parseSurfaces 解析 underline-styles 面", () => {
    const parsed = parseSurfaces([underlinePayload()]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe("underline-styles");
    expect(parsed[0].items).toHaveLength(8);
  });
});
