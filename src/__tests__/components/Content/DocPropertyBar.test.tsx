import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";

const editorRefs = vi.hoisted(() => ({
  activeView: null as null | {
    dispatch: (spec: {
      changes: { from: number; to: number; insert: string };
    }) => void;
    focus: () => void;
  },
}));

vi.mock("../../../editors/editorRef", () => ({
  getActiveEditorView: () => editorRefs.activeView,
  getPanelEditorView: () => editorRefs.activeView,
}));

import DocPropertyBar from "../../../components/Content/DocPropertyBar";
import {
  aDropIndicator,
  chipDragTarget,
  collectFieldOptions,
  type ChipBox,
  type DropRowBox,
} from "../../../components/Content/docPropertyBarGeometry";
import { useDocPropertyPanelStore } from "../../../stores/docPropertyPanel";
import { useEditorStore } from "../../../stores/editorStore";
import { useStore } from "../../../stores/index";
import {
  readDocFieldTypes,
  writeDocFieldTypes,
} from "../../../lib/docFieldTypes";
import { tagColor } from "../../../lib/frontmatter";

const DOC = `---
title: 属性面板
created: 2026-11-14
updated: 2026-11-15T10:30:00
note: 备注
---

# 正文
`;

function resetPanel(): void {
  useDocPropertyPanelStore.setState({
    variant: "B",
    docs: {},
  });
}

/** 日期时间面板已 portal 到 document.body（#1652），按 testid 全局定位。 */
function dtPanel(): HTMLElement {
  return document.querySelector<HTMLElement>(
    '[data-testid="dpb-datetime-panel"]',
  )!;
}

describe("DocPropertyBar 托管日期键只读（P-6）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
  });

  it("B 态：created / updated 不作为字段行，只读展示在 footer 右侧", () => {
    useDocPropertyPanelStore.getState().setVariant("B");
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);

    for (const key of ["created", "updated"]) {
      expect(
        container.querySelector(`[data-testid="dpb-row"][data-key="${key}"]`),
      ).toBeNull();
    }
    const foot = container.querySelector(".dpb-b-foot")!;
    const dates = foot.querySelector('[data-testid="dpb-managed-dates"]');
    expect(dates).not.toBeNull();
    expect(foot.querySelector(".dpb-lock")).toBeNull();
    expect(dates!.textContent).toContain("2026-11-14");
    expect(dates!.textContent).toContain("2026-11-15");
    expect(foot.querySelector('[data-testid="dpb-input"]')).toBeNull();
  });

  it("#2404：托管日期值斜体 + 下角标 C/M，不含「创建 / 修改」汉字", () => {
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);
    const dates = container.querySelector('[data-testid="dpb-managed-dates"]')!;
    expect(dates.textContent).not.toContain("创建");
    expect(dates.textContent).not.toContain("修改");

    const created = dates.querySelector(
      '[data-testid="dpb-managed-date"][data-key="created"]',
    )!;
    const updated = dates.querySelector(
      '[data-testid="dpb-managed-date"][data-key="updated"]',
    )!;
    expect(created.querySelector(".dpb-date-value")!.textContent).toBe(
      "2026-11-14",
    );
    expect(created.querySelector(".dpb-date-sub")!.textContent).toBe("C");
    expect(updated.querySelector(".dpb-date-value")!.textContent).toBe(
      "2026-11-15",
    );
    expect(updated.querySelector(".dpb-date-sub")!.textContent).toBe("M");
    // 下角标必须是 sub 元素（语义 + 默认下角标定位）
    expect(created.querySelector("sub.dpb-date-sub")).not.toBeNull();
    expect(updated.querySelector("sub.dpb-date-sub")).not.toBeNull();
  });

  it("#2721：footer 修改日期（M）在前、创建日期（C）在后", () => {
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);
    const dates = container.querySelectorAll(
      '[data-testid="dpb-managed-date"]',
    );
    expect(dates).toHaveLength(2);
    expect(dates[0].getAttribute("data-key")).toBe("updated");
    expect(dates[1].getAttribute("data-key")).toBe("created");
    expect(dates[0].querySelector(".dpb-date-sub")!.textContent).toBe("M");
    expect(dates[1].querySelector(".dpb-date-sub")!.textContent).toBe("C");
  });

  it("#2291：挂载即收敛 B（A 分支不可达），托管日期仍在 footer 只读展示", () => {
    useDocPropertyPanelStore.setState({ variant: "A", narrow: false });
    const { container } = render(
      <DocPropertyBar content={DOC} mode="preview" />,
    );
    // 挂载效应 setNarrow 把生效形态收敛到 B，A 渲染分支在 UI 上不可达。
    expect(useDocPropertyPanelStore.getState().variant).toBe("B");
    expect(container.querySelector('[data-testid="dpb-a"]')).toBeNull();
    expect(container.querySelector('[data-testid="dpb-b"]')).not.toBeNull();

    for (const key of ["created", "updated"]) {
      expect(
        container.querySelector(`[data-testid="dpb-row"][data-key="${key}"]`),
      ).toBeNull();
    }
    const foot = container.querySelector(".dpb-b-foot")!;
    const dates = foot.querySelector('[data-testid="dpb-managed-dates"]')!;
    expect(dates.textContent).toContain("2026-11-14");
    expect(dates.textContent).not.toContain("创建");
    expect(foot.querySelector('[data-testid="dpb-count"]')).toBeNull();
    expect(foot.querySelector('[data-testid="dpb-input"]')).toBeNull();
    expect(foot.querySelector(".dpb-lock")).toBeNull();
  });

  it("#2291/#2448：标题栏无 L/T 形态切换按钮，头部仅「更多」（添加字段入口已移入菜单）", () => {
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);
    expect(
      container.querySelector('[data-testid="dpb-variant-toggle"]'),
    ).toBeNull();
    const order = Array.from(
      container.querySelectorAll('[data-testid="dpb-tools"] button'),
    ).map((el) => el.getAttribute("data-testid"));
    expect(order).toEqual(["dpb-more"]);
    expect(container.querySelector('[data-testid="dpb-add-field"]')).toBeNull();
    // #2406：全选入口移入「更多」菜单，头区不再平铺。
    expect(
      container.querySelector('[data-testid="dpb-select-all"]'),
    ).toBeNull();
  });

  it("托管日期：编辑态无文本输入，双击不出现日期面板", () => {
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);
    const dates = container.querySelector('[data-testid="dpb-managed-dates"]')!;
    expect(dates.querySelectorAll("input")).toHaveLength(0);
    const created = dates.querySelector(
      '[data-testid="dpb-managed-date"][data-key="created"]',
    )!;

    fireEvent.pointerDown(created, { clientX: 10, clientY: 10 });
    fireEvent.doubleClick(created);
    fireEvent.pointerDown(created, { clientX: 10, clientY: 10 });

    expect(
      container.querySelector('[data-testid="dpb-datetime-editor"]'),
    ).toBeNull();
    expect(dates.textContent).toContain("2026-11-14");
    expect(dates.textContent).not.toContain("创建");
  });

  it("B 编辑态：自由键仍可编辑、类型菜单可弹出（守卫不误伤）", () => {
    useDocPropertyPanelStore.getState().setVariant("B");
    const { container } = render(<DocPropertyBar content={DOC} mode="edit" />);

    const row = container.querySelector('[data-key="note"]');
    expect(row).not.toBeNull();
    fireEvent.click(row!.querySelector('[data-testid="dpb-value"]')!);
    expect(row!.querySelector('[data-testid="dpb-input"]')).not.toBeNull();

    fireEvent.click(row!.querySelector('[data-testid="dpb-type"]')!);
    expect(
      document.querySelector('[data-testid="dpb-type-menu"]'),
    ).not.toBeNull();
  });
});

const BOOL_DOC = `---
title: 布尔属性
flag: true
---

# 正文
`;

describe("DocPropertyBar 布尔值图形与提示分离（#1021）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
  });

  it("预览态：值内仅状态图形，状态文案在 title", () => {
    const { container } = render(
      <DocPropertyBar content={BOOL_DOC} mode="preview" />,
    );
    const value = container.querySelector('[data-key="flag"] .dpb-bool');
    expect(value?.textContent).toBe("◉");
    expect(value?.getAttribute("title")).toBe("已开启");
  });
});

const PERSIST_DOC = "/Users/test/persist-doc.md";

describe("模板字段类型跨会话保持（#1034）", () => {
  beforeEach(() => {
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({
      propTemplates: [
        {
          name: "通用",
          fields: [
            { key: "category", type: "date", value: "2026-11-17" },
            { key: "author", type: "text", value: "" },
            { key: "status", type: "number", value: "7" },
          ],
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({
      propTemplates: undefined,
      propAliasMap: undefined,
    });
  });

  it("套用后重挂载仍按模板类型渲染（持久化往返）", () => {
    const doc = `---\ntitle: 持久化\nnote: 备注\n---\n\n# 正文\n`;
    let content = doc;
    const dispatchRef: {
      current: { changes: { from: number; to: number; insert: string } } | null;
    } = { current: null };
    editorRefs.activeView = {
      dispatch: (spec) => {
        dispatchRef.current = spec;
      },
      focus: () => {},
    };

    const first = render(
      <DocPropertyBar
        content={content}
        mode="edit"
        docKey="tab-1"
        docId={PERSIST_DOC}
      />,
    );
    fireEvent.click(first.container.querySelector('[data-testid="dpb-more"]')!);
    fireEvent.click(
      document.querySelector('[data-testid="dpb-menu-from-template"]')!,
    );
    fireEvent.click(document.querySelector('[data-name="通用"]')!);

    const spec = dispatchRef.current!;
    content =
      content.slice(0, spec.changes.from) +
      spec.changes.insert +
      content.slice(spec.changes.to);
    first.rerender(
      <DocPropertyBar
        content={content}
        mode="edit"
        docKey="tab-1"
        docId={PERSIST_DOC}
      />,
    );

    const catRow = first.container.querySelector('[data-key="category"]');
    expect(catRow).not.toBeNull();
    expect(
      catRow!.querySelector('[data-testid="dpb-type"] .dpb-ico-svg'),
    ).not.toBeNull();
    first.unmount();

    const second = render(
      <DocPropertyBar
        content={content}
        mode="edit"
        docKey="tab-2"
        docId={PERSIST_DOC}
      />,
    );
    const catRow2 = second.container.querySelector('[data-key="category"]');
    expect(catRow2).not.toBeNull();
    expect(
      catRow2!.querySelector('[data-testid="dpb-type"] .dpb-ico-svg'),
    ).not.toBeNull();
    expect(
      catRow2!.querySelector('[data-testid="dpb-type"]')!.getAttribute("title"),
    ).toContain("日期");
  });
});

const DT_DOC = `---
title: 时间字段
评审时间: 2026-11-15 14:30
---

# 正文
`;

function mountDatetime() {
  const dispatchRef: {
    current: Array<{
      changes: { from: number; to: number; insert: string };
    }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => {
      dispatchRef.current.push(spec);
    },
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={DT_DOC} mode="edit" docKey="tab-dt" />,
  );
  return { ...view, dispatchRef };
}

const DATE_ONLY_DOC = `---
title: 日期字段
createdate: 2026-11-14
---

# 正文
`;

function mountDateOnly() {
  const dispatchRef: {
    current: Array<{
      changes: { from: number; to: number; insert: string };
    }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={DATE_ONLY_DOC} mode="edit" docKey="tab-date" />,
  );
  return { ...view, dispatchRef };
}

describe("DocPropertyBar 标题扩展名（#1263）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
  });

  it("标题字段显示不含文档扩展名", () => {
    const doc = `---\ntitle: 笔记.md\n---\n\n正文\n`;
    const { container } = render(<DocPropertyBar content={doc} mode="edit" />);
    expect(container.querySelector(".dpb-b-title")!.textContent).toBe(
      "文档属性",
    );
    expect(
      container.querySelector('[data-key="title"] [data-testid="dpb-value"]')!
        .textContent,
    ).toBe("笔记");
  });
});

describe("DocPropertyBar 列表值容错（#1256）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
  });

  it("tags 为字符串时按单元素标签渲染且不抛错", () => {
    const doc = `---\ntitle: 容错\ntags: "#"\n---\n\n正文\n`;
    const { container } = render(<DocPropertyBar content={doc} mode="edit" />);
    const row = container.querySelector('[data-key="tags"]');
    expect(row).not.toBeNull();
    expect(row!.querySelectorAll(".dpb-tag")).toHaveLength(1);
    expect(row!.querySelector(".dpb-tag")!.textContent).toContain("#");
  });
});

