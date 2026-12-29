// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  fireEvent,
  screen,
  cleanup,
  within,
} from "@testing-library/react";
import PluginCommandShortcuts, {
  shortcutErrorMessage,
} from "../../components/PluginCommandShortcuts";
import { resetSurfaces, setSurfaces } from "../../lib/dataSurfaces/store";
import { useCommandCatalogStore } from "../../stores/commandCatalog";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const COMMANDS = [
  {
    id: "plugin:plugin-demo:open-panel",
    label: "打开演示面板",
    icon: "sparkle",
    description: "",
    keywords: [],
    pluginId: "plugin-demo",
    source: "plugin",
    contexts: ["always"],
    execution: "host",
  },
  {
    id: "plugin:plugin-demo:run-skill",
    label: "技能演示",
    icon: "sparkle",
    description: "",
    keywords: [],
    pluginId: "plugin-demo",
    source: "plugin",
    contexts: ["always"],
    execution: "skill",
  },
];

function keybindingItems(): unknown[] {
  return [
    {
      id: "plugin:plugin-demo:open-panel",
      keys: { global: "⌘J" },
      command: "plugin:plugin-demo:open-panel",
      kind: "chord",
      family: "plugin",
      label: "打开演示面板",
      core: false,
      implemented: true,
      remappable: true,
    },
  ];
}

async function renderSection(): Promise<HTMLElement> {
  render(<PluginCommandShortcuts />);
  const row = (await screen.findAllByTestId("plugin-shortcut-row")).find(
    (el) => el.getAttribute("data-command") === "plugin:plugin-demo:run-skill",
  );
  if (!row) throw new Error("未渲染「技能演示」行");
  return row;
}

describe("shortcutErrorMessage", () => {
  it("从 AppError 序列化对象提取 Validation.message", () => {
    expect(
      shortcutErrorMessage({
        Validation: {
          context: "keybindings",
          message: "键位覆盖存在同作用域同上下文键冲突",
        },
      }),
    ).toBe("键位覆盖存在同作用域同上下文键冲突");
  });

  it("兼容字符串 / Error / 结构化 JSON 串 / 未知值回退", () => {
    expect(shortcutErrorMessage("键位冲突")).toBe("键位冲突");
    expect(shortcutErrorMessage(new Error("boom"))).toBe("boom");
    expect(
      shortcutErrorMessage(
        JSON.stringify({ Validation: { message: "JSON 里的冲突" } }),
      ),
    ).toBe("JSON 里的冲突");
    expect(shortcutErrorMessage(null)).toBe("保存快捷键失败，请重试");
    expect(shortcutErrorMessage({})).toBe("保存快捷键失败，请重试");
  });
});

describe("PluginCommandShortcuts 键位冲突提示", () => {
  beforeEach(() => {
    resetSurfaces();
    useCommandCatalogStore.setState({ catalog: [], loaded: false });
    invokeMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    resetSurfaces();
  });

  it("与已绑定插件命令同键：保存前预检并指名占用者（不调用后端）", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extensions") return { commands: COMMANDS };
      return undefined;
    });
    setSurfaces([
      { id: "keybindings", items: keybindingItems(), warnings: [] },
    ]);

    const row = await renderSection();
    fireEvent.click(within(row).getByTestId("plugin-shortcut-assign"));
    fireEvent.change(within(row).getByTestId("plugin-shortcut-input"), {
      target: { value: "⌘J" },
    });
    fireEvent.click(within(row).getByTestId("plugin-shortcut-save"));

    const err = await screen.findByTestId("plugin-shortcuts-error");
    expect(err.textContent).toContain("快捷键 ⌘J 已被「打开演示面板」占用");
    expect(err.textContent).not.toContain("[object Object]");
    expect(invokeMock).not.toHaveBeenCalledWith(
      "save_surface_override",
      expect.anything(),
    );
  });

  it("后端拒绝 AppError 对象时显示可读文案（不是 [object Object]）", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extensions") return { commands: COMMANDS };
      if (cmd === "save_surface_override") {
        throw {
          Validation: {
            context: "keybindings",
            message: "键位覆盖存在同作用域同上下文键冲突",
          },
        };
      }
      return undefined;
    });
    setSurfaces([
      { id: "keybindings", items: keybindingItems(), warnings: [] },
    ]);

    const row = await renderSection();
    fireEvent.click(within(row).getByTestId("plugin-shortcut-assign"));
    // ⌘P 不在插件行里（与内置命令冲突由后端裁决），走 invoke 拒绝路径。
    fireEvent.change(within(row).getByTestId("plugin-shortcut-input"), {
      target: { value: "⌘P" },
    });
    fireEvent.click(within(row).getByTestId("plugin-shortcut-save"));

    const err = await screen.findByTestId("plugin-shortcuts-error");
    expect(err.textContent).toBe("键位覆盖存在同作用域同上下文键冲突");
    expect(err.textContent).not.toContain("[object Object]");
  });
});
