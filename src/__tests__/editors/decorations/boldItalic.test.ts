import { describe, it, expect } from "vitest";
import {
  boldItalicRegex,
  boldRegex,
  italicRegex,
  BOLD_CLASS,
  ITALIC_CLASS,
  createBoldItalicDecorations,
  STRIKE_CLASS,
  UNDERLINE_CLASS,
  findIncompleteBold,
} from "../../../editors/decorations/boldItalic";

describe("boldItalic decoration", () => {
  describe("boldRegex", () => {
    it("matches **bold**", () => {
      boldRegex.lastIndex = 0;
      const m = boldRegex.exec("hello **world** here");
      expect(m).not.toBeNull();
      expect(m![0]).toBe("**world**");
    });

    it("does not match single *", () => {
      boldRegex.lastIndex = 0;
      expect(boldRegex.exec("hello *world* here")).toBeNull();
    });

    it("matches across multiple lines", () => {
      boldRegex.lastIndex = 0;
      const text = "**bold1** and **bold2**";
      const matches = [...text.matchAll(boldRegex)];
      expect(matches).toHaveLength(2);
    });
  });

  describe("italicRegex", () => {
    it("matches *italic*", () => {
      italicRegex.lastIndex = 0;
      const m = italicRegex.exec("hello *world* here");
      expect(m).not.toBeNull();
      expect(m![0]).toBe("*world*");
    });

    it("does not match **bold**", () => {
      italicRegex.lastIndex = 0;
      // Should not match ** as italic
      const m = italicRegex.exec("hello **world** here");
      expect(m).toBeNull();
    });

    it("matches _underscore_ style", () => {
      italicRegex.lastIndex = 0;
      const m = italicRegex.exec("hello _world_ here");
      expect(m).not.toBeNull();
    });
  });

  describe("CSS classes", () => {
    it("BOLD_CLASS is defined", () => {
      expect(BOLD_CLASS).toBeDefined();
      expect(typeof BOLD_CLASS).toBe("string");
    });

    it("ITALIC_CLASS is defined", () => {
      expect(ITALIC_CLASS).toBeDefined();
      expect(typeof ITALIC_CLASS).toBe("string");
    });
  });

  describe("createBoldItalicDecorations", () => {
    it("returns decorations for bold and italic", () => {
      const result = createBoldItalicDecorations("**bold** and *italic*");
      // 3 per bold (replace-open + mark + replace-close) + 3 per italic = 6
      expect(result.length).toBe(6);
    });

    it("returns empty for plain text", () => {
      const result = createBoldItalicDecorations("plain text");
      expect(result).toHaveLength(0);
    });

    it("first bold decoration is a replace (hides **)", () => {
      const result = createBoldItalicDecorations("**bold**");
      // [0] = replace opening **, [1] = mark bold text, [2] = replace closing **
      expect(result[0].value.spec.widget).toBeUndefined();
      expect(result[0].value.spec.class).toBeUndefined();
      // Opening ** replaced (empty replace = hidden)
      expect(result[0].from).toBe(0);
      expect(result[0].to).toBe(2);
    });

    it("second bold decoration is a mark (styles text)", () => {
      const result = createBoldItalicDecorations("**bold**");
      expect(result[1].value.spec.class).toBe(BOLD_CLASS);
      expect(result[1].from).toBe(2);
      expect(result[1].to).toBe(6); // "bold" = 4 chars
    });

    it("third bold decoration hides closing **", () => {
      const result = createBoldItalicDecorations("**bold**");
      expect(result[2].from).toBe(6);
      expect(result[2].to).toBe(8); // closing **
    });
  });

  describe("inline markers stay hidden in the active block", () => {
    it("keeps the strong class when the cursor is inside the bold range", () => {
      const result = createBoldItalicDecorations("A **bold** B", 2, 10);
      const strong = result.find((d) => d.value.spec.class === BOLD_CLASS);
      expect(strong).toBeDefined();
      expect(strong!.from).toBe(4);
      expect(strong!.to).toBe(8);
      // 行内标记两态都隐藏：活跃块里仍是 replace，不是 mark
      const hidden = result.filter(
        (d) => !d.value.spec.class && !d.value.spec.widget,
      );
      expect(hidden).toHaveLength(2);
    });
  });

  describe("strikethrough / underline / passthrough spans", () => {
    it("hides ~~ and applies cm-strikethrough", () => {
      const result = createBoldItalicDecorations("A ~~gone~~ B");
      const strike = result.find((d) => d.value.spec.class === STRIKE_CLASS);
      expect(strike).toBeDefined();
      expect(strike!.from).toBe(4);
      expect(strike!.to).toBe(8);
    });

    it("hides <u> tags and applies cm-underline", () => {
      const result = createBoldItalicDecorations("A <u>under</u> B");
      const underline = result.find(
        (d) => d.value.spec.class === UNDERLINE_CLASS,
      );
      expect(underline).toBeDefined();
      expect(underline!.from).toBe(5);
      expect(underline!.to).toBe(10);
    });

    it("自绘线型加 cm-underline-<value> 类并保留内联 style（#2366）", () => {
      const result = createBoldItalicDecorations(
        '<u style="text-decoration-style:hollow-dot">圆点</u>',
      );
      const underline = result.find(
        (d) => d.value.spec.class === UNDERLINE_CLASS,
      );
      expect(underline).toBeDefined();
      expect(underline!.value.spec.attributes?.class).toBe(
        "cm-underline cm-underline-hollow-dot",
      );
      expect(underline!.value.spec.attributes?.style).toContain(
        "text-decoration-style: hollow-dot",
      );
    });

    it("线色同时写 text-decoration-color 与 --u-color（#2461）", () => {
      const result = createBoldItalicDecorations(
        '<u style="text-decoration-style:hollow-dot;text-decoration-color:#f0000e">圆点</u>',
      );
      const underline = result.find(
        (d) => d.value.spec.class === UNDERLINE_CLASS,
      );
      const style = underline!.value.spec.attributes?.style ?? "";
      expect(style).toContain("text-decoration-color: #f0000e");
      expect(style).toContain("--u-color: #f0000e");
    });

    it("无线色时不写 --u-color（回落 currentColor）", () => {
      const result = createBoldItalicDecorations(
        '<u style="text-decoration-style:hollow-dot">圆点</u>',
      );
      const underline = result.find(
        (d) => d.value.spec.class === UNDERLINE_CLASS,
      );
      expect(underline!.value.spec.attributes?.style ?? "").not.toContain(
        "--u-color",
      );
    });

    it("hides mdb-bg-* span tags and applies cm-bg-*", () => {
      const result = createBoldItalicDecorations(
        'A <span class="mdb-bg-blue">tinted</span> B',
      );
      const tinted = result.find((d) => d.value.spec.class === "cm-bg-blue");
      expect(tinted).toBeDefined();
      expect(tinted!.from).toBe(28);
      expect(tinted!.to).toBe(34);
    });

    it("hides mdb-color-* and mdb-font-* spans", () => {
      const color = createBoldItalicDecorations(
        '<span class="mdb-color-green">green</span>',
      );
      expect(
        color.find((d) => d.value.spec.class === "cm-color-green"),
      ).toBeDefined();
      const font = createBoldItalicDecorations(
        '<span class="mdb-font-serif">serif</span>',
      );
      expect(
        font.find((d) => d.value.spec.class === "cm-font-serif"),
      ).toBeDefined();
    });

    it("renders nested color inside background spans with both classes", () => {
      const text =
        '<span class="mdb-color-green"><span class="mdb-bg-purple">发现遗漏</span></span>';
      const result = createBoldItalicDecorations(text);
      expect(
        result.find((d) => d.value.spec.class === "cm-color-green"),
      ).toBeDefined();
      expect(
        result.find((d) => d.value.spec.class === "cm-bg-purple"),
      ).toBeDefined();
      const hidden = result.filter((d) => d.value.spec.widget === undefined);
      expect(hidden.length).toBeGreaterThanOrEqual(2);
    });

    it("renders nested <u> inside a color span as underline (#467)", () => {
      const result = createBoldItalicDecorations(
        '正文<span class="mdb-color-red"><u>段落</u></span>。',
      );
      expect(
        result.find((d) => d.value.spec.class === "cm-color-red"),
      ).toBeDefined();
      const underlined = result.find(
        (d) => d.value.spec.class === UNDERLINE_CLASS,
      );
      expect(underlined).toBeDefined();
      expect(underlined!.from).toBe(33);
      expect(underlined!.to).toBe(35);
    });
  });

  describe("粗斜体组合 ***…***（#2469）", () => {
    it("boldItalicRegex 匹配 ***text***", () => {
      boldItalicRegex.lastIndex = 0;
      const m = boldItalicRegex.exec("***先把***");
      expect(m).not.toBeNull();
      expect(m![0]).toBe("***先把***");
    });

    it("***先把*** 隐藏全部六个星号，内容同时带 cm-strong 与 cm-em", () => {
      const result = createBoldItalicDecorations("***先把***");
      const combined = result.find(
        (d) =>
          d.value.spec.class === `${BOLD_CLASS} ${ITALIC_CLASS}` ||
          (typeof d.value.spec.class === "string" &&
            d.value.spec.class.includes(BOLD_CLASS) &&
            d.value.spec.class.includes(ITALIC_CLASS)),
      );
      expect(combined).toBeDefined();
      expect(combined!.from).toBe(3);
      expect(combined!.to).toBe(5);
      // 三对星号全部隐藏：replace 装饰覆盖 [0,3) 与 [5,8)
      const hidden = result.filter((d) => d.value.spec.class === undefined);
      expect(hidden).toHaveLength(2);
      expect(hidden[0].from).toBe(0);
      expect(hidden[0].to).toBe(3);
      expect(hidden[1].from).toBe(5);
      expect(hidden[1].to).toBe(8);
      // 不得再出现只加粗的部分匹配
      expect(
        result.find((d) => d.value.spec.class === BOLD_CLASS),
      ).toBeUndefined();
      expect(
        result.find((d) => d.value.spec.class === ITALIC_CLASS),
      ).toBeUndefined();
    });

    it("***粗斜*** 同样渲染为粗斜体", () => {
      const result = createBoldItalicDecorations("***粗斜***");
      const combined = result.find(
        (d) =>
          typeof d.value.spec.class === "string" &&
          d.value.spec.class.includes(BOLD_CLASS) &&
          d.value.spec.class.includes(ITALIC_CLASS),
      );
      expect(combined).toBeDefined();
      expect(combined!.from).toBe(3);
      expect(combined!.to).toBe(5);
    });

    it("组合与独立标记混排时互不吞并", () => {
      const result = createBoldItalicDecorations("**a** ***b*** *c*");
      const classes = result
        .filter((d) => typeof d.value.spec.class === "string")
        .map((d) => d.value.spec.class);
      expect(classes).toContain(`${BOLD_CLASS} ${ITALIC_CLASS}`);
      expect(classes).toContain(BOLD_CLASS);
      expect(classes).toContain(ITALIC_CLASS);
    });

    it("**粗** / *斜* / ~~删~~ 不回归", () => {
      const bold = createBoldItalicDecorations("**粗**");
      expect(bold.find((d) => d.value.spec.class === BOLD_CLASS)).toBeDefined();
      const italic = createBoldItalicDecorations("*斜*");
      expect(
        italic.find((d) => d.value.spec.class === ITALIC_CLASS),
      ).toBeDefined();
      const strike = createBoldItalicDecorations("~~删~~");
      expect(
        strike.find((d) => d.value.spec.class === STRIKE_CLASS),
      ).toBeDefined();
    });
  });

  describe("underline containing nested inline tags", () => {
    it("嵌套颜色 span / 换行的 <u> 仍隐藏标签并保留整段下划线", () => {
      const stamp =
        "text-decoration-style:hollow-dot;text-decoration-color:#f0b622;--u-color:#f0b622";
      const text = `<u style="${stamp}">重点工作\n<span class="mdb-color-cyan">申请开通</span>相关配置权限</u>`;
      const result = createBoldItalicDecorations(text);
      const underline = result.find((d) =>
        String(d.value.spec.class ?? "").includes(UNDERLINE_CLASS),
      );
      expect(underline).toBeDefined();
      expect(underline!.from).toBe(text.indexOf("重点工作"));
      expect(underline!.to).toBe(text.lastIndexOf("</u>"));
      const hidden = result
        .filter((d) => d.value.spec.class === undefined)
        .map((d) => [d.from, d.to]);
      expect(hidden).toContainEqual([0, text.indexOf("重点工作")]);
      expect(hidden).toContainEqual([text.lastIndexOf("</u>"), text.length]);
    });
  });

  describe("malformed underline recovery", () => {
    it("隐藏丢失属性片段并保留下划线线型", () => {
      const style =
        "text-decoration-style:wavy;text-decoration-color:#419e34;--u-color:#419e34";
      const text = `<u style="${style}"><u style=</u>"${style}">假期开始前</u>`;
      const result = createBoldItalicDecorations(text);
      const mark = result.find(
        (d) =>
          typeof d.value.spec.class === "string" &&
          d.value.spec.class.includes("cm-underline"),
      );
      expect(mark).toBeDefined();
      const attrs = mark!.value.spec.attributes as Record<string, string>;
      expect(attrs.style).toContain("text-decoration-style: wavy");
      const contentAt = text.indexOf("假期开始前");
      expect(mark!.from).toBe(contentAt);
      expect(mark!.to).toBe(contentAt + "假期开始前".length);
      const hidden = result
        .filter((d) => d.value.spec.class === undefined)
        .map((d) => [d.from, d.to]);
      expect(hidden).toEqual([
        [0, contentAt],
        [contentAt + "假期开始前".length, text.length],
      ]);
    });

    it("兼容另一条残缺开标签形态", () => {
      const style =
        "text-decoration-style:wavy;text-decoration-color:#419e34;--u-color:#419e34";
      const text = `<u style="${style}"><u sty</u>le="${style}">院意见</u>`;
      const result = createBoldItalicDecorations(text);
      const mark = result.find(
        (d) =>
          typeof d.value.spec.class === "string" &&
          d.value.spec.class.includes("cm-underline"),
      );
      expect(mark).toBeDefined();
      const contentAt = text.indexOf("院意见");
      expect(mark!.from).toBe(contentAt);
      expect(mark!.to).toBe(contentAt + "院意见".length);
      const hidden = result
        .filter((d) => d.value.spec.class === undefined)
        .map((d) => [d.from, d.to]);
      expect(hidden).toEqual([
        [0, contentAt],
        [contentAt + "院意见".length, text.length],
      ]);
    });
  });

  describe("原有语义 HTML 标签（局部格式交叉回退）", () => {
    it("隐藏 <strong>/<em>/<del> 标签并保留对应样式类", () => {
      const text = "<strong><u>粗</u></strong><em>斜</em><del>删</del>";
      const result = createBoldItalicDecorations(text);
      const classes = result
        .map((d) => d.value.spec.class)
        .filter((c): c is string => typeof c === "string");
      expect(classes).toContain(BOLD_CLASS);
      expect(classes).toContain(ITALIC_CLASS);
      expect(classes).toContain(STRIKE_CLASS);
      expect(classes).toContain(UNDERLINE_CLASS);
      const hidden = result
        .filter((d) => d.value.spec.class === undefined)
        .map((d) => text.slice(d.from, d.to));
      expect(hidden.slice().sort()).toEqual(
        [
          "<strong>",
          "<u>",
          "</u>",
          "</strong>",
          "<em>",
          "</em>",
          "<del>",
          "</del>",
        ].sort(),
      );
    });
  });

  describe("type-as-render (unclosed markers)", () => {
    it("hides the opening ** and bolds the content while typing", () => {
      const result = createBoldItalicDecorations("**bold");
      expect(result[0].value.spec.class).toBeUndefined();
      expect(result[0].from).toBe(0);
      expect(result[0].to).toBe(2);
      expect(result[1].value.spec.class).toBe(BOLD_CLASS);
      expect(result[1].from).toBe(2);
      expect(result[1].to).toBe(6);
    });

    it("hides the opening * and italicises the content while typing", () => {
      const result = createBoldItalicDecorations("*ital");
      expect(result[0].from).toBe(0);
      expect(result[0].to).toBe(1);
      expect(result[1].value.spec.class).toBe(ITALIC_CLASS);
      expect(result[1].from).toBe(1);
      expect(result[1].to).toBe(5);
    });

    it("does not treat a closed bold as incomplete", () => {
      expect(findIncompleteBold("**bold**")).toBeNull();
    });
  });
});