describe("DocPropertyBar 日期时间单面板（#1044）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("点击值打开单一面板：无分离 date/time 输入，含月历与时分控件", () => {
    const { container } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);

    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    expect(editor).not.toBeNull();
    expect(dtPanel()).not.toBeNull();
    expect(
      editor.querySelectorAll('input[type="date"], input[type="time"]'),
    ).toHaveLength(0);
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    );
    expect(text).not.toBeNull();
    expect(text!.type).toBe("text");
    expect(text!.value).toBe("2026-11-15T14:30");
    expect(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-day"]').length,
    ).toBeGreaterThan(0);
    expect(
      dtPanel().querySelector('[data-testid="dpb-time-hour"]'),
    ).not.toBeNull();
    expect(
      dtPanel().querySelector('[data-testid="dpb-time-minute"]'),
    ).not.toBeNull();
  });

  it("双击日期时间值区：打开面板并聚焦小时输入，不写回", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    const value = row.querySelector('[data-testid="dpb-value"]')!;
    // 双击判定用真实时钟（Date.now 差 <= DBLCLICK_MS=300）：全量并行满载时
    // 两次 fireEvent 的真实间隔可能超窗，导致面板不打开（waitFor 也等不到
    // 永不执行的聚焦移交）——用受控时钟把两次事件钉在同一判定窗内，
    // 断言本身不变，只消除对墙钟间隔的依赖。
    const t0 = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(t0);
    fireEvent.pointerDown(value, { clientX: 100, clientY: 50 });
    fireEvent.click(value);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector('[data-testid="dpb-datetime-input"]')!;

    nowSpy.mockReturnValue(t0 + 120);
    fireEvent.pointerDown(text, { clientX: 100, clientY: 50 });
    nowSpy.mockRestore();

    expect(document.activeElement).toBe(
      dtPanel().querySelector('[data-testid="dpb-time-hour"]'),
    );
    expect(dispatchRef.current).toHaveLength(0);
    expect(
      row.querySelector('[data-testid="dpb-datetime-editor"]'),
    ).not.toBeNull();
  });

  it("值区输入框按 Tab 进入面板，不写回正文", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const panel = dtPanel()!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;
    text.focus();

    const ev = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    text.dispatchEvent(ev);

    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(text);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("值区直接键入并 Enter：按归一化结果写回一次", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.change(text, { target: { value: "2026/11/18 09:05" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain(
      "评审时间: 2026-11-18T09:05",
    );
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
  });

  it("清空值区提交为空字符串，不补今天", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.change(text, { target: { value: "" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain('评审时间: ""');
  });

  it("非法输入：不写回、还原原值并提示", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.change(text, { target: { value: "abc" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(0);
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
    expect(row.querySelector('[data-testid="dpb-error"]')!.textContent).toBe(
      "日期时间格式不正确",
    );
    expect(row.querySelector('[data-testid="dpb-value"]')!.textContent).toBe(
      "2026-11-15 14:30",
    );
  });

  it("面板内操作不提交；Enter 提交组合值且仅一次写回", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;

    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-cal-day"][data-date="2026-11-18"]',
      )!,
    );
    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-time-hour-item"][data-value="14"]',
      )!,
    );
    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-time-minute-item"][data-value="30"]',
      )!,
    );
    expect(dispatchRef.current).toHaveLength(0);

    fireEvent.keyDown(editor, { key: "Enter" });
    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain("2026-11-18T14:30");
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
  });

  it("日期时间字段点日格只改草稿，面板保持打开", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;

    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-cal-day"][data-date="2026-11-18"]',
      )!,
    );

    expect(dispatchRef.current).toHaveLength(0);
    expect(
      row.querySelector('[data-testid="dpb-datetime-editor"]'),
    ).not.toBeNull();
    expect(
      row.querySelector<HTMLInputElement>('[data-testid="dpb-datetime-input"]')!
        .value,
    ).toBe("2026-11-18T14:30");
  });

  it("Esc 取消：不写回，回到原值", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;

    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-cal-day"][data-date="2026-11-18"]',
      )!,
    );
    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-time-hour-item"][data-value="18"]',
      )!,
    );
    fireEvent.keyDown(editor, { key: "Escape" });

    expect(dispatchRef.current).toHaveLength(0);
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
    expect(row.querySelector('[data-testid="dpb-value"]')?.textContent).toBe(
      "2026-11-15 14:30",
    );
  });

  it("失焦且未改动则取消，不写回", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;

    fireEvent.blur(editor);

    expect(dispatchRef.current).toHaveLength(0);
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
  });

  it("时/分输入框内 Tab 被面板拦截：焦点留在面板内且不写回", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const panel = dtPanel()!;
    const minute = dtPanel().querySelector<HTMLElement>(
      '[data-testid="dpb-time-minute"]',
    )!;

    minute.focus();
    expect(document.activeElement).toBe(minute);

    const tabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    minute.dispatchEvent(tabEvent);

    expect(tabEvent.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(minute);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("时/分输入框内 Shift+Tab 向面板内上一个停靠点移动", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const panel = dtPanel()!;
    const minute = dtPanel().querySelector<HTMLElement>(
      '[data-testid="dpb-time-minute"]',
    )!;

    minute.focus();
    const ev = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    minute.dispatchEvent(ev);

    expect(ev.defaultPrevented).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(minute);
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("从 tabindex=-1 的日历格起跳时 Tab 方向正确", () => {
    const { container } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const panel = dtPanel()!;
    const cells = Array.from(
      panel.querySelectorAll<HTMLElement>("[data-date]"),
    );
    const cell = cells.find((c) => c.getAttribute("aria-pressed") !== "true")!;
    expect(cell).toBeTruthy();

    cell.focus();
    const back = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    cell.dispatchEvent(back);
    const prev = document.activeElement as HTMLElement;
    expect(back.defaultPrevented).toBe(true);
    expect(panel.contains(prev)).toBe(true);
    expect(prev).not.toBe(cell);
    expect(
      prev.compareDocumentPosition(cell) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    cell.focus();
    const fwd = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    cell.dispatchEvent(fwd);
    const next = document.activeElement as HTMLElement;
    expect(fwd.defaultPrevented).toBe(true);
    expect(panel.contains(next)).toBe(true);
    expect(next).not.toBe(cell);
    expect(
      cell.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("日期字段用同一自绘面板（仅日期），可切月/年视图", () => {
    const DATE_ONLY_DOC = `---
title: 日期字段
createdate: 2026-11-14
---

# 正文
`;
    editorRefs.activeView = { dispatch: () => {}, focus: () => {} };
    const { container } = render(
      <DocPropertyBar content={DATE_ONLY_DOC} mode="edit" docKey="tab-date" />,
    );
    const row = container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);

    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    expect(editor).not.toBeNull();
    expect(
      row.querySelectorAll('input[type="date"],input[type="time"]'),
    ).toHaveLength(0);
    expect(dtPanel().querySelector('[data-testid="dpb-time-hour"]')).toBeNull();
    expect(
      dtPanel().querySelector('[data-testid="dpb-cal-month"]'),
    ).not.toBeNull();

    fireEvent.click(dtPanel().querySelector('[data-testid="dpb-cal-month"]')!);
    expect(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-month-cell"]'),
    ).toHaveLength(12);

    fireEvent.click(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-month-cell"]')[0]!,
    );
    expect(
      dtPanel().querySelector('[data-testid="dpb-cal-grid"]'),
    ).not.toBeNull();

    fireEvent.click(dtPanel().querySelector('[data-testid="dpb-cal-year"]')!);
    expect(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-year-cell"]'),
    ).toHaveLength(12);
    fireEvent.click(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-year-cell"]')[5]!,
    );
    expect(
      dtPanel().querySelectorAll('[data-testid="dpb-cal-month-cell"]'),
    ).toHaveLength(12);
  });

  it("日期字段单击日格立即提交并关闭，仅一次写回", () => {
    const { container, dispatchRef } = mountDateOnly();
    const row = container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const day = dtPanel().querySelector<HTMLElement>(
      '[data-testid="dpb-cal-day"][data-date="2026-11-15"]',
    )!;
    fireEvent.click(day);

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain(
      "createdate: 2026-11-15",
    );
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();

    fireEvent.blur(row);
    fireEvent.mouseDown(document.body);
    expect(dispatchRef.current).toHaveLength(1);
  });

  it("日期字段点「今天」立即提交并关闭", () => {
    const { container, dispatchRef } = mountDateOnly();
    const row = container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    fireEvent.click(dtPanel().querySelector('[data-testid="dpb-cal-today"]')!);

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toMatch(
      /createdate: \d{4}-\d{2}-\d{2}/,
    );
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
  });

  it("双击日期值区：面板打开并聚焦选中日格，不写回", () => {
    const { container, dispatchRef } = mountDateOnly();
    const row = container.querySelector('[data-key="createdate"]')!;
    const value = row.querySelector('[data-testid="dpb-value"]')!;
    fireEvent.pointerDown(value, { clientX: 120, clientY: 40 });
    fireEvent.click(value);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.pointerDown(text, { clientX: 120, clientY: 40 });

    expect(document.activeElement).toBe(
      dtPanel().querySelector(
        '[data-testid="dpb-cal-day"][data-date="2026-11-14"]',
      ),
    );
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("日期字段值区可直接键入并归一化 / 至 -", () => {
    const { container, dispatchRef } = mountDateOnly();
    const row = container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.change(text, { target: { value: "2026/11/18" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain(
      "createdate: 2026-11-18",
    );
  });

  it("日期字段清空提交为空字符串", () => {
    const { container, dispatchRef } = mountDateOnly();
    const row = container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const editor = row.querySelector('[data-testid="dpb-datetime-editor"]')!;
    const text = editor.querySelector<HTMLInputElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;

    fireEvent.change(text, { target: { value: "" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain('createdate: ""');
  });

  it("#2189 点面板控件后按 Esc 仍取消关闭（document 捕获兜底）", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const day = dtPanel().querySelector(
      '[data-testid="dpb-cal-day"][data-date="2026-11-18"]',
    )!;
    fireEvent.click(day);
    // 真实浏览器里 Esc 的 target 是面板控件；jsdom 合成事件 target 为 document，
    // 故从控件派发冒泡事件，走 document 捕获分支。
    fireEvent.keyDown(day, { key: "Escape", bubbles: true });

    expect(dispatchRef.current).toHaveLength(0);
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
    expect(row.querySelector('[data-testid="dpb-value"]')?.textContent).toBe(
      "2026-11-15 14:30",
    );
  });

  it("#2189 点面板「今天」后按 Esc 仍取消关闭", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const today = dtPanel().querySelector('[data-testid="dpb-cal-today"]')!;
    fireEvent.click(today);
    fireEvent.keyDown(today, { key: "Escape", bubbles: true });

    expect(dispatchRef.current).toHaveLength(0);
    expect(row.querySelector('[data-testid="dpb-datetime-editor"]')).toBeNull();
  });

  it("#2189 滚轮方向键循环：23→00、00→23；59→00、00→59", () => {
    const { container, dispatchRef } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const hour = dtPanel().querySelector<HTMLElement>(
      '[data-testid="dpb-time-hour"]',
    )!;
    const minute = dtPanel().querySelector<HTMLElement>(
      '[data-testid="dpb-time-minute"]',
    )!;
    const read = () =>
      (
        row.querySelector<HTMLInputElement>(
          '[data-testid="dpb-datetime-input"]',
        )!.value as string
      ).slice(11);

    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-time-hour-item"][data-value="23"]',
      )!,
    );
    expect(read()).toBe("23:30");
    fireEvent.keyDown(hour, { key: "ArrowDown" });
    expect(read()).toBe("00:30");
    fireEvent.keyDown(hour, { key: "ArrowUp" });
    expect(read()).toBe("23:30");

    fireEvent.click(
      dtPanel().querySelector(
        '[data-testid="dpb-time-minute-item"][data-value="59"]',
      )!,
    );
    expect(read()).toBe("23:59");
    fireEvent.keyDown(minute, { key: "ArrowDown" });
    expect(read()).toBe("23:00");
    fireEvent.keyDown(minute, { key: "ArrowUp" });
    expect(read()).toBe("23:59");
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("#2189 输入框宽度：日期 ≥12ch、日期时间 ≥18ch", () => {
    const { container } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    const dtInput = row.querySelector<HTMLElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;
    expect(dtInput.style.width).toBe("18ch");
    cleanup();

    const date = mountDateOnly();
    const dateRow = date.container.querySelector('[data-key="createdate"]')!;
    fireEvent.click(dateRow.querySelector('[data-testid="dpb-value"]')!);
    const dateInput = dateRow.querySelector<HTMLElement>(
      '[data-testid="dpb-datetime-input"]',
    )!;
    expect(dateInput.style.width).toBe("12ch");
  });

  it("#2293 日期面板不渲染底部提示", () => {
    const { container } = mountDatetime();
    const row = container.querySelector('[data-key="评审时间"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);
    expect(dtPanel().querySelector(".dpb-dt-hint")).toBeNull();
    expect(dtPanel().textContent).not.toContain("点击外部保存");
  });
});

describe("aDropIndicator（A 态竖向落点条几何）", () => {
  const rows: DropRowBox[] = [
    { id: 0, left: 14, top: 10, width: 100, height: 26 },
    { id: 1, left: 14, top: 50, width: 120, height: 26 },
    { id: 2, left: 150, top: 50, width: 120, height: 26 },
    { id: 3, left: 286, top: 50, width: 120, height: 26 },
    { id: 4, left: 14, top: 82, width: 120, height: 26 },
    { id: 5, left: 150, top: 82, width: 120, height: 26 },
  ];

  it("行内 gap：x 落在相邻两胶囊之间，覆盖整行高", () => {
    expect(aDropIndicator(2, rows, 6)).toEqual({
      left: (134 + 150) / 2,
      top: 50,
      height: 26,
    });
  });

  it("行首 gap：竖条贴该行左缘胶囊", () => {
    expect(aDropIndicator(1, rows, 6)).toEqual({
      left: 14,
      top: 50,
      height: 26,
    });
  });

  it("换行行首：取目标视觉行的左缘与行高", () => {
    expect(aDropIndicator(4, rows, 6)).toEqual({
      left: 14,
      top: 82,
      height: 26,
    });
  });

  it("追加到末尾：竖条贴末行末胶囊右缘", () => {
    expect(aDropIndicator(6, rows, 6)).toEqual({
      left: 270,
      top: 82,
      height: 26,
    });
  });

  it("标题位单独成行：竖条贴标题左缘", () => {
    expect(aDropIndicator(0, rows, 6)).toEqual({
      left: 14,
      top: 10,
      height: 26,
    });
  });
});

describe("chipDragTarget（chip 拖动落点）", () => {
  const box = (
    index: number,
    left: number,
    top: number,
    width = 40,
    height = 20,
  ): ChipBox => ({ index, left, top, width, height });

  it("同一行：指针落在 chip 左半 → 插到它前面；越过末位 → 末尾", () => {
    const boxes = [box(0, 0, 0), box(1, 50, 0), box(2, 100, 0)];
    expect(chipDragTarget(boxes, 60, 10)).toBe(1);
    expect(chipDragTarget(boxes, 200, 10)).toBe(3);
  });

  it("指针在上方行之上 → 插到行首", () => {
    const boxes = [box(0, 0, 0), box(1, 50, 0), box(2, 0, 40)];
    expect(chipDragTarget(boxes, 60, -10)).toBe(0);
  });

  it("换行：指针落在第二行 → 插到第二行行首", () => {
    const boxes = [box(0, 0, 0), box(1, 50, 0), box(2, 0, 40), box(3, 50, 40)];
    expect(chipDragTarget(boxes, 10, 50)).toBe(2);
  });

  it("空列表返回 0", () => {
    expect(chipDragTarget([], 10, 10)).toBe(0);
  });
});

describe("collectFieldOptions（#1316 同键选项聚合）", () => {
  it("聚合多页签同键值并保序去重，再并入本字段自身值", () => {
    const tabs = [
      { content: "---\ntitle: A\npriority: 高\n---\n" },
      { content: "---\ntitle: B\npriority: 低\n---\n" },
      { content: "---\ntitle: C\nother: 无关\n---\n" },
    ];
    expect(collectFieldOptions(tabs, "priority")).toEqual(["高", "低"]);
    expect(collectFieldOptions(tabs, "priority", ["中"])).toEqual([
      "高",
      "低",
      "中",
    ]);
  });

  it("数组值展开为多行，重复项与空值剔除", () => {
    const tabs = [
      { content: "---\ntitle: A\nchecks: [甲, 乙]\n---\n" },
      { content: "---\ntitle: B\nchecks: [乙, 丙]\n---\n" },
    ];
    expect(collectFieldOptions(tabs, "checks")).toEqual(["甲", "乙", "丙"]);
  });

  it("无 frontmatter / 无同键时只回本字段自身值", () => {
    expect(
      collectFieldOptions([{ content: "# 无 frontmatter\n" }], "k"),
    ).toEqual([]);
    expect(
      collectFieldOptions([{ content: "---\nx: 1\n---\n" }], "k", ["自身"]),
    ).toEqual(["自身"]);
  });
});

const TAGS_FIELD_DOC = `---
title: 标签字段
keywords:
  - 甲
  - 乙
---

# 正文
`;

function mountWithDispatch() {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  return dispatchRef;
}

describe("DocPropertyBar 标签类型字段（#2184）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("非 tags 键声明为标签类型：预览态渲染胶囊，编辑态渲染标签编辑器", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { keywords: "tags" },
    });
    const { container, rerender } = render(
      <DocPropertyBar content={TAGS_FIELD_DOC} mode="preview" />,
    );
    const row = container.querySelector('[data-key="keywords"]')!;
    expect(row.querySelectorAll(".dpb-tag")).toHaveLength(2);
    expect(row.querySelector(".dpb-tag")!.textContent).toContain("甲");
    expect(row.querySelector('[data-testid="dpb-tag-input"]')).toBeNull();

    rerender(<DocPropertyBar content={TAGS_FIELD_DOC} mode="edit" />);
    const editRow = container.querySelector('[data-key="keywords"]')!;
    expect(editRow.querySelectorAll(".dpb-tag")).toHaveLength(2);
    expect(
      editRow.querySelector('[data-testid="dpb-chip-value"]'),
    ).not.toBeNull();
  });

  it("编辑态输入新标签并 Enter：写回字符串数组", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { keywords: "tags" },
    });
    const dispatchRef = mountWithDispatch();
    const { container } = render(
      <DocPropertyBar content={TAGS_FIELD_DOC} mode="edit" />,
    );
    const row = container.querySelector('[data-key="keywords"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-chip-value"]')!);
    const input = row.querySelector('[data-testid="dpb-tag-input"]')!;
    fireEvent.change(input, { target: { value: "丙" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain("keywords:");
    expect(dispatchRef.current[0].changes.insert).toContain("- 丙");
  });

  it("标签建议聚合其他标签类型字段的值（含路径级覆盖）", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { keywords: "tags" },
    });
    writeDocFieldTypes("/Users/test/other.md", { labels: "tags" });
    const otherId = useStore
      .getState()
      .openFileSkeleton("/Users/test/other.md");
    useStore
      .getState()
      .updateTabContent(
        otherId,
        "---\ntitle: 他页签\nlabels:\n  - 独有标签\n---\n",
      );
    expect(otherId).toBeTruthy();
    const { container } = render(
      <DocPropertyBar content={TAGS_FIELD_DOC} mode="edit" />,
    );
    const row = container.querySelector('[data-key="keywords"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-chip-value"]')!);
    const menu = document.querySelector('[data-testid="dpb-tag-menu"]')!;
    expect(menu.textContent).toContain("独有标签");
  });

  it("特殊 tags 键行仍为既有标签编辑器，行为不变", () => {
    const doc = `---\ntitle: 特殊标签\ntags:\n  - 甲\n---\n\n# 正文\n`;
    const { container } = render(<DocPropertyBar content={doc} mode="edit" />);
    const row = container.querySelector('[data-key="tags"]')!;
    expect(row.getAttribute("data-row-id")).toBe("tags");
    expect(row.querySelectorAll(".dpb-tag")).toHaveLength(1);
    fireEvent.click(row.querySelector('[data-testid="dpb-chip-value"]')!);
    expect(row.querySelector('[data-testid="dpb-tag-input"]')).not.toBeNull();
  });
});

const CHECKBOX_DOC = `---
title: 复选框
done: false
---

# 正文
`;

describe("DocPropertyBar 旧 checkbox 归一与开关（#2292）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({ propAliasMap: undefined });
  });

  it("旧 checkbox 别称按开关渲染，点击写回 true / false", () => {
    useEditorStore.getState().setConfig({ propAliasMap: { done: "checkbox" } });
    const dispatchRef = mountWithDispatch();
    const { container, rerender } = render(
      <DocPropertyBar content={CHECKBOX_DOC} mode="edit" />,
    );
    const box = container.querySelector(
      '[data-key="done"] [data-testid="dpb-value"]',
    )!;
    expect(box.getAttribute("role")).toBe("switch");
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(box.textContent).toBe("○");

    fireEvent.click(box);
    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain("done: true");

    const nextDoc = CHECKBOX_DOC.replace("done: false", "done: true");
    rerender(<DocPropertyBar content={nextDoc} mode="edit" />);
    const boxOn = container.querySelector(
      '[data-key="done"] [data-testid="dpb-value"]',
    )!;
    expect(boxOn.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(boxOn);
    expect(dispatchRef.current).toHaveLength(2);
    expect(dispatchRef.current[1].changes.insert).toContain("done: false");
  });

  it("旧 checkbox 预览态渲染开关 ◉ / ○，无方形复选框", () => {
    useEditorStore.getState().setConfig({ propAliasMap: { done: "checkbox" } });
    const { container, rerender } = render(
      <DocPropertyBar content={CHECKBOX_DOC} mode="preview" />,
    );
    let value = container.querySelector('[data-key="done"] .dpb-bool')!;
    expect(value.textContent).toBe("○");
    expect(
      container.querySelector('[data-key="done"] .dpb-checkbox'),
    ).toBeNull();

    rerender(
      <DocPropertyBar
        content={CHECKBOX_DOC.replace("done: false", "done: true")}
        mode="preview"
      />,
    );
    value = container.querySelector('[data-key="done"] .dpb-bool')!;
    expect(value.textContent).toBe("◉");
  });

  it("开关与旧 checkbox 均为 role=switch，互不影响", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { flag: "boolean", done: "checkbox" },
    });
    const doc = `---\ntitle: 开关\nflag: true\ndone: false\n---\n\n# 正文\n`;
    const { container } = render(<DocPropertyBar content={doc} mode="edit" />);
    const switchBtn = container.querySelector(
      '[data-key="flag"] [data-testid="dpb-value"]',
    )!;
    expect(switchBtn.getAttribute("role")).toBe("switch");
    expect(switchBtn.getAttribute("aria-checked")).toBe("true");
    expect(switchBtn.textContent).toBe("◉");

    const box = container.querySelector(
      '[data-key="done"] [data-testid="dpb-value"]',
    )!;
    expect(box.getAttribute("role")).toBe("switch");
    expect(box.textContent).toBe("○");
  });
});

