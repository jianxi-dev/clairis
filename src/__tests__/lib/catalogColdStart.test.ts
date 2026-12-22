import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  buildAppBindingMap,
  getAppBindings,
  resetAppBindings,
  syncAppBindings,
} from "../../lib/keybindings/appDispatch";
import { setSurfaces, resetSurfaces } from "../../lib/dataSurfaces/store";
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

describe("冷启动竞态（票 1.4 / S4）", () => {
  beforeEach(() => {
    resetSurfaces();
    resetAppBindings();
  });

  it("catalog 晚于首次 sync 加载：force 重建后插件键位仍生效", () => {
    const items = [
      keybinding({
        id: "plugin:demo-pack:open-panel",
        command: "plugin:demo-pack:open-panel",
        family: "plugin",
        label: "打开演示面板",
      }),
    ];
    setSurfaces([{ id: "keybindings", warnings: [], items }]);

    // 首次 sync 时 catalog 尚未加载（启用集合为空）→ 插件键位被丢进 warnings。
    const first = syncAppBindings(items, 1, new Set<string>());
    expect(first.warnings.some((w) => w.includes("失效"))).toBe(true);
    expect(getAppBindings().get("⌘J")).toBeUndefined();

    // catalog 加载完成 → force 重建，插件键位恢复生效。
    syncAppBindings(items, 1, new Set(["plugin:demo-pack:open-panel"]), true);
    expect(getAppBindings().get("⌘J")?.id).toBe("plugin:demo-pack:open-panel");
  });

  it("force 重建对已生效表幂等（同版本不重复告警）", () => {
    const items = [
      keybinding({
        id: "plugin:demo-pack:open-panel",
        command: "plugin:demo-pack:open-panel",
        family: "plugin",
        label: "打开演示面板",
      }),
    ];
    setSurfaces([{ id: "keybindings", warnings: [], items }]);
    const enabled = new Set(["plugin:demo-pack:open-panel"]);

    syncAppBindings(items, 1, enabled);
    const second = syncAppBindings(items, 1, enabled, true);
    expect(second.warnings).toEqual([]);
    expect(getAppBindings().get("⌘J")?.id).toBe("plugin:demo-pack:open-panel");
  });

  it("buildAppBindingMap 停用插件命令不进映射且告警", () => {
    const items = [
      keybinding({
        id: "plugin:demo-pack:open-panel",
        command: "plugin:demo-pack:open-panel",
      }),
    ];
    const built = buildAppBindingMap(items, new Set<string>());
    expect(built.map?.size ?? 0).toBe(0);
    expect(built.warnings.some((w) => w.includes("失效"))).toBe(true);
  });
});
