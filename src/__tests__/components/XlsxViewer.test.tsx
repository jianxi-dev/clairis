import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import XlsxViewer, {
  type XlsxCell,
  type XlsxSheet,
} from "../../components/Content/XlsxViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

const cell = (
  reference: string,
  value: string,
  kind: XlsxCell["kind"] = "text",
  extra: Partial<XlsxCell> = {},
): XlsxCell => ({ reference, value, kind, ...extra });

/** 构造受控工作表（字段与 Rust XlsxSheet camelCase 对齐）。 */
const SHEET = (name: string, rows: string[][]): XlsxSheet => ({
  name,
  rows: rows.map((row, r) => ({
    cells: row.map((value, c) =>
      cell(`${String.fromCharCode(65 + c)}${r + 1}`, value),
    ),
    rowIndex: r + 1,
    hidden: false,
  })),
});

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("XlsxViewer 只读渲染", () => {
  it("渲染当前 sheet 名 / 行 / 单元格格值", async () => {
    invokeMock.mockResolvedValue([SHEET("Sheet1", [["姓名"], ["张三"]])]);
    const { container } = render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    expect(container.textContent).toContain("Sheet1");
    const cells = Array.from(
      container.querySelectorAll('[data-testid="xlsx-cell"]'),
    ).map((td) => td.textContent);
    expect(cells).toEqual(["姓名", "张三"]);
  });

  it("调用 read_xlsx_model（保真模型命令）", async () => {
    invokeMock.mockResolvedValue([SHEET("Sheet1", [["A1"]])]);
    render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("read_xlsx_model", {
        path: "/tmp/a.xlsx",
      });
    });
  });

  it("多 sheet 顶部切换，点 tab 换表", async () => {
    invokeMock.mockResolvedValue([
      SHEET("一", [["A1", "甲"]]),
      SHEET("二", [["A1", "乙"]]),
    ]);
    const { container, getByTestId } = render(
      <XlsxViewer filePath="/tmp/a.xlsx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="xlsx-sheet-tab"]'),
      ).toHaveLength(2);
    });
    expect(container.textContent).toContain("甲");
    const tabs = Array.from(
      getByTestId("xlsx-sheet-tabs").querySelectorAll("button"),
    );
    fireEvent.click(tabs[1]);
    await waitFor(() => {
      expect(container.textContent).toContain("乙");
    });
    expect(container.textContent).not.toContain("甲");
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue([SHEET("S", [["A1", "值"]])]);
    const { container } = render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空表格显示空态提示", async () => {
    invokeMock.mockResolvedValue([]);
    const { container } = render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("空表格");
    });
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 Excel 表格（缺少 xl/workbook.xml）",
    );
    const { container } = render(<XlsxViewer filePath="/tmp/bad.xlsx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Excel 表格");
    });
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<XlsxViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("XlsxViewer 虚拟网格", () => {
  it("大表只渲染可视区间 + 缓冲（DOM 有界）", async () => {
    const rows = Array.from({ length: 1000 }, (_, r) => [
      `行${r + 1}`,
      String(r),
    ]);
    invokeMock.mockResolvedValue([SHEET("大表", rows)]);
    const { container } = render(<XlsxViewer filePath="/tmp/big.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const rendered = container.querySelectorAll(
      '[data-testid="xlsx-row"]',
    ).length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(1000);
  });

  it("隐藏行不渲染", async () => {
    const sheet = SHEET("S", [["可见"], ["隐藏"], ["可见2"]]);
    sheet.rows[1].hidden = true;
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    expect(container.textContent).toContain("可见");
    expect(container.textContent).toContain("可见2");
    expect(container.textContent).not.toContain("隐藏");
  });

  it("数字格式显示值：千分位 / 百分比 / 货币 / 日期", async () => {
    const mk = (ref: string, value: string, code: string, kind: string) =>
      cell(ref, value, "number", {
        style: {
          numberFormat: {
            formatId: 0,
            formatCode: code,
            kind: kind as never,
          },
        },
      });
    const sheet: XlsxSheet = {
      name: "F",
      rows: [
        {
          cells: [mk("A1", "1234.567", "#,##0.00", "thousands")],
          rowIndex: 1,
          hidden: false,
        },
        {
          cells: [mk("A2", "0.8567", "0.00%", "percent")],
          rowIndex: 2,
          hidden: false,
        },
        {
          cells: [mk("A3", "1234.567", '"¥"#,##0.00', "currency")],
          rowIndex: 3,
          hidden: false,
        },
        {
          cells: [
            cell("A4", "46336", "number", {
              dateValue: "2026-11-10",
              style: {
                numberFormat: {
                  formatId: 166,
                  formatCode: "yyyy-mm-dd",
                  kind: "date",
                },
              },
            }),
          ],
          rowIndex: 4,
          hidden: false,
        },
      ],
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/f.xlsx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("1,234.57");
    });
    expect(container.textContent).toContain("85.67%");
    expect(container.textContent).toContain("¥1,234.57");
    expect(container.textContent).toContain("2026-11-10");
  });

  it("合并单元格：被合并格不渲染，主格跨列", async () => {
    const sheet = SHEET("M", [
      ["主", "被合并"],
      ["次", "行"],
    ]);
    sheet.merges = [{ range: "A1:B1" }];
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/m.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    // B1 被合并，不渲染。
    expect(
      container.querySelector('[data-testid="xlsx-cell"][title="B1"]'),
    ).toBeNull();
    // A1 主格带跨列（占 A、B 两列轨道）。
    const a1 = container.querySelector(
      '[data-testid="xlsx-cell"][title="A1"]',
    ) as HTMLElement;
    expect(a1.style.gridColumnStart).toBe("1");
    expect(a1.style.gridColumnEnd).toBe("3");
  });

  it("稀疏行：单元格按 reference 列号落位，不左移", async () => {
    const sheet: XlsxSheet = {
      name: "Sparse",
      rows: [
        {
          cells: [cell("C2", "丙")],
          rowIndex: 2,
          hidden: false,
        },
      ],
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/sparse.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const cells = Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid="xlsx-cell"]'),
    );
    expect(cells).toHaveLength(3);
    expect(cells[2].textContent).toBe("丙");
    expect(cells[2].style.gridColumnStart).toBe("3");
  });

  it("自定义行高按 pt→px 换算（OOXML ht 为 pt）", async () => {
    const sheet = SHEET("H", [["高行"], ["默认"], ["布局行"]]);
    sheet.rows[0].height = 36;
    sheet.rowHeights = [{ row: 3, height: 24, hidden: false }];
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/h.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid="xlsx-row"]'),
    );
    expect(rows[0].style.height).toBe("48px");
    // 默认行高 20px 的行按内容单行撑到 26px（自动行高）。
    expect(rows[1].style.height).toBe("26px");
    expect(parseFloat(rows[2].style.height)).toBeCloseTo(32, 2);
  });

  it("纵向合并：主格按合并区总行高铺高，被合并行不重复渲染", async () => {
    const sheet = SHEET("V", [
      ["合并", "右1"],
      ["", "右2"],
      ["", "右3"],
    ]);
    sheet.merges = [{ range: "A1:A3" }];
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/v.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    expect(container.querySelector('[title="A2"]')).toBeNull();
    expect(container.querySelector('[title="A3"]')).toBeNull();
    const a1 = container.querySelector('[title="A1"]') as HTMLElement;
    // 三行各 26px（默认 20px 按单行内容撑开），纵向合并主格铺满三行总高。
    expect(a1.style.height).toBe("78px");
    expect(container.querySelector('[title="B3"]')).not.toBeNull();
  });

  it("自动行高：按内容撑开、超大空白行收缩；未声明换行的超长文本保持单行裁切", async () => {
    const sheet: XlsxSheet = {
      name: "Auto",
      rows: [
        { cells: [cell("A1", "短")], rowIndex: 1, height: 400, hidden: false },
        {
          cells: [cell("A2", "中等长度文本六字")],
          rowIndex: 2,
          hidden: false,
        },
        {
          cells: [cell("A3", "很长的文本".repeat(10))],
          rowIndex: 3,
          hidden: false,
        },
      ],
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/auto.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-testid="xlsx-row"]'),
    );
    // 400pt（≈533px）的空白大行收敛到内容单行高度。
    expect(rows[0].style.height).toBe("26px");
    // 未声明换行的中等文本自动折 3 行并撑高行。
    expect(parseFloat(rows[1].style.height)).toBeGreaterThan(48);
    const a3 = container.querySelector('[title="A3"]') as HTMLElement;
    expect(rows[2].style.height).toBe("26px");
    expect(a3.style.whiteSpace).toBe("nowrap");
  });

  it("列宽可拖拽调整：拖动分隔手柄改变列宽并重新排版", async () => {
    invokeMock.mockResolvedValue([SHEET("W", [["甲", "乙"]])]);
    const { container, getAllByTestId } = render(
      <XlsxViewer filePath="/tmp/w.xlsx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const firstColumnWidth = () =>
      parseFloat(
        (
          container.querySelector('[data-testid="xlsx-row"]') as HTMLElement
        ).style.gridTemplateColumns.split(" ")[0],
      );
    expect(firstColumnWidth()).toBeCloseTo(64.01, 2);
    const handle = getAllByTestId("xlsx-col-resizer")[0];
    fireEvent.pointerDown(handle, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 160 });
    fireEvent.pointerUp(window, { clientX: 160 });
    await waitFor(() => {
      expect(firstColumnWidth()).toBeCloseTo(124, 2);
    });
  });

  it("主题色：表头主题填充/白字落地，正文索引黑字用阅读主题墨色", async () => {
    const header = cell("A1", "表头", "text", {
      style: {
        fill: {
          pattern: "solid",
          fgColor: { type: "theme", theme: 4 },
        },
        font: {
          name: "宋体",
          size: 10,
          bold: true,
          italic: false,
          color: { type: "theme", theme: 0 },
        },
      },
    });
    const body = cell("B1", "正文", "text", {
      style: {
        font: {
          name: "宋体",
          size: 10,
          bold: false,
          italic: false,
          color: { type: "indexed", indexed: 8 },
        },
      },
    });
    invokeMock.mockResolvedValue([
      {
        name: "Theme",
        rows: [{ cells: [header, body], rowIndex: 1, hidden: false }],
      },
    ]);
    const { container } = render(<XlsxViewer filePath="/tmp/theme.xlsx" />);
    await waitFor(() => {
      expect(container.querySelector('[title="A1"]')).not.toBeNull();
    });
    const a1 = container.querySelector('[title="A1"]') as HTMLElement;
    const b1 = container.querySelector('[title="B1"]') as HTMLElement;
    expect(a1.style.backgroundColor).toBe("rgb(91, 155, 213)");
    expect(a1.style.color).toBe("rgb(255, 255, 255)");
    expect(b1.style.color).toContain("var(--viewer-ink)");
  });

  it("超限 fail-closed：整体失败 + 告警，无表格渲染", async () => {
    const cols = 500;
    const rows = 300;
    const sheet: XlsxSheet = {
      name: "Big",
      rows: Array.from({ length: rows }, (_, r) => ({
        cells: Array.from({ length: cols }, (_, c) =>
          cell(`${String.fromCharCode(65 + c)}${r + 1}`, "x"),
        ),
        rowIndex: r + 1,
        hidden: false,
      })),
      cols: Array.from({ length: cols }, (_, c) => ({
        min: c + 1,
        max: c + 1,
        width: 10,
        hidden: false,
      })),
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/over.xlsx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("超出渲染上限");
    });
    expect(container.querySelector('[data-testid="xlsx-table"]')).toBeNull();
  });
});

