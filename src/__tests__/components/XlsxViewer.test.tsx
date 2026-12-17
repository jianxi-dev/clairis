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
      expect(container.querySelector('[data-testid="xlsx-table"]')).not.toBeNull();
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
      expect(container.querySelector('[data-testid="xlsx-table"]')).not.toBeNull();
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
      expect(container.querySelector('[data-testid="xlsx-table"]')).not.toBeNull();
    });
    const rendered = container.querySelectorAll('[data-testid="xlsx-row"]').length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(1000);
  });

  it("隐藏行不渲染", async () => {
    const sheet = SHEET("S", [["可见"], ["隐藏"], ["可见2"]]);
    sheet.rows[1].hidden = true;
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/a.xlsx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="xlsx-table"]')).not.toBeNull();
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
    const sheet = SHEET("M", [["主", "被合并"], ["次", "行"]]);
    sheet.merges = [{ range: "A1:B1" }];
    invokeMock.mockResolvedValue([sheet]);
    const { container } = render(<XlsxViewer filePath="/tmp/m.xlsx" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="xlsx-table"]')).not.toBeNull();
    });
    // B1 被合并，不渲染。
    expect(
      container.querySelector('[data-testid="xlsx-cell"][title="B1"]'),
    ).toBeNull();
    // A1 主格带跨列。
    const a1 = container.querySelector(
      '[data-testid="xlsx-cell"][title="A1"]',
    ) as HTMLElement;
    expect(a1.style.gridColumn).toBe("span 2");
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