const CONTACT_DOC = `---
title: 联系属性
site: example.com
mail: user@example.com
tel: "+86 138-0000-0000"
---

# 正文
`;

function mountContact() {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={CONTACT_DOC} mode="edit" docKey="tab-contact" />,
  );
  return { ...view, dispatchRef };
}

describe("DocPropertyBar 链接与联系类型（#2185）", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({ propAliasMap: undefined });
    vi.restoreAllMocks();
  });

  it("三类显示态均渲染复制按钮，文案随类型变化", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();
    const expected: Array<[string, string]> = [
      ["site", "复制网址"],
      ["mail", "复制邮箱"],
      ["tel", "复制电话"],
    ];
    for (const [key, label] of expected) {
      const btn = container.querySelector(
        `[data-key="${key}"] [data-testid="dpb-copy"]`,
      )!;
      expect(btn).not.toBeNull();
      expect(btn.getAttribute("aria-label")).toBe(label);
      expect(btn.getAttribute("title")).toBe(label);
    }
  });

  it("点击复制按钮把该字段值写进剪贴板", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();
    const writeText = vi.mocked(navigator.clipboard.writeText);

    fireEvent.click(
      container.querySelector('[data-key="site"] [data-testid="dpb-copy"]')!,
    );
    expect(writeText).toHaveBeenCalledWith("example.com");

    fireEvent.click(
      container.querySelector('[data-key="mail"] [data-testid="dpb-copy"]')!,
    );
    expect(writeText).toHaveBeenCalledWith("user@example.com");

    fireEvent.click(
      container.querySelector('[data-key="tel"] [data-testid="dpb-copy"]')!,
    );
    expect(writeText).toHaveBeenCalledWith("+86 138-0000-0000");
  });

  it("编辑态按类型设置 inputMode，且保持 type=text", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();
    const expected: Array<[string, string]> = [
      ["site", "url"],
      ["mail", "email"],
      ["tel", "tel"],
    ];
    for (const [key, mode] of expected) {
      fireEvent.click(
        container.querySelector(
          `[data-key="${key}"] [data-testid="dpb-value"]`,
        )!,
      );
      const input = container.querySelector(
        `[data-key="${key}"] [data-testid="dpb-input"]`,
      )!;
      expect(input.getAttribute("inputmode")).toBe(mode);
      expect(input.getAttribute("type")).toBe("text");
    }
  });

  it("非法输入不写回、还原原值并提示", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container, dispatchRef } = mountContact();

    fireEvent.click(
      container.querySelector('[data-key="site"] [data-testid="dpb-value"]')!,
    );
    const input = container.querySelector(
      '[data-key="site"] [data-testid="dpb-input"]',
    )!;
    fireEvent.change(input, { target: { value: "example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(0);
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-error"]')!
        .textContent,
    ).toBe("网址须以 http:// 或 https:// 开头");
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-value"]')!
        .textContent,
    ).toBe("example.com");
  });

  it("合法输入按 trim 后的字符串写回 YAML", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container, dispatchRef } = mountContact();

    fireEvent.click(
      container.querySelector('[data-key="mail"] [data-testid="dpb-value"]')!,
    );
    const input = container.querySelector(
      '[data-key="mail"] [data-testid="dpb-input"]',
    )!;
    fireEvent.change(input, { target: { value: "  new@example.com  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain(
      "mail: new@example.com",
    );
  });

  it("空值字段不渲染复制按钮，也不渲染占位", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const doc = `---\ntitle: 空联系\nsite: ""\nmail: ""\ntel: ""\n---\n\n# 正文\n`;
    const { container } = render(
      <DocPropertyBar content={doc} mode="edit" docKey="tab-contact-empty" />,
    );
    for (const key of ["site", "mail", "tel"]) {
      expect(
        container.querySelector(`[data-key="${key}"] [data-testid="dpb-copy"]`),
      ).toBeNull();
      expect(
        container.querySelector(
          `[data-key="${key}"] [data-testid="dpb-value"]`,
        )!.textContent,
      ).toBe("");
    }
  });

  it("Esc 取消恢复原值，不写回", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container, dispatchRef } = mountContact();

    fireEvent.click(
      container.querySelector('[data-key="tel"] [data-testid="dpb-value"]')!,
    );
    const input = container.querySelector(
      '[data-key="tel"] [data-testid="dpb-input"]',
    )!;
    fireEvent.change(input, { target: { value: "13900000000" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(dispatchRef.current).toHaveLength(0);
    expect(
      container.querySelector('[data-key="tel"] [data-testid="dpb-input"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-key="tel"] [data-testid="dpb-value"]')!
        .textContent,
    ).toBe("+86 138-0000-0000");
  });

  it("邮箱渲染恰好一个 mailto: 链接，电话渲染恰好一个 tel: 链接（#2185 A-3.2/A-3.3）", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();

    const mail = container.querySelector('[data-key="mail"]')!;
    expect(mail.querySelectorAll('a[href^="mailto:"]')).toHaveLength(1);
    expect(
      mail.querySelector('a[href="mailto:user@example.com"]'),
    ).not.toBeNull();
    expect(mail.querySelector('[data-testid="dpb-value"]')!.tagName).toBe("A");

    const tel = container.querySelector('[data-key="tel"]')!;
    expect(tel.querySelectorAll('a[href^="tel:"]')).toHaveLength(1);
    expect(tel.querySelector('a[href="tel:+8613800000000"]')).not.toBeNull();
  });

  it("编辑态点击邮箱链接进入输入，不触发链接默认行为", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();

    const link = container.querySelector(
      '[data-key="mail"] a[data-testid="dpb-value"]',
    )!;
    fireEvent.click(link);

    expect(
      container.querySelector('[data-key="mail"] [data-testid="dpb-input"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-key="mail"] a[data-testid="dpb-value"]'),
    ).toBeNull();
  });

  it("编辑态邮箱链接 Enter / Space 进入输入", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = mountContact();

    const link = container.querySelector(
      '[data-key="mail"] a[data-testid="dpb-value"]',
    )!;
    fireEvent.keyDown(link, { key: "Enter" });
    expect(
      container.querySelector('[data-key="mail"] [data-testid="dpb-input"]'),
    ).not.toBeNull();
  });

  it("预览态邮箱链接保留 href，点击不进入编辑", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url", mail: "email", tel: "phone" },
    });
    const { container } = render(
      <DocPropertyBar
        content={CONTACT_DOC}
        mode="preview"
        docKey="tab-contact-preview"
      />,
    );

    const link = container.querySelector(
      '[data-key="mail"] a[data-testid="dpb-value"]',
    )!;
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe("mailto:user@example.com");
    fireEvent.click(link);
    expect(
      container.querySelector('[data-key="mail"] [data-testid="dpb-input"]'),
    ).toBeNull();
  });
});

