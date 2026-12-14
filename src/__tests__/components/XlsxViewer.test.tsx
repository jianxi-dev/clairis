import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import XlsxViewer, {
  type XlsxSheet,
} from "../../components/Content/XlsxViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

/** 构造受控工作表（字段与 Rust XlsxSheet camelCase 对齐）。 */
const SHEET = (name: string, rows: string[][]): XlsxSheet => ({
  name,
  rows: rows.map((row, r) => ({
    cells: row.map((value, c) => ({
      reference: `${String.fromCharCode(65 + c)}${r + 1}`,
      value,
      kind: "text" as const,
    })),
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
      expect(container.querySelector("table")).not.toBeNull();
    });
    expect(container.textContent).toContain("Sheet1");
    const cells = Array.from(container.querySelectorAll("td")).map(
      (td) => td.textContent,
    );
    expect(cells).toEqual(["姓名", "张三"]);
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
      expect(container.querySelector("table")).not.toBeNull();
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

  it("无路径显示占位，不发起读取", async () => {
    const { container } = render(<XlsxViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
