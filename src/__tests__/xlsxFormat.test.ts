import { describe, expect, it } from "vitest";
import {
  excelSerialToDateString,
  excelSerialToDateTimeString,
  colorToCss,
  formatXlsxCell,
  type XlsxNumberFormat,
} from "../lib/xlsxFormat";

const fmt = (
  formatCode: string,
  kind: XlsxNumberFormat["kind"],
  formatId = 0,
): XlsxNumberFormat => ({ formatId, formatCode, kind });

describe("excel 序列号换算", () => {
  it("46336 → 2026-11-10", () => {
    expect(excelSerialToDateString(46336)).toBe("2026-11-10");
  });

  it("1 → 1900-01-01（1900 日期系统）", () => {
    expect(excelSerialToDateString(1)).toBe("1900-01-01");
  });

  it("60 → 1900-02-28（不存在的 1900-02-29 修正）", () => {
    expect(excelSerialToDateString(60)).toBe("1900-02-28");
  });

  it("日期时间含小数部分", () => {
    expect(excelSerialToDateTimeString(46336.60416666666)).toBe(
      "2026-11-10 14:30:00",
    );
  });

  it("非法序列号返回 null", () => {
    expect(excelSerialToDateString(0)).toBeNull();
    expect(excelSerialToDateString(-1)).toBeNull();
    expect(excelSerialToDateString(Number.NaN)).toBeNull();
  });
});

describe("formatXlsxCell 数字格式", () => {
  it("常规格式原样呈现数值", () => {
    expect(
      formatXlsxCell({ value: "1234.5", format: fmt("General", "general") }),
    ).toBe("1234.5");
  });

  it("整数千分位 #,##0", () => {
    expect(
      formatXlsxCell({ value: "1234", format: fmt("#,##0", "thousands") }),
    ).toBe("1,234");
  });

  it("千分位 + 2 位小数 #,##0.00", () => {
    expect(
      formatXlsxCell({
        value: "1234.567",
        format: fmt("#,##0.00", "thousands"),
      }),
    ).toBe("1,234.57");
  });

  it("百分比 0.00%", () => {
    expect(
      formatXlsxCell({ value: "0.8567", format: fmt("0.00%", "percent") }),
    ).toBe("85.67%");
  });

  it('货币 "¥"#,##0.00', () => {
    expect(
      formatXlsxCell({
        value: "1234.567",
        format: fmt('"¥"#,##0.00', "currency"),
      }),
    ).toBe("¥1,234.57");
  });

  it("负货币保留符号", () => {
    expect(
      formatXlsxCell({
        value: "-1234.567",
        format: fmt('"¥"#,##0.00', "currency"),
      }),
    ).toBe("-¥1,234.57");
  });

  it("小数 0.00", () => {
    expect(
      formatXlsxCell({ value: "1234.567", format: fmt("0.00", "decimal") }),
    ).toBe("1234.57");
  });

  it("整数 0", () => {
    expect(formatXlsxCell({ value: "1234", format: fmt("0", "integer") })).toBe(
      "1234",
    );
  });

  it("文本格式原样呈现", () => {
    expect(formatXlsxCell({ value: "abc", format: fmt("@", "text") })).toBe(
      "abc",
    );
  });

  it("非数值格原样呈现", () => {
    expect(
      formatXlsxCell({ value: "张三", format: fmt("0.00", "decimal") }),
    ).toBe("张三");
  });

  it("空值返回空串", () => {
    expect(formatXlsxCell({ value: "", format: fmt("0.00", "decimal") })).toBe(
      "",
    );
  });
});

describe("formatXlsxCell 日期格式", () => {
  it("优先用 Rust 预换算 dateValue", () => {
    expect(
      formatXlsxCell({
        value: "46336",
        format: fmt("yyyy-mm-dd", "date", 166),
        dateValue: "2026-11-10",
      }),
    ).toBe("2026-11-10");
  });

  it("缺 dateValue 时按序列号换算", () => {
    expect(
      formatXlsxCell({
        value: "46336",
        format: fmt("yyyy-mm-dd", "date", 166),
      }),
    ).toBe("2026-11-10");
  });

  it("日期时间格式", () => {
    expect(
      formatXlsxCell({
        value: "46336.60416666666",
        format: fmt("yyyy-mm-dd hh:mm:ss", "dateTime", 167),
      }),
    ).toBe("2026-11-10 14:30:00");
  });

  it("非序列号的日期格回落原文", () => {
    expect(
      formatXlsxCell({ value: "不是日期", format: fmt("yyyy-mm-dd", "date") }),
    ).toBe("不是日期");
  });
});

describe("colorToCss 颜色解析", () => {
  it("主题色（Office 调色板）、索引色、RGB 均解析", () => {
    expect(colorToCss({ type: "theme", theme: 4 })).toBe("rgb(91, 155, 213)");
    expect(colorToCss({ type: "theme", theme: 0 })).toBe("rgb(255, 255, 255)");
    expect(colorToCss({ type: "indexed", indexed: 8 })).toBe("rgb(0, 0, 0)");
    expect(colorToCss({ type: "indexed", indexed: 64 })).toBeNull();
    expect(colorToCss({ type: "rgb", rgb: "FFFF0000" })).toBe("rgb(255, 0, 0)");
  });

  it("tint 在 HLS 明度上提亮", () => {
    const tinted = colorToCss({ type: "theme", theme: 4, tint: 0.4 });
    expect(tinted).toMatch(/^rgb\(/);
    expect(tinted).not.toBe("rgb(91, 155, 213)");
  });
});