const OPTION_SELECT_DOC = `---
title: 单选配色
category: 草稿
---

# 正文
`;

const OPTION_SELECT_OTHER_DOC = `---
title: 单选配色（他页签）
category: 已发布
---

# 正文
`;

const OPTION_MULTISELECT_DOC = `---
title: 多选配色
checks:
  - 甲
  - 丁
  - 戊
---

# 正文
`;

describe("DocPropertyBar 选项值稳定哈希配色（#2186）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({ propAliasMap: undefined });
  });

  it("单选值胶囊带 data-color = tagColor(值)，空值不渲染彩色胶囊", () => {
    const { container, rerender } = render(
      <DocPropertyBar content={OPTION_SELECT_DOC} mode="edit" />,
    );
    const chip = container.querySelector(
      '[data-key="category"] .dpb-select-value',
    )!;
    expect(chip).not.toBeNull();
    expect(chip.getAttribute("data-color")).toBe(String(tagColor("草稿")));
    expect(chip.getAttribute("data-testid")).toBe("dpb-value");
    expect(chip.textContent).toBe("草稿");

    rerender(
      <DocPropertyBar
        content={OPTION_SELECT_DOC.replace("category: 草稿", "category:")}
        mode="edit"
      />,
    );
    expect(
      container.querySelector('[data-key="category"] .dpb-select-value'),
    ).toBeNull();
  });

  it("选项菜单行与值胶囊同 data-color", () => {
    const otherId = useStore
      .getState()
      .openFileSkeleton("/Users/test/opt-other.md");
    useStore.getState().updateTabContent(otherId, OPTION_SELECT_OTHER_DOC);
    const { container } = render(
      <DocPropertyBar content={OPTION_SELECT_DOC} mode="edit" />,
    );
    const row = container.querySelector('[data-key="category"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-select-open"]')!);
    const menuRows = document.querySelectorAll(
      '[data-testid="dpb-select-menu-row"]',
    );
    expect(menuRows).toHaveLength(2);
    const byValue = new Map<string, string>();
    for (const el of Array.from(menuRows)) {
      byValue.set(
        el.getAttribute("data-value")!,
        el.getAttribute("data-color")!,
      );
    }
    expect(byValue.get("草稿")).toBe(String(tagColor("草稿")));
    expect(byValue.get("已发布")).toBe(String(tagColor("已发布")));
    expect(byValue.get("草稿")).toBe(
      container
        .querySelector('[data-key="category"] .dpb-select-value')!
        .getAttribute("data-color"),
    );
  });

  it("多选值胶囊带 data-color；删除中间项后其余胶囊颜色不变", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { checks: "multiselect" },
    });
    const dispatchRef = mountWithDispatch();
    const { container, rerender } = render(
      <DocPropertyBar content={OPTION_MULTISELECT_DOC} mode="edit" />,
    );
    const chipsOf = () =>
      Array.from(
        container.querySelectorAll('[data-key="checks"] .dpb-opt-chip'),
      );
    const before = chipsOf().map((el) => ({
      text: el.textContent!.replace("×", ""),
      color: el.getAttribute("data-color"),
    }));
    expect(before.map((c) => c.text)).toEqual(["甲", "丁", "戊"]);
    for (const c of before) {
      expect(c.color).toBe(String(tagColor(c.text)));
    }

    const middle = chipsOf()[1];
    expect(middle.textContent).toContain("丁");
    fireEvent.click(middle.querySelector('[data-testid="dpb-opt-chip-x"]')!);
    expect(dispatchRef.current).toHaveLength(1);
    const nextDoc = OPTION_MULTISELECT_DOC.replace("  - 丁\n", "");
    rerender(<DocPropertyBar content={nextDoc} mode="edit" />);
    const after = chipsOf().map((el) => ({
      text: el.textContent!.replace("×", ""),
      color: el.getAttribute("data-color"),
    }));
    expect(after.map((c) => c.text)).toEqual(["甲", "戊"]);
    expect(after.map((c) => c.color)).toEqual(
      before.filter((c) => c.text !== "丁").map((c) => c.color),
    );
  });

  it("无手工改色入口：值区与菜单均无颜色选择控件", () => {
    const { container } = render(
      <DocPropertyBar content={OPTION_SELECT_DOC} mode="edit" />,
    );
    fireEvent.click(
      container.querySelector(
        '[data-key="category"] [data-testid="dpb-value"]',
      )!,
    );
    expect(document.querySelector('input[type="color"]')).toBeNull();
    expect(document.querySelector('[data-testid*="color"]')).toBeNull();
  });
});

const dialogOpen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: dialogOpen,
}));

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

const FILE_DOC = `---
title: 文件属性
attachments: []
---

# 正文
`;

function mountFile(doc = FILE_DOC, mode: "edit" | "preview" = "edit") {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar
      content={doc}
      mode={mode}
      docKey="tab-file"
      docId="/Users/test/文件属性.md"
    />,
  );
  return { ...view, dispatchRef };
}

