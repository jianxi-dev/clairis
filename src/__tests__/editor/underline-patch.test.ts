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

  it("选区只覆盖部分 <u> 时只改写选中文字，保留前后旧下划线", () => {
    const doc = '<u style="text-decoration-color:#f0000e">正文字</u>';
    const selFrom = doc.indexOf("文");
    const next = underlinePatchText(doc, selFrom, selFrom + 1, {
      color: "#419e34",
    });
    expect(next).toBe(
      '<u style="text-decoration-color:#f0000e">正</u><u style="text-decoration-color:#419e34;--u-color:#419e34">文</u><u style="text-decoration-color:#f0000e">字</u>',
    );
  });

  it("部分选中已有下划线：仅线型变化时保留线色与前后原文", () => {
    const doc =
      '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">甲乙丙</u>';
    const selFrom = doc.indexOf("乙");
    const next = underlinePatchText(doc, selFrom, selFrom + 1, {
      style: "dashed",
    });
    expect(next).toBe(
      '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">甲</u>' +
        '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e;--u-color:#f0000e">乙</u>' +
        '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">丙</u>',
    );
    expect(balanceOf(next)).toBe(true);
  });

  it("跨已有 <u> 边界的选区：已覆盖段保留旧样式，新覆盖段追加新下划线", () => {
    const doc = '<u style="text-decoration-color:#f0000e">甲乙丙</u>丁';
    const selFrom = doc.indexOf("乙");
    const selTo = doc.indexOf("丁") + 1;
    const next = underlinePatchText(doc, selFrom, selTo, {
      style: "dashed",
    });
    expect(next).toBe(
      '<u style="text-decoration-color:#f0000e">甲</u>' +
        '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e;--u-color:#f0000e">乙丙</u>' +
        '<u style="text-decoration-style:dashed">丁</u>',
    );
    expect(balanceOf(next)).toBe(true);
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

describe("下划线恢复默认（#2835）", () => {
  it("选中带 style 的下划线文字（部分相交）：整对剥除，标签外文本无改动", () => {
    const doc =
      '***先把***这份稿子拆<u style="text-decoration-style:sketch-pencil">成一张分层全</u>景图，<u style="text-decoration-style:sketch-marker;text-decoration-color:#f0b622">再给结构化整理。时</u>间菲利';
    const selFrom = doc.indexOf("张分");
    const selTo = doc.indexOf("层全");
    expect(underlinePatchText(doc, selFrom, selTo, "restore")).toBe(
      '***先把***这份稿子拆成一张分层全景图，<u style="text-decoration-style:sketch-marker;text-decoration-color:#f0b622">再给结构化整理。时</u>间菲利',
    );
  });

  it("跨多个带 style 标签的选区：每个相交标签整对剥除，未相交标签与中间文字保留", () => {
    const doc =
      '甲<u style="text-decoration-style:wavy">第一段</u>乙<u style="text-decoration-color:#419e34;--u-color:#419e34">第二段</u>丙<u>第三段</u>丁';
    const selFrom = doc.indexOf("一段");
    const selTo = doc.indexOf("二段") + 2;
    expect(underlinePatchText(doc, selFrom, selTo, "restore")).toBe(
      "甲第一段乙第二段丙<u>第三段</u>丁",
    );
  });

  it("折叠光标在带 style 下划线文字内（含内容起止端点）：剥除所在标签对，文字保留", () => {
    const doc =
      '前文<u style="text-decoration-style:dashed;text-decoration-color:#f0000e">甲乙丙丁</u>尾文';
    const expected = "前文甲乙丙丁尾文";
    for (const caret of ["甲", "乙", "丙", "丁", "</u>"]) {
      const pos = doc.indexOf(caret);
      expect(underlinePatchText(doc, pos, pos, "restore")).toBe(expected);
    }
  });

  it("折叠光标不在下划线内或文档无下划线：原样返回（空态不误删）", () => {
    const doc = '前文<u style="text-decoration-style:wavy">甲乙</u>尾文';
    for (const caret of ["前文", "尾文"]) {
      const pos = doc.indexOf(caret);
      expect(underlinePatchText(doc, pos, pos, "restore")).toBe(doc);
    }
    expect(underlinePatchText("无下划线文字", 2, 2, "restore")).toBe(
      "无下划线文字",
    );
  });

  it("折叠光标样式/线色补丁仍为无操作；frontmatter 内标签不被剥除", () => {
    const doc = '前文<u style="text-decoration-style:wavy">甲乙</u>尾文';
    const caret = doc.indexOf("甲");
    expect(underlinePatchText(doc, caret, caret, { style: "dashed" })).toBe(
      doc,
    );
    const fm = "---\ntitle: t\n---\n";
    const withFm = `${fm}前文<u>甲乙</u>后文`;
    expect(
      underlinePatchText(
        withFm,
        withFm.indexOf("甲"),
        withFm.indexOf("甲"),
        "restore",
      ),
    ).toBe(`${fm}前文甲乙后文`);
    expect(underlinePatchText(withFm, 3, 3, "restore")).toBe(withFm);
  });
});

describe("scanUnderlineCurrent（#2727 面板选中态）", () => {
  it("裸 <u> 选区读出默认实线", () => {
    const doc = "<u>正文</u>";
    expect(scanUnderlineCurrent(doc, 0, doc.length)).toEqual({
      style: "solid",
    });
  });

  it("带 style 的 <u> 读出该线型与线色", () => {
    const doc =
      '<u style="text-decoration-style:wavy;text-decoration-color:#f0000e">正文</u>';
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

describe("下划线恢复默认（#2835）", () => {
  const styled =
    '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e">甲乙丙丁</u>';

  it("选中带 style 标签的文字：标签对完整剥除，标签外文本无改动", () => {
    const doc = `前文${styled}尾文`;
    const selFrom = doc.indexOf("甲乙");
    const selTo = doc.indexOf("丁");
    const next = underlinePatchText(doc, selFrom, selTo, "restore");
    expect(next).toBe("前文甲乙丙丁尾文");
    expect(next).not.toContain("<u");
    expect(next).not.toContain("</u>");
    expect(next.slice(0, 2)).toBe("前文");
    expect(next.slice(-2)).toBe("尾文");
  });

  it("折叠光标在下划线文字内（含首尾边界）：扩到所在标签对剥除", () => {
    const doc = `前文${styled}尾文`;
    const expected = "前文甲乙丙丁尾文";
    const innerStart = doc.indexOf("甲");
    const innerEnd = doc.indexOf("丁") + 1;
    for (const caret of [innerStart, doc.indexOf("丙"), innerEnd]) {
      expect(underlinePatchText(doc, caret, caret, "restore")).toBe(expected);
    }
  });

  it("折叠光标不在下划线上：原样返回（空态不误删）", () => {
    const doc = `前文${styled}尾文`;
    const afterTag = doc.indexOf("尾");
    expect(underlinePatchText(doc, 0, 0, "restore")).toBe(doc);
    expect(underlinePatchText(doc, afterTag, afterTag, "restore")).toBe(doc);
    expect(underlinePatchText("无下划线文字", 3, 3, "restore")).toBe(
      "无下划线文字",
    );
    const pos = doc.indexOf("丙");
    expect(underlinePatchText(doc, pos, pos, { style: "wavy" })).toBe(doc);
  });

  it("部分相交选区：整对剥除命中标签，其余文字与未命中标签保留", () => {
    const doc = '甲<u style="text-decoration-style:wavy">乙丙丁</u>戊<u>己</u>';
    const selFrom = doc.indexOf("丙");
    const selTo = selFrom + 1;
    expect(underlinePatchText(doc, selFrom, selTo, "restore")).toBe(
      "甲乙丙丁戊<u>己</u>",
    );
  });

  it("跨多个标签的选区：剥除覆盖到的全部标签，间隔文本与未命中标签保留", () => {
    const doc =
      '甲<u style="text-decoration-style:wavy">第一段</u>乙<u style="text-decoration-color:#419e34;--u-color:#419e34">第二段</u>丙<u>第三段</u>丁';
    const selFrom = doc.indexOf("一段");
    const selTo = doc.indexOf("二段") + 2;
    expect(underlinePatchText(doc, selFrom, selTo, "restore")).toBe(
      "甲第一段乙第二段丙<u>第三段</u>丁",
    );
  });

  it("中汽 L19-23 形态样本：带 style / 自绘线色标签按对剥除，其余逐字保留", () => {
    const doc =
      '***先把***这份稿子拆<u style="text-decoration-style:sketch-pencil">成一张分层全</u>景图，' +
      '<u style="text-decoration-style:sketch-marker;text-decoration-color:#f0b622">再给结构化整理。时</u>间菲利' +
      '<u style="text-decoration-style:filled-dot;text-decoration-color:#f2962c">克斯福建省索拉卡</u>福建省';
    const next = underlinePatchText(doc, 0, doc.length, "restore");
    expect(next).toBe(
      "***先把***这份稿子拆成一张分层全景图，再给结构化整理。时间菲利克斯福建省索拉卡福建省",
    );
    expect(next).not.toMatch(/<\/?u\b/);
  });
});

function balanceOf(text: string): boolean {
  const opens = (text.match(/<u(?:\s[^>]*)?>/g) ?? []).length;
  const closes = (text.match(/<\/u>/g) ?? []).length;
  return opens === closes;
}
