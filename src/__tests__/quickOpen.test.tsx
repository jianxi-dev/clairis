// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  fireEvent,
  screen,
  cleanup,
  waitFor,
  within,
} from "@testing-library/react";
import QuickOpen from "../components/QuickOpen";
import CommandConfirmCard from "../components/CommandConfirmCard";
import { resetSurfaces, setSurfaces } from "../lib/dataSurfaces/store";
import {
  clearConflictWarnings,
  conflictWarnings,
  listCommands,
} from "../lib/commands/registry";
import { useStore } from "../stores/index";
import { useCommandConfirmStore } from "../stores/commandConfirm";
import type { Tab } from "../types";

const { invokeMock, editorRefMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  editorRefMock: { getActiveEditorView: vi.fn() },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("../editors/editorRef", () => editorRefMock);

function tab(id: string, title: string, path: string): Tab {
  return {
    id,
    title,
    path,
    fileKind: "markdown",
    content: "",
    dirty: false,
    editorMode: "preview",
    scrollPos: 0,
    contentHeight: 0,
  };
}

function seed() {
  useStore.setState({
    scene: "workspace",
    activeTabId: "t1",
    tabs: {
      t1: tab("t1", "甲文档.md", "/lib/甲文档.md"),
      t2: tab("t2", "乙笔记.md", "/lib/乙笔记.md"),
    },
    recentFiles: [
      {
        path: "/lib/丙报告.md",
        title: "丙报告.md",
        openedAt: "2026-01-01T00:00:00.000Z",
        excerpt: "",
      },
    ],
  });
}

function setup(query = "") {
  const props = {
    open: true,
    query,
    onQueryChange: vi.fn(),
    onClose: vi.fn(),
    onOpenTab: vi.fn(),
    onOpenPath: vi.fn(),
    onOpenGrid: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenBrowser: vi.fn(),
    onOpenHistory: vi.fn(),
    onOpenBrowserSettings: vi.fn(),
  };
  render(
    <>
      <QuickOpen {...props} />
      <CommandConfirmCard />
    </>,
  );
  return props;
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockRejectedValue(new Error("list_extensions unavailable"));
  editorRefMock.getActiveEditorView.mockReturnValue(null);
  resetSurfaces();
  clearConflictWarnings();
  useCommandConfirmStore.getState().cancel();
  seed();
});
afterEach(() => {
  cleanup();
  resetSurfaces();
  useCommandConfirmStore.getState().cancel();
});

describe("QuickOpen —— 三类结果与过滤", () => {
  it("空查询时三类分组都渲染", () => {
    setup();
    expect(screen.getByTestId("quick-open")).toBeInTheDocument();
    expect(screen.getByText("页签")).toBeInTheDocument();
    expect(screen.getByText("最近文件")).toBeInTheDocument();
    expect(screen.getByText("命令")).toBeInTheDocument();
    // BR-19/22：新增「清空浏览器站点数据」「浏览器设置」命令，5 命令 + 4 其他 = 9 行
    expect(screen.getAllByTestId("quick-open-row")).toHaveLength(9);
  });

  it("输入跨三类联合过滤：只保留命中项", () => {
    setup("甲");
    const items = screen.getAllByTestId("quick-open-row");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveAttribute("data-quick-kind", "tab");
    expect(items[0]).toHaveAttribute("data-quick-id", "tab:t1");
    expect(screen.queryByText("最近文件")).toBeNull();
  });

  it("按命令名过滤出命令项", () => {
    setup("网格");
    const items = screen.getAllByTestId("quick-open-row");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveAttribute("data-quick-kind", "command");
    expect(items[0]).toHaveAttribute("data-quick-id", "cmd:grid");
  });

  it("无命中显示空态", () => {
    setup("不存在的关键字xyz");
    expect(screen.getByTestId("quick-open-empty")).toBeInTheDocument();
    expect(screen.queryAllByTestId("quick-open-row")).toHaveLength(0);
  });

  it("命中片段高亮（mark 元素）", () => {
    setup("甲");
    const marks = document.querySelectorAll("mark");
    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0].textContent).toBe("甲");
  });

  it("最近文件与页签同路径时去重，只保留页签", () => {
    useStore.setState({
      recentFiles: [
        {
          path: "/lib/甲文档.md",
          title: "甲文档.md",
          openedAt: "2026-01-01T00:00:00.000Z",
          excerpt: "",
        },
        {
          path: "/lib/丙报告.md",
          title: "丙报告.md",
          openedAt: "2026-01-01T00:00:00.000Z",
          excerpt: "",
        },
      ],
    });
    setup();
    const items = screen.getAllByTestId("quick-open-row");
    // 2 个页签 + 1 个未打开的最近文件 + 5 个命令（含新建浏览器页签/全局历史）
    expect(items).toHaveLength(9);
    expect(
      items.filter((el) => el.getAttribute("data-quick-kind") === "recent"),
    ).toHaveLength(1);
    expect(
      items.find((el) => el.getAttribute("data-quick-kind") === "recent"),
    ).toHaveAttribute("data-quick-id", "recent:/lib/丙报告.md");
  });
});

