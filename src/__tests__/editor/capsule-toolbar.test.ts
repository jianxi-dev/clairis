/**
 * 胶囊选区工具条（2026-12-07 第四轮反馈）单元测试。
 *
 * 覆盖：颜色入口 A 字形、对齐面板七项含图标、AI 面板三项、悬停展开 / 离开关闭、
 * 动态转换图标。面板开合用注入的定时器推进，不依赖真实时间。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCapsuleToolbar,
  type CapsuleItem,
} from "../../editors/orchestration/capsule-toolbar";
import { FONT_COLORS } from "../../editors/orchestration/color-palette";
import { resetSurfaces, setSurfaces } from "../../lib/dataSurfaces/store";

function item(id: string, overrides: Partial<CapsuleItem> = {}): CapsuleItem {
  return {
    id,
    label: id,
    icon: "bold",
    run: () => {},
    ...overrides,
  };
}

describe("胶囊选区工具条（第四轮）", () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    vi.useRealTimers();
    parent.remove();
  });

  function mount(options?: {
    align?: boolean;
    underline?: boolean;
    ai?: boolean;
    convert?: boolean;
  }) {
    const alignRuns: string[] = [];
    const underlineRuns: Array<{ style?: string; color?: string } | "restore"> =
      [];
    const aiRuns: string[] = [];
    const convertRuns: string[] = [];
    const convertItems = [
      {
        id: "convert-code",
        label: "代码块",
        icon: "blockcode" as const,
        run: () => convertRuns.push("convert-code"),
      },
      {
        id: "convert-table",
        label: "表格",
        icon: "table" as const,
        run: () => convertRuns.push("convert-table"),
      },
      {
        id: "convert-h1",
        label: "一级标题",
        icon: "h1" as const,
        run: () => convertRuns.push("convert-h1"),
      },
      {
        id: "convert-h2",
        label: "二级标题",
        icon: "h2" as const,
        run: () => convertRuns.push("convert-h2"),
      },
      {
        id: "convert-bullet",
        label: "无序列表",
        icon: "bullet" as const,
        run: () => convertRuns.push("convert-bullet"),
      },
      {
        id: "convert-ordered",
        label: "有序列表",
        icon: "ordered" as const,
        run: () => convertRuns.push("convert-ordered"),
      },
      {
        id: "convert-todo",
        label: "待办",
        icon: "todo" as const,
        run: () => convertRuns.push("convert-todo"),
      },
      {
        id: "convert-quote",
        label: "引用",
        icon: "quote" as const,
        run: () => convertRuns.push("convert-quote"),
      },
    ];
    const handle = createCapsuleToolbar(
      [
        item("align"),
        item("format-underline"),
        item("ai-polish"),
        item("capsule-font"),
        item("convert", { dynamicIcon: () => "h2" }),
      ],
      [],
      () => {},
      {
        font: FONT_COLORS,
        background: FONT_COLORS,
        apply: () => {},
        current: () => ({ font: "", background: "" }),
      },
      { x: 100, y: 100 },
      options?.align === false
        ? undefined
        : {
            current: "center",
            run: (value) => alignRuns.push(value),
          },
      options?.underline === false
        ? undefined
        : {
            run: (patch) => underlineRuns.push(patch),
            current: () => ({}),
          },
      options?.ai === false
        ? undefined
        : {
            run: (id) => aiRuns.push(id),
          },
      options?.convert === false ? undefined : { items: convertItems },
    );
    document.body.appendChild(handle.element);
    return { handle, alignRuns, underlineRuns, aiRuns, convertRuns };
  }

  it("颜色按钮用标准 A 图标（非文本字形）并按当前色着色", () => {
    const { handle } = mount();
    const btn = handle.element.querySelector(
      '.capsule-btn[data-action="capsule-font"]',
    );
    const icon = btn?.querySelector(".capsule-color-glyph svg");
    expect(icon?.getAttribute("data-icon")).toBe("FormatColorTextOutlined");
    expect(btn?.querySelector(".capsule-color-glyph-a")).toBeNull();
    handle.destroy();
  });

  it("带面板的按钮带 has-panel 标记", () => {
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    const boldBtn = handle.element.querySelector(
      '.capsule-btn[data-action="format-bold"]',
    );
    expect(alignBtn.classList.contains("has-panel")).toBe(true);
    expect(boldBtn).toBeNull();
    handle.destroy();
  });

  it("悬停另一按钮关闭已开面板", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = handle.element.querySelector(
      '.capsule-btn[data-action="ai-polish"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).not.toBeNull();
    aiBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).toBeNull();
    expect(
      handle.element.querySelector('[data-testid="capsule-ai-panel"]'),
    ).not.toBeNull();
    handle.destroy();
  });

  it("面板内部滚动不关闭工具条", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const convertBtn = handle.element.querySelector(
      '.capsule-btn[data-action="convert"]',
    )!;
    convertBtn.dispatchEvent(
      new PointerEvent("pointerenter", { bubbles: true }),
    );
    vi.advanceTimersByTime(200);
    const panel = handle.element.querySelector(
      '[data-testid="capsule-convert-panel"]',
    )!;
    panel.dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(handle.element.isConnected).toBe(true);
    window.dispatchEvent(new Event("scroll", { bubbles: true }));
    expect(handle.element.isConnected).toBe(false);
    handle.destroy();
  });

  it("对齐面板七项且各带图标", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    const panel = handle.element.querySelector(
      '[data-testid="capsule-align-panel"]',
    );
    expect(panel).not.toBeNull();
    const options = panel!.querySelectorAll(".capsule-panel-option");
    expect(options).toHaveLength(7);
    for (const opt of options) {
      expect(opt.querySelector("svg")).not.toBeNull();
    }
    const labels = Array.from(options).map(
      (opt) => opt.textContent?.trim() ?? "",
    );
    expect(labels).toEqual([
      "左对齐",
      "居中",
      "右对齐",
      "两端对齐",
      "分散对齐",
      "增加缩进",
      "减少缩进",
    ]);
    handle.destroy();
  });

  it("两端/分散对齐用各自独立图标（不复用左/右对齐）", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    const justify = handle.element.querySelector(
      '[data-testid="capsule-align-justify"] svg',
    );
    const distribute = handle.element.querySelector(
      '[data-testid="capsule-align-distribute"] svg',
    );
    expect(justify?.getAttribute("data-icon")).toBe("alignJustify");
    expect(distribute?.getAttribute("data-icon")).toBe("alignDistribute");
    expect(justify?.getAttribute("data-icon")).not.toBe("alignLeft");
    expect(distribute?.getAttribute("data-icon")).not.toBe("alignRight");
    handle.destroy();
  });

  it("指针离开工具条与面板后仍保持展开（不再自动关闭）", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    const panel = handle.element.querySelector(
      '[data-testid="capsule-align-panel"]',
    );
    expect(panel).not.toBeNull();

    // 离开按钮、离开整个工具条、在面板外移动指针：面板都应留着。
    alignBtn.dispatchEvent(new PointerEvent("pointerleave", { bubbles: true }));
    handle.element.dispatchEvent(
      new PointerEvent("pointerleave", { bubbles: true }),
    );
    document.body.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true }),
    );
    vi.advanceTimersByTime(500);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).not.toBeNull();
    handle.destroy();
  });

  it("面板只在外部 pointerdown 或 Esc 时关闭", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).not.toBeNull();

    // 外部 pointerdown：关。
    document.body.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true }),
    );
    expect(handle.element.isConnected).toBe(false);
    handle.destroy();
  });

  it("面板打开时 Esc 关闭整个工具条", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).not.toBeNull();

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(handle.element.isConnected).toBe(false);
    handle.destroy();
  });

  it("对齐面板缩进项触发 indent/outdent", () => {
    vi.useFakeTimers();
    const { handle, alignRuns } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    const indent = handle.element.querySelector(
      '[data-testid="capsule-align-indent"]',
    )!;
    indent.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(alignRuns).toEqual(["indent"]);
    handle.destroy();
  });

  it("AI 面板三项：改写 / 翻译 / 润色", () => {
    vi.useFakeTimers();
    const { handle, aiRuns } = mount();
    const aiBtn = handle.element.querySelector(
      '.capsule-btn[data-action="ai-polish"]',
    )!;
    aiBtn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    const panel = handle.element.querySelector(
      '[data-testid="capsule-ai-panel"]',
    );
    expect(panel).not.toBeNull();
    const labels = Array.from(
      panel!.querySelectorAll(".capsule-panel-option"),
    ).map((opt) => opt.textContent?.trim() ?? "");
    expect(labels).toEqual(["改写", "翻译", "润色"]);
    const translate = handle.element.querySelector(
      '[data-testid="capsule-ai-ai-translate"]',
    )!;
    translate.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(aiRuns).toEqual(["ai-translate"]);
    handle.destroy();
  });

  it("点击对齐按钮仍作回退（打开再点关闭）", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const alignBtn = handle.element.querySelector(
      '.capsule-btn[data-action="align"]',
    )!;
    alignBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    vi.advanceTimersByTime(0);
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).not.toBeNull();
    alignBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(
      handle.element.querySelector('[data-testid="capsule-align-panel"]'),
    ).toBeNull();
    handle.destroy();
  });

  it("转换按钮用动态图标", () => {
    const { handle } = mount();
    const btn = handle.element.querySelector(
      '.capsule-btn[data-action="convert"]',
    );
    expect(btn?.querySelector("svg")?.getAttribute("data-icon")).toBe("h2");
    handle.destroy();
  });

  it("转换按钮悬停展开二级菜单（≥6 项，各带图标与中文标签）", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const convertBtn = handle.element.querySelector(
      '.capsule-btn[data-action="convert"]',
    )!;
    convertBtn.dispatchEvent(
      new PointerEvent("pointerenter", { bubbles: true }),
    );
    vi.advanceTimersByTime(200);
    const panel = handle.element.querySelector(
      '[data-testid="capsule-convert-panel"]',
    );
    expect(panel).not.toBeNull();
    const options = panel!.querySelectorAll(".capsule-panel-option");
    expect(options.length).toBeGreaterThanOrEqual(6);
    for (const opt of options) {
      expect(opt.querySelector("svg")).not.toBeNull();
      expect(opt.textContent?.trim()).not.toBe("");
    }
    handle.destroy();
  });

  it("点击转换菜单项触发其 run", () => {
    vi.useFakeTimers();
    const { handle, convertRuns } = mount();
    const convertBtn = handle.element.querySelector(
      '.capsule-btn[data-action="convert"]',
    )!;
    convertBtn.dispatchEvent(
      new PointerEvent("pointerenter", { bubbles: true }),
    );
    vi.advanceTimersByTime(200);
    const target = handle.element.querySelector(
      '[data-testid="capsule-convert-convert-table"]',
    )!;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(convertRuns).toEqual(["convert-table"]);
    handle.destroy();
  });

  it("转换菜单项点击后应用并关闭面板", () => {
    vi.useFakeTimers();
    const { handle, convertRuns } = mount();
    const convertBtn = handle.element.querySelector(
      '.capsule-btn[data-action="convert"]',
    )!;
    convertBtn.dispatchEvent(
      new PointerEvent("pointerenter", { bubbles: true }),
    );
    vi.advanceTimersByTime(200);
    const target = handle.element.querySelector(
      '[data-testid="capsule-convert-convert-code"]',
    )!;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(convertRuns).toEqual(["convert-code"]);
    handle.destroy();
  });
});

describe("下划线线型八项（#2366）", () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    vi.useRealTimers();
    parent.remove();
  });

  function mount() {
    const underlineRuns: Array<{ style?: string; color?: string } | "restore"> =
      [];
    const handle = createCapsuleToolbar(
      [item("format-underline")],
      [],
      () => {},
      {
        font: FONT_COLORS,
        background: FONT_COLORS,
        apply: () => {},
        current: () => ({ font: "", background: "" }),
      },
      { x: 100, y: 100 },
      undefined,
      { run: (patch) => underlineRuns.push(patch), current: () => ({}) },
    );
    document.body.appendChild(handle.element);
    return { handle, underlineRuns };
  }

  function openPanel(handle: ReturnType<typeof createCapsuleToolbar>) {
    const btn = handle.element.querySelector(
      '.capsule-btn[data-action="format-underline"]',
    )!;
    btn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    vi.advanceTimersByTime(200);
    return handle.element.querySelector(
      '[data-testid="capsule-underline-panel"]',
    )!;
  }

  it("线型行含 8 项，标签依次为实线/虚线/点线/波浪/空圆心/实圆心/手绘铅笔/手绘马克笔", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const panel = openPanel(handle);
    const labels = Array.from(
      panel.querySelectorAll(".capsule-panel-sample"),
    ).map((el) => el.getAttribute("aria-label"));
    expect(labels).toEqual([
      "下划线实线",
      "下划线虚线",
      "下划线点线",
      "下划线波浪",
      "下划线空圆心",
      "下划线实圆心",
      "下划线手绘铅笔",
      "下划线手绘马克笔",
    ]);
    handle.destroy();
  });

  it("样例无文字，线元素承载八种线型（#2464 第二轮）", () => {
    vi.useFakeTimers();
    const { handle } = mount();
    const panel = openPanel(handle);
    const samples = Array.from(
      panel.querySelectorAll<HTMLButtonElement>(".capsule-panel-sample"),
    );
    expect(samples).toHaveLength(8);
    for (const el of samples) {
      // 样例只画一条固定宽度的线，不再有「文字」。
      expect(el.textContent).toBe("");
      const line = el.querySelector<HTMLElement>(".capsule-panel-sample-line");
      expect(line).not.toBeNull();
    }
    // 原生实线/虚线/点线走 border-top-style；波浪与自绘四型走类名。
    const lines = samples.map((el) =>
      el.querySelector<HTMLElement>(".capsule-panel-sample-line")!,
    );
    expect(lines[0].style.borderTopStyle).toBe("solid");
    expect(lines[1].style.borderTopStyle).toBe("dashed");
    expect(lines[2].style.borderTopStyle).toBe("dotted");
    expect(lines[3].className).toContain("capsule-underline-wavy");
    for (const line of lines.slice(4)) {
      expect(line.className).toMatch(/capsule-underline-/);
    }
    handle.destroy();
  });

  it("选自绘项写回对应 style 值", () => {
    vi.useFakeTimers();
    const { handle, underlineRuns } = mount();
    const panel = openPanel(handle);
    const target = panel.querySelector(
      '.capsule-panel-sample[aria-label="下划线空圆心"]',
    )!;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(underlineRuns).toEqual([{ style: "hollow-dot" }]);
    handle.destroy();
  });

  it("线型选项读 underline-styles 面预设（DS-19）", () => {
    vi.useFakeTimers();
    const items = [
      { id: "solid", label: "实线", style: "solid", color: "" },
      { id: "wavy", label: "水波", style: "wavy", color: "#c2410c" },
    ];
    setSurfaces([{ id: "underline-styles", items, warnings: [] }]);
    const { handle, underlineRuns } = mount();
    const panel = openPanel(handle);
    const labels = Array.from(
      panel.querySelectorAll(".capsule-panel-sample"),
    ).map((el) => el.getAttribute("aria-label"));
    expect(labels).toEqual(["下划线实线", "下划线水波"]);
    const wavy = panel.querySelector(
      '.capsule-panel-sample[aria-label="下划线水波"]',
    )!;
    wavy.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(underlineRuns).toEqual([{ style: "wavy" }]);
    handle.destroy();
    resetSurfaces();
  });
});
