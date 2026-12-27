import { describe, expect, it } from "vitest";
import {
  collapseText,
  paragraphTexts,
  selectionPageText,
  shapeTexts,
  slidePageText,
  uncoveredSlideText,
  type PptxPageSlide,
} from "../../lib/pptxPageText";

const para = (text: string) => ({ runs: [{ text }] });
const shape = (over: Record<string, unknown> = {}) => ({
  paragraphs: [para("形状文字")],
  ...over,
});

describe("slidePageText", () => {
  it("标题与文本块：未被形状覆盖时输出", () => {
    const slide: PptxPageSlide = {
      title: "页面标题",
      blocks: ["正文甲", "正文乙"],
      shapes: [],
    };
    expect(slidePageText(slide)).toBe("页面标题\n正文甲\n正文乙");
  });

  it("被形状覆盖的标题 / 文本块去重", () => {
    const slide: PptxPageSlide = {
      title: "重复标题",
      blocks: ["重复标题", "被覆盖正文", "独有正文"],
      shapes: [shape({ paragraphs: [para("重复标题"), para("被覆盖正文")] })],
    };
    expect(slidePageText(slide)).toBe("独有正文\n重复标题\n被覆盖正文");
  });

  it("形状段落（多段）", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [
        shape({
          paragraphs: [para("第一段"), para("第二段")],
        }),
      ],
    };
    expect(slidePageText(slide)).toBe("第一段\n第二段");
  });

  it("表格单元格（含 hidden 单元格）", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [
        shape({
          paragraphs: undefined,
          table: {
            rows: [
              {
                cells: [
                  { paragraphs: [para("单元格一")], hidden: false },
                  { paragraphs: [para("单元格二")], hidden: true },
                ],
              },
            ],
          },
        }),
      ],
    };
    expect(slidePageText(slide)).toBe("单元格一\n单元格二");
  });

  it("图表标题 / 分类 / 系列名与数值", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [
        shape({
          paragraphs: undefined,
          chart: {
            title: "图表标题",
            categories: ["分类甲", "分类乙"],
            series: [
              { name: "系列一", values: [1, 2] },
              { name: "", values: [] },
              { name: "系列二", values: [3, 4] },
            ],
          },
        }),
      ],
    };
    expect(slidePageText(slide)).toBe(
      "图表标题\n分类甲\n分类乙\n系列一\n1 2\n系列二\n3 4",
    );
  });

  it("导图节点", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [
        shape({
          paragraphs: undefined,
          diagram: { nodes: [{ text: "节点一" }, { text: "节点二" }] },
        }),
      ],
    };
    expect(slidePageText(slide)).toBe("节点一\n节点二");
  });

  it("OLE 名称", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [shape({ paragraphs: undefined, ole: { name: "嵌入对象" } })],
    };
    expect(slidePageText(slide)).toBe("嵌入对象");
  });

  it("跳过空行：空白段落 / 空块不产生换行", () => {
    const slide: PptxPageSlide = {
      title: "标题",
      blocks: ["", "  ", "正文"],
      shapes: [shape({ paragraphs: [para("  "), para("形状")] })],
    };
    expect(slidePageText(slide)).toBe("标题\n正文\n形状");
  });

  it("纯图片页：无任何可读文本", () => {
    const slide: PptxPageSlide = {
      title: null,
      blocks: [],
      shapes: [
        {
          paragraphs: undefined,
          imageEntry: "ppt/media/only.png",
        },
      ],
    };
    expect(slidePageText(slide)).toBe("");
  });
});

describe("导出的文本助手（与 PptxViewer 行为一致）", () => {
  it("collapseText 折叠空白并 trim", () => {
    expect(collapseText("  甲 \n\t乙  ")).toBe("甲 乙");
  });

  it("paragraphTexts：整段全文 + 每段折叠（跳过空段）", () => {
    expect(
      paragraphTexts([
        { runs: [{ text: "甲" }, { text: "乙" }] },
        { runs: [] },
      ]),
    ).toEqual(["甲乙", "甲乙"]);
    expect(paragraphTexts(undefined)).toEqual([""]);
  });

  it("shapeTexts：形状段落 + 表格单元格（含 hidden）", () => {
    const texts = shapeTexts({
      paragraphs: [para("形状")],
      table: {
        rows: [
          {
            cells: [
              { paragraphs: [para("单元格")], hidden: false },
              { paragraphs: [para("隐藏单元格")], hidden: true },
            ],
          },
        ],
      },
    });
    expect(texts).toContain("形状");
    expect(texts).toContain("单元格");
    expect(texts).toContain("隐藏单元格");
  });

  it("uncoveredSlideText：被形状覆盖的标题 / 块被剔除", () => {
    const slide: PptxPageSlide = {
      title: "标题",
      blocks: ["标题", "被覆盖", "独有"],
      shapes: [shape({ paragraphs: [para("标题"), para("被覆盖")] })],
    };
    expect(uncoveredSlideText(slide)).toEqual({
      title: null,
      blocks: ["独有"],
    });
  });
});

describe("selectionPageText", () => {
  const slides: PptxPageSlide[] = [
    { title: "第一页", blocks: ["甲"], shapes: [] },
    { title: "第二页", blocks: ["乙"], shapes: [] },
    { title: null, blocks: [], shapes: [] },
    { title: "第四页", blocks: ["丁"], shapes: [] },
  ];

  it("单页：无页头", () => {
    expect(selectionPageText(slides, [1])).toBe("第二页\n乙");
  });

  it("多页：按页序 + `第 N 页` 页头，跳过空页，排除未选页", () => {
    // 故意乱序传入，含空页（idx2）与越界 / 重复。
    const out = selectionPageText(slides, [3, 1, 2, 1, 99, -1]);
    expect(out).toBe("第 2 页\n第二页\n乙\n\n第 4 页\n第四页\n丁");
    expect(out).not.toContain("第一页");
    expect(out).not.toContain("第 1 页");
    expect(out).not.toContain("第 3 页");
  });

  it("全空选择返回空串", () => {
    expect(selectionPageText(slides, [])).toBe("");
    expect(selectionPageText(slides, [2])).toBe("");
    expect(selectionPageText(slides, [99, -1])).toBe("");
  });
});
