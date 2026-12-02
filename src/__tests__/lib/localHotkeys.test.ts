import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { KeybindingSpec } from "../../lib/dataSurfaces/loader";
import { resetSurfaces, setSurfaces } from "../../lib/dataSurfaces/store";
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
  beforeEach(() => resetSurfaces());
  afterEach(() => resetSurfaces());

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

  it("面非空但缺该 id：回落代码默认（⌘1–9），不再返回 null", () => {
    // 已安装用户磁盘上的旧 keybindings.json 缺 #1785 后新增的 local id，
    // 面已加载但不含该条目——此时仍应回落代码默认，而不是徽标空。
    const stale: KeybindingSpec[] = [
      {
        id: "local-doc-menu-pick",
        keys: { local: "⌘1–9" },
        command: "doc-menu-pick",
        kind: "chord",
        family: "local",
        label: "文档链接菜单直选",
        context: "属性面板 [[ 文档菜单打开",
        core: false,
        implemented: true,
        remappable: true,
      },
    ];
    setSurfaces([{ id: "keybindings", items: stale, warnings: [] }]);
    expect(getLocalSpec("local-search-row-pick")).not.toBeNull();
    expect(getLocalSpec("local-search-row-pick")?.keys.local).toBe("⌘1–9");
    expect(localDigitLabel("local-search-row-pick", 0)).toBe("⌘1");
  });

  it("面含该 id：尊重面项（重映射 ⌥1–9 不被回落覆盖）", () => {
    const remapped: KeybindingSpec[] = [
      {
        id: "local-search-row-pick",
        keys: { local: "⌥1–9" },
        command: "search-row-pick",
        kind: "chord",
        family: "local",
        label: "搜索结果直选",
        context: "搜索浮窗打开且焦点在浮窗内",
        core: false,
        implemented: true,
        remappable: true,
      },
    ];
    setSurfaces([{ id: "keybindings", items: remapped, warnings: [] }]);
    expect(getLocalSpec("local-search-row-pick")?.keys.local).toBe("⌥1–9");
    expect(localDigitLabel("local-search-row-pick", 1)).toBe("⌥2");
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
