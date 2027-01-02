import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import SettingsView from "../../components/SettingsView";
import { formatIndexError } from "../../lib/indexStatusDisplay";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores/index";
import { resetCapabilities } from "../../lib/capabilities";
import { resetSurfaces, setSurfaces } from "../../lib/dataSurfaces/store";
import type { SurfacePayload } from "../../lib/dataSurfaces/loader";

const editorViewFake = vi.hoisted(() => ({
  current: null as null | {
    state: {
      selection: { main: { from: number; to: number } };
      doc: { toString: () => string };
    };
    dispatch: (spec: { changes: unknown }) => void;
  },
}));

vi.mock("../../editors/editorRef", () => ({
  getActiveEditorView: () => editorViewFake.current,
}));

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

const tauriEnvMock = vi.fn(() => true);

vi.mock("../../utils/tauri", () => ({ isTauriEnv: () => tauriEnvMock() }));

const DEMO_PACKAGE = {
  id: "demo",
  name: "演示扩展",
  version: "1.0.0",
  description: "带贡献的演示包",
  source: "user",
  verifiedSource: "user",
  kind: "skill",
  permissions: [],
  minAppVersion: "",
  contributes: { menus: [{ id: "demo-menu" }], toolbar: ["format-bold"] },
  warnings: [],
  enabled: true,
  dir: "/tmp/demo",
  skill: "# 演示扩展\n",
};

const CARE_SCALE: SurfacePayload = {
  id: "care-scale",
  items: [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.2 },
    { id: "xlarge", label: "超大", scale: 1.4 },
  ],
  warnings: [],
};

const UNDERLINE_STYLES: SurfacePayload = {
  id: "underline-styles",
  items: [
    { id: "solid", label: "实线", style: "solid", color: "" },
    { id: "wavy", label: "波浪", style: "wavy", color: "#419e34" },
  ],
  warnings: [],
};

const saveAppConfigMock = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("../../hooks/useConfig", () => ({
  saveAppConfig: saveAppConfigMock,
  reloadAppConfig: vi.fn(),
  applyTheme: vi.fn(),
  applyReaderSkin: (skin: string) => {
    document.documentElement.dataset.skin = skin || "paper";
  },
  applyPaneMode: (mode: string) => {
    document.documentElement.dataset.paneMode = mode || "standard";
  },
  applyPaneScale: (scale: string) => {
    document.documentElement.dataset.paneScale = scale || "medium";
  },
}));

const NAV_LABELS = [
  "外观",
  "编辑器",
  "文件",
  "阅读空间",
  "网格概览",
  "悬浮预览",
  "AI 服务",
  "扩展",
  "灯宠",
  "快捷键",
  "数据与备份",
  "关于",
  "图形库",
];

beforeEach(() => {
  useStore.getState().reset();
  useEditorStore.getState().reset();
  resetCapabilities();
  resetSurfaces();
  setSurfaces([CARE_SCALE]);
  document.documentElement.classList.remove("dark", "warm");
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
  saveAppConfigMock.mockClear();
});

afterEach(() => {
  useStore.getState().reset();
  useEditorStore.getState().reset();
  resetCapabilities();
  resetSurfaces();
  document.documentElement.classList.remove("dark", "warm");
  delete document.documentElement.dataset.skin;
  delete document.documentElement.dataset.paneMode;
  delete document.documentElement.dataset.paneScale;
});

