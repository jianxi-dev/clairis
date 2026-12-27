import { describe, expect, it } from "vitest";
import {
  buildPptxRenderTree,
  charEmWidth,
  EMU_PER_PT,
  estimateTextEmu,
  layoutParagraphs,
  measureParagraphsHeightEmu,
  MIN_FONT_SCALE_PCT,
  normAutofit,
  wrapRunsToLines,
} from "../../lib/pptxRenderTree";
import type {
  PptxParagraph,
  PptxRun,
  PptxShape,
  PptxSlide,
  PptxTable,
} from "../../components/Content/PptxViewer";

const run = (text: string, extra: Partial<PptxRun> = {}): PptxRun => ({
  text,
  ...extra,
});

const para = (
  runs: PptxRun[],
  extra: Partial<PptxParagraph> = {},
): PptxParagraph => ({
  runs,
  ...extra,
});

const shape = (extra: Partial<PptxShape> = {}): PptxShape => ({
  kind: "shape",
  x: 0,
  y: 0,
  w: 1_000_000,
  h: 500_000,
  ...extra,
});

describe("pptxRenderTree（PPTX 纯数据 RenderTree / #2983）", () => {
  it("几何：幻灯片尺寸缺失时回落 16:9 兜底 EMU", () => {
    const tree = buildPptxRenderTree({
      width: null,
      height: null,
    } as PptxSlide);
    expect(tree.widthEmu).toBe(12_192_000);
    expect(tree.heightEmu).toBe(6_858_000);
  });

  it("几何：形状 rect 保留 EMU 原值", () => {
    const tree = buildPptxRenderTree({
      shapes: [shape({ x: 914_400, y: 457_200, w: 2_000_000, h: 1_000_000 })],
    } as PptxSlide);
    expect(tree.nodes[0].rect).toEqual({
      x: 914_400,
      y: 457_200,
      w: 2_000_000,
      h: 1_000_000,
    });
  });

  it("字宽：CJK / 全角标点 1.0em，ASCII 按苹方实测字宽（WPS 实证校准）", () => {
    expect(charEmWidth("中")).toBe(1);
    expect(charEmWidth("Ａ")).toBe(1);
    // 全角标点不压缩（WPS 靠避头尾悬挂，不靠全局压缩）。
    for (const ch of ["（", "）", "，", "。", "、", "；", "：", "？", "！", "％"]) {
      expect(charEmWidth(ch)).toBe(1);
    }
    // 苹方实测：大写 A 0.657 / 小写 a 0.559 / 数字 0 0.6 / 空格 0.28。
    expect(charEmWidth("A")).toBe(0.657);
    expect(charEmWidth("a")).toBe(0.559);
    expect(charEmWidth("0")).toBe(0.6);
    expect(charEmWidth(" ")).toBe(0.28);
    expect(charEmWidth("\n")).toBe(0);
    // 破折号按 1em 保留（语义为占满一格的长划）。
    expect(charEmWidth("—")).toBe(1);
  });

  it("断行：WPS p39 中信银行（大信创）在真实框宽下一行（闭括号悬挂）", () => {
    // 信创 deck slide13：16pt，boxW=1929120，marL=143992 → 可用 1785124。
    // 9em 字符串只在闭括号 ） 悬挂于行尾时才装得下（WPS 实证）。
    const runs = [
      run("中信银行", { size: 16, color: "#262626" }),
      run("（大信创）", { size: 16, color: "#262626", italic: true }),
    ];
    const lines = wrapRunsToLines(runs, 1_929_120 - 91_440 * 2);
    expect(lines).toHaveLength(1);
    expect(lines[0].map((r) => r.text).join("")).toBe("中信银行（大信创）");
    // 斜体 run 不被合并进前一个普通 run（D13）。
    expect(lines[0]).toHaveLength(2);
    expect(lines[0][1].italic).toBe(true);
  });

  it("断行：行头禁则——闭区间标点悬挂上行行尾，不落行头（D12 避头尾）", () => {
    const unit = 16 * EMU_PER_PT;
    // 前 10 字正好填满一行，第 11 字是 ， —— 悬挂后留在上行行尾。
    const lines = wrapRunsToLines(
      [run("甲乙丙丁戊己庚辛壬癸，子丑寅卯", { size: 16 })],
      unit * 10,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].map((r) => r.text).join("")).toBe("甲乙丙丁戊己庚辛壬癸，");
    expect(lines[1].map((r) => r.text).join("")).toBe("子丑寅卯");
  });

  it("断行：行尾禁则——开括号不留行尾，断点前移（D12 避头尾）", () => {
    const unit = 16 * EMU_PER_PT;
    const lines = wrapRunsToLines(
      [run("甲乙丙丁戊己庚辛壬癸（子丑寅卯", { size: 16 })],
      unit * 10,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0].map((r) => r.text).join("")).toBe("甲乙丙丁戊己庚辛壬癸");
    expect(lines[1].map((r) => r.text).join("")).toBe("（子丑寅卯");
  });

  it("断行：WPS p42 客户需求框 para1 在真实框宽下 3 行，逐行与 WPS 一致", () => {
    // 协同 slide42 客户需求框：shape w=4417912，内距 91440×2 → boxW=4235032。
    const boxW = 4_235_032;
    const para1 = [
      run("在", { size: 16 }),
      run("非信创环境财务司、人事司等司局", { size: 16, bold: true }),
      run("已在司局范围内使用协同办公系统（公文、审批、文档等）。", { size: 16 }),
    ];
    const l1 = wrapRunsToLines(para1, boxW);
    expect(l1.map((l) => l.map((r) => r.text).join(""))).toEqual([
      "在非信创环境财务司、人事司等司局已在司局",
      "范围内使用协同办公系统（公文、审批、文档",
      "等）。",
    ]);
    expect(l1.map((l) => l.map((r) => r.text).join("")).join("")).toBe(
      para1.map((r) => r.text).join(""),
    );
    // 加粗 run 不被并入普通 run（D13）。
    expect(l1[0][1].bold).toBe(true);
  });

  it("断行：WPS p42 客户需求框 para2 在真实框宽下 3 行，逐行与 WPS 一致", () => {
    const boxW = 4_235_032;
    const para2 = [
      run("在本次", { size: 16 }),
      run("AQKK", { size: 16 }),
      run("试点建设中，致远作为核心供应商，", { size: 16 }),
      run("承建总局", { size: 16, color: "#C00000" }),
      run("13", { size: 16, color: "#C00000" }),
      run("个司局的公文处理与协同办公系统建设", { size: 16, color: "#C00000" }),
      run("。", { size: 16 }),
    ];
    const l2 = wrapRunsToLines(para2, boxW);
    expect(l2.map((l) => l.map((r) => r.text).join(""))).toEqual([
      "在本次AQKK试点建设中，致远作为核心供应商，",
      "承建总局13个司局的公文处理与协同办公系统",
      "建设。",
    ]);
    expect(l2.map((l) => l.map((r) => r.text).join("")).join("")).toBe(
      para2.map((r) => r.text).join(""),
    );
    // 行头不得出现闭区间标点（WPS 把 ， 挂在行尾）。
    for (const line of l2) {
      const first = line[0]?.text[0] ?? "";
      expect(["）", "，", "。", "、", "；", "：", "？", "！"]).not.toContain(first);
    }
  });

  it("断行：ASCII 混排按苹方实测字宽确定性断行（WPS 实证校准）", () => {
    // 本次AQKK试点建设中…：ASCII 用苹方实测字宽（A .657 / Q .767 / K .69）。
    const text = "在本次AQKK试点建设中，致远作为核心供应商，";
    const lines = wrapRunsToLines([run(text, { size: 16 })], 4_235_032);
    expect(lines.map((l) => l.map((r) => r.text).join("")).join("")).toBe(text);
    expect(lines.length).toBeGreaterThanOrEqual(1);
    // 悬挂行（行尾闭区间标点溢出）与断行行宽都受容量约束：悬挂字符本身 1em，
    // 故行宽上限为容量 + 一个悬挂全角字符。
    for (const line of lines) {
      const w = line.reduce(
        (acc, r) => acc + estimateTextEmu(r.text, r.sizePt ?? 18),
        0,
      );
      expect(w).toBeLessThanOrEqual(4_235_032 + 16 * EMU_PER_PT + 1);
    }
  });

  it("断行：相邻同字号同色 run 合并时保留 italic / bold / underline（D13）", () => {
    const size = 16;
    const base = { size, color: "#262626" };
    const italicRun = wrapRunsToLines(
      [run("普通", base), run("斜体", { ...base, italic: true })],
      estimateTextEmu("普通斜体", size),
    );
    expect(italicRun).toHaveLength(1);
    expect(italicRun[0]).toHaveLength(2);
    expect(italicRun[0][1].italic).toBe(true);

    const boldRun = wrapRunsToLines(
      [run("普通", base), run("粗体", { ...base, bold: true })],
      estimateTextEmu("普通粗体", size),
    );
    expect(boldRun[0]).toHaveLength(2);
    expect(boldRun[0][1].bold).toBe(true);

    const ulRun = wrapRunsToLines(
      [run("普通", base), run("下划线", { ...base, underline: true })],
      estimateTextEmu("普通下划线", size),
    );
    expect(ulRun[0]).toHaveLength(2);
    expect(ulRun[0][1].underline).toBe(true);
  });

  it("字宽：估算宽度 = em × sizePt × 12700", () => {
    // 中 1.0 + A 0.657（苹方实测）。
    expect(estimateTextEmu("中A", 18)).toBe(1.657 * 18 * EMU_PER_PT);
    expect(estimateTextEmu("", 18)).toBe(0);
  });

  it("断行：CJK 逐字断行，行数随框宽变化", () => {
    const runs = [run("中文字符测试")];
    const narrow = wrapRunsToLines(runs, estimateTextEmu("中", 18) * 2);
    const wide = wrapRunsToLines(runs, estimateTextEmu("中文字符测试", 18));
    expect(narrow.length).toBe(3);
    expect(wide.length).toBe(1);
  });

  it("断行：ASCII 按词优先，空格不孤立成行", () => {
    const runs = [run("hello world foo")];
    const lines = wrapRunsToLines(runs, estimateTextEmu("hello world", 18));
    expect(lines.length).toBe(2);
    expect(lines[0].map((r) => r.text).join("")).toBe("hello world");
    expect(lines[1].map((r) => r.text).join("")).toBe("foo");
  });

  it("混排：ASCII + CJK 混排逐字与按词规则同时生效", () => {
    const runs = [run("中文abc")];
    const lineWidth = estimateTextEmu("中文a", 18);
    const lines = wrapRunsToLines(runs, lineWidth);
    expect(lines.length).toBe(2);
    expect(lines[0].map((r) => r.text).join("")).toBe("中文");
    expect(lines[1].map((r) => r.text).join("")).toBe("abc");
  });

  it("首行缩进容量：WPS p26 第 2 条按 indent 缩减首行，续行用整行（真机实证）", () => {
    // 协同 slide26 系统信创改造框：shape w=4533145，内距 91440×2，indent=355600，
    // 14pt。首行容量 = boxW - indent；续行容量 = boxW。
    const boxW = 4_533_145.229_817_538_5 - 91_440 * 2;
    const p = para(
      [
        run("2.", { size: 14 }),
        run("把原有数据库中数据导出并导入到信创环境数据库集群中。", { size: 14 }),
      ],
      { indent: 355_600, lineSpacing: 2, endSize: 14 },
    );
    const layout = layoutParagraphs([p], boxW, 3_539_429.81, { autofit: false });
    expect(layout.lines).toHaveLength(2);
    const texts = layout.lines.map((l) => l.runs.map((r) => r.text).join(""));
    expect(texts[0]).toBe("2.把原有数据库中数据导出并导入到信创环境数据");
    expect(texts[1]).toBe("库集群中。");
    // 首行估算宽度 ≤ 首行容量（indent 已扣），否则 DOM 会二次折行。
    const firstW = layout.lines[0].runs.reduce(
      (acc, r) => acc + estimateTextEmu(r.text, r.sizePt ?? 18),
      0,
    );
    expect(firstW).toBeLessThanOrEqual(boxW - 355_600 + 1);
    // 续行容量为整行宽度（不扣 indent）。
    const contW = layout.lines[1].runs.reduce(
      (acc, r) => acc + estimateTextEmu(r.text, r.sizePt ?? 18),
      0,
    );
    expect(contW).toBeLessThanOrEqual(boxW + 1);
  });

  it("空段落：产出零行且不报错", () => {
    const layout = layoutParagraphs([], 1_000_000, 500_000);
    expect(layout.lines).toEqual([]);
    expect(layout.fontScalePct).toBe(100);
    expect(layout.overflow).toBe(false);
  });

  it("autofit：同输入两次调用逐字段相等（确定性）", () => {
    const paras = [para([run("很长的中文文本".repeat(20))])];
    const a = normAutofit(paras, 200_000, 100_000);
    const b = normAutofit(paras, 200_000, 100_000);
    expect(a).toEqual(b);
    expect(a.fontScalePct).toBeGreaterThan(0);
  });

  it("autofit：收缩后文本高度不超框", () => {
    const paras = [para([run("很长的中文文本".repeat(4))])];
    const fit = normAutofit(paras, 900_000, 800_000);
    const layout = layoutParagraphs(paras, 900_000, 800_000);
    expect(layout.fontScalePct).toBe(fit.fontScalePct);
    expect(layout.overflow).toBe(false);
    const lineCount = layout.lines.length;
    const maxPt = Math.max(
      ...layout.lines.flatMap((l) => l.runs.map((r) => r.sizePt ?? 18)),
    );
    expect(lineCount * maxPt * 1.2 * EMU_PER_PT).toBeLessThanOrEqual(
      800_000 + 1,
    );
  });

  it("autofit：极端长文本收敛到下限 25% 且标记溢出", () => {
    const paras = [para([run("字".repeat(500))])];
    const fit = normAutofit(paras, 100_000, 50_000);
    expect(fit.fontScalePct).toBe(MIN_FONT_SCALE_PCT);
    expect(fit.overflow).toBe(true);
  });

  it("autofit：短文本不收缩（100%）", () => {
    const paras = [para([run("短")])];
    expect(normAutofit(paras, 1_000_000, 500_000).fontScalePct).toBe(100);
  });

  it("渐变：2 stop 线性渐变结构可表达并由 fill 类型区分", () => {
    // 现状 Rust 端压成单色；此断言锁定类型契约供 2.3 票接入真实渐变。
    const solid: { type: "solid"; color: string } = {
      type: "solid",
      color: "#112233",
    };
    const grad = {
      type: "linearGradient" as const,
      stops: [
        { pos: 0, color: "#112233" },
        { pos: 1, color: "#445566" },
      ],
    };
    expect(solid.type).toBe("solid");
    expect(grad.stops).toHaveLength(2);
    expect(grad.stops[1].pos).toBe(1);
  });

  it("填充：solid 颜色透传、无填充为 none", () => {
    const withFill = buildPptxRenderTree({
      shapes: [shape({ fill: { type: "solid", color: "#abcdef" } })],
    } as PptxSlide);
    const noFill = buildPptxRenderTree({ shapes: [shape()] } as PptxSlide);
    expect(withFill.nodes[0].style.fill).toEqual({
      type: "solid",
      color: "#abcdef",
    });
    expect(noFill.nodes[0].style.fill).toEqual({ type: "none" });
  });

  it("填充：线性渐变结构透传（含角度）", () => {
    const tree = buildPptxRenderTree({
      shapes: [
        shape({
          fill: {
            type: "linearGradient",
            stops: [
              { pos: 0, color: "#ED7D31" },
              { pos: 1, color: "#FFC000" },
            ],
            angle: 90,
          },
        }),
      ],
    } as PptxSlide);
    expect(tree.nodes[0].style.fill).toEqual({
      type: "linearGradient",
      stops: [
        { pos: 0, color: "#ED7D31" },
        { pos: 1, color: "#FFC000" },
      ],
      angle: 90,
    });
  });

  it("表格：节点 kind=table 且含单元格文本行", () => {
    const table: PptxTable = {
      colWidths: [500_000, 500_000],
      rows: [
        {
          height: 200_000,
          cells: [
            { paragraphs: [para([run("甲")])] },
            { paragraphs: [para([run("乙")])] },
          ],
        },
      ],
    };
    const tree = buildPptxRenderTree({
      shapes: [shape({ kind: "table", table })],
    } as PptxSlide);
    expect(tree.nodes[0].kind).toBe("table");
    const texts = (tree.nodes[0].text?.lines ?? []).flatMap((l) =>
      l.runs.map((r) => r.text),
    );
    expect(texts).toContain("甲");
    expect(texts).toContain("乙");
  });

  it("图片：节点 kind=image 且无文本布局", () => {
    const tree = buildPptxRenderTree({
      shapes: [shape({ kind: "image", image: "data:image/png;base64,xx" })],
    } as PptxSlide);
    expect(tree.nodes[0].kind).toBe("image");
    expect(tree.nodes[0].text).toBeUndefined();
  });

  it("旋转/翻转：rotation 与 flipH/flipV 透传到 style", () => {
    const tree = buildPptxRenderTree({
      shapes: [shape({ rotation: 30, flipH: true, flipV: true })],
    } as PptxSlide);
    expect(tree.nodes[0].style.rotationDeg).toBe(30);
    expect(tree.nodes[0].style.flipH).toBe(true);
    expect(tree.nodes[0].style.flipV).toBe(true);
  });

  it("诊断：未知 kind（line）降级 placeholder 节点", () => {
    const tree = buildPptxRenderTree({
      shapes: [shape({ kind: "line", stroke: "#000000" })],
    } as PptxSlide);
    expect(tree.nodes[0].kind).toBe("placeholder");
  });

  it("shapeId：数值 id 透传为字符串", () => {
    const tree = buildPptxRenderTree({
      shapes: [shape({ shapeId: 7 })],
    } as PptxSlide);
    expect(tree.nodes[0].shapeId).toBe("7");
  });

  it("锚点：middle / bottom 透传到 text.anchor", () => {
    const paras = [para([run("文本")])];
    expect(
      layoutParagraphs(paras, 1_000_000, 500_000, { anchor: "middle" }).anchor,
    ).toBe("middle");
    expect(
      layoutParagraphs(paras, 1_000_000, 500_000, { anchor: "bottom" }).anchor,
    ).toBe("bottom");
    const tree = buildPptxRenderTree({
      shapes: [shape({ paragraphs: paras, anchor: "middle" })],
    } as PptxSlide);
    expect(tree.nodes[0].text?.anchor).toBe("middle");
  });

  it("行距：lineSpacingPt 优先于 lineSpacing，缺省 1.2", () => {
    const paras = [para([run("行距")], { lineSpacing: 2, lineSpacingPt: 24 })];
    const layout = layoutParagraphs(paras, 1_000_000, 500_000);
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0].align).toBe("left");
  });

  it("对齐：center / right / justify 规范化透传", () => {
    const paras = [
      para([run("a")], { align: "center" }),
      para([run("b")], { align: "right" }),
      para([run("c")], { align: "justify" }),
      para([run("d")], { align: "weird" }),
    ];
    const layout = layoutParagraphs(paras, 1_000_000, 500_000);
    expect(layout.lines.map((l) => l.align)).toEqual([
      "center",
      "right",
      "justify",
      "left",
    ]);
  });
});

