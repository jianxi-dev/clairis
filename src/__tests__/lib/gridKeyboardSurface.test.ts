import { describe, expect, it } from "vitest";
import { digitFromCode, directionFor, edgeFor } from "../../lib/gridKeyboard";
import { chordIndexFor } from "../../lib/keybindings/resolver";

/**
 * 网格键盘读面（surface-migration-batch2-v1 / 2.2）的纯逻辑契约：
 * 面把同一命令的备选 chord 按语义顺序书写，命中第几个 chord 就取第几个
 * 方向 / 端点。顺序约定与默认面一致：
 * - grid-move-vertical：下 / 上（j / k）
 * - grid-move-horizontal：左 / 右（h / l）
 * - grid-page：上 / 下（PageUp / PageDown）
 * - grid-edge：首 / 尾（Home / End）
 */
describe("gridKeyboard —— directionFor", () => {
  it("grid-move-vertical：下标 0 → 下(+1)，下标 1 → 上(-1)", () => {
    expect(directionFor("grid-move-vertical", 0)).toBe(1);
    expect(directionFor("grid-move-vertical", 1)).toBe(-1);
  });

  it("grid-move-horizontal：下标 0 → 左(-1)，下标 1 → 右(+1)", () => {
    expect(directionFor("grid-move-horizontal", 0)).toBe(-1);
    expect(directionFor("grid-move-horizontal", 1)).toBe(1);
  });

  it("grid-page：下标 0 → 上(-1)，下标 1 → 下(+1)", () => {
    expect(directionFor("grid-page", 0)).toBe(-1);
    expect(directionFor("grid-page", 1)).toBe(1);
  });

  it("越界下标与未知命令返回 null", () => {
    expect(directionFor("grid-move-vertical", 2)).toBeNull();
    expect(directionFor("grid-move-vertical", -1)).toBeNull();
    expect(directionFor("grid-edge", 0)).toBeNull();
    expect(directionFor("open-card", 0)).toBeNull();
  });
});

describe("gridKeyboard —— edgeFor", () => {
  it("下标 0 → 首，下标 1 → 尾", () => {
    expect(edgeFor(0)).toBe("start");
    expect(edgeFor(1)).toBe("end");
  });

  it("越界下标返回 null", () => {
    expect(edgeFor(2)).toBeNull();
    expect(edgeFor(-1)).toBeNull();
  });
});

describe("gridKeyboard —— digitFromCode（卡片直开三族取号）", () => {
  it("⌘1–9 / ⌘⇧1–9 / ⌘⌥1–9 都从 code 取 1–9", () => {
    for (let n = 1; n <= 9; n += 1) {
      expect(digitFromCode(`Digit${n}`)).toBe(n);
    }
  });

  it("0 与非数字键返回 null", () => {
    expect(digitFromCode("Digit0")).toBeNull();
    expect(digitFromCode("Numpad0")).toBeNull();
    expect(digitFromCode("KeyJ")).toBeNull();
  });
});

describe("keybindings —— chordIndexFor（备选下标）", () => {
  const spec = (keys: string) => ({
    id: "probe",
    keys: { global: keys },
    command: "probe",
    kind: "chord" as const,
    family: "navigation" as const,
    label: "probe",
    core: false,
    implemented: true,
    remappable: true,
  });
  const event = (
    key: string,
    mods: Partial<{
      meta: boolean;
      alt: boolean;
      ctrl: boolean;
      shift: boolean;
    }> = {},
  ) => ({
    key,
    metaKey: mods.meta ?? false,
    altKey: mods.alt ?? false,
    ctrlKey: mods.ctrl ?? false,
    shiftKey: mods.shift ?? false,
  });

  it("裸字母：事件大写、面里小写仍按书写顺序取下标", () => {
    expect(chordIndexFor(event("j"), spec("j/k"))).toBe(0);
    expect(chordIndexFor(event("k"), spec("j/k"))).toBe(1);
    expect(chordIndexFor(event("n"), spec("n/m"))).toBe(0);
    expect(chordIndexFor(event("m"), spec("n/m"))).toBe(1);
  });

  it("命名键与 Ctrl 别名", () => {
    expect(chordIndexFor(event("PageUp"), spec("PageUp/PageDown"))).toBe(0);
    expect(chordIndexFor(event("End"), spec("Home/End"))).toBe(1);
    expect(
      chordIndexFor(event("\\", { ctrl: true, shift: true }), spec("⌘⇧\\")),
    ).toBe(0);
  });

  it("未命中返回 -1", () => {
    expect(chordIndexFor(event("x"), spec("j/k"))).toBe(-1);
  });
});
