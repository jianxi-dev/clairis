import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  APP_FALLBACK_COMMANDS,
  buildAppBindingMap,
  getAppBindings,
  matchAppBinding,
  resetAppBindings,
  reportBindingWarnings,
  syncAppBindings,
} from "../../lib/keybindings/appDispatch";
import { getAppNotice, notifyApp, resetAppNotice } from "../../lib/appNotice";
import { FALLBACK_SHORTCUTS } from "../../lib/shortcuts";
import { toKeybindingSpec } from "../../lib/dataSurfaces/loader";
import type { KeybindingSpec } from "../../lib/dataSurfaces/loader";

const HERE = dirname(fileURLToPath(import.meta.url));
const RESOURCES = resolve(HERE, "../../../src-tauri/src/resources");

interface RawKeybinding {
  id: string;
  keys: { global?: string; local?: string };
  command: string;
  kind: string;
  family: string;
  label: string;
  context?: string;
  core: boolean;
  decision?: string;
  implemented: boolean;
  remappable: boolean;
}

function loadDefaults(): RawKeybinding[] {
  const raw = readFileSync(
    resolve(RESOURCES, "keybindings.default.json"),
    "utf8",
  );
  return (JSON.parse(raw) as { items: RawKeybinding[] }).items;
}

/** 默认面（64 条）归一化后的键位项。 */
function defaultSpecs(): KeybindingSpec[] {
  return loadDefaults()
    .map((raw) => toKeybindingSpec(raw))
    .filter((s): s is KeybindingSpec => s !== null);
}

function spec(overrides: Partial<KeybindingSpec> = {}): KeybindingSpec {
  return {
    id: "x",
    keys: { global: "⌘P" },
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

/** 深拷贝默认面并改一条的 global 键位（e2e 注入与单测共用同一改法）。 */
function withKey(
  id: string,
  key: string,
  items: readonly KeybindingSpec[] = defaultSpecs(),
): KeybindingSpec[] {
  return items.map((item) =>
    item.id === id ? { ...item, keys: { global: key } } : item,
  );
}

beforeEach(() => {
  resetAppBindings();
  resetAppNotice();
});

describe("回落集构建", () => {
  it("resetAppBindings 后回落表可构建且非空（hold 项被跳过，不破坏整表）", () => {
    resetAppBindings();
    expect(getAppBindings().size).toBeGreaterThan(50);
    // card-show-numbers 是 hold 项，只暴露修饰键、不产生 chord 触发。
    expect(getAppBindings().has("⌘")).toBe(false);
    expect(getAppBindings().get("⌘P")?.id).toBe("global-quick-open");
  });
});

describe("buildAppBindingMap", () => {
  it("64 条默认 JSON 构建成功、无告警，含三条锚点映射", () => {
    const items = defaultSpecs();
    expect(items).toHaveLength(64);
    const { map, warnings } = buildAppBindingMap(items);
    expect(warnings).toEqual([]);
    expect(map).not.toBeNull();
    expect(map!.get("⌘P")?.id).toBe("global-quick-open");
    expect(map!.get("⌘⇧Y")?.id).toBe("global-doc-property-toggle");
    expect(map!.get("⌘K")?.id).toBe("global-ai-overlay");
    expect(map!.get("F5")?.id).toBe("mode-presentation");
  });

  it("冲突被拒：map 为 null，告警含双方 id 与 chord", () => {
    const items = withKey("global-doc-property-toggle", "⌘P");
    const { map, warnings } = buildAppBindingMap(items);
    expect(map).toBeNull();
    const text = warnings.join(" ");
    expect(text).toContain("global-quick-open");
    expect(text).toContain("global-doc-property-toggle");
    expect(text).toContain("⌘P");
  });

  it("非法键位串被拒：map 为 null，告警提到 id", () => {
    // `⌘⇧⌘` 会被解析成 `⌘⇧`（尾修饰键被收敛），是合法串；真正无法解析的是
    // 空备选（`//`：拆出空 chord）。这里用 `//` 锁定「无法解析」分支。
    const items = withKey("global-doc-property-toggle", "//");
    const { map, warnings } = buildAppBindingMap(items);
    expect(map).toBeNull();
    expect(warnings.join(" ")).toContain("global-doc-property-toggle");
    expect(warnings.join(" ")).toContain("无法解析");
  });
});

describe("syncAppBindings 原子性", () => {
  it("合法面先生效，冲突面被拒后旧表原样保留、告警返回，同版本不重复告警", () => {
    const good = withKey("global-doc-property-toggle", "⌘⇧J");
    const first = syncAppBindings(good, 1);
    expect(first.warnings).toEqual([]);
    expect(getAppBindings().get("⌘P")?.id).toBe("global-quick-open");
    expect(getAppBindings().get("⌘⇧J")?.id).toBe("global-doc-property-toggle");

    const conflict = withKey("global-doc-property-toggle", "⌘P");
    const second = syncAppBindings(conflict, 2);
    expect(second.warnings.length).toBeGreaterThan(0);
    // 原子回滚：旧表（⌘P→quick-open、⌘⇧J→property-toggle）原样保留。
    expect(getAppBindings().get("⌘P")?.id).toBe("global-quick-open");
    expect(getAppBindings().get("⌘⇧J")?.id).toBe("global-doc-property-toggle");

    // 同版本重放：幂等，不再产生告警。
    const third = syncAppBindings(conflict, 2);
    expect(third.warnings).toEqual([]);
  });
});

describe("提示去重", () => {
  it("notifyApp 同文本不推进 seq；reportBindingWarnings 同版本只通知一次", () => {
    notifyApp("x");
    const first = getAppNotice();
    expect(first).not.toBeNull();
    notifyApp("x");
    const second = getAppNotice();
    expect(second?.seq).toBe(first?.seq);

    const seen: string[] = [];
    const notify = (text: string): void => {
      seen.push(text);
      notifyApp(text);
    };
    reportBindingWarnings(["a"], 5, notify);
    reportBindingWarnings(["a"], 5, notify);
    expect(seen).toHaveLength(1);
  });
});

describe("matchAppBinding", () => {
  it("⌃ 归一为 ⌘：Control+Shift+\\ 命中 ⌘⇧\\（open-grid）", () => {
    expect(
      matchAppBinding({
        key: "\\",
        metaKey: false,
        altKey: false,
        ctrlKey: true,
        shiftKey: true,
      })?.id,
    ).toBe("global-grid");
  });

  it("| 归一为 \\：Shift+\\ 在部分布局下事件 key 是 |", () => {
    expect(
      matchAppBinding({
        key: "|",
        metaKey: true,
        altKey: false,
        ctrlKey: false,
        shiftKey: true,
      })?.id,
    ).toBe("global-grid");
  });

  it("未命中返回 null", () => {
    expect(
      matchAppBinding({
        key: "F6",
        metaKey: false,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
      }),
    ).toBeNull();
  });
});

describe("APP_FALLBACK_COMMANDS 与 JSON 对齐", () => {
  it("覆盖 FALLBACK_SHORTCUTS 全部 id，且与 64 条 JSON 的 id→command 逐条一致", () => {
    const defaults = loadDefaults();
    expect(defaults).toHaveLength(FALLBACK_SHORTCUTS.length);
    for (const shortcut of FALLBACK_SHORTCUTS) {
      expect(APP_FALLBACK_COMMANDS[shortcut.id], shortcut.id).toBe(
        defaults.find((item) => item.id === shortcut.id)?.command,
      );
    }
  });
});