describe("SettingsView", () => {
  it("渲染设置场景：13 个分区且顺序严格相等", () => {
    render(<SettingsView onClose={() => {}} />);

    expect(screen.getByTestId("settings-scene")).toBeTruthy();
    const items = screen.getAllByTestId("settings-nav-item");
    expect(items).toHaveLength(13);
    expect(items.map((item) => item.textContent)).toEqual(NAV_LABELS);
  });

  it("外观区恰好 3 个主题选项", () => {
    render(<SettingsView onClose={() => {}} />);

    expect(screen.getAllByTestId(/^theme-option-/)).toHaveLength(3);
    expect(screen.getByTestId("theme-option-light").textContent).toBe("浅色");
    expect(screen.getByTestId("theme-option-dark").textContent).toBe("深色");
    expect(screen.getByTestId("theme-option-warm").textContent).toBe("暖色");
  });

  it("阅读空间与网格概览：默认控件就位", () => {
    render(<SettingsView onClose={() => {}} />);

    fireEvent.click(screen.getAllByTestId("settings-nav-item")[3]);
    expect(screen.getByTestId("rail-default-layout-stacked")).toBeTruthy();
    expect(screen.getByTestId("rail-default-layout-tabs")).toBeTruthy();
    expect(screen.getByTestId("rail-default-density-compact")).toBeTruthy();
    expect(screen.getByTestId("rail-default-density-comfortable")).toBeTruthy();
    expect(screen.getByTestId("rail-default-density-card")).toBeTruthy();
    expect(screen.getByTestId("rail-default-card-height")).toBeTruthy();

    fireEvent.click(screen.getAllByTestId("settings-nav-item")[4]);
    expect(screen.getByTestId("grid-default-group-time")).toBeTruthy();
    expect(screen.getByTestId("grid-default-group-type")).toBeTruthy();
    expect(screen.getByTestId("grid-default-group-theme")).toBeTruthy();
    expect(screen.getByTestId("grid-default-group-none")).toBeTruthy();
    expect(screen.getByTestId("grid-default-sort-recent")).toBeTruthy();
    expect(screen.getByTestId("grid-default-sort-name")).toBeTruthy();
    expect(screen.getByTestId("grid-default-sort-type")).toBeTruthy();
    expect(screen.getByTestId("grid-default-mode-grid")).toBeTruthy();
    expect(screen.getByTestId("grid-default-mode-list")).toBeTruthy();
  });

  it("阅读空间区：行宽四档与配色四项就位，点击写入配置并应用皮肤", () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[3]);

    const widths = screen
      .getAllByTestId(/^reader-width-/)
      .filter((el) => el.tagName === "BUTTON");
    expect(widths).toHaveLength(4);
    expect(widths.map((el) => el.textContent)).toEqual([
      "紧凑",
      "适中",
      "标准",
      "宽松",
    ]);
    const tones = screen.getAllByTestId(/^reader-tone-/);
    expect(tones).toHaveLength(4);
    expect(tones.map((el) => el.textContent)).toEqual([
      "纸墨",
      "靛青",
      "松绿",
      "赭石",
    ]);

    fireEvent.click(screen.getByTestId("reader-width-720"));
    expect(useEditorStore.getState().config.readerWidth).toBe(720);

    // 连续滑块（#274）：480–2400，实时写配置与数值展示
    const range = screen.getByTestId("reader-width-range") as HTMLInputElement;
    expect(range.min).toBe("480");
    expect(range.max).toBe("1400");
    expect(screen.getByTestId("reader-width-value").textContent).toBe("720px");
    fireEvent.change(range, { target: { value: "1400" } });
    expect(useEditorStore.getState().config.readerWidth).toBe(1400);
    expect(screen.getByTestId("reader-width-value").textContent).toBe("1400px");

    fireEvent.click(screen.getByTestId("reader-tone-indigo"));
    expect(useEditorStore.getState().config.readerSkin).toBe("indigo");
    expect(document.documentElement.dataset.skin).toBe("indigo");
  });

  it("阅读空间区：熟练模式三档就位，默认常规，点击写入 paneMode 与根属性", () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[3]);

    const modes = screen.getAllByTestId(/^pane-mode-/);
    expect(modes).toHaveLength(3);
    expect(modes.map((el) => el.textContent)).toEqual(["简易", "常规", "硬核"]);
    expect(screen.getByTestId("pane-mode-standard")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByTestId("pane-mode-hardcore"));
    expect(useEditorStore.getState().config.paneMode).toBe("hardcore");
    expect(document.documentElement.dataset.paneMode).toBe("hardcore");
    expect(screen.getByTestId("pane-mode-hardcore")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("阅读空间区：关爱界面四档就位，默认中，点击写入 paneScale 与根属性", () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[3]);

    const scales = screen.getAllByTestId(/^pane-scale-/);
    expect(scales).toHaveLength(4);
    expect(scales.map((el) => el.textContent)).toEqual([
      "小",
      "中",
      "大",
      "超大",
    ]);
    expect(screen.getByTestId("pane-scale-medium")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByTestId("pane-scale-large"));
    expect(useEditorStore.getState().config.paneScale).toBe("large");
    expect(document.documentElement.dataset.paneScale).toBe("large");
    expect(screen.getByTestId("pane-scale-large")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByTestId("pane-scale-xlarge"));
    expect(useEditorStore.getState().config.paneScale).toBe("xlarge");
    expect(document.documentElement.dataset.paneScale).toBe("xlarge");
    expect(screen.getByTestId("pane-scale-xlarge")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("外观区保留阅读字号入口，点击写入 readerFontSize", () => {
    render(<SettingsView onClose={() => {}} />);

    expect(screen.getAllByTestId(/^font-size-/)).toHaveLength(6);
    fireEvent.click(screen.getByTestId("font-size-19"));
    expect(useEditorStore.getState().config.readerFontSize).toBe(19);
  });

  it("设置窗自适应：根容器裁剪，内容区与导航各自可滚动", () => {
    render(<SettingsView onClose={() => {}} />);

    const scene = screen.getByTestId("settings-scene");
    expect(scene.className).toContain("min-h-0");
    expect(scene.className).toContain("overflow-hidden");

    const nav = screen.getByTestId("settings-nav");
    expect(nav.className).toContain("overflow-y-auto");
    expect(nav.className).toContain("min-h-0");

    const content = scene.querySelector(".overflow-y-auto");
    expect(content?.className).toContain("min-h-0");
  });

  it("扩展区：浏览器预览显示不可用提示", () => {
    tauriEnvMock.mockReturnValue(false);
    try {
      render(<SettingsView onClose={() => {}} />);

      fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);
      expect(screen.getByTestId("extensions-disabled-note")).toBeTruthy();
      expect(
        screen.getByTestId("extensions-disabled-note").textContent,
      ).toContain("浏览器预览不可用");
    } finally {
      tauriEnvMock.mockReturnValue(true);
    }
  });

  it("扩展区：点卸载先出确认卡，取消不删，确认才调 remove", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") return [DEMO_PACKAGE];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-remove"]')!);

    const confirm = await screen.findByTestId("extension-remove-confirm");
    expect(confirm.textContent).toContain("演示扩展");
    expect(confirm.textContent).toContain("菜单");
    expect(confirm.textContent).toContain("工具条");
    expect(invokeMock).not.toHaveBeenCalledWith(
      "remove_extension_package",
      expect.anything(),
    );

    fireEvent.click(screen.getByTestId("extension-remove-confirm-cancel"));
    expect(screen.queryByTestId("extension-remove-confirm")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith(
      "remove_extension_package",
      expect.anything(),
    );

    fireEvent.click(row.querySelector('[data-testid="extension-remove"]')!);
    fireEvent.click(screen.getByTestId("extension-remove-confirm-ok"));
    expect(invokeMock).toHaveBeenCalledWith("remove_extension_package", {
      id: "demo",
    });
  });

  it("扩展区：预览展开显示贡献清单（逐类/示例非空/未声明不出现）", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") return [DEMO_PACKAGE];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-preview"]')!);

    const list = await screen.findByTestId("extension-contributions");
    expect(list.textContent).toContain("已启用贡献");
    expect(
      list.querySelector('[data-extension-contribution-type="menus"]'),
    ).toBeTruthy();
    expect(
      list.querySelector('[data-extension-contribution-type="toolbar"]'),
    ).toBeTruthy();
    expect(
      list.querySelector('[data-extension-contribution-type="commands"]'),
    ).toBeNull();
    const examples = Array.from(
      list.querySelectorAll("[data-extension-example]"),
    ).map((el) => el.getAttribute("data-extension-example") ?? "");
    expect(examples.length).toBeGreaterThan(0);
    for (const text of examples) expect(text.trim().length).toBeGreaterThan(0);
  });

  it("扩展区：空贡献包显示空态", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages")
        return [
          {
            ...DEMO_PACKAGE,
            id: "empty",
            name: "空包",
            contributes: {},
          },
        ];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-preview"]')!);
    const empty = await screen.findByTestId("extension-contributions-empty");
    expect(empty.textContent).toContain("无声明贡献");
  });

  it("扩展区：host 试用先关设置再经统一注册表执行 1 次", async () => {
    const spy = vi.spyOn(
      await import("../../lib/commands/registry"),
      "executeCommand",
    );
    const onClose = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages")
        return [
          {
            ...DEMO_PACKAGE,
            commands: [
              {
                id: "plugin:demo:open",
                label: "打开演示",
                execution: "host",
                hostCommand: "open-grid",
              },
            ],
          },
        ];
      return null;
    });
    render(<SettingsView onClose={onClose} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-preview"]')!);
    const tryBtn = await screen.findByTestId("extension-contribution-try");
    expect(tryBtn.getAttribute("data-contribution-try")).toBe("host");
    fireEvent.click(tryBtn);
    // 结果被设置覆盖层（z-50）遮挡：试用必须先关设置，结果才可见。
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("open-grid", {});
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("扩展区：skill 试用先关设置再打开右侧栏并进入技能回合", async () => {
    const { useAiEntryStore } = await import("../../hooks/useAiEntry");
    const onClose = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages")
        return [
          {
            ...DEMO_PACKAGE,
            skills: [{ name: "演示技能" }],
            permissions: ["doc:write"],
          },
        ];
      return null;
    });
    render(<SettingsView onClose={onClose} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-preview"]')!);
    const tryBtn = await screen.findByTestId("extension-contribution-try");
    expect(tryBtn.getAttribute("data-contribution-try")).toBe("skill");
    fireEvent.click(tryBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(true);
    expect(useAiEntryStore.getState().pendingSkill?.name).toBe("演示技能");
  });

  it("扩展区：导入成功后显示入口摘要卡，关闭后消失", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") return [];
      if (cmd === "pick_extension_source") return "/tmp/imported";
      if (cmd === "import_extension_package")
        return {
          ...DEMO_PACKAGE,
          id: "imported",
          name: "导入包",
          commands: [{ id: "plugin:imported:c", label: "导入命令" }],
        };
      if (cmd === "skill_injection_summary") return [];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    fireEvent.click(screen.getByTestId("extensions-import-folder"));
    const card = await screen.findByTestId("extension-entry-summary");
    expect(card.textContent).toContain("导入包");
    expect(
      card.querySelector('[data-extension-summary-type="commands"]'),
    ).toBeTruthy();

    fireEvent.click(screen.getByTestId("extension-summary-close"));
    expect(screen.queryByTestId("extension-entry-summary")).toBeNull();
    expect(screen.queryByTestId("extension-notice")).toBeNull();
  });

  it("扩展区：AI 生成成功后显示入口摘要卡并列出新增入口", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") return [];
      if (cmd === "generate_extension_package")
        return {
          ...DEMO_PACKAGE,
          id: "ai-1",
          name: "AI 生成包",
          commands: [{ id: "plugin:ai-1:c", label: "AI 命令" }],
          contributes: { slash: [{ id: "plugin:ai-1:s", title: "AI 斜杠" }] },
        };
      if (cmd === "skill_injection_summary") return [];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    fireEvent.change(screen.getByTestId("ai-extension-prompt"), {
      target: { value: "加一个命令和斜杠" },
    });
    fireEvent.click(screen.getByTestId("ai-extension-generate"));
    const card = await screen.findByTestId("extension-entry-summary");
    expect(card.textContent).toContain("AI 生成包");
    expect(
      card.querySelector('[data-extension-summary-type="commands"]')
        ?.textContent,
    ).toContain("AI 命令");
    expect(
      card.querySelector('[data-extension-summary-type="slash"]')?.textContent,
    ).toContain("AI 斜杠");

    fireEvent.click(screen.getByTestId("extension-summary-close"));
    expect(screen.queryByTestId("extension-entry-summary")).toBeNull();
  });

  it("扩展区：卸载确认卡汇总覆盖全部贡献类型", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages")
        return [
          {
            ...DEMO_PACKAGE,
            contributes: {
              menus: [{ id: "m" }],
              toolbar: ["format-bold"],
              theme: { "--app-accent": "#000" },
              snippets: [{ id: "s" }],
              effects: [{ id: "e" }],
              assets: [{ id: "a" }],
              content: [{ id: "c" }],
              slash: [{ id: "plugin:demo:sl", label: "SL" }],
              selection: [{ id: "plugin:demo:se", label: "SE" }],
            },
            commands: [{ id: "plugin:demo:c", label: "C" }],
            skills: [{ name: "S" }],
          },
        ];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const row = await screen.findByTestId("extension-row");
    fireEvent.click(row.querySelector('[data-testid="extension-remove"]')!);
    const confirm = await screen.findByTestId("extension-remove-summary");
    for (const label of [
      "命令",
      "技能",
      "菜单",
      "工具条",
      "主题",
      "片段",
      "效果",
      "素材",
      "内容",
      "斜杠",
      "选区",
    ]) {
      expect(confirm.textContent).toContain(label);
    }
  });

  it("扩展区：注入清单逐包显示注入状态、长度与原因", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") return [DEMO_PACKAGE];
      if (cmd === "skill_injection_summary") {
        return [
          {
            id: "demo",
            name: "演示扩展",
            skillLen: 8,
            injected: true,
            reason: "已注入",
          },
          {
            id: "cfg-plain",
            name: "配置包",
            skillLen: 4,
            injected: false,
            reason: "非 skill 且未声明 skill:inject",
          },
        ];
      }
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[7]);

    const list = await screen.findByTestId("skill-injection-list");
    expect(list).toBeTruthy();
    const rows = screen.getAllByTestId("skill-injection-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute("data-injected")).toBe("true");
    expect(rows[0].textContent).toContain("演示扩展");
    expect(rows[0].textContent).toContain("已注入");
    expect(rows[0].textContent).toContain("8 字");
    expect(rows[1].getAttribute("data-injected")).toBe("false");
    expect(rows[1].textContent).toContain("未注入");
    expect(rows[1].textContent).toContain("非 skill 且未声明 skill:inject");
  });

  it("AI 服务区：8 个提供方与 2 个规划中条目", () => {
    render(<SettingsView onClose={() => {}} />);

    fireEvent.click(screen.getAllByTestId("settings-nav-item")[6]);
    expect(screen.getAllByTestId("ai-provider")).toHaveLength(8);
    expect(screen.getAllByTestId("ai-planned")).toHaveLength(2);
    expect(screen.getAllByTestId("ai-planned")[0].textContent).toContain(
      "本地 LLM（Ollama）",
    );
    expect(screen.getAllByTestId("ai-planned")[1].textContent).toContain(
      "多 agent 协同",
    );
    for (const planned of screen.getAllByTestId("ai-planned")) {
      expect(planned.textContent).toContain("规划中");
    }
  });

  it("数据与备份：导入环境先预览 diff，取消零写入，确认才调 import", async () => {
    const diff = {
      added: ["extensions/fresh-ext", "snippets"],
      overwritten: ["extensions/existing-ext", "user/settings.json"],
      skipped: ["extensions/future-ext"],
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "pick_migration_source") return "/tmp/migration.zip";
      if (cmd === "preview_migration_import") return diff;
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[10]);

    expect(screen.getByTestId("migration-import-pick")).toBeTruthy();
    fireEvent.click(screen.getByTestId("migration-import-pick"));

    const card = await screen.findByTestId("migration-diff");
    expect(card.textContent).toContain("extensions/fresh-ext");
    expect(card.textContent).toContain("extensions/existing-ext");
    expect(card.textContent).toContain("extensions/future-ext");
    expect(screen.getByTestId("migration-diff-added").textContent).toContain(
      "fresh-ext",
    );
    expect(
      screen.getByTestId("migration-diff-overwritten").textContent,
    ).toContain("existing-ext");
    expect(screen.getByTestId("migration-diff-skipped").textContent).toContain(
      "future-ext",
    );
    expect(invokeMock).toHaveBeenCalledWith("preview_migration_import", {
      path: "/tmp/migration.zip",
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "import_migration_package",
      expect.anything(),
    );

    fireEvent.click(screen.getByTestId("migration-import-cancel"));
    expect(screen.queryByTestId("migration-diff")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith(
      "import_migration_package",
      expect.anything(),
    );

    fireEvent.click(screen.getByTestId("migration-import-pick"));
    await screen.findByTestId("migration-diff");
    fireEvent.click(screen.getByTestId("migration-import-confirm"));
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("import_migration_package", {
        path: "/tmp/migration.zip",
      });
    });
  });

  it("数据与备份：导出环境给出可读 zip 路径提示", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "export_migration_package")
        return "/Users/test/exports/migration-2026-01-01T00-00-00-000000Z.zip";
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[10]);

    fireEvent.click(screen.getByTestId("migration-export"));
    const exportNotice = await screen.findByTestId("migration-import-notice");
    expect(invokeMock).toHaveBeenCalledWith("export_migration_package");
    expect(exportNotice.textContent).toContain("已导出环境");
    expect(exportNotice.textContent).toContain(
      "/Users/test/exports/migration-",
    );
  });

  it("数据与备份：迁移快照与配置快照分列，一键恢复走 restore_migration_snapshot", async () => {
    const migrationSnaps = [
      {
        name: "migration-2026-01-01T00-00-00-000000Z",
        createdAt: "2026-01-01T00:00:00Z",
        reason: "before-import",
      },
      {
        name: "migration-2026-01-02T00-00-00-000000Z-pre-restore",
        createdAt: "2026-01-02T00:00:00Z",
        reason: "pre-restore",
      },
    ];
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_config_snapshots")
        return ["settings-2026-01-01T00-00-00-000000Z.json"];
      if (cmd === "list_migration_snapshots") return migrationSnaps;
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[10]);

    // 迁移快照独立成列，含 name / createdAt / reason。
    const rows = await screen.findAllByTestId("migration-snapshot-item");
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute("data-snapshot-name")).toBe(
      "migration-2026-01-02T00-00-00-000000Z-pre-restore",
    );
    expect(rows[0].textContent).toContain("2026-01-02T00:00:00Z");
    expect(rows[0].textContent).toContain("pre-restore");
    // 配置快照仍在原列表，未与迁移快照混列。
    expect(screen.getAllByTestId("snapshot-item")).toHaveLength(1);

    // 一键恢复：确认卡 → 调 restore_migration_snapshot → 提示。
    fireEvent.click(
      rows[0].querySelector('[data-testid="migration-snapshot-restore"]')!,
    );
    fireEvent.click(screen.getByTestId("migration-snapshot-confirm-ok"));
    const restoreNotice = await screen.findByTestId(
      "migration-snapshot-notice",
    );
    expect(invokeMock).toHaveBeenCalledWith("restore_migration_snapshot", {
      name: "migration-2026-01-02T00-00-00-000000Z-pre-restore",
    });
    expect(restoreNotice.textContent).toContain("已恢复到所选迁移快照");
  });

  it("数据与备份：取消迁移快照恢复不调 restore", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_migration_snapshots")
        return [
          {
            name: "migration-2026-01-01T00-00-00-000000Z",
            createdAt: "2026-01-01T00:00:00Z",
            reason: null,
          },
        ];
      return null;
    });
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[10]);

    const row = await screen.findByTestId("migration-snapshot-item");
    fireEvent.click(
      row.querySelector('[data-testid="migration-snapshot-restore"]')!,
    );
    fireEvent.click(screen.getByTestId("migration-snapshot-cancel"));
    expect(screen.queryByTestId("migration-snapshot-confirm")).toBeNull();
    expect(invokeMock).not.toHaveBeenCalledWith(
      "restore_migration_snapshot",
      expect.anything(),
    );
  });

  it("数据与备份：导入 / 恢复完成后派发 config/surfaces/extensions 三事件", async () => {
    const events: string[] = [];
    const handler = (e: Event) => events.push(e.type);
    window.addEventListener("config-changed", handler);
    window.addEventListener("surfaces-changed", handler);
    window.addEventListener("extensions-changed", handler);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "export_migration_package") return "/tmp/migration.zip";
      if (cmd === "pick_migration_source") return "/tmp/migration.zip";
      if (cmd === "preview_migration_import")
        return { added: ["extensions/fresh"], overwritten: [], skipped: [] };
      if (cmd === "import_migration_package") return { warnings: [] };
      if (cmd === "list_migration_snapshots") return [];
      return null;
    });

    try {
      render(<SettingsView onClose={() => {}} />);
      fireEvent.click(screen.getAllByTestId("settings-nav-item")[10]);

      fireEvent.click(screen.getByTestId("migration-import-pick"));
      await screen.findByTestId("migration-diff");
      fireEvent.click(screen.getByTestId("migration-import-confirm"));
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("import_migration_package", {
          path: "/tmp/migration.zip",
        });
      });

      for (const type of [
        "config-changed",
        "surfaces-changed",
        "extensions-changed",
      ]) {
        expect(events).toContain(type);
      }
    } finally {
      window.removeEventListener("config-changed", handler);
      window.removeEventListener("surfaces-changed", handler);
      window.removeEventListener("extensions-changed", handler);
    }
  });

  it("编辑器区：profile 选择器列出 default + 已导入 profile，切换调 set_active_profile 并派发两事件", async () => {
    const events: string[] = [];
    const handler = (e: Event) => events.push(e.type);
    window.addEventListener("config-changed", handler);
    window.addEventListener("surfaces-changed", handler);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_profiles") {
        return [
          { id: "work", label: "工作", surfaces: ["menus"] },
          { id: "study", label: "学习", surfaces: [] },
        ];
      }
      if (cmd === "load_config") return { activeProfileId: "default" };
      return null;
    });

    try {
      render(<SettingsView onClose={() => {}} />);
      fireEvent.click(screen.getAllByTestId("settings-nav-item")[1]);

      const workOption = await screen.findByTestId("profile-select");
      expect(workOption.getAttribute("data-profile-id")).toBe("default");
      await vi.waitFor(() => {
        expect(
          screen
            .getAllByTestId("profile-select")
            .map((el) => el.getAttribute("data-profile-id")),
        ).toEqual(["default", "work", "study"]);
      });
      const options = screen.getAllByTestId("profile-select");
      expect(options[0].getAttribute("aria-pressed")).toBe("true");

      fireEvent.click(options[1]);
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("set_active_profile", {
          id: "work",
        });
      });
      expect(events).toContain("config-changed");
      expect(events).toContain("surfaces-changed");
      await vi.waitFor(() => {
        expect(screen.getByTestId("profile-notice").textContent).toContain(
          "工作",
        );
      });
    } finally {
      window.removeEventListener("config-changed", handler);
      window.removeEventListener("surfaces-changed", handler);
    }
  });

  it("编辑器区：下划线预设列出面预设，点选把 style+color 应用到活动编辑器选区", async () => {
    setSurfaces([UNDERLINE_STYLES]);
    const dispatch = vi.fn();
    editorViewFake.current = {
      state: {
        selection: { main: { from: 0, to: 3 } },
        doc: { toString: () => "甲乙丙丁" },
      },
      dispatch,
    };
    try {
      render(<SettingsView onClose={() => {}} />);
      fireEvent.click(screen.getAllByTestId("settings-nav-item")[1]);

      const presets = await screen.findAllByTestId("underline-preset");
      expect(presets.map((el) => el.getAttribute("data-preset-id"))).toEqual([
        "solid",
        "wavy",
      ]);

      fireEvent.click(presets[1]);
      expect(dispatch).toHaveBeenCalledTimes(1);
      const spec = dispatch.mock.calls[0][0];
      expect(spec.changes.from).toBe(0);
      expect(spec.changes.to).toBe(3);
      expect(spec.changes.insert).toBe(
        '<u style="text-decoration-style:wavy;text-decoration-color:#419e34;--u-color:#419e34">甲乙丙</u>',
      );
      expect(screen.getByTestId("underline-notice").textContent).toContain(
        "波浪",
      );
    } finally {
      editorViewFake.current = null;
    }
  });

  it("编辑器区：下划线预设无选区时给出可读提示，不派发变更", () => {
    setSurfaces([UNDERLINE_STYLES]);
    const dispatch = vi.fn();
    editorViewFake.current = {
      state: {
        selection: { main: { from: 0, to: 0 } },
        doc: { toString: () => "甲乙丙丁" },
      },
      dispatch,
    };
    try {
      render(<SettingsView onClose={() => {}} />);
      fireEvent.click(screen.getAllByTestId("settings-nav-item")[1]);

      fireEvent.click(screen.getAllByTestId("underline-preset")[0]);
      expect(dispatch).not.toHaveBeenCalled();
      expect(screen.getByTestId("underline-notice").textContent).toContain(
        "请先选中",
      );
    } finally {
      editorViewFake.current = null;
    }
  });

  it("外观区：主题包列表含 builtin 与已安装主题，点选调 set_active_theme 并派发三事件", async () => {
    const events: string[] = [];
    const handler = (e: Event) => events.push(e.type);
    window.addEventListener("config-changed", handler);
    window.addEventListener("surfaces-changed", handler);
    window.addEventListener("extensions-changed", handler);
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") {
        return [
          DEMO_PACKAGE,
          {
            ...DEMO_PACKAGE,
            id: "builtin-theme",
            name: "内置主题",
            kind: "theme",
            verifiedSource: "builtin",
          },
          {
            ...DEMO_PACKAGE,
            id: "user-theme",
            name: "用户主题",
            kind: "theme",
            verifiedSource: "user",
          },
          { ...DEMO_PACKAGE, id: "cfg-plain", name: "配置包", kind: "config" },
        ];
      }
      if (cmd === "load_config") return { activeThemeId: null };
      return null;
    });

    try {
      render(<SettingsView onClose={() => {}} />);

      const rows = await screen.findAllByTestId("theme-pack-row");
      expect(rows.map((el) => el.getAttribute("data-theme-id"))).toEqual([
        "builtin-theme",
        "user-theme",
      ]);
      await vi.waitFor(() => {
        expect(rows[0].getAttribute("data-active")).toBe("true");
      });
      expect(rows[0].textContent).toContain("内置主题");
      expect(
        rows[0].querySelector('[data-testid="theme-pack-active-mark"]'),
      ).toBeTruthy();

      fireEvent.click(
        rows[1].querySelector('[data-testid="theme-pack-select"]')!,
      );
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("set_active_theme", {
          id: "user-theme",
        });
      });
      expect(events).toContain("config-changed");
      expect(events).toContain("surfaces-changed");
      expect(events).toContain("extensions-changed");
      await vi.waitFor(() => {
        expect(screen.getByTestId("theme-pack-notice").textContent).toContain(
          "用户主题",
        );
      });
    } finally {
      window.removeEventListener("config-changed", handler);
      window.removeEventListener("surfaces-changed", handler);
      window.removeEventListener("extensions-changed", handler);
    }
  });

  it("外观区：切回内置主题以 null 调用 set_active_theme", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") {
        return [
          {
            ...DEMO_PACKAGE,
            id: "builtin-theme",
            name: "内置主题",
            kind: "theme",
            verifiedSource: "builtin",
          },
          {
            ...DEMO_PACKAGE,
            id: "user-theme",
            name: "用户主题",
            kind: "theme",
            verifiedSource: "user",
          },
        ];
      }
      if (cmd === "load_config") return { activeThemeId: "user-theme" };
      return null;
    });

    render(<SettingsView onClose={() => {}} />);

    const reset = await screen.findByTestId("theme-pack-reset-builtin");
    fireEvent.click(reset);
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_active_theme", {
        id: null,
      });
    });
  });

  it("外观区：从文件夹导入主题调 pick + import 并刷新列表", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") {
        return [
          {
            ...DEMO_PACKAGE,
            id: "builtin-theme",
            name: "内置主题",
            kind: "theme",
            verifiedSource: "builtin",
          },
        ];
      }
      if (cmd === "load_config") return { activeThemeId: null };
      if (cmd === "pick_extension_source") return "/tmp/my-theme";
      if (cmd === "import_extension_package") return { id: "my-theme" };
      return null;
    });

    render(<SettingsView onClose={() => {}} />);

    const btn = await screen.findByTestId("theme-pack-import-folder");
    fireEvent.click(btn);
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("pick_extension_source", {
        kind: "folder",
      });
    });
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("import_extension_package", {
        path: "/tmp/my-theme",
      });
    });
    await vi.waitFor(() => {
      expect(screen.getByTestId("theme-pack-notice").textContent).toContain(
        "已导入主题包",
      );
    });
  });

  it("外观区：导入竞品主题先预览 diff，取消不调 import，确认才调 import_and_activate", async () => {
    const events: string[] = [];
    const handler = (e: Event) => events.push(e.type);
    window.addEventListener("config-changed", handler);
    window.addEventListener("surfaces-changed", handler);
    window.addEventListener("extensions-changed", handler);
    const preview = {
      id: "theme-obsidian-obsidian-theme",
      name: "obsidian-theme",
      format: "Obsidian",
      mapped: { "--app-bg": "#1e1e1e", "--app-accent": "#7f6df2" },
      unmapped: ["--some-custom-var"],
      warnings: [],
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_extension_packages") {
        return [
          {
            ...DEMO_PACKAGE,
            id: "builtin-theme",
            name: "内置主题",
            kind: "theme",
            verifiedSource: "builtin",
          },
        ];
      }
      if (cmd === "load_config") return { activeThemeId: null };
      if (cmd === "pick_competitor_theme_source")
        return "/tmp/obsidian.theme.css";
      if (cmd === "preview_competitor_theme_cmd") return preview;
      if (cmd === "import_competitor_theme_and_activate") {
        return {
          package: {
            ...DEMO_PACKAGE,
            id: preview.id,
            name: preview.name,
            kind: "theme",
            verifiedSource: "user",
          },
          tokens: preview.mapped,
          warnings: [],
        };
      }
      return null;
    });

    try {
      render(<SettingsView onClose={() => {}} />);

      fireEvent.click(screen.getByTestId("competitor-import-pick-obsidian"));
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith(
          "pick_competitor_theme_source",
          { kind: "obsidian" },
        );
      });

      const card = await screen.findByTestId("competitor-import-preview");
      expect(card.textContent).toContain("obsidian-theme");
      expect(card.textContent).toContain("theme-obsidian-obsidian-theme");
      expect(
        screen.getByTestId("competitor-import-mapped").textContent,
      ).toContain("--app-bg");
      expect(
        screen.getByTestId("competitor-import-mapped").textContent,
      ).toContain("#1e1e1e");
      expect(
        screen.getByTestId("competitor-import-unmapped").textContent,
      ).toContain("--some-custom-var");
      expect(invokeMock).not.toHaveBeenCalledWith(
        "import_competitor_theme_and_activate",
        expect.anything(),
      );

      fireEvent.click(screen.getByTestId("competitor-import-cancel"));
      expect(screen.queryByTestId("competitor-import-preview")).toBeNull();
      expect(invokeMock).not.toHaveBeenCalledWith(
        "import_competitor_theme_and_activate",
        expect.anything(),
      );

      fireEvent.click(screen.getByTestId("competitor-import-pick-obsidian"));
      await screen.findByTestId("competitor-import-preview");
      fireEvent.click(screen.getByTestId("competitor-import-confirm"));
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith(
          "import_competitor_theme_and_activate",
          { path: "/tmp/obsidian.theme.css" },
        );
      });
      await vi.waitFor(() => {
        expect(screen.getByTestId("theme-pack-notice").textContent).toContain(
          "已导入并激活",
        );
      });
      for (const type of [
        "config-changed",
        "surfaces-changed",
        "extensions-changed",
      ]) {
        expect(events).toContain(type);
      }
    } finally {
      window.removeEventListener("config-changed", handler);
      window.removeEventListener("surfaces-changed", handler);
      window.removeEventListener("extensions-changed", handler);
    }
  });

  it("灯宠区：四控件就位，缺省语义为开/开/关/内置素盏", () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[8]);

    expect(screen.getByTestId("settings-lamp")).toBeTruthy();
    const enabled = screen.getByTestId("lamp-pet-enabled") as HTMLInputElement;
    const motion = screen.getByTestId("lamp-pet-motion") as HTMLInputElement;
    const sound = screen.getByTestId("lamp-pet-sound") as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    expect(motion.checked).toBe(true);
    expect(sound.checked).toBe(false);
    expect(screen.getByTestId("lamp-skin-null")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("灯宠区：开关写入四字段并落盘", () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[8]);

    fireEvent.click(screen.getByTestId("lamp-pet-enabled"));
    expect(useEditorStore.getState().config.lampPetEnabled).toBe(false);

    fireEvent.click(screen.getByTestId("lamp-pet-motion"));
    expect(useEditorStore.getState().config.lampPetMotionEnabled).toBe(false);

    fireEvent.click(screen.getByTestId("lamp-pet-sound"));
    expect(useEditorStore.getState().config.lampPetSoundEnabled).toBe(true);

    fireEvent.click(screen.getByTestId("lamp-skin-skin-ai"));
    expect(useEditorStore.getState().config.lampPetSkinId).toBe("skin-ai");
    expect(screen.getByTestId("lamp-skin-skin-ai")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("lamp-skin-null")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("灯宠区：写入经 saveAppConfig 落盘", async () => {
    render(<SettingsView onClose={() => {}} />);
    fireEvent.click(screen.getAllByTestId("settings-nav-item")[8]);

    fireEvent.click(screen.getByTestId("lamp-pet-enabled"));
    fireEvent.click(screen.getByTestId("lamp-skin-skin-web"));

    await vi.waitFor(() => expect(saveAppConfigMock).toHaveBeenCalled());
    expect(useEditorStore.getState().config.lampPetEnabled).toBe(false);
    expect(useEditorStore.getState().config.lampPetSkinId).toBe("skin-web");
  });
});

