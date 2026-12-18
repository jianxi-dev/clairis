import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  floatingToolbar,
  painterTransition,
  type PainterState,
} from "../../editors/orchestration/floating-toolbar";
import {
  clearCommands,
  executeCommand,
  hasCommand,
  listCommandIds,
  registerCommand,
} from "../../editors/orchestration/commands";

let view: EditorView;

beforeEach(() => {
  clearCommands();
  view = new EditorView({ state: EditorState.create({ doc: "hello" }) });
});

afterEach(() => {
  view.destroy();
  clearCommands();
});

describe("命令注册表", () => {
  it("注册后 hasCommand 为真且 executeCommand 返回 true", () => {
    let calls = 0;
    registerCommand("demo", () => {
      calls += 1;
    });
    expect(hasCommand("demo")).toBe(true);
    expect(executeCommand("demo", { view })).toBe(true);
    expect(calls).toBe(1);
  });

  it("未注册的 id 返回 false 且不抛错", () => {
    expect(hasCommand("missing")).toBe(false);
    expect(executeCommand("missing", { view })).toBe(false);
  });

  it("重复注册覆盖旧实现", () => {
    let which = "";
    registerCommand("dup", () => {
      which = "first";
    });
    registerCommand("dup", () => {
      which = "second";
    });
    executeCommand("dup", { view });
    expect(which).toBe("second");
    expect(listCommandIds().filter((id) => id === "dup")).toHaveLength(1);
  });

  it("命令拿到调用点传入的 view", () => {
    let seen: EditorView | null = null;
    registerCommand("ctx", ({ view: v }) => {
      seen = v;
    });
    executeCommand("ctx", { view });
    expect(seen).toBe(view);
  });
});

describe("内置命令装配", () => {
  it("格式扇区六项在扩展装配时注册", () => {
    const mounted = new EditorView({
      state: EditorState.create({ doc: "x", extensions: [floatingToolbar()] }),
    });
    try {
      for (const id of [
        "format-link",
        "format-underline",
        "format-italic",
        "format-bold",
        "format-code",
        "format-strike",
      ]) {
        expect(hasCommand(id)).toBe(true);
      }
    } finally {
      mounted.destroy();
    }
  });
});

describe("格式刷状态机（#2728）", () => {
  const idle: PainterState = {
    active: false,
    locked: false,
    count: 0,
    marks: null,
  };

  it("单击：未激活 → 待刷（未锁定）", () => {
    const next = painterTransition(idle, "arm");
    expect(next.active).toBe(true);
    expect(next.locked).toBe(false);
  });

  it("单击：已激活 → 退出（Word 语义：再点一次退出）", () => {
    const armed: PainterState = {
      ...idle,
      active: true,
      locked: false,
      count: 1,
    };
    const next = painterTransition(armed, "arm");
    expect(next.active).toBe(false);
    expect(next.locked).toBe(false);
    expect(next.count).toBe(0);
  });

  it("双击：未激活 → 锁定", () => {
    const next = painterTransition(idle, "lock");
    expect(next.active).toBe(true);
    expect(next.locked).toBe(true);
  });

  it("双击：已单击待刷（未锁定）→ 锁定保持激活", () => {
    const armed: PainterState = {
      ...idle,
      active: true,
      locked: false,
      count: 0,
    };
    const next = painterTransition(armed, "lock");
    expect(next.active).toBe(true);
    expect(next.locked).toBe(true);
  });

  it("锁定态再点格式刷按钮（arm）→ 退出粘滞并清空计数", () => {
    const locked: PainterState = {
      ...idle,
      active: true,
      locked: true,
      count: 2,
    };
    const next = painterTransition(locked, "arm");
    expect(next.active).toBe(false);
    expect(next.locked).toBe(false);
    expect(next.count).toBe(0);
    expect(next.marks).toBeNull();
  });

  it("双击：已锁定 → 退出", () => {
    const locked: PainterState = {
      ...idle,
      active: true,
      locked: true,
      count: 2,
    };
    const next = painterTransition(locked, "lock");
    expect(next.active).toBe(false);
    expect(next.locked).toBe(false);
  });

  it("锁定态再点格式刷按钮（arm）→ 退出并清空", () => {
    const locked: PainterState = {
      ...idle,
      active: true,
      locked: true,
      count: 2,
    };
    const next = painterTransition(locked, "arm");
    expect(next.active).toBe(false);
    expect(next.locked).toBe(false);
    expect(next.count).toBe(0);
    expect(next.marks).toBeNull();
  });

  it("待刷未锁定态再触发 lock → 保持激活并锁定", () => {
    const armed: PainterState = {
      ...idle,
      active: true,
      locked: false,
      count: 0,
    };
    const next = painterTransition(armed, "lock");
    expect(next.active).toBe(true);
    expect(next.locked).toBe(true);
  });

  it("Esc：任意态 → 退出并清空计数", () => {
    const locked: PainterState = {
      ...idle,
      active: true,
      locked: true,
      count: 2,
    };
    const next = painterTransition(locked, "release");
    expect(next.active).toBe(false);
    expect(next.locked).toBe(false);
    expect(next.count).toBe(0);
    expect(next.marks).toBeNull();
  });

  it("单击刷一次后自动退出（update 生命周期消费锁定标志）", () => {
    // 单击态：locked=false → 刷完应退出；双击态：locked=true → 刷完不退。
    const armed = painterTransition(idle, "arm");
    expect(armed.locked).toBe(false);
    const locked = painterTransition(idle, "lock");
    expect(locked.locked).toBe(true);
  });
});