describe("QuickOpen —— 命令目录分组与键位派生", () => {
  it("> 前缀只展示命令，副标题取描述，快捷键从键位面派生", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "open-grid",
          label: "网格概览",
          icon: "grid",
          description: "打开网格概览",
          keywords: ["grid"],
        },
        {
          id: "closeTab",
          label: "关闭",
          icon: "close",
          description: "关闭当前页签",
          keywords: [],
        },
        {
          id: "addField",
          label: "添加属性",
          icon: "plus",
          description: "",
          keywords: [],
        },
      ],
    });
    setSurfaces([
      {
        id: "keybindings",
        warnings: [],
        items: [
          {
            id: "global-grid",
            keys: { global: "⌘⇧G" },
            command: "open-grid",
            kind: "chord",
            family: "global",
            label: "网格概览",
            core: true,
            implemented: true,
            remappable: true,
          },
          {
            id: "file-close-tab",
            keys: { global: "⌘⇧W" },
            command: "closeTab",
            kind: "chord",
            family: "file",
            label: "关页签 / 格",
            core: false,
            implemented: true,
            remappable: true,
          },
        ],
      },
    ]);

    setup(">");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="open-grid"]'),
      ).not.toBeNull(),
    );
    expect(screen.queryByText("页签")).toBeNull();
    expect(screen.queryByText("最近文件")).toBeNull();
    expect(
      screen
        .getAllByTestId("quick-open-row")
        .every((row) => row.getAttribute("data-quick-kind") === "command"),
    ).toBe(true);

    const group = document.querySelector(
      '[data-quick-group="command"]',
    ) as HTMLElement;
    const grid = group.querySelector(
      '[data-quick-id="open-grid"]',
    ) as HTMLElement;
    expect(within(grid).getByTestId("quick-open-subtitle")).toHaveTextContent(
      "打开网格概览",
    );
    expect(grid).toHaveTextContent("⌘⇧G");

    const close = group.querySelector(
      '[data-quick-id="closeTab"]',
    ) as HTMLElement;
    expect(within(close).getByTestId("quick-open-subtitle")).toHaveTextContent(
      "关闭当前页签",
    );
    expect(close).toHaveTextContent("⌘⇧W");

    const add = group.querySelector(
      '[data-quick-id="addField"]',
    ) as HTMLElement;
    expect(within(add).getByTestId("quick-open-subtitle")).toHaveTextContent(
      "添加属性",
    );
    expect(add).toHaveTextContent("未分配");
  });
});