describe("DocPropertyBar 文件和媒体字段（#2187）", () => {
  beforeEach(() => {
    dialogOpen.mockReset();
    invokeMock.mockReset();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({ propAliasMap: undefined });
    vi.restoreAllMocks();
  });

  it("空态渲染可点击的添加区，不渲染空 chip", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const { container } = mountFile();
    const row = container.querySelector('[data-key="attachments"]')!;
    expect(row.querySelector('[data-testid="dpb-file-empty"]')).not.toBeNull();
    expect(row.querySelector('[data-testid="dpb-file-chip"]')).toBeNull();
  });

  it("单击添加区弹系统文件框（多选），选中两个文件写回字符串数组", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    dialogOpen.mockResolvedValue(["/Users/test/a.pdf", "/Users/test/b.png"]);
    const { container, dispatchRef } = mountFile();

    fireEvent.click(container.querySelector('[data-testid="dpb-file-empty"]')!);
    expect(dialogOpen).toHaveBeenCalledTimes(1);
    expect(dialogOpen.mock.calls[0][0]).toMatchObject({
      multiple: true,
      directory: false,
    });

    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const insert = dispatchRef.current[0].changes.insert;
    expect(insert).toContain("- a.pdf");
    expect(insert).toContain("- b.png");
  });

  it("相对文档目录存储：绝对路径被归一为相对路径", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    dialogOpen.mockResolvedValue(["/Users/test/sub/c.pdf"]);
    const { dispatchRef } = mountFile();

    fireEvent.click(document.querySelector('[data-testid="dpb-file-empty"]')!);
    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    expect(dispatchRef.current[0].changes.insert).toContain("- sub/c.pdf");
    expect(dispatchRef.current[0].changes.insert).not.toContain(
      "/Users/test/sub",
    );
  });

  it("路径去重：重复选同一文件不重复写回", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    dialogOpen.mockResolvedValue(["/Users/test/a.pdf", "/Users/test/a.pdf"]);
    const { dispatchRef } = mountFile();

    fireEvent.click(document.querySelector('[data-testid="dpb-file-empty"]')!);
    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const insert = dispatchRef.current[0].changes.insert;
    expect(insert.match(/- a\.pdf/g)).toHaveLength(1);
  });

  it("取消选择（null）不写回，残留为 0", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    dialogOpen.mockResolvedValue(null);
    const { dispatchRef } = mountFile();

    fireEvent.click(document.querySelector('[data-testid="dpb-file-empty"]')!);
    await waitFor(() => expect(dialogOpen).toHaveBeenCalled());
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("已有值渲染 chip，× 移除写回剩余数组", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const doc = `---
title: 文件属性
attachments:
  - a.pdf
  - b.png
---

# 正文
`;
    const { container, dispatchRef } = mountFile(doc);
    const row = container.querySelector('[data-key="attachments"]')!;
    expect(row.querySelectorAll('[data-testid="dpb-file-chip"]')).toHaveLength(
      2,
    );
    fireEvent.click(row.querySelector('[data-testid="dpb-file-chip-x"]')!);
    expect(dispatchRef.current).toHaveLength(1);
    const insert = dispatchRef.current[0].changes.insert;
    expect(insert).toContain("- b.png");
    expect(insert).not.toContain("- a.pdf");
  });

  it("点击 chip 打开文件：invoke open_file_direct 后写回页签", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const doc = `---
title: 文件属性
attachments:
  - a.pdf
---

# 正文
`;
    invokeMock.mockResolvedValue({
      content: "正文",
      path: "/Users/test/a.pdf",
    });
    const { container } = mountFile(doc);
    const openFile = vi.spyOn(useStore.getState(), "openFile");

    fireEvent.click(container.querySelector('[data-testid="dpb-file-chip"]')!);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("open_file_direct", {
        path: "/Users/test/a.pdf",
      }),
    );
    expect(openFile).toHaveBeenCalledWith("/Users/test/a.pdf", "正文");
  });

  it("http(s) 值点击 chip 复制到剪贴板，不 invoke", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const doc = `---
title: 文件属性
attachments:
  - https://example.com/a.pdf
---

# 正文
`;
    const { container } = mountFile(doc);
    const writeText = vi.mocked(navigator.clipboard.writeText);

    fireEvent.click(container.querySelector('[data-testid="dpb-file-chip"]')!);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://example.com/a.pdf"),
    );
    // D11 会在缺日期时读文件元信息；这里只断言没有打开文件。
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === "open_file_direct"),
    ).toBe(false);
  });

  it("预览态渲染只读 chip：无移除、无添加区", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const doc = `---
title: 文件属性
attachments:
  - a.pdf
---

# 正文
`;
    const { container } = mountFile(doc, "preview");
    const row = container.querySelector('[data-key="attachments"]')!;
    expect(row.querySelectorAll('[data-testid="dpb-file-chip"]')).toHaveLength(
      1,
    );
    expect(row.querySelector('[data-testid="dpb-file-chip-x"]')).toBeNull();
    expect(row.querySelector('[data-testid="dpb-file-empty"]')).toBeNull();
  });

  it("缺失文件：打开失败不写回页签", async () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { attachments: "file" },
    });
    const doc = `---
title: 文件属性
attachments:
  - a.pdf
---

# 正文
`;
    invokeMock.mockRejectedValue(new Error("文件不存在"));
    const { container } = mountFile(doc);
    const openFile = vi.spyOn(useStore.getState(), "openFile");
    openFile.mockClear();

    fireEvent.click(container.querySelector('[data-testid="dpb-file-chip"]')!);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(openFile).not.toHaveBeenCalled();
  });
});

const PICKER_DOC = `---
title: 选择区
note: 备注
---

# 正文
`;

function mountPicker(doc = PICKER_DOC, mode: "edit" | "preview" = "edit") {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={doc} mode={mode} docKey="tab-picker" />,
  );
  return { ...view, dispatchRef };
}

function openPicker(container: HTMLElement): HTMLElement {
  fireEvent.click(container.querySelector('[data-testid="dpb-more"]')!);
  fireEvent.click(
    document.querySelector('[data-testid="dpb-menu-add-field"]')!,
  );
  return container.querySelector('[data-testid="dpb-field-palette"]')!;
}

describe("DocPropertyBar 内联字段选择区（#2188）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useDocPropertyPanelStore
      .getState()
      .consumePaletteRequest(
        useDocPropertyPanelStore.getState().paletteRequest?.seq ?? -1,
      );
  });

  it("点「添加字段」在卡片内渲染 13 项平铺选择区（含单选且排在开关前），无锚定浮层", () => {
    const { container } = mountPicker();
    const picker = openPicker(container);
    expect(picker).not.toBeNull();
    expect(picker.classList.contains("dpb-picker")).toBe(true);
    expect(picker.closest(".dpb-menu")).toBeNull();
    const items = Array.from(
      picker.querySelectorAll('[data-testid="dpb-palette-item"]'),
    );
    expect(items).toHaveLength(13);
    const order = items.map((el) => el.getAttribute("data-type"));
    expect(order.indexOf("select")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("select")).toBeLessThan(order.indexOf("boolean"));
    const groups = Array.from(
      picker.querySelectorAll(".dpb-picker-group-name"),
    ).map((el) => el.textContent);
    expect(groups).toEqual([]);
    expect(
      picker.querySelector('[data-testid="dpb-palette-close"]'),
    ).not.toBeNull();
  });

  it("#2408：选择区不含「字段类型」字样，关闭钮保留", () => {
    const { container } = mountPicker();
    const picker = openPicker(container);
    expect(picker.textContent).not.toContain("字段类型");
    expect(picker.querySelector(".dpb-picker-title")).toBeNull();
    expect(
      picker.querySelector('[data-testid="dpb-palette-close"]'),
    ).not.toBeNull();
  });

  it("#2408：选择区胶囊与标签名胶囊同高（line-height / padding / font-size 同口径）", () => {
    const { container } = mountPicker(
      `---\ntitle: 选择区\ntags:\n  - 甲\n---\n\n# 正文\n`,
    );
    const picker = openPicker(container);
    const item = picker.querySelector(".dpb-picker-item")!;
    const tag = container.querySelector(".dpb-tag")!;
    expect(getComputedStyle(item).paddingTop).toBe(
      getComputedStyle(tag).paddingTop,
    );
    expect(getComputedStyle(item).paddingBottom).toBe(
      getComputedStyle(tag).paddingBottom,
    );
    expect(getComputedStyle(item).fontSize).toBe(
      getComputedStyle(tag).fontSize,
    );
    expect(getComputedStyle(item).lineHeight).toBe(
      getComputedStyle(tag).lineHeight,
    );
  });

  it("单击条目追加空字段并保持选择区展开", () => {
    const { container, dispatchRef } = mountPicker();
    const picker = openPicker(container);

    fireEvent.click(picker.querySelector('[data-type="date"]')!);
    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).toContain("new-field:");
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).not.toBeNull();
    expect(container.querySelector(".dpb-picker-item")).not.toBeNull();
  });

  it("× 与 Esc 关闭选择区，点击外部不关闭", () => {
    const { container } = mountPicker();
    const picker = openPicker(container);

    fireEvent.mouseDown(document.body);
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).not.toBeNull();

    fireEvent.click(picker.querySelector('[data-testid="dpb-palette-close"]')!);
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).toBeNull();
  });

  it("Esc 关闭选择区", () => {
    const { container } = mountPicker();
    openPicker(container);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).toBeNull();
  });

  it("预览态不渲染选择区", () => {
    const { container } = mountPicker(PICKER_DOC, "preview");
    expect(container.querySelector('[data-testid="dpb-more"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).toBeNull();
  });

  it("折叠态点「添加字段」先展开卡片再开选择区", () => {
    useDocPropertyPanelStore.getState().setCollapsed("tab-picker", true);
    const { container } = mountPicker();
    openPicker(container);
    expect(
      useDocPropertyPanelStore.getState().docState("tab-picker").collapsed,
    ).toBe(false);
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).not.toBeNull();
  });

  it("页签右键请求打开选择区并消费请求", async () => {
    const { container } = mountPicker();
    await act(async () => {
      useDocPropertyPanelStore.getState().requestPalette("tab-picker");
    });
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).not.toBeNull();
    expect(useDocPropertyPanelStore.getState().paletteRequest).toBeNull();
  });
});

const MORE_DOC = `---
title: 当前文档
note: 旧备注
---

# 正文
`;

function mountMore(doc = MORE_DOC, mode: "edit" | "preview" = "edit") {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={doc} mode={mode} docKey="tab-more" />,
  );
  return { ...view, dispatchRef };
}

function openMore(container: HTMLElement): HTMLElement {
  fireEvent.click(container.querySelector('[data-testid="dpb-more"]')!);
  return document.querySelector('[data-testid="dpb-more-menu"]')!;
}

