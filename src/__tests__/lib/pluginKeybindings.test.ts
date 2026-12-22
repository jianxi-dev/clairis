import { describe, expect, it, beforeEach } from "vitest";
import { setSurfaces, resetSurfaces } from "../../lib/dataSurfaces/store";
import { getShortcuts } from "../../lib/shortcuts";
import {
  buildAppBindingMap,
  resetAppBindings,
} from "../../lib/keybindings/appDispatch";
import type { KeybindingSpec } from "../../lib/dataSurfaces/loader";

function keybinding(overrides: Partial<KeybindingSpec>): KeybindingSpec {
  return {
    id: "x",
    keys: { global: "⌘J" },
    command: "quick-open",
    kind: "chord",
    family: "global",
    label: "测试",
    core: false,
    implemented: true,
    remappable: true,
    ...overrides,
  };
}

describe("插件命令键位（票 1.4）", () => {
  beforeEach(() => {
    resetSurfaces();
    resetAppBindings();
  });

  it("无插件键位行时 getShortcuts 回落默认且 plugin 段为空", () => {
    setSurfaces([]);
    expect(getShortcuts().filter((s) => s.family === "plugin")).toHaveLength(0);
    expect(getShortcuts().length).toBeGreaterThan(0);
  });

  it("键位面含插件命令行时派生 plugin 家族且显示当前绑定", () => {
    setSurfaces([
      {
        id: "keybindings",
        warnings: [],
        items: [
          keybinding({
            id: "plugin:demo-pack:open-panel",
            command: "plugin:demo-pack:open-panel",
            family: "plugin",
            label: "打开演示面板",
            keys: { global: "⌘J" },
          }),
        ],
      },
    ]);
    const plugin = getShortcuts().filter((s) => s.family === "plugin");
    expect(plugin).toHaveLength(1);
    expect(plugin[0].id).toBe("plugin:demo-pack:open-panel");
    expect(plugin[0].keys).toBe("⌘J");
    expect(plugin[0].family).toBe("plugin");
  });

  it("失效插件命令不进生效映射（停用后不再触发）", () => {
    const items = [
      keybinding({ id: "p", command: "plugin:demo-pack:open-panel" }),
    ];
    const enabled = new Set(["plugin:demo-pack:open-panel"]);
    expect(buildAppBindingMap(items, enabled).map?.size).toBe(1);

    const disabled = new Set<string>();
    const built = buildAppBindingMap(items, disabled);
    expect(built.map?.size ?? 0).toBe(0);
    expect(built.warnings.some((w) => w.includes("失效"))).toBe(true);
  });

  it("无合成目录参数时插件键位仍进映射（兼容既有调用方）", () => {
    const items = [
      keybinding({ id: "p", command: "plugin:demo-pack:open-panel" }),
    ];
    expect(buildAppBindingMap(items).map?.size).toBe(1);
  });
});