describe("QuickOpen —— 目录与回退命令去重（票 1.2 blocker）", () => {
  it("目录已覆盖的命令不再追加回退项，命令分组内 label 唯一", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "open-grid",
          label: "网格概览",
          icon: "grid",
          description: "打开网格概览，浏览全部文档",
          keywords: [],
        },
        {
          id: "open-settings",
          label: "设置",
          icon: "settings",
          description: "打开应用设置",
          keywords: [],
        },
        {
          id: "new-browser-tab",
          label: "新建浏览器页签",
          icon: "globe",
          description: "新建一个浏览器页签",
          keywords: [],
        },
        {
          id: "open-browser-history",
          label: "全局历史",
          icon: "clock",
          description: "查看浏览器全局历史记录",
          keywords: [],
        },
      ],
    });
    setup();
    await waitFor(() =>
      expect(document.querySelector('[data-quick-id="open-grid"]')).not.toBeNull(),
    );
    expect(document.querySelector('[data-quick-id="cmd:grid"]')).toBeNull();
    expect(document.querySelector('[data-quick-id="cmd:settings"]')).toBeNull();
    expect(document.querySelector('[data-quick-id="cmd:browser"]')).toBeNull();
    expect(
      document.querySelector('[data-quick-id="cmd:history-fallback"]'),
    ).toBeNull();
    const group = document.querySelector(
      '[data-quick-group="command"]',
    ) as HTMLElement;
    const rows = Array.from(
      group.querySelectorAll('[data-testid="quick-open-row"]'),
    );
    const labels = rows.map(
      (row) =>
        row.querySelector("span.min-w-0")?.firstChild?.textContent?.trim() ?? "",
    );
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.filter((l) => l === "网格概览")).toHaveLength(1);
    expect(labels.filter((l) => l === "设置")).toHaveLength(1);
    expect(labels.filter((l) => l === "全局历史")).toHaveLength(1);
    expect(labels.filter((l) => l === "新建浏览器页签")).toHaveLength(1);
  });
});

describe("QuickOpen —— 来源徽标与 when 禁用态（票 1.2）", () => {
  it("内置命令条目带「内置」来源徽标", () => {
    setup("网格");
    const row = screen.getByTestId("quick-open-row");
    expect(within(row).getByTestId("quick-open-source-badge")).toHaveTextContent(
      "内置",
    );
  });

  it("插件命令条目带插件名徽标", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:sample",
          label: "演示命令",
          icon: "sparkle",
          description: "来自演示插件",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
        },
      ],
    });
    setup("演示");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:sample"]'),
      ).not.toBeNull(),
    );
    const row = document.querySelector(
      '[data-quick-id="plugin:demo-pack:sample"]',
    ) as HTMLElement;
    expect(within(row).getByTestId("quick-open-source-badge")).toHaveTextContent(
      "demo-pack",
    );
  });

  it("contexts 含 selection 且无选中文本：条目禁用 + 原因副标题，Enter 不执行", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:needs-selection",
          label: "需要选区",
          icon: "sparkle",
          description: "对选中文本生效",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
          contexts: ["selection"],
        },
      ],
    });
    const props = setup("需要选区");
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-quick-id="plugin:demo-pack:needs-selection"]',
        ),
      ).not.toBeNull(),
    );
    const row = document.querySelector(
      '[data-quick-id="plugin:demo-pack:needs-selection"]',
    ) as HTMLElement;
    expect(row).toHaveAttribute("data-disabled", "true");
    expect(within(row).getByTestId("quick-open-subtitle")).toHaveTextContent(
      "先选中文本",
    );
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("选中文本后同一条目恢复可用且原因消失", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:needs-selection",
          label: "需要选区",
          icon: "sparkle",
          description: "对选中文本生效",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
          contexts: ["selection"],
        },
      ],
    });
    setup("需要选区");
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-quick-id="plugin:demo-pack:needs-selection"]',
        ),
      ).not.toBeNull(),
    );
    const row = document.querySelector(
      '[data-quick-id="plugin:demo-pack:needs-selection"]',
    ) as HTMLElement;
    expect(row).toHaveAttribute("data-disabled", "true");

    editorRefMock.getActiveEditorView.mockReturnValue({
      state: { selection: { main: { from: 0, to: 5, empty: false } } },
    });
    fireEvent(document, new Event("selectionchange"));
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-quick-id="plugin:demo-pack:needs-selection"]',
        ),
      ).toHaveAttribute("data-disabled", "false"),
    );
    const enabled = document.querySelector(
      '[data-quick-id="plugin:demo-pack:needs-selection"]',
    ) as HTMLElement;
    expect(within(enabled).getByTestId("quick-open-subtitle")).not.toHaveTextContent(
      "先选中文本",
    );
  });

  it("同 id 冲突按 priority 裁决：面板只显示高优先条目且无重复 id", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo:conflict",
          label: "低优先冲突命令",
          icon: "sparkle",
          description: "冲突演示",
          keywords: ["冲突演示"],
          pluginId: "pack-low",
          source: "plugin",
          priority: 1,
        },
        {
          id: "plugin:demo:conflict",
          label: "高优先冲突命令",
          icon: "sparkle",
          description: "冲突演示",
          keywords: ["冲突演示"],
          pluginId: "pack-high",
          source: "plugin",
          priority: 9,
        },
      ],
    });
    setup("冲突演示");
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-quick-id="plugin:demo:conflict"]'),
      ).toHaveLength(1),
    );
    const rows = document.querySelectorAll(
      '[data-quick-id="plugin:demo:conflict"]',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("高优先冲突命令");
    expect(
      within(rows[0] as HTMLElement).getByTestId("quick-open-source-badge"),
    ).toHaveTextContent("pack-high");
    expect(screen.queryByText("低优先冲突命令")).toBeNull();
    expect(conflictWarnings()).toHaveLength(1);
    expect(conflictWarnings()[0]).toContain("pack-low");
    expect(
      listCommands().find((c) => c.id === "plugin:demo:conflict"),
    ).toMatchObject({ pluginId: "pack-high", priority: 9 });
  });

  it("搜索覆盖插件名（pluginId）", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:open",
          label: "打开演示面板",
          icon: "sparkle",
          description: "与插件名无关的描述",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
        },
      ],
    });
    setup("demo-pack");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open"]'),
      ).not.toBeNull(),
    );
  });

  it("既有 6 条命令经注册表执行，行为不变（设置/网格）", () => {
    const props = setup("设置");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("新建浏览器页签 / 全局历史 / 浏览器设置 经注册表执行，行为不变", () => {
    let props = setup("新建浏览器页签");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenBrowser).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);

    cleanup();
    props = setup("全局历史");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenHistory).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);

    cleanup();
    props = setup("浏览器设置");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenBrowserSettings).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("BR-19 清站点数据：第一次 Enter 只进确认态不执行", () => {
    const props = setup("清空浏览器站点数据");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(screen.getByTestId("quick-open-confirm-clear")).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalledWith(
      "browser_clear_site_data",
      expect.anything(),
    );
  });
});

