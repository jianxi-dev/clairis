import { describe, expect, it } from "vitest";
import type { KeybindingSpec } from "../../lib/dataSurfaces/loader";
import {
  getLocalSpec,
  localDigitLabel,
  localPickDigit,
} from "../../lib/keybindings/localHotkeys";

const DOC_ID = "local-doc-menu-pick";

function spec(keys: string): KeybindingSpec {
  return {
    id: DOC_ID,
    keys: { local: keys },
    command: "doc-menu-pick",
    kind: "chord",
    family: "local",
    label: "文档链接菜单直选",
    context: "属性面板 [[ 文档菜单打开",
    core: false,
    implemented: true,
    remappable: true,
  };
}

function event(
  key: string,
  mods: Partial<{
    meta: boolean;
    alt: boolean;
    ctrl: boolean;
    shift: boolean;
  }> = {},
  code = "",
) {
  return {
    key,
    code,
    metaKey: mods.meta ?? false,
    altKey: mods.alt ?? false,
    ctrlKey: mods.ctrl ?? false,
    shiftKey: mods.shift ?? false,
  };
}

describe("localHotkeys —— 局部直选读面", () => {
  it("默认面（回落）：⌘3 → 3", () => {
    expect(
      localPickDigit(DOC_ID, event("3", { meta: true }, "Digit3"), []),
    ).toBe(3);
    expect(getLocalSpec(DOC_ID, [])?.keys.local).toBe("⌘1–9");
  });

  it("重映射 ⌥1–9：⌥2 → 2；行尾提示 ⌥2", () => {
    const items = [spec("⌥1–9")];
    expect(
      localPickDigit(DOC_ID, event("2", { alt: true }, "Digit2"), items),
    ).toBe(2);
    expect(localDigitLabel(DOC_ID, 1, items)).toBe("⌥2");
  });

  it("重映射 ⌘⇧1–9：⇧⌘1 → 1", () => {
    const items = [spec("⌘⇧1–9")];
    expect(
      localPickDigit(
        DOC_ID,
        event("!", { meta: true, shift: true }, "Digit1"),
        items,
      ),
    ).toBe(1);
  });

  it("未命中 / 非数字键体返回 null", () => {
    const items = [spec("⌥1–9")];
    expect(
      localPickDigit(DOC_ID, event("3", { meta: true }, "Digit3"), items),
    ).toBeNull();
    expect(
      localPickDigit(DOC_ID, event("a", { alt: true }, "KeyA"), items),
    ).toBeNull();
  });
});