describe("DocPropertyBar 头区「更多」菜单（#2405）", () => {
  beforeEach(() => {
    dialogOpen.mockReset();
    invokeMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({
      propTemplates: undefined,
      propAliasMap: undefined,
    });
    vi.restoreAllMocks();
  });

  it("悬入「…」展开菜单，四项顺序固定（全选在「从模版复制」下方）", () => {
    const { container } = mountMore();
    expect(document.querySelector('[data-testid="dpb-more-menu"]')).toBeNull();
    const menu = openMore(container);
    expect(menu).not.toBeNull();
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]')).map(
      (el) => el.getAttribute("data-testid"),
    );
    expect(items).toEqual([
      "dpb-menu-add-field",
      "dpb-menu-copy-from-file",
      "dpb-menu-from-template",
      "dpb-menu-select-all",
    ]);
    expect(menu.textContent).not.toContain("反选");
  });

  it("#2406：菜单「全选」选中 title 与全部字段，重复点击仍全选", () => {
    const { container } = mountMore();
    const menu = openMore(container);
    const selectAll = menu.querySelector(
      '[data-testid="dpb-menu-select-all"]',
    )!;
    expect(
      container.querySelector('[data-testid="dpb-select-all"]'),
    ).toBeNull();

    fireEvent.click(selectAll);
    expect(container.querySelector(".dpb-row-selected")).not.toBeNull();

    fireEvent.click(container.querySelector('[data-testid="dpb-more"]')!);
    const menu2 = document.querySelector('[data-testid="dpb-more-menu"]')!;
    fireEvent.click(
      menu2.querySelector('[data-testid="dpb-menu-select-all"]')!,
    );
    expect(container.querySelector(".dpb-row-selected")).not.toBeNull();
  });

  it("#2406：全选后点击正文清空，再点全选仍全选（不反选）", () => {
    const { container } = mountMore();
    const menu = openMore(container);
    fireEvent.click(menu.querySelector('[data-testid="dpb-menu-select-all"]')!);
    expect(container.querySelector(".dpb-row-selected")).not.toBeNull();

    fireEvent.click(document.body);
    expect(container.querySelector(".dpb-row-selected")).toBeNull();

    fireEvent.click(container.querySelector('[data-testid="dpb-more"]')!);
    const menu2 = document.querySelector('[data-testid="dpb-more-menu"]')!;
    fireEvent.click(
      menu2.querySelector('[data-testid="dpb-menu-select-all"]')!,
    );
    expect(container.querySelector(".dpb-row-selected")).not.toBeNull();
  });

  it("外部点击关闭菜单", () => {
    const { container } = mountMore();
    openMore(container);
    fireEvent.click(document.body);
    expect(document.querySelector('[data-testid="dpb-more-menu"]')).toBeNull();
  });

  it("Esc 关闭菜单", () => {
    const { container } = mountMore();
    openMore(container);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.querySelector('[data-testid="dpb-more-menu"]')).toBeNull();
  });

  it("菜单项「添加字段」触发选择区", () => {
    const { container } = mountMore();
    const menu = openMore(container);
    fireEvent.click(menu.querySelector('[data-testid="dpb-menu-add-field"]')!);
    expect(
      container.querySelector('[data-testid="dpb-field-palette"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-testid="dpb-more-menu"]')).toBeNull();
  });

  it("「从文件复制」：同名键覆盖值、新名键追加", async () => {
    dialogOpen.mockResolvedValue("/Users/test/来源.md");
    invokeMock.mockResolvedValue({
      path: "/Users/test/来源.md",
      content: `---\ntitle: 当前文档\nnote: 新备注\nauthor: 张三\n---\n\n# 正文\n`,
    });
    const { container, dispatchRef } = mountMore();
    const menu = openMore(container);
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );

    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const insert = dispatchRef.current[0].changes.insert;
    expect(insert).toContain("note: 新备注");
    expect(insert).toContain("author: 张三");
    expect(insert).not.toContain("旧备注");
  });

  it("「从文件复制」：键名冲突按 uniqueKey 顺延，不静默丢弃", async () => {
    dialogOpen.mockResolvedValue("/Users/test/来源.md");
    invokeMock.mockResolvedValue({
      path: "/Users/test/来源.md",
      content: `---\ntitle: 当前文档\ntitle-2: 第二个标题\n---\n\n# 正文\n`,
    });
    const { dispatchRef } = mountMore(`---\ntitle: 当前文档\n---\n\n# 正文\n`);
    const menu = openMore(
      document.body.querySelector('[data-testid="dpb-b"]')!,
    );
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );

    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const insert = dispatchRef.current[0].changes.insert;
    expect(insert).toContain("title: 当前文档");
    expect(insert).toContain("title-2: 第二个标题");
  });

  it("「从文件复制」：现有同名键被覆盖值，键数与键名不变", async () => {
    dialogOpen.mockResolvedValue("/Users/test/来源.md");
    invokeMock.mockResolvedValue({
      path: "/Users/test/来源.md",
      content: `---\ntitle: 复制来的标题\n---\n\n# 正文\n`,
    });
    const { dispatchRef } = mountMore();
    const menu = openMore(
      document.body.querySelector('[data-testid="dpb-b"]')!,
    );
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );

    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const next = dispatchRef.current[0].changes.insert;
    expect(next).toContain("title: 复制来的标题");
    expect(next).not.toContain("title-2");
    expect(next.match(/^title:/gm)).toHaveLength(1);
    expect(next.match(/^note:/gm)).toHaveLength(1);
    expect(next).toContain("旧备注");
  });

  it("「从文件复制」：新键与已有键冲突按 -2 顺延且值正确", async () => {
    dialogOpen.mockResolvedValue("/Users/test/来源.md");
    invokeMock.mockResolvedValue({
      path: "/Users/test/来源.md",
      content: `---\ntitle: 复制来的标题\nnote: 复制来的备注\n---\n\n# 正文\n`,
    });
    const { dispatchRef } = mountMore(
      `---\ntitle: 当前文档\nnote: 旧备注\n---\n\n# 正文\n`,
    );
    const menu = openMore(
      document.body.querySelector('[data-testid="dpb-b"]')!,
    );
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );

    await waitFor(() => expect(dispatchRef.current).toHaveLength(1));
    const next = dispatchRef.current[0].changes.insert;
    expect(next).toContain("title: 复制来的标题");
    expect(next).toContain("note: 复制来的备注");
    expect(next).not.toContain("note-2");
    expect(next).not.toContain("旧备注");
  });

  it("「从文件复制」：所选文件无属性字段时不写回", async () => {
    dialogOpen.mockResolvedValue("/Users/test/空.md");
    invokeMock.mockResolvedValue({
      path: "/Users/test/空.md",
      content: `# 只有正文\n`,
    });
    const { dispatchRef } = mountMore();
    const menu = openMore(
      document.body.querySelector('[data-testid="dpb-b"]')!,
    );
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );

    await waitFor(() =>
      expect(
        document.querySelector('[data-testid="dpb-tpl-status"]'),
      ).not.toBeNull(),
    );
    expect(dispatchRef.current).toHaveLength(0);
  });

  it("用户取消选择框时不写回", async () => {
    dialogOpen.mockResolvedValue(null);
    const { dispatchRef } = mountMore();
    const menu = openMore(
      document.body.querySelector('[data-testid="dpb-b"]')!,
    );
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );
    await waitFor(() => expect(dialogOpen).toHaveBeenCalled());
    expect(dispatchRef.current).toHaveLength(0);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("选择框带 Markdown 过滤器且单选", () => {
    dialogOpen.mockResolvedValue(null);
    const { container } = mountMore();
    const menu = openMore(container);
    fireEvent.click(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]')!,
    );
    expect(dialogOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        multiple: false,
        filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
      }),
    );
  });

  it("A 变体同样有「…」菜单", () => {
    useDocPropertyPanelStore.getState().setVariant("A");
    const { container } = mountMore();
    expect(container.querySelector('[data-testid="dpb-more"]')).not.toBeNull();
    const menu = openMore(container);
    expect(
      menu.querySelector('[data-testid="dpb-menu-copy-from-file"]'),
    ).not.toBeNull();
  });
});

const NAME_DOC = `---
title: 字段名
note: 备注
---

# 正文
`;

function mountName(doc = NAME_DOC) {
  const dispatchRef: {
    current: Array<{ changes: { from: number; to: number; insert: string } }>;
  } = { current: [] };
  editorRefs.activeView = {
    dispatch: (spec) => dispatchRef.current.push(spec),
    focus: () => {},
  };
  const view = render(
    <DocPropertyBar content={doc} mode="edit" docKey="tab-name" />,
  );
  return { ...view, dispatchRef };
}

/** 打开某键的就地改名输入框。 */
function openRename(container: HTMLElement, key: string): HTMLInputElement {
  const row = container.querySelector(`[data-key="${key}"]`)!;
  fireEvent.click(row.querySelector('[data-testid="dpb-label"]')!);
  return row.querySelector<HTMLInputElement>(
    '[data-testid="dpb-rename-input"]',
  )!;
}

describe("DocPropertyBar 字段名录入（#2409）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("录入框不写内联宽度：宽度由 .dpb-rename 的 CSS 决定（#2446 对齐标签列）", () => {
    const { container } = mountName();
    const input = openRename(container, "note");
    expect(input.style.width).toBe("");
    expect(input.classList.contains("dpb-rename")).toBe(true);
  });

  it("长名不写内联宽度：宽度不随内容累积", () => {
    const { container } = mountName();
    const input = openRename(container, "note");
    fireEvent.change(input, {
      target: { value: "一个非常长的字段名称用来验证增长".repeat(3) },
    });
    expect(input.style.width).toBe("");
  });

  it("清除钮仅编辑态出现，点击清空内容且焦点仍在输入框", () => {
    const { container } = mountName();
    const input = openRename(container, "note");
    expect(document.activeElement).toBe(input);

    const clear = input.parentElement!.querySelector<HTMLButtonElement>(
      '[data-testid="dpb-name-clear"]',
    )!;
    expect(clear).not.toBeNull();
    expect(input.value).toBe("note");

    fireEvent.mouseDown(clear);
    fireEvent.click(clear);

    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("清除后宽度不变（无内联宽度可缩窄）", () => {
    const { container } = mountName();
    const input = openRename(container, "note");
    fireEvent.change(input, { target: { value: "很长的字段名".repeat(6) } });
    expect(input.style.width).toBe("");

    const clear = input.parentElement!.querySelector<HTMLButtonElement>(
      '[data-testid="dpb-name-clear"]',
    )!;
    fireEvent.mouseDown(clear);
    fireEvent.click(clear);

    expect(input.style.width).toBe("");
  });

  it("非编辑态（预览）不渲染清除钮", () => {
    const { container } = render(
      <DocPropertyBar content={NAME_DOC} mode="preview" docKey="tab-name-ro" />,
    );
    expect(
      container.querySelector('[data-testid="dpb-name-clear"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="dpb-rename-input"]'),
    ).toBeNull();
  });
});

const TEXT_WRAP_DOC = `---
title: 文本换行
note: 这是一段很长的属性值，用来验证展示态不再两行截断、编辑态首次超宽即换行。它必须足够长，长到在面板宽度内也无法一行放下，因而会折成多行。
---

# 正文
`;

const DOC_PROPERTY_CSS = readFileSync(
  resolve(__dirname, "../../../styles/doc-property.css"),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** 取指定选择器的规则体（jsdom 不加载 CSS，测试注入真实规则再取计算样式）。 */
function cssRuleBody(selector: string): string {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of DOC_PROPERTY_CSS.matchAll(re)) {
    const selectors = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (selectors.includes(selector)) return m[2];
  }
  throw new Error(`doc-property.css 缺少 ${selector} 规则`);
}

describe("DocPropertyBar 文本值换行与展示（#2410）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("展示态：文本值不再带 dpb-clamp2，改为 dpb-text-wrap 全量显示", () => {
    const { container } = render(
      <DocPropertyBar content={TEXT_WRAP_DOC} mode="edit" docKey="tab-tw" />,
    );
    const value = container.querySelector(
      '[data-key="note"] [data-testid="dpb-value"]',
    )!;
    expect(value.classList.contains("dpb-clamp2")).toBe(false);
    expect(value.classList.contains("dpb-text-wrap")).toBe(true);

    const style = document.createElement("style");
    style.textContent = `.dpb-text-wrap{${cssRuleBody(".dpb-text-wrap")}}`;
    document.head.appendChild(style);
    try {
      expect(getComputedStyle(value).whiteSpace).toBe("pre-wrap");
      expect(getComputedStyle(value).maxHeight).toBe("none");
      expect(getComputedStyle(value).overflow).not.toBe("hidden");
    } finally {
      style.remove();
    }
  });

  it("编辑态：空/短文本值进入编辑即多行文本域，首次超宽即换行（无需先回车）", () => {
    const { container } = render(
      <DocPropertyBar
        content={`---\ntitle: 空值换行\nnote: 短\n---\n\n# 正文\n`}
        mode="edit"
        docKey="tab-tw-edit"
      />,
    );
    const row = container.querySelector('[data-key="note"]')!;
    fireEvent.click(row.querySelector('[data-testid="dpb-value"]')!);

    const input = row.querySelector<HTMLTextAreaElement>(
      '[data-testid="dpb-input"]',
    )!;
    expect(input.tagName).toBe("TEXTAREA");

    const style = document.createElement("style");
    style.textContent = `.dpb-textarea{${cssRuleBody(".dpb-textarea")}}`;
    document.head.appendChild(style);
    try {
      expect(getComputedStyle(input).whiteSpace).toBe("pre-wrap");
    } finally {
      style.remove();
    }

    fireEvent.change(input, {
      target: { value: "一".repeat(200) },
    });
    expect(input.value).toBe("一".repeat(200));
  });

  it("联系类值展示态仍保留 dpb-clamp2 两行截断（不全局删除）", () => {
    useEditorStore.getState().setConfig({
      propAliasMap: { mail: "email" },
    });
    const { container } = render(
      <DocPropertyBar
        content={`---\ntitle: 联系\nmail: ${"a".repeat(80)}@example.com\n---\n\n# 正文\n`}
        mode="edit"
        docKey="tab-tw-contact"
      />,
    );
    const value = container.querySelector(
      '[data-key="mail"] [data-testid="dpb-value"]',
    )!;
    expect(value.classList.contains("dpb-clamp2")).toBe(true);
    expect(value.classList.contains("dpb-text-wrap")).toBe(false);
  });
});