describe("pptxRenderTree autofit 接线（#2988）", () => {
  it("normAutofit 无 fontScale：文本超出形状框时二分收缩", () => {
    const long = "很长的中文文本".repeat(30);
    const tree = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          w: 1_000_000,
          h: 2_000_000,
          autofit: "norm",
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    const text = tree.nodes[0].text;
    expect(text).toBeDefined();
    expect(text!.fontScalePct).toBeLessThan(100);
    expect(text!.overflow).toBe(false);
  });

  it("显式 fontScale：字号严格等于 pt × scale/100", () => {
    const tree = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          autofit: "norm",
          fontScale: 62.5,
          lnSpcReduction: 10,
          paragraphs: [para([run("标题", { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    const text = tree.nodes[0].text!;
    expect(text.fontScalePct).toBe(62.5);
    expect(text.lnSpcReductionPct).toBe(10);
    const sizePt = text.lines[0].runs[0].sizePt!;
    expect(sizePt).toBeCloseTo(24 * 0.625, 6);
  });

  it("无 autofit 字段：不收缩（100%），行为不变", () => {
    const long = "很长的中文文本".repeat(30);
    const tree = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          w: 1_000_000,
          h: 300_000,
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    const text = tree.nodes[0].text!;
    expect(text.fontScalePct).toBe(100);
  });

  it("autofit=none：不收缩", () => {
    const long = "很长的中文文本".repeat(30);
    const tree = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          w: 1_000_000,
          h: 300_000,
          autofit: "none",
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    expect(tree.nodes[0].text!.fontScalePct).toBe(100);
  });

  it("spAutoFit：不缩文字（100%），行按原字号自然换行", () => {
    const long = "很长的中文文本".repeat(30);
    const tree = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          w: 1_000_000,
          h: 300_000,
          autofit: "sp",
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    const text = tree.nodes[0].text!;
    expect(text.fontScalePct).toBe(100);
    // 原字号 24pt 未被缩放。
    expect(text.lines[0].runs[0].sizePt).toBe(24);
    // 与 autofit=false 同输入逐字段一致（sp 不改变排版结果）。
    const noFit = buildPptxRenderTree({
      width: 12_192_000,
      height: 6_858_000,
      shapes: [
        shape({
          w: 1_000_000,
          h: 300_000,
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    expect(text.lines).toEqual(noFit.nodes[0].text!.lines);
  });

  it("spAutoFit：文本溢出时形状向下长高（node.rect.h 增大），字号仍 100%", () => {
    // 真机 p42 客户需求框：w=4417912 h=1672253，内距 91440×2，16pt，
    // 两段各带 spaceBefore/spaceAfter=4，共 6 行 → 原框装不下，形状须长高。
    const paragraphs = [
      para(
        [
          run("在", { size: 16 }),
          run("非信创环境财务司、人事司等司局", { size: 16, bold: true }),
          run("已在司局范围内使用协同办公系统（公文、审批、文档等）。", { size: 16 }),
        ],
        { spaceBefore: 4, spaceAfter: 4 },
      ),
      para(
        [
          run("在本次", { size: 16 }),
          run("AQKK", { size: 16 }),
          run("试点建设中，致远作为核心供应商，", { size: 16 }),
          run("承建总局", { size: 16 }),
          run("13", { size: 16 }),
          run("个司局的公文处理与协同办公系统建设", { size: 16 }),
          run("。", { size: 16 }),
        ],
        { spaceBefore: 4, spaceAfter: 4 },
      ),
    ];
    const w = 4_417_912;
    const h = 1_672_253;
    const pad: [number, number, number, number] = [45_720, 91_440, 45_720, 91_440];
    const tree = buildPptxRenderTree({
      shapes: [shape({ w, h, autofit: "sp", padding: pad, paragraphs })],
    } as PptxSlide);
    const node = tree.nodes[0];
    const boxW = w - pad[1] - pad[3];
    const boxH = h - pad[0] - pad[2];
    const need = measureParagraphsHeightEmu(paragraphs, boxW);
    expect(need).toBeGreaterThan(boxH);
    // 字号不缩。
    expect(node.text!.fontScalePct).toBe(100);
    // 形状长高：顶/左/宽不变，高度 = 原高 + (所需 − 原内容高)。
    expect(node.rect.x).toBe(0);
    expect(node.rect.y).toBe(0);
    expect(node.rect.w).toBe(w);
    expect(node.rect.h).toBeCloseTo(h + (need - boxH), 6);
    expect(node.rect.h).toBeGreaterThan(h);
  });

  it("spAutoFit：文本装得下时不长高（保持原几何）", () => {
    const tree = buildPptxRenderTree({
      shapes: [
        shape({
          w: 4_000_000,
          h: 1_000_000,
          autofit: "sp",
          paragraphs: [para([run("短文本", { size: 16 })])],
        }),
      ],
    } as PptxSlide);
    expect(tree.nodes[0].rect.h).toBe(1_000_000);
  });

  it("normAutofit 仍收缩文字（不受 sp 长高影响）", () => {
    const long = "很长的中文文本".repeat(30);
    const tree = buildPptxRenderTree({
      shapes: [
        shape({
          w: 1_000_000,
          h: 2_000_000,
          autofit: "norm",
          paragraphs: [para([run(long, { size: 24 })])],
        }),
      ],
    } as PptxSlide);
    expect(tree.nodes[0].text!.fontScalePct).toBeLessThan(100);
    // norm 不改变形状几何。
    expect(tree.nodes[0].rect.h).toBe(2_000_000);
  });

  it("CJK 断行：RenderTree 行数随框宽收敛，文本严格保留", () => {
    const body = "中文字符测试".repeat(10);
    const narrow = buildPptxRenderTree({
      shapes: [
        shape({ w: 500_000, h: 1_000_000, paragraphs: [para([run(body)])] }),
      ],
    } as PptxSlide);
    const wide = buildPptxRenderTree({
      shapes: [
        shape({ w: 5_000_000, h: 1_000_000, paragraphs: [para([run(body)])] }),
      ],
    } as PptxSlide);
    const narrowText = narrow.nodes[0]
      .text!.lines.flatMap((l) => l.runs.map((r) => r.text))
      .join("");
    const wideText = wide.nodes[0]
      .text!.lines.flatMap((l) => l.runs.map((r) => r.text))
      .join("");
    expect(narrowText).toBe(body);
    expect(wideText).toBe(body);
    expect(narrow.nodes[0].text!.lines.length).toBeGreaterThan(
      wide.nodes[0].text!.lines.length,
    );
  });

  it("段落间距：多行段落 spaceBefore 只挂首行、spaceAfter 只挂末行", () => {
    // 长句在窄框下折成多行；段距是段落属性，不得每行重复（否则行间多空隙、
    // 整段高度虚高，真机 p42 文本框溢出）。
    const p = para([run("很长的中文文本".repeat(6), { size: 16 })], {
      spaceBefore: 4,
      spaceAfter: 4,
    });
    const layout = layoutParagraphs([p], 900_000, 10_000_000, { autofit: false });
    expect(layout.lines.length).toBeGreaterThan(2);
    expect(layout.lines[0].spaceBefore).toBe(4);
    expect(layout.lines[0].spaceAfter).toBeUndefined();
    for (const mid of layout.lines.slice(1, -1)) {
      expect(mid.spaceBefore).toBeUndefined();
      expect(mid.spaceAfter).toBeUndefined();
    }
    expect(layout.lines.at(-1)!.spaceBefore).toBeUndefined();
    expect(layout.lines.at(-1)!.spaceAfter).toBe(4);
  });

  it("段落布局字段透传：marginLeft / tabs / bullet / lineSpacing", () => {
    const tree = buildPptxRenderTree({
      shapes: [
        shape({
          paragraphs: [
            para([run("\t标题", { size: 16, bold: true })], {
              marginLeft: 374_650,
              tabs: [593_725],
              bullet: "●",
              lineSpacing: 1.5,
              spaceBefore: 2,
              spaceAfter: 3,
            }),
          ],
        }),
      ],
    } as PptxSlide);
    const line = tree.nodes[0].text!.lines[0];
    expect(line.marginLeft).toBe(374_650);
    expect(line.tabs).toEqual([593_725]);
    expect(line.bullet).toBe("●");
    expect(line.lineSpacing).toBe(1.5);
    expect(line.spaceBefore).toBe(2);
    expect(line.spaceAfter).toBe(3);
  });
});

describe("pptxRenderTree 项目符号悬挂缩进（真机 slide6 / slide14）", () => {
  it("marL>0 缩减可用宽度：同一文本比 marL=0 断出更多行", () => {
    const body = "矩形 143 协同办公场景说明文字";
    const marL = 285_750;
    const boxW = 1_400_000;
    const withMarL = layoutParagraphs(
      [
        para([run(body, { size: 14 })], {
          marginLeft: marL,
          indent: -marL,
          bullet: "●",
        }),
      ],
      boxW,
      10_000_000,
    );
    const noMarL = layoutParagraphs(
      [para([run(body, { size: 14 })])],
      boxW,
      10_000_000,
    );
    expect(withMarL.lines.length).toBeGreaterThan(noMarL.lines.length);
  });

  it("项目符号只在首行：续行无 bullet / indent，保留 marginLeft", () => {
    const body = "矩形 143 协同办公场景说明文字";
    const marL = 285_750;
    const layout = layoutParagraphs(
      [
        para([run(body, { size: 14 })], {
          marginLeft: marL,
          indent: -marL,
          bullet: "●",
        }),
      ],
      1_400_000,
      10_000_000,
    );
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[0].bullet).toBe("●");
    expect(layout.lines[0].indent).toBe(-marL);
    expect(layout.lines[0].marginLeft).toBe(marL);
    for (const cont of layout.lines.slice(1)) {
      expect(cont.bullet).toBeUndefined();
      expect(cont.indent).toBeUndefined();
      expect(cont.marginLeft).toBe(marL);
    }
    // 文本不丢失：所有行拼回原文。
    const text = layout.lines
      .flatMap((l) => l.runs.map((r) => r.text))
      .join("");
    expect(text).toBe(body);
  });

  it("单行段落仍保留 bullet / indent / marginLeft（旧断言不回归）", () => {
    const layout = layoutParagraphs(
      [
        para([run("短")], {
          marginLeft: 171_450,
          indent: -171_450,
          bullet: "●",
        }),
      ],
      1_000_000,
      500_000,
    );
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0].bullet).toBe("●");
    expect(layout.lines[0].indent).toBe(-171_450);
    expect(layout.lines[0].marginLeft).toBe(171_450);
  });

  it("marL=0 / 缺省：行为与旧版一致（无缩进、bullet 正常）", () => {
    const layout = layoutParagraphs(
      [para([run("项目符号")], { bullet: "●" })],
      1_000_000,
      500_000,
    );
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0].bullet).toBe("●");
    expect(layout.lines[0].marginLeft).toBeUndefined();
    expect(layout.lines[0].indent).toBeUndefined();
  });
});

describe("pptxRenderTree 硬换行（<a:br/> 编码为 run 内 \\n）", () => {
  it("run 内 \\n 拆成两行，文本不丢失", () => {
    const layout = layoutParagraphs(
      [para([run("2）人员密级\n3）人员密级可访问的文件密级范围", { size: 14 })])],
      4_000_000,
      500_000,
      { autofit: false },
    );
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0].runs.map((r) => r.text).join("")).toBe("2）人员密级");
    expect(layout.lines[1].runs.map((r) => r.text).join("")).toBe(
      "3）人员密级可访问的文件密级范围",
    );
  });

  it("硬换行高度计入段落总高（2 行）", () => {
    const single = measureParagraphsHeightEmu(
      [para([run("2）人员密级", { size: 14 })])],
      4_000_000,
    );
    const br = measureParagraphsHeightEmu(
      [para([run("2）人员密级\n3）人员密级可访问的文件密级范围", { size: 14 })])],
      4_000_000,
    );
    expect(br).toBeGreaterThan(single);
    expect(br).toBeCloseTo(single * 2, -2);
  });

  it("多 run 中间夹 \\n：每段独立成行", () => {
    const layout = layoutParagraphs(
      [
        para([
          run("甲", { size: 14 }),
          run("乙\n丙", { size: 14 }),
          run("丁", { size: 14 }),
        ]),
      ],
      1_000_000,
      500_000,
      { autofit: false },
    );
    const texts = layout.lines.map((l) => l.runs.map((r) => r.text).join(""));
    expect(texts).toEqual(["甲乙", "丙丁"]);
  });
});