describe("QuickOpen —— host 命令确认卡（票 1.3 / A-2.8）", () => {
  function seedConfirmCommand() {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          description: "来自 demo-pack",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
          contexts: ["always"],
          execution: "host",
          confirmation: "确定要打开演示面板吗？",
        },
      ],
    });
  }

  it("带 confirmation 的 host 命令 Enter 先弹确认卡（命令名+插件名+确认文本）", async () => {
    seedConfirmCommand();
    setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull(),
    );
    const card = document.querySelector("[data-quick-confirm-card]");
    expect(card).toHaveTextContent("打开演示面板");
    expect(card).toHaveTextContent("demo-pack");
    expect(card).toHaveTextContent("确定要打开演示面板吗？");
  });

  it("确认卡取消：执行次数 = 0 且面板无残留浮层节点", async () => {
    seedConfirmCommand();
    const props = setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull());
    fireEvent.click(document.querySelector("[data-quick-confirm-cancel]") as HTMLElement);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(document.querySelector("[data-quick-confirm-card]")).toBeNull();
  });

  it("确认卡 Esc 先关卡（先于面板），再 Esc 才关面板", async () => {
    seedConfirmCommand();
    const props = setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector("[data-quick-confirm-card]")).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("确认后执行 1 次并关闭面板", async () => {
    seedConfirmCommand();
    const props = setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull());
    fireEvent.click(document.querySelector("[data-quick-confirm-ok]") as HTMLElement);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-quick-confirm-card]")).toBeNull();
  });

  it("确认卡 Enter 直接确认执行（X-5 键盘通路）", async () => {
    seedConfirmCommand();
    const props = setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull());
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-quick-confirm-card]")).toBeNull();
  });

  it("点击命令项同样先弹确认卡", async () => {
    seedConfirmCommand();
    setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.click(
      document.querySelector(
        '[data-quick-id="plugin:demo-pack:open-panel"]',
      ) as HTMLElement,
    );
    expect(document.querySelector("[data-quick-confirm-card]")).not.toBeNull();
  });

  it("无 confirmation 的插件命令 Enter 直接执行不弹卡", async () => {
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:plain",
          label: "普通插件命令",
          icon: "sparkle",
          description: "无确认",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
          contexts: ["always"],
          execution: "host",
        },
      ],
    });
    const props = setup("普通插件命令");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:plain"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-quick-confirm-card]")).toBeNull();
  });

  it("host 型插件命令经 hostCommand 派发到宿主命令（open-settings）", async () => {
    // P1 / D3：hostCommand 存在时 run 走 executeCommand(hostCommand)，
    // 命中注册表里 open-settings 的执行体（onOpenSettings）。
    invokeMock.mockResolvedValue({
      commands: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          description: "来自 demo-pack",
          keywords: [],
          pluginId: "demo-pack",
          source: "plugin",
          contexts: ["always"],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
    });
    const props = setup("打开演示面板");
    await waitFor(() =>
      expect(
        document.querySelector('[data-quick-id="plugin:demo-pack:open-panel"]'),
      ).not.toBeNull(),
    );
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("QuickOpen —— 键盘与执行", () => {
  it("Enter 执行选中的命令项并关闭", () => {
    const props = setup("网格");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(props.onOpenGrid).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("↑↓ 在结果间移动选中", () => {
    setup();
    const items = screen.getAllByTestId("quick-open-row");
    expect(items[0]).toHaveAttribute("data-active", "true");

    fireEvent.keyDown(window, { key: "ArrowDown" });
    const afterDown = screen.getAllByTestId("quick-open-row");
    expect(afterDown[1]).toHaveAttribute("data-active", "true");

    fireEvent.keyDown(window, { key: "ArrowUp" });
    const afterUp = screen.getAllByTestId("quick-open-row");
    expect(afterUp[0]).toHaveAttribute("data-active", "true");
  });

  it("Esc 关闭且不执行任何动作", () => {
    const props = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onOpenGrid).not.toHaveBeenCalled();
    expect(props.onOpenSettings).not.toHaveBeenCalled();
  });

  it("点击命令项触发对应动作", () => {
    const props = setup("设置");
    // 「设置」与「浏览器设置」都命中——取第一项（系统设置）
    fireEvent.click(screen.getAllByTestId("quick-open-row")[0]);
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("点击页签项触发 onOpenTab", () => {
    const props = setup("甲");
    fireEvent.click(screen.getByTestId("quick-open-row"));
    expect(props.onOpenTab).toHaveBeenCalledWith("t1");
  });

  it("点击最近文件触发 onOpenPath", () => {
    const props = setup("丙");
    fireEvent.click(screen.getByTestId("quick-open-row"));
    expect(props.onOpenPath).toHaveBeenCalledWith("/lib/丙报告.md");
  });

  it("遮罩 mousedown 关闭，面板内 mousedown 不关闭", () => {
    const props = setup();
    fireEvent.mouseDown(screen.getByTestId("quick-open-input"));
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByTestId("quick-open"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("重开时选中态回到首行", () => {
    const props = {
      open: true,
      query: "",
      onQueryChange: vi.fn(),
      onClose: vi.fn(),
      onOpenTab: vi.fn(),
      onOpenPath: vi.fn(),
      onOpenGrid: vi.fn(),
      onOpenSettings: vi.fn(),
    };
    const { rerender } = render(<QuickOpen {...props} />);
    fireEvent.keyDown(window, { key: "ArrowDown" });
    const moved = screen.getAllByTestId("quick-open-row");
    expect(moved[1]).toHaveAttribute("data-active", "true");

    rerender(<QuickOpen {...props} open={false} />);
    rerender(<QuickOpen {...props} open={true} />);
    const reopened = screen.getAllByTestId("quick-open-row");
    expect(reopened[0]).toHaveAttribute("data-active", "true");
  });
});