const URL_DOC = `---
title: 网址属性
site: https://example.com/docs
---

# 正文
`;

const URL_NON_HTTP_DOC = `---
title: 非网址协议
site: ftp://example.com/file
---

# 正文
`;

describe("DocPropertyBar 网址值链接化（#2411）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    useEditorStore.getState().setConfig({
      propAliasMap: { site: "url" },
    });
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
    useEditorStore.getState().setConfig({ propAliasMap: undefined });
    vi.restoreAllMocks();
  });

  it("http/https 网址渲染为可点链接，href 正确且带链接语义", () => {
    const { container } = render(
      <DocPropertyBar content={URL_DOC} mode="edit" docKey="tab-url" />,
    );
    const link = container.querySelector(
      '[data-key="site"] [data-testid="dpb-url-link"]',
    )!;
    expect(link).not.toBeNull();
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("https://example.com/docs");
    expect(link.getAttribute("data-testid")).toBe("dpb-url-link");
  });

  it("点击链接不进入编辑态，经系统浏览器打开（invoke open_file_external）", () => {
    const { container } = render(
      <DocPropertyBar content={URL_DOC} mode="edit" docKey="tab-url-click" />,
    );
    const link = container.querySelector(
      '[data-key="site"] [data-testid="dpb-url-link"]',
    )!;
    fireEvent.click(link);

    expect(invokeMock).toHaveBeenCalledWith("open_file_external", {
      path: "https://example.com/docs",
    });
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-input"]'),
    ).toBeNull();
  });

  it("点击值区空白（非链接部分）进入编辑态", () => {
    const { container } = render(
      <DocPropertyBar content={URL_DOC} mode="edit" docKey="tab-url-blank" />,
    );
    const copyBtn = container.querySelector(
      '[data-key="site"] [data-testid="dpb-copy"]',
    )!;
    fireEvent.click(copyBtn);
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-input"]'),
    ).toBeNull();
  });

  it("非 http/https（ftp、裸域名）按纯文本渲染，不出链接元素", () => {
    const { container } = render(
      <DocPropertyBar
        content={URL_NON_HTTP_DOC}
        mode="edit"
        docKey="tab-url-ftp"
      />,
    );
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-url-link"]'),
    ).toBeNull();
    const value = container.querySelector(
      '[data-key="site"] [data-testid="dpb-value"]',
    )!;
    expect(value.tagName).toBe("SPAN");
    expect(value.textContent).toBe("ftp://example.com/file");
    // 仍可编辑
    fireEvent.click(value);
    expect(
      container.querySelector('[data-key="site"] [data-testid="dpb-input"]'),
    ).not.toBeNull();
  });
});

const TITLE_TAGS_DOC = `---
title: 标题与标签
tags:
  - 甲
  - 乙
category: 草稿
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

describe("DocPropertyBar title / tags 行删除（#2412）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("B 变体：title / tags 行渲染删除钮，托管日期仍无", () => {
    useDocPropertyPanelStore.getState().setVariant("B");
    const { container } = render(
      <DocPropertyBar content={TITLE_TAGS_DOC} mode="edit" />,
    );
    expect(
      container.querySelector('[data-key="title"] [data-testid="dpb-row-del"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-key="tags"] [data-testid="dpb-row-del"]'),
    ).not.toBeNull();
    expect(
      container.querySelector(
        '[data-key="category"] [data-testid="dpb-row-del"]',
      ),
    ).not.toBeNull();
    for (const key of ["created", "updated"]) {
      expect(
        container.querySelector(
          `[data-key="${key}"] [data-testid="dpb-row-del"]`,
        ),
      ).toBeNull();
    }
  });

  it("B 变体：删除 title 后行消失且不自动重建", () => {
    const dispatchRef = mountWithDispatch();
    const { container, rerender } = render(
      <DocPropertyBar
        content={TITLE_TAGS_DOC}
        mode="edit"
        docKey="tab-t2412"
      />,
    );
    fireEvent.click(
      container.querySelector(
        '[data-key="title"] [data-testid="dpb-row-del"]',
      )!,
    );
    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).not.toContain("title:");

    const next =
      TITLE_TAGS_DOC.slice(0, dispatchRef.current[0].changes.from) +
      dispatchRef.current[0].changes.insert +
      TITLE_TAGS_DOC.slice(dispatchRef.current[0].changes.to);
    rerender(<DocPropertyBar content={next} mode="edit" docKey="tab-t2412" />);
    expect(container.querySelector('[data-key="title"]')).toBeNull();
  });

  it("B 变体：删除 tags 后行消失且不自动重建", () => {
    const dispatchRef = mountWithDispatch();
    const { container, rerender } = render(
      <DocPropertyBar
        content={TITLE_TAGS_DOC}
        mode="edit"
        docKey="tab-t2412b"
      />,
    );
    fireEvent.click(
      container.querySelector('[data-key="tags"] [data-testid="dpb-row-del"]')!,
    );
    expect(dispatchRef.current).toHaveLength(1);
    expect(dispatchRef.current[0].changes.insert).not.toContain("tags:");

    const next =
      TITLE_TAGS_DOC.slice(0, dispatchRef.current[0].changes.from) +
      dispatchRef.current[0].changes.insert +
      TITLE_TAGS_DOC.slice(dispatchRef.current[0].changes.to);
    rerender(<DocPropertyBar content={next} mode="edit" docKey="tab-t2412b" />);
    expect(container.querySelector('[data-key="tags"]')).toBeNull();
  });

  it("B 变体：删除 title / tags 后托管日期仍在 footer", () => {
    const dispatchRef = mountWithDispatch();
    const { container } = render(
      <DocPropertyBar
        content={TITLE_TAGS_DOC}
        mode="edit"
        docKey="tab-t2412c"
      />,
    );
    fireEvent.click(
      container.querySelector(
        '[data-key="title"] [data-testid="dpb-row-del"]',
      )!,
    );
    fireEvent.click(
      container.querySelector('[data-key="tags"] [data-testid="dpb-row-del"]')!,
    );
    const foot = container.querySelector(".dpb-b-foot")!;
    expect(foot.querySelector(".dpb-lock")).toBeNull();
    expect(
      foot.querySelectorAll('[data-testid="dpb-managed-date"]'),
    ).toHaveLength(2);
  });
});

const TOOLTIP_DOC = `---
title: 提示取消
note: 备注值
published: true
---

# 正文
`;

describe("DocPropertyBar 三处悬浮提示取消（#2413）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("选中图标按钮 / 字段名 / 字段值三处均无 title 属性", () => {
    const { container } = render(
      <DocPropertyBar content={TOOLTIP_DOC} mode="edit" docKey="tab-t2413" />,
    );
    const row = container.querySelector('[data-key="note"]')!;
    expect(row).not.toBeNull();

    const handle = row.querySelector('[data-testid="dpb-row-handle"]')!;
    expect(handle).not.toBeNull();
    expect(handle.getAttribute("title")).toBeNull();

    const label = row.querySelector('[data-testid="dpb-label"]')!;
    expect(label).not.toBeNull();
    expect(label.getAttribute("title")).toBeNull();

    const value = row.querySelector('[data-testid="dpb-value"]')!;
    expect(value).not.toBeNull();
    expect(value.getAttribute("title")).toBeNull();
  });

  it("删除钮与类型图标仍保留 title（防误删）", () => {
    const { container } = render(
      <DocPropertyBar content={TOOLTIP_DOC} mode="edit" docKey="tab-t2413b" />,
    );
    const row = container.querySelector('[data-key="note"]')!;

    const del = row.querySelector('[data-testid="dpb-row-del"]')!;
    expect(del.getAttribute("title")).toBe("删除该字段");

    const type = row.querySelector('[data-testid="dpb-type"]')!;
    expect(type.getAttribute("title")).toBeTruthy();
  });

  it("布尔值仍保留状态 title（不在取消范围）", () => {
    const { container } = render(
      <DocPropertyBar
        content={TOOLTIP_DOC}
        mode="preview"
        docKey="tab-t2413c"
      />,
    );
    const value = container.querySelector('[data-key="published"] .dpb-bool')!;
    expect(value.getAttribute("title")).toBe("已开启");
  });
});

const PIERCE_DOC = `---
title: 穿透复现
note: 备注
---

# 正文
`;

describe("DocPropertyBar 点击穿透（#2414）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  /**
   * 面板是 `.cm-content`（contenteditable）的子节点。点击面板空白 / 边缘时，
   * 若面板根不拦截 mousedown，浏览器原生行为会把焦点与选区送进 contenteditable
   * ——正文出现光标（用户看到的「闪」）。这里用 jsdom 复现：把面板挂进一个
   * contenteditable 宿主，点空白处，断言焦点落进宿主（红）。
   */
  /**
   * 面板在真实应用里是 `.cm-content`（contenteditable）的子节点。浏览器对
   * contenteditable 子树的 mousedown 默认行为是把焦点与选区送进 contenteditable
   * ——面板根只有 `preventDefault` 才能拦住。jsdom 不实现该原生焦点行为，故断言
   * 「面板根的 mousedown 是否被拦截」这一直接成因。
   */
  it("点面板空白：面板根拦截 mousedown（不把焦点让给 contenteditable）", () => {
    const { container } = render(
      <DocPropertyBar content={PIERCE_DOC} mode="edit" docKey="tab-t2414" />,
    );
    const panel = container.querySelector('[data-testid="dpb-b"]')!;

    const body = panel.querySelector(".dpb-b-body")!;
    const ev = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("点字段名仍可进改名（拦截不误伤控件）", () => {
    const { container } = render(
      <DocPropertyBar content={PIERCE_DOC} mode="edit" docKey="tab-t2414b" />,
    );
    const label = container.querySelector(
      '[data-key="note"] [data-testid="dpb-label"]',
    )!;
    fireEvent.click(label);
    expect(
      container.querySelector(
        '[data-key="note"] [data-testid="dpb-rename-input"]',
      ),
    ).not.toBeNull();
  });

  it("点字段值仍可进编辑（拦截不误伤控件）", () => {
    const { container } = render(
      <DocPropertyBar content={PIERCE_DOC} mode="edit" docKey="tab-t2414c" />,
    );
    const value = container.querySelector(
      '[data-key="note"] [data-testid="dpb-value"]',
    )!;
    fireEvent.click(value);
    expect(
      container.querySelector('[data-key="note"] [data-testid="dpb-input"]'),
    ).not.toBeNull();
  });
});

const COLLAPSE_DATES_DOC = `---
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

const COLLAPSE_EMPTY_DOC = `---
---

# 正文
`;

const COLLAPSE_USER_DOC = `---
title: 有字段
note: 备注
---

# 正文
`;

