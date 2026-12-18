import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { FALLBACK_SHORTCUTS, SHORTCUTS } from "../../lib/shortcuts";
import { toKeybindingSpec } from "../../lib/dataSurfaces/loader";
import {
  chordFromEvent,
  chordsOf,
  conflictKey,
  usesThreeModifiers,
} from "../../lib/keybindings/resolver";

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

function loadCommands(): string[] {
  const raw = readFileSync(resolve(RESOURCES, "commands.default.json"), "utf8");
  const parsed = JSON.parse(raw) as { commands: { id: string }[] };
  return parsed.commands.map((command) => command.id);
}

describe("keybindings.default.json 与 SHORTCUTS 逐条一致", () => {
  const defaults = loadDefaults();

  it("条数与 FALLBACK_SHORTCUTS 相同", () => {
    expect(defaults).toHaveLength(FALLBACK_SHORTCUTS.length);
    expect(SHORTCUTS).toBe(FALLBACK_SHORTCUTS);
  });

  it("id 集合逐条相等", () => {
    expect(defaults.map((item) => item.id)).toEqual(
      FALLBACK_SHORTCUTS.map((shortcut) => shortcut.id),
    );
  });

  it("每条 id / keys / label / family / core / decision / scope / context 相等", () => {
    const byId = new Map(FALLBACK_SHORTCUTS.map((item) => [item.id, item]));
    for (const item of defaults) {
      const shortcut = byId.get(item.id);
      expect(shortcut, `缺 id ${item.id}`).toBeDefined();
      const scope = shortcut?.scope ?? "global";
      expect(item.keys[scope as "global" | "local"]).toBe(shortcut?.keys);
      expect(item.label).toBe(shortcut?.label);
      expect(item.family).toBe(shortcut?.family);
      expect(item.core).toBe(shortcut?.core ?? false);
      expect(item.decision).toBe(shortcut?.decision);
      expect(item.implemented).toBe(shortcut?.implemented ?? true);
      expect(item.remappable).toBe(true);
      if (scope === "local") {
        expect(item.context).toBe(shortcut?.context);
      } else {
        expect(item.context).toBeUndefined();
      }
    }
  });

  it("kind 仅 card-show-numbers 为 hold，其余为 chord", () => {
    const holds = defaults.filter((item) => item.kind === "hold");
    expect(holds.map((item) => item.id)).toEqual(["card-show-numbers"]);
    expect(holds[0].keys.global).toBe("按住 ⌘");
    for (const item of defaults) {
      if (item.id !== "card-show-numbers") expect(item.kind).toBe("chord");
    }
  });
});

describe("keybindings 面数据契约", () => {
  const defaults = loadDefaults();
  const commands = new Set(loadCommands());

  it("全部 command 在 commands.default.json 中登记", () => {
    const missing = defaults
      .map((item) => item.command)
      .filter((command) => !commands.has(command));
    expect(missing).toEqual([]);
  });

  it("每条都能被前端归一化器解析", () => {
    for (const item of defaults) {
      expect(toKeybindingSpec(item), `解析失败 ${item.id}`).not.toBeNull();
    }
  });

  it("无三修饰键", () => {
    for (const item of defaults) {
      const spec = toKeybindingSpec(item)!;
      for (const chord of chordsOf(spec)) {
        expect(usesThreeModifiers(chord), `${item.id}: ${chord}`).toBe(false);
      }
    }
  });

  it("同 (scope, context) 内 chord 不冲突", () => {
    const seen = new Map<string, string>();
    for (const item of defaults) {
      const spec = toKeybindingSpec(item)!;
      const scope = spec.keys.local !== undefined ? "local" : "global";
      const context = spec.context ?? "";
      for (const chord of chordsOf(spec)) {
        const key = conflictKey(scope, context, chord);
        const owner = seen.get(key);
        expect(
          owner,
          `键位冲突: ${owner} vs ${item.id} @ ${key}`,
        ).toBeUndefined();
        seen.set(key, item.id);
      }
    }
  });

  it("局部 ⌘1–9 在三个不同 context 下并存", () => {
    const locals = defaults.filter((item) => item.keys.local !== undefined);
    expect(locals.length).toBeGreaterThanOrEqual(3);
    const contexts = new Set(locals.map((item) => item.context));
    expect(contexts.size).toBe(locals.length);
  });

  it("右侧 Agent 边栏键位/命令改名：global-agent-sidebar → toggle-agent-sidebar，旧 id 清零", () => {
    const kb = defaults.find((item) => item.id === "global-agent-sidebar");
    expect(kb).toBeDefined();
    expect(kb?.keys.global).toBe("⌘⇧A");
    expect(kb?.command).toBe("toggle-agent-sidebar");
    expect(kb?.label).toBe("切换右侧 Agent 边栏");
    expect(defaults.some((item) => item.id === "global-ai-bubble")).toBe(false);

    const rawCommands = JSON.parse(
      readFileSync(resolve(RESOURCES, "commands.default.json"), "utf8"),
    ) as { commands: { id: string; label: string; icon: string; scope: string }[] };
    const command = rawCommands.commands.find(
      (c) => c.id === "toggle-agent-sidebar",
    );
    expect(command).toMatchObject({
      id: "toggle-agent-sidebar",
      label: "切换右侧 Agent 边栏",
      icon: "sparkle",
      scope: "global",
    });
    expect(
      rawCommands.commands.some((c) => c.id === "toggle-ai-form"),
    ).toBe(false);
    expect(rawCommands.commands.some((c) => c.id === "undockAi")).toBe(false);
  });
});

describe("chordFromEvent 的 ⌥ 兜底（真机 ⌘⌥T 回归）", () => {
  it("Option 替换字符走 code 兜底：⌘⌥T（key=†）→ ⌘⌥T", () => {
    expect(
      chordFromEvent({
        key: "†",
        code: "KeyT",
        metaKey: true,
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
      }),
    ).toBe("⌘⌥T");
  });

  it("非替换事件不受影响：⌘⌥T（key=t）→ ⌘⌥T", () => {
    expect(
      chordFromEvent({
        key: "t",
        code: "KeyT",
        metaKey: true,
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
      }),
    ).toBe("⌘⌥T");
  });

  it("既有数字兜底保持：⌘⌥2（key=™）→ ⌘⌥2", () => {
    expect(
      chordFromEvent({
        key: "™",
        code: "Digit2",
        metaKey: true,
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
      }),
    ).toBe("⌘⌥2");
  });

  it("无 ⌥ 的裸字母不走 code：key=t → T", () => {
    expect(
      chordFromEvent({
        key: "t",
        code: "KeyT",
        metaKey: false,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
      }),
    ).toBe("T");
  });
});
