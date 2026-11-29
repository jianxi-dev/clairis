import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  chordToCode,
  mediaHotkeyBindings,
} from "../../lib/keybindings/mediaHotkeys";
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
  core: boolean;
  implemented: boolean;
  remappable: boolean;
}

function defaultSpecs(): KeybindingSpec[] {
  const raw = readFileSync(
    resolve(RESOURCES, "keybindings.default.json"),
    "utf8",
  );
  return (JSON.parse(raw) as { items: RawKeybinding[] }).items
    .map((item) => toKeybindingSpec(item))
    .filter((s): s is KeybindingSpec => s !== null);
}

function remap(id: string, key: string): KeybindingSpec[] {
  return defaultSpecs().map((item) =>
    item.id === id ? { ...item, keys: { global: key } } : item,
  );
}

function codesOf(id: string, items?: KeybindingSpec[]): string[] {
  const hit = mediaHotkeyBindings(items).find((row) => row.id === id);
  return hit?.codes ?? [];
}

describe("chordToCode", () => {
  it("命名键与方向收敛到 event.code", () => {
    expect(chordToCode("空格")).toBe("Space");
    expect(chordToCode("←")).toBe("ArrowLeft");
    expect(chordToCode("→")).toBe("ArrowRight");
    expect(chordToCode("↑")).toBe("ArrowUp");
    expect(chordToCode("↓")).toBe("ArrowDown");
    expect(chordToCode("Enter")).toBe("Enter");
    expect(chordToCode("Esc")).toBe("Escape");
    expect(chordToCode("Tab")).toBe("Tab");
  });

  it("单字母收敛到 KeyXxx（小写也归一）", () => {
    expect(chordToCode("F")).toBe("KeyF");
    expect(chordToCode("m")).toBe("KeyM");
  });

  it("单个数字收敛到 DigitN", () => {
    expect(chordToCode("1")).toBe("Digit1");
    expect(chordToCode("9")).toBe("Digit9");
    expect(chordToCode("0")).toBe("Digit0");
  });

  it("备选串取首项", () => {
    expect(chordToCode("N / P")).toBe("KeyN");
    expect(chordToCode(" P ")).toBe("KeyP");
  });

  it("无法识别返回 null", () => {
    expect(chordToCode("⌘P")).toBeNull();
    expect(chordToCode("")).toBeNull();
    expect(chordToCode("   ")).toBeNull();
    expect(chordToCode("F1")).toBeNull();
  });
});

describe("mediaHotkeyBindings 默认集", () => {
  it("12 个媒体 id 逐条映射到预期 code", () => {
    const expected: Record<string, string[]> = {
      "media-play-pause": ["Space"],
      "media-seek-back": ["ArrowLeft"],
      "media-seek-forward": ["ArrowRight"],
      "media-volume-up": ["ArrowUp"],
      "media-volume-down": ["ArrowDown"],
      "media-fullscreen": ["KeyF"],
      "media-mute": ["KeyM"],
      "media-prev-next": ["KeyN", "KeyP"],
      "media-loop": ["KeyL"],
      "media-subtitle-track": ["KeyC"],
      "media-subtitle-position": ["KeyX"],
      "media-timestamp-note": ["KeyT"],
    };
    const rows = mediaHotkeyBindings();
    expect(rows).toHaveLength(12);
    for (const [id, codes] of Object.entries(expected)) {
      expect(codesOf(id), id).toEqual(codes);
    }
  });

  it("每行带面里的 command", () => {
    const rows = mediaHotkeyBindings();
    expect(rows.find((r) => r.id === "media-play-pause")?.command).toBe(
      "media-toggle-play",
    );
    expect(rows.find((r) => r.id === "media-mute")?.command).toBe(
      "media-toggle-mute",
    );
    expect(rows.find((r) => r.id === "media-prev-next")?.command).toBe(
      "media-prev-next",
    );
  });
});

describe("mediaHotkeyBindings 重映射", () => {
  it("media-mute 改 U 后 codes 为 KeyU", () => {
    const items = remap("media-mute", "U");
    expect(codesOf("media-mute", items)).toEqual(["KeyU"]);
  });

  it("重映射不影响其余条目", () => {
    const items = remap("media-mute", "U");
    expect(codesOf("media-play-pause", items)).toEqual(["Space"]);
    expect(codesOf("media-prev-next", items)).toEqual(["KeyN", "KeyP"]);
  });

  it("空 items 回落默认集", () => {
    expect(mediaHotkeyBindings([])).toEqual(mediaHotkeyBindings());
    expect(codesOf("media-mute", [])).toEqual(["KeyM"]);
  });

  it("面里缺某 id 时该 id 不出现", () => {
    const items = defaultSpecs().filter((s) => s.id !== "media-loop");
    expect(mediaHotkeyBindings(items).some((r) => r.id === "media-loop")).toBe(
      false,
    );
  });
});