describe("XlsxViewer 缩放与全高列宽手柄", () => {
  it("列宽手柄不再内联限高（覆盖全部行）；缩放后拖拽按缩放比例折算", async () => {
    invokeMock.mockResolvedValue([
      SHEET("Z", [
        ["甲", "乙"],
        ["丙", "丁"],
        ["戊", "己"],
      ]),
    ]);
    const { container, getAllByTestId, getByTestId } = render(
      <XlsxViewer filePath="/tmp/zoom.xlsx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    const handle = getAllByTestId("xlsx-col-resizer")[0] as HTMLElement;
    // 手柄高度由 CSS 撑满网格（top:0; bottom:0），不再写死成冻结行 / 首行高度。
    expect(handle.style.height).toBe("");
    const grid = container.querySelector(
      '[data-testid="xlsx-table"]',
    ) as HTMLElement;
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      expect(parseFloat(grid.style.zoom)).toBeCloseTo(1.1, 2);
    });
    expect(getByTestId("viewer-zoom-value").textContent).toBe("110%");
    // 可见缩放 110px 对应基础列宽 +100px。
    fireEvent.pointerDown(handle, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 210 });
    fireEvent.pointerUp(window, { clientX: 210 });
    await waitFor(() => {
      const first = (
        container.querySelector('[data-testid="xlsx-row"]') as HTMLElement
      ).style.gridTemplateColumns.split(" ")[0];
      expect(parseFloat(first)).toBeCloseTo(164, 2);
    });
  });

  it("宽列定义 max=16384 不撑开网格：按单元格最大列收敛到 9 列", async () => {
    // 真实样本（OA系统投产计划0918.xlsx）含 <col min="10" max="16384" width="9"/>
    // 与 A1:I142 数据；列定义只描述宽度，不参与列数计算。
    const cells = Array.from({ length: 9 }, (_, c) =>
      cell(`${String.fromCharCode(65 + c)}1`, `v${c}`),
    );
    const sheet: XlsxSheet = {
      name: "Wide",
      rows: [{ cells, rowIndex: 1, hidden: false }],
      cols: [{ min: 10, max: 16_384, width: 9, hidden: false }],
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/wide.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-table"]'),
      ).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="xlsx-col-resizer"]'),
    ).toHaveLength(9);
    const row = container.querySelector(
      '[data-testid="xlsx-row"]',
    ) as HTMLElement;
    expect(row.style.gridTemplateColumns.split(" ")).toHaveLength(9);
  });

  it("空表回落到默认列数（20），列定义不参与列数计算", async () => {
    const sheet: XlsxSheet = {
      name: "Empty",
      rows: [{ cells: [], rowIndex: 1, hidden: false }],
      cols: [{ min: 1, max: 16_384, hidden: false }],
    };
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(
      <XlsxViewer filePath="/tmp/empty-cols.xlsx" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xlsx-row"]'),
      ).not.toBeNull();
    });
    expect(
      container.querySelectorAll('[data-testid="xlsx-col-resizer"]'),
    ).toHaveLength(20);
  });

  it("放大后虚拟区间仍按缩放折算滚动位置（滚动不跳行）", async () => {
    const rows = Array.from({ length: 400 }, (_, r) => [
      `A${r + 1}`,
      `B${r + 1}`,
    ]);
    invokeMock.mockResolvedValue([SHEET("Long", rows)]);
    const { container } = render(<XlsxViewer filePath="/tmp/long.xlsx" />);
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-testid="xlsx-row"]').length,
      ).toBeGreaterThan(0);
    });
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      const grid = container.querySelector(
        '[data-testid="xlsx-table"]',
      ) as HTMLElement;
      expect(parseFloat(grid.style.zoom)).toBeCloseTo(1.1, 2);
    });
    const scroller = container.querySelector(
      '[data-testid="xlsx-grid-scroll"]',
    ) as HTMLElement;
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: 600,
    });
    scroller.scrollTop = 2200; // 视觉像素；除 1.1 后约 2000 基础像素 → 约 100 行后
    fireEvent.scroll(scroller);
    await waitFor(() => {
      const cellRefs = Array.from(
        container.querySelectorAll<HTMLElement>('[data-testid="xlsx-cell"]'),
      ).map((el) => el.title);
      expect(cellRefs.some((t) => /^A\d+$/.test(t))).toBe(true);
    });
    const firstRow = container.querySelector(
      '[data-testid="xlsx-row"]',
    ) as HTMLElement;
    const top = parseFloat(firstRow.style.top);
    // 缩放 1.1 时 scrollTop=2200 对应基础滚动 2000px；渲染区间应覆盖该基础偏移。
    expect(top).toBeLessThanOrEqual(2000);
    expect(top + parseFloat(firstRow.style.height) * 40).toBeGreaterThan(2000);
  });
});