describe("DocPropertyBar 默认显隐策略（#2450 / #2719 自动隐藏）", () => {
  beforeEach(() => {
    localStorage.clear();
    editorRefs.activeView = { dispatch: () => {}, focus: () => {} };
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("仅托管日期：默认自动隐藏（哨兵占位，面板不渲染）", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360a"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360a").fullyHidden,
      ).toBe(true),
    );
    expect(container.querySelector(".dpb-panel")).toBeNull();
    expect(
      container.querySelector('[data-testid="dpb-reveal-zone"]'),
    ).not.toBeNull();
  });

  it("无字段：默认自动隐藏", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_EMPTY_DOC}
        mode="edit"
        docKey="tab-c2360b"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360b").fullyHidden,
      ).toBe(true),
    );
    expect(container.querySelector(".dpb-panel")).toBeNull();
  });

  it("滑入哨兵显现折叠标题行，点倒三角展开（手动展开标记）", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360b2"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360b2").fullyHidden,
      ).toBe(true),
    );
    const zone = container.querySelector('[data-testid="dpb-reveal-zone"]')!;

    fireEvent.mouseEnter(zone);
    await waitFor(() =>
      expect(container.querySelector(".dpb-panel")).not.toBeNull(),
    );
    expect(container.querySelector(".dpb-b-body")).toBeNull();
    expect(
      container.querySelector('[data-testid="dpb-fold-triangle"]'),
    ).not.toBeNull();

    fireEvent.click(
      container.querySelector('[data-testid="dpb-fold-triangle"]')!,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360b2").collapsed,
      ).toBe(false),
    );
    expect(container.querySelector(".dpb-b-body")).not.toBeNull();
    expect(
      container.querySelector('[data-testid="dpb-managed-dates"]'),
    ).not.toBeNull();
  });

  it("有用户字段：默认展开（非折叠、无哨兵）", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-c2360c"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360c").collapsed,
      ).toBe(false),
    );
    expect(
      useDocPropertyPanelStore.getState().docState("tab-c2360c").fullyHidden,
    ).toBe(false);
    expect(container.querySelector(".dpb-panel")).not.toBeNull();
    expect(container.querySelector(".dpb-b-body")).not.toBeNull();
    expect(container.querySelectorAll('[data-testid="dpb-row"]')).toHaveLength(
      2,
    );
    expect(
      container.querySelector('[data-testid="dpb-reveal-zone"]'),
    ).toBeNull();
  });

  it("手动展开后切预览 / 编辑模式仍展开", async () => {
    const { container, rerender } = render(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360d"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360d").fullyHidden,
      ).toBe(true),
    );
    // 滑入显现 → 手动展开，写入「手动展开」标记。
    fireEvent.mouseEnter(
      container.querySelector('[data-testid="dpb-reveal-zone"]')!,
    );
    fireEvent.click(
      container.querySelector('[data-testid="dpb-fold-triangle"]')!,
    );
    expect(
      useDocPropertyPanelStore.getState().docState("tab-c2360d").collapsed,
    ).toBe(false);

    rerender(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="preview"
        docKey="tab-c2360d"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360d").fullyHidden,
      ).toBe(false),
    );
    expect(container.querySelector(".dpb-panel")).not.toBeNull();

    rerender(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360d"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360d").fullyHidden,
      ).toBe(false),
    );
    expect(container.querySelector(".dpb-panel")).not.toBeNull();
    expect(
      useDocPropertyPanelStore.getState().docState("tab-c2360d").collapsed,
    ).toBe(false);
  });

  it("手动折叠后切模式仍折叠", async () => {
    const { rerender } = render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-c2360e"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360e").collapsed,
      ).toBe(false),
    );
    fireEvent.click(
      document.querySelector('[data-testid="dpb-fold-triangle"]')!,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360e").collapsed,
      ).toBe(true),
    );

    rerender(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="preview"
        docKey="tab-c2360e"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360e").collapsed,
      ).toBe(true),
    );

    rerender(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-c2360e"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360e").collapsed,
      ).toBe(true),
    );
  });

  it("切换文档按新文档字段数重新判定（手动标记缺失）", async () => {
    const { rerender } = render(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360f"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360f").collapsed,
      ).toBe(true),
    );

    // 切到有字段文档：默认展开。
    rerender(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-c2360g"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360g").collapsed,
      ).toBe(false),
    );

    // 切回仅日期文档：重新默认折叠。
    rerender(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-c2360h"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-c2360h").collapsed,
      ).toBe(true),
    );
  });
});

describe("DocPropertyBar 隐藏态恢复入口（#2617）", () => {
  afterEach(() => {
    cleanup();
    resetPanel();
  });

  it("隐藏态不渲染面板，只渲染右缘恢复条", () => {
    useDocPropertyPanelStore.getState().setHidden("tab-r4-reopen", true);
    const { container } = render(
      <DocPropertyBar content={DOC} mode="edit" docKey="tab-r4-reopen" />,
    );
    expect(container.querySelector(".dpb-panel")).toBeNull();
    const reopen = container.querySelector<HTMLButtonElement>(
      '[data-testid="dpb-reopen"]',
    );
    expect(reopen).not.toBeNull();
    expect(reopen!.getAttribute("aria-label")).toBe("显示文档属性");
  });

  it("点击恢复条显示面板，且不聚焦正文（不抢光标）", async () => {
    useDocPropertyPanelStore.getState().setHidden("tab-r4-reopen2", true);
    const { container } = render(
      <DocPropertyBar content={DOC} mode="edit" docKey="tab-r4-reopen2" />,
    );
    const reopen = container.querySelector<HTMLButtonElement>(
      '[data-testid="dpb-reopen"]',
    )!;
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(reopen);
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-r4-reopen2").hidden,
      ).toBe(false),
    );
    expect(container.querySelector(".dpb-panel")).not.toBeNull();
    // 恢复入口只切显隐，不调用 focus（光标留在正文）。
    expect(focusSpy).not.toHaveBeenCalled();
    focusSpy.mockRestore();
  });
});

describe("DocPropertyBar 双击标题行切换折叠（#2720）", () => {
  beforeEach(() => {
    localStorage.clear();
    editorRefs.activeView = { dispatch: () => {}, focus: () => {} };
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("双击标题行文字折叠，再双击展开", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-2720a"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720a").collapsed,
      ).toBe(false),
    );
    const title = container.querySelector(".dpb-b-title")!;
    fireEvent.doubleClick(title);
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720a").collapsed,
      ).toBe(true),
    );
    expect(container.querySelector(".dpb-b-body")).toBeNull();

    fireEvent.doubleClick(container.querySelector(".dpb-b-title")!);
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720a").collapsed,
      ).toBe(false),
    );
    expect(container.querySelector(".dpb-b-body")).not.toBeNull();
  });

  it("双击标题行空白区同样切换", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-2720b"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720b").collapsed,
      ).toBe(false),
    );
    const head = container.querySelector(".dpb-b-head")!;
    // 空白区 = 标题行内非控件子节点（head 自身）。
    fireEvent.doubleClick(head);
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720b").collapsed,
      ).toBe(true),
    );
  });

  it("双击更多按钮不触发标题行折叠切换", async () => {
    const { container } = render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-2720c"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-2720c").collapsed,
      ).toBe(false),
    );
    const more = container.querySelector('[data-testid="dpb-more"]')!;
    fireEvent.click(more);
    // 更多按钮自身 onClick 打开菜单；标题行 capture 因控件排除不切换折叠。
    expect(
      useDocPropertyPanelStore.getState().docState("tab-2720c").collapsed,
    ).toBe(false);
    expect(
      document.querySelector('[data-testid="dpb-more-menu"]'),
    ).not.toBeNull();
  });
});

describe("DocPropertyBar 分屏跨格隔离（#2719）", () => {
  beforeEach(() => {
    localStorage.clear();
    editorRefs.activeView = { dispatch: () => {}, focus: () => {} };
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("A 格折叠不影响 B 格展开（per-doc 状态）", async () => {
    const a = render(
      <DocPropertyBar
        content={COLLAPSE_DATES_DOC}
        mode="edit"
        docKey="tab-split-a"
        panelId="pane-a"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-split-a").fullyHidden,
      ).toBe(true),
    );
    // A 格手动展开再折叠，写手动标记。
    fireEvent.mouseEnter(
      a.container.querySelector('[data-testid="dpb-reveal-zone"]')!,
    );
    fireEvent.click(
      a.container.querySelector('[data-testid="dpb-fold-triangle"]')!,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-split-a").collapsed,
      ).toBe(false),
    );
    fireEvent.click(
      a.container.querySelector('[data-testid="dpb-fold-triangle"]')!,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-split-a").collapsed,
      ).toBe(true),
    );

    // B 格（有字段文档）默认展开，不受 A 格折叠影响。
    render(
      <DocPropertyBar
        content={COLLAPSE_USER_DOC}
        mode="edit"
        docKey="tab-split-b"
        panelId="pane-b"
      />,
    );
    await waitFor(() =>
      expect(
        useDocPropertyPanelStore.getState().docState("tab-split-b").collapsed,
      ).toBe(false),
    );
    expect(
      useDocPropertyPanelStore.getState().docState("tab-split-b").collapsed,
    ).toBe(false);
    // A 格仍折叠（无字段体）。
    expect(a.container.querySelector(".dpb-b-body")).toBeNull();
  });
});

const RESTART_DOC_PATH = "/Users/test/restart-fields.md";

const RESTART_DOC = `---
labels:
  - 甲
choice:
  - 一
  - 二
---

# 正文
`;

/**
 * #2078 渐进式恢复：重启先建 `content: ""` 的骨架页签，真实路径作 docId，
 * 内容异步回填。骨架期 parsed.fields 为空，若此时剪枝类型覆盖（#1045），
 * 刚读回的标签 / 多选类型会被删掉并写回 localStorage，表现为重启后类型
 * 回落为列表 / 数组。空内容阶段必须不剪枝。
 */
describe("DocPropertyBar 渐进式恢复不剪除类型覆盖（#2078）", () => {
  beforeEach(() => {
    localStorage.clear();
    editorRefs.activeView = { dispatch: () => {}, focus: () => {} };
  });

  afterEach(() => {
    cleanup();
    resetPanel();
    localStorage.clear();
    editorRefs.activeView = null;
  });

  it("骨架期（content 为空）不剪除已存类型覆盖", async () => {
    writeDocFieldTypes(RESTART_DOC_PATH, {
      labels: "tags",
      choice: "multiselect",
    });

    render(
      <DocPropertyBar
        content=""
        mode="edit"
        docId={RESTART_DOC_PATH}
        docKey="tab-restart"
      />,
    );

    // 挂载效应已把 localStorage 读回内存；剪枝效应若在空内容期执行会立刻
    // 清空并写回，故等一拍再断言。
    await waitFor(() =>
      expect(readDocFieldTypes(RESTART_DOC_PATH)).toEqual({
        labels: "tags",
        choice: "multiselect",
      }),
    );
  });

  it("内容回填后按覆盖类型渲染，且覆盖仍完整", async () => {
    writeDocFieldTypes(RESTART_DOC_PATH, {
      labels: "tags",
      choice: "multiselect",
    });

    const { container, rerender } = render(
      <DocPropertyBar
        content=""
        mode="edit"
        docId={RESTART_DOC_PATH}
        docKey="tab-restart"
      />,
    );
    rerender(
      <DocPropertyBar
        content={RESTART_DOC}
        mode="edit"
        docId={RESTART_DOC_PATH}
        docKey="tab-restart"
      />,
    );

    // labels 声明为 tags：编辑态渲染标签编辑器（胶囊 + 标签输入入口）。
    const labelsRow = container.querySelector('[data-key="labels"]')!;
    expect(labelsRow).not.toBeNull();
    expect(labelsRow.querySelectorAll(".dpb-tag")).toHaveLength(1);
    expect(
      labelsRow.querySelector('[data-testid="dpb-chip-value"]'),
    ).not.toBeNull();

    // choice 声明为 multiselect：编辑态渲染多选编辑器（选项胶囊 + 输入入口）。
    const choiceRow = container.querySelector('[data-key="choice"]')!;
    expect(choiceRow).not.toBeNull();
    expect(choiceRow.querySelectorAll(".dpb-opt-chip")).toHaveLength(2);
    expect(
      choiceRow.querySelector('[data-testid="dpb-chip-value"]'),
    ).not.toBeNull();

    expect(readDocFieldTypes(RESTART_DOC_PATH)).toEqual({
      labels: "tags",
      choice: "multiselect",
    });
  });

  it("内容非空后仍剪除已删字段的失效覆盖（#1045 行为不回退）", async () => {
    writeDocFieldTypes(RESTART_DOC_PATH, {
      labels: "tags",
      choice: "multiselect",
      gone: "tags",
    });

    const { rerender } = render(
      <DocPropertyBar
        content=""
        mode="edit"
        docId={RESTART_DOC_PATH}
        docKey="tab-restart"
      />,
    );
    rerender(
      <DocPropertyBar
        content={RESTART_DOC}
        mode="edit"
        docId={RESTART_DOC_PATH}
        docKey="tab-restart"
      />,
    );

    await waitFor(() =>
      expect(readDocFieldTypes(RESTART_DOC_PATH)).toEqual({
        labels: "tags",
        choice: "multiselect",
      }),
    );
  });
});
