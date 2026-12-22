// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createCapsuleToolbar,
  type CapsuleItem,
} from "../../editors/orchestration/capsule-toolbar";
import { FONT_COLORS } from "../../editors/orchestration/color-palette";
import { floatingToolbar } from "../../editors/orchestration/floating-toolbar";
import {
  executeCommand,
  registerCommand,
} from "../../editors/orchestration/commands";
import { registerCommand as registerRegistryCommand } from "../../lib/commands/registry";
import { usePluginSelectionStore } from "../../stores/pluginSelection";
import { useStore } from "../../stores/index";
import { useEditorStore } from "../../stores/editorStore";
import { resetSurfaces, setSurfaces } from "../../lib/dataSurfaces/store";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

function palette() {
  return {
    font: FONT_COLORS,
    background: [],
    apply: () => {},
    current: () => ({}),
  };
}

function mount(items: CapsuleItem[]) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const handle = createCapsuleToolbar(items, [], () => {}, palette(), {
    x: 10,
    y: 10,
  });
  parent.appendChild(handle.element);
  return { parent, handle };
}

describe("胶囊插件徽标（票 2.3 / A-3.2）", () => {
  beforeEach(() => {
    resetSurfaces();
  });
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("带 pluginName 的条目渲染来源徽标", () => {
    const { parent, handle } = mount([
      {
        id: "plugin:demo-pack:open-panel",
        label: "打开演示面板",
        icon: "sparkle",
        pluginName: "演示包",
        run: () => {},
      },
    ]);
    const badge = handle.element.querySelector(".capsule-plugin-badge");
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("演示包");
    handle.destroy();
    parent.remove();
  });

  it("内置动作不渲染徽标", () => {
    const { parent, handle } = mount([
      { id: "format-bold", label: "加粗", icon: "bold", run: () => {} },
    ]);
    expect(handle.element.querySelector(".capsule-plugin-badge")).toBeNull();
    handle.destroy();
    parent.remove();
  });
});

describe("floatingToolbar 插件选区贡献接线（票 2.3 / A-3.2 / A-3.4）", () => {
  let view: EditorView;

  beforeEach(() => {
    resetSurfaces();
    setSurfaces([
      {
        id: "capsules",
        items: [
          {
            id: "format-bold",
            label: "加粗",
            icon: "bold",
            order: 1,
            row: "bottom",
          },
        ],
        warnings: [],
      },
    ]);
    invokeMock.mockReset();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_extensions") {
        return Promise.resolve({
          selection: usePluginSelectionStore.getState().items,
        });
      }
      return Promise.resolve(null);
    });
    usePluginSelectionStore.setState({ items: [], loaded: false });
    useStore.setState({
      scene: "workspace",
      activeTabId: "t1",
      tabs: {
        t1: {
          id: "t1",
          title: "甲.md",
          path: "/tmp/甲.md",
          fileKind: "markdown",
          content: "第一段正文",
          dirty: false,
          editorMode: "edit",
          scrollPos: 0,
          contentHeight: 0,
        },
      },
    });
    useEditorStore.getState().setConfig({ selectionToolbar: "capsule" });
  });

  afterEach(() => {
    view?.destroy();
    document.body.replaceChildren();
  });

  function editorWithToolbar(doc = "第一段正文"): EditorView {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [floatingToolbar(true)],
      }),
    });
    view.focus();
    return view;
  }

  /** 触发一次「选中文本即现」的胶囊（与真实 pointerup 路径同：scheduleShow 90ms）。 */
  async function showCapsuleWithSelection(
    v: EditorView,
    head = 4,
  ): Promise<void> {
    // 装配期拉取的投影可能晚于首次 show；先等它落地，保证断言的是稳定态。
    await vi.waitFor(
      () => {
        expect(usePluginSelectionStore.getState().loaded).toBe(true);
      },
      { timeout: 1000 },
    );
    const dom = v.contentDOM;
    dom.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
    v.dispatch({ selection: { anchor: 0, head } });
    dom.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 40,
      }),
    );
    await vi.waitFor(
      () => {
        expect(
          document.querySelector('[data-testid="selection-capsule"]'),
        ).not.toBeNull();
      },
      { timeout: 1000 },
    );
  }

  it("选中文本 → 胶囊出现插件动作；清空选区 → 动作消失无残留", async () => {
    usePluginSelectionStore.setState({
      items: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: [],
          contexts: ["selection"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: [],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
      loaded: true,
    });
    const v = editorWithToolbar();
    await showCapsuleWithSelection(v);
    const btn = document.querySelector(
      '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
    );
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain("演示包");

    v.dispatch({ selection: { anchor: 0 } });
    v.contentDOM.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => {
      expect(
        document.querySelector(
          '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
        ),
      ).toBeNull();
    });
  });

  it("无选中（空态）→ 插件动作不出现", async () => {
    usePluginSelectionStore.setState({
      items: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: [],
          contexts: ["selection"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: [],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
      loaded: true,
    });
    const v = editorWithToolbar();
    v.dispatch({ selection: { anchor: 0 } });
    v.requestMeasure();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(
      document.querySelector(
        '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
      ),
    ).toBeNull();
  });

  it("contexts 不满足 → 条目不出现", async () => {
    usePluginSelectionStore.setState({
      items: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: [],
          contexts: ["browser"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: [],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
      loaded: true,
    });
    const v = editorWithToolbar();
    await showCapsuleWithSelection(v);
    expect(
      document.querySelector(
        '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
      ),
    ).toBeNull();
  });

  it("host 型点击经统一注册表执行 1 次", async () => {
    usePluginSelectionStore.setState({
      items: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: [],
          contexts: ["selection"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: [],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
      loaded: true,
    });
    let calls = 0;
    registerRegistryCommand({
      id: "open-settings",
      label: "设置",
      icon: "settings",
      scope: "global",
      source: "builtin",
      run: () => {
        calls += 1;
      },
    });
    const v = editorWithToolbar();
    await showCapsuleWithSelection(v);
    (
      document.querySelector(
        '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
      ) as HTMLButtonElement
    ).click();
    expect(calls).toBe(1);
  });

  it("skill 型点击打开 Agent 边栏并进入技能回合", async () => {
    usePluginSelectionStore.setState({
      items: [
        {
          id: "plugin:demo-pack:run-skill",
          label: "运行演示技能",
          icon: "sparkle",
          keywords: [],
          contexts: ["selection"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: ["selection:add"],
          execution: "skill",
          skillName: "演示技能",
        },
      ],
      loaded: true,
    });
    const v = editorWithToolbar();
    await showCapsuleWithSelection(v);
    (
      document.querySelector(
        '.capsule-btn[data-action="plugin:demo-pack:run-skill"]',
      ) as HTMLButtonElement
    ).click();
    const { useAiEntryStore } = await import("../../hooks/useAiEntry");
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(true);
    expect(useAiEntryStore.getState().pendingSkill).toMatchObject({
      pluginId: "demo-pack",
      name: "演示技能",
    });
  });
});