describe("formatIndexError", () => {
  it("path · reason · detail 三段拼接", () => {
    expect(
      formatIndexError({
        relPath: "docs/a.md",
        reason: "too_large",
        message: "文件超过大小上限",
      }),
    ).toBe("docs/a.md · too_large · 文件超过大小上限");
  });

  it("剥掉 reason 前缀重复（corrupt:corrupt: / too_large:too_large）", () => {
    expect(
      formatIndexError({
        relPath: "a.png",
        reason: "corrupt",
        message: "corrupt:corrupt: Vision 识别失败: 图片过小",
      }),
    ).toBe("a.png · corrupt · Vision 识别失败: 图片过小");
    expect(
      formatIndexError({
        relPath: "a.html",
        reason: "too_large",
        message: "too_large:too_large",
      }),
    ).toBe("a.html · too_large");
    expect(
      formatIndexError({
        relPath: "a.md",
        reason: "unreadable",
        message: "unreadable: No such file or directory",
      }),
    ).toBe("a.md · unreadable · No such file or directory");
  });

  it("detail 为空时不输出多余的 ·", () => {
    expect(
      formatIndexError({ relPath: "a.png", reason: "corrupt", message: "" }),
    ).toBe("a.png · corrupt");
    expect(formatIndexError({ reason: "too_large", message: "" })).toBe(
      "too_large",
    );
  });
});
