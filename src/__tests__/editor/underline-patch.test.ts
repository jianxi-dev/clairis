/**
 * 下划线补丁回归（2026-12-07 反馈 #17 / #18）。
 *
 * #17：恢复默认一次按下即移除整个 `<u>`，不再先回落黑线。
 * #18：选区横跨已有 `<u>` 与新文字时，新设置应用到每个相交 `<u>` 并包裹未覆盖段。
 */
import { describe, expect, it } from "vitest";
import {
  scanUnderlineCurrent,
  underlinePatchText,
} from "../../editors/orchestration/floating-toolbar";

describe("下划线补丁（#17 / #18）", () => {
  it("恢复默认一次按下即移除整个 <u>", () => {
    const doc = '<u style="text-decoration-color:#f0000e">正文</u>';
    expect(underlinePatchText(doc, 0, doc.length, "restore")).toBe("正文");
  });

  it("恢复默认移除多个相交 <u>", () => {
    const doc = "<u>甲</u>乙<u>丙</u>";
    expect(underlinePatchText(doc, 0, doc.length, "restore")).toBe("甲乙丙");
  });

  it("混合选区：已有 <u> 改色 + 未覆盖段包裹", () => {
    const doc = "<u>旧</u>新";
    const next = underlinePatchText(doc, 0, doc.length, {
      color: "#f0000e",
    });
    expect(next).toContain(
      '<u style="text-decoration-color:#f0000e;--u-color:#f0000e">旧</u>',
    );
    expect(next).toContain(
      '<u style="text-decoration-color:#f0000e;--u-color:#f0000e">新</u>',
    );
  });

  it("未命中 <u> 时整段包裹", () => {
    const doc = "正文";
    expect(underlinePatchText(doc, 0, 2, { style: "wavy" })).toBe(
      '<u style="text-decoration-style:wavy">正文</u>',
    );
  });

  it("选区只覆盖部分 <u> 时仍改写该 <u>", () => {
    const doc = '<u style="text-decoration-color:#f0000e">正文</u>';
    const next = underlinePatchText(doc, 3, 5, { color: "#419e34" });
    expect(next).toBe(
      '<u style="text-decoration-color:#419e34;--u-color:#419e34">正文</u>',
    );
  });

  it("前导未覆盖段不再产生孤立 </u>", () => {
    const doc = "新<u>旧</u>";
    const next = underlinePatchText(doc, 0, doc.length, {
      color: "#f0000e",
    });
    const open = '<u style="text-decoration-color:#f0000e;--u-color:#f0000e">';
    expect(next).toBe(`${open}新</u>${open}旧</u>`);
  });

  it("前导/中段/尾随空隙都各自成对包裹，标签平衡", () => {
    const doc = "甲<u>乙</u>丙<u>丁</u>戊";
    const next = underlinePatchText(doc, 0, doc.length, {
      color: "#f0000e",
    });
    const open = '<u style="text-decoration-color:#f0000e;--u-color:#f0000e">';
    expect(next).toBe(
      `${open}甲</u>${open}乙</u>${open}丙</u>${open}丁</u>${open}戊</u>`,
    );
    expect(balanceOf(next)).toBe(true);
  });

  it("每个 </u> 都有匹配的 <u>（无孤立闭合）", () => {
    const samples = [
      "新<u>旧</u>",
      "甲<u>乙</u>丙<u>丁</u>戊",
      "<u>甲</u>乙<u>丙</u>",
      "甲<u>乙</u>丙",
    ];
    for (const doc of samples) {
      const next = underlinePatchText(doc, 0, doc.length, {
        color: "#f0000e",
      });
      expect(balanceOf(next)).toBe(true);
    }
  });
});

describe("scanUnderlineCurrent（#2727 面板选中态）", () => {
  it("裸 <u> 选区读出默认实线", () => {
    const doc = "<u>正文</u>";
    expect(scanUnderlineCurrent(doc, 0, doc.length)).toEqual({ style: "solid" });
  });

  it("带 style 的 <u> 读出该线型与线色", () => {
    const doc = '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">正文</u>';
    expect(scanUnderlineCurrent(doc, 0, doc.length)).toEqual({
      style: "wavy",
      color: "#f0000e",
    });
  });

  it("无 <u> 的选区回落默认实线（#2727：打开面板默认选中实线）", () => {
    expect(scanUnderlineCurrent("正文", 0, 2)).toEqual({ style: "solid" });
  });

  it("选区只覆盖部分 <u> 时仍读出该 <u>", () => {
    const doc = '<u style="text-decoration-style:dashed">正文</u>';
    expect(scanUnderlineCurrent(doc, 3, 5)).toEqual({ style: "dashed" });
  });

  it("<u> 内含标签（<br>）时仍命中并读出默认实线", () => {
    const doc = '<u style="text-decoration-color:#f2962c"><br> 5 项内</u>';
    expect(scanUnderlineCurrent(doc, 0, doc.length)).toEqual({
      style: "solid",
      color: "#f2962c",
    });
  });
});

function balanceOf(text: string): boolean {
  const opens = (text.match(/<u(?:\s[^>]*)?>/g) ?? []).length;
  const closes = (text.match(/<\/u>/g) ?? []).length;
  return opens === closes;
}
