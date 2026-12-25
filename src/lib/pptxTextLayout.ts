/**
 * PPTX 文本排版纯函数（format-fidelity-b / 1.3，#2983）。
 *
 * 从 `pptxRenderTree.ts` 拆出的同族纯函数：字宽估算、CJK 逐字断行、行距、
 * 二分 autofit。无 DOM / canvas / react 依赖，字宽为确定性估算（不调用
 * measureText；真实字体度量留待真机确认，见 design.md D4）。
 */

import type { PptxParagraph, PptxRun } from "../components/Content/PptxViewer";
import type {
  LayoutOpts,
  PptxRenderLine,
  PptxRenderRun,
  PptxTextLayout,
} from "./pptxRenderTree";

/** 1 磅对应的 EMU 数。 */
export const EMU_PER_PT = 12_700;
/** normAutofit 收缩下限（百分比）。 */
export const MIN_FONT_SCALE_PCT = 25;

/** 单字符 em 宽度：CJK / 全角 1.0，ASCII 半角 0.5（控制符 / 空白按 0）。 */
export function charEmWidth(ch: string): number {
  if (ch === "\t" || ch === "\n" || ch === "\r") return 0;
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1;
  return 0.5;
}

/** 一段文本在 sizePt 字号下的估算宽度（EMU）。 */
export function estimateTextEmu(text: string, sizePt: number): number {
  let em = 0;
  for (const ch of text) em += charEmWidth(ch);
  return em * sizePt * EMU_PER_PT;
}

function runSizePt(run: PptxRun): number {
  return run.size && run.size > 0 ? run.size : 18;
}

function normAlign(raw: string | null | undefined): PptxRenderLine["align"] {
  if (raw === "center" || raw === "right" || raw === "justify") return raw;
  return "left";
}

/** 段内硬换行（run.text 里的 \n）切分为多个可视行。 */
function splitHardLines(runs: PptxRenderRun[]): PptxRenderRun[][] {
  const out: PptxRenderRun[][] = [[]];
  for (const run of runs) {
    const parts = run.text.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) out.push([]);
      if (part) out[out.length - 1].push({ ...run, text: part });
    });
  }
  return out;
}

/** 词优先 + CJK 逐字断行：返回每行的 runs（宽度不超过 boxWEmu）。 */
export function wrapRunsToLines(
  runs: PptxRun[],
  boxWEmu: number,
): PptxRenderRun[][] {
  const normalized: PptxRenderRun[] = runs.map((run) => ({
    text: run.text ?? "",
    color: run.color ?? undefined,
    bold: run.bold,
    italic: run.italic,
    underline: run.underline,
    sizePt: runSizePt(run),
  }));
  const lines: PptxRenderRun[][] = [];
  let current: PptxRenderRun[] = [];
  let width = 0;
  let word = "";
  let wordEmu = 0;
  let wordRun: PptxRenderRun = { text: "" };

  const breakLine = (): void => {
    if (current.length > 0) {
      lines.push(current);
      current = [];
      width = 0;
    }
  };

  const EPS = 1;
  const fits = (w: number): boolean => w <= boxWEmu + EPS;
  const flushWord = (): void => {
    if (!word) return;
    if (!fits(width + wordEmu) && current.length > 0) breakLine();
    current.push({ ...wordRun, text: word });
    width += wordEmu;
    word = "";
    wordEmu = 0;
  };

  const pushSpace = (run: PptxRenderRun): void => {
    const w = 0.5 * (run.sizePt ?? 18) * EMU_PER_PT;
    if (!fits(width + w) && current.length > 0) return;
    const last = current[current.length - 1];
    if (last && last.sizePt === run.sizePt && last.color === run.color) {
      current[current.length - 1] = { ...last, text: last.text + " " };
    } else {
      current.push({ ...run, text: " " });
    }
    width += w;
  };

  const pushChar = (run: PptxRenderRun, ch: string, em: number): void => {
    const sizePt = run.sizePt ?? 18;
    const w = em * sizePt * EMU_PER_PT;
    if (!fits(width + w) && current.length > 0) breakLine();
    const last = current[current.length - 1];
    if (last && last.sizePt === sizePt && last.color === run.color) {
      current[current.length - 1] = { ...last, text: last.text + ch };
    } else {
      current.push({ ...run, text: ch });
    }
    width += w;
  };

  for (const run of normalized) {
    for (const hard of splitHardLines([run])) {
      for (const piece of hard) {
        wordRun = { ...piece, text: "" };
        for (const ch of piece.text) {
          const em = charEmWidth(ch);
          if (em >= 1) {
            flushWord();
            pushChar(piece, ch, em);
          } else if (ch === " ") {
            flushWord();
            pushSpace(piece);
          } else {
            word += ch;
            wordEmu += em * (piece.sizePt ?? 18) * EMU_PER_PT;
          }
        }
        flushWord();
      }
    }
  }
  flushWord();
  breakLine();
  if (lines.length === 0) lines.push([]);
  return lines;
}

/** 段落行距（倍率）：line_spacing（倍率）> line_spacing_pt（固定 pt）> 默认 1.2。 */
export function lineHeightFactor(para: PptxParagraph): number {
  if (para.lineSpacing && para.lineSpacing > 0) return para.lineSpacing;
  if (para.lineSpacingPt && para.lineSpacingPt > 0) {
    const base = Math.max(para.endSize ?? 18, 1);
    return para.lineSpacingPt / base;
  }
  return 1.2;
}

function paraBlockHeightEmu(
  para: PptxParagraph,
  boxWEmu: number,
  scalePct: number,
): number {
  const runs = para.runs ?? [];
  // 断行随字号缩放：收缩后每行容纳更多字符，行数必须按缩放后字号重算，
  // 否则二分收缩会被高估（行数用原始字号，导致永远装不下）。
  const scaledRuns = runs.map((r) => ({
    ...r,
    size: (r.size && r.size > 0 ? r.size : 18) * (scalePct / 100),
  }));
  // marL>0 时正文从 marL 起排，可用宽度相应缩减（与 layoutParagraphs 一致）。
  const reserve = Math.max(0, para.marginLeft ?? 0);
  const lineCount = wrapRunsToLines(
    scaledRuns,
    Math.max(1, boxWEmu - reserve),
  ).length;
  const sizes = runs.map((r) => runSizePt(r));
  const maxPt = sizes.length > 0 ? Math.max(...sizes) : (para.endSize ?? 18);
  // 固定行距（pt）随字号缩放；百分比行距与字号无关（倍率 × 缩放后字号）。
  const lineEmu =
    para.lineSpacingPt && para.lineSpacingPt > 0
      ? para.lineSpacingPt * EMU_PER_PT * (scalePct / 100)
      : maxPt * lineHeightFactor(para) * EMU_PER_PT * (scalePct / 100);
  const spaceBefore = (para.spaceBefore ?? 0) * EMU_PER_PT;
  const spaceAfter = (para.spaceAfter ?? 0) * EMU_PER_PT;
  return lineCount * lineEmu + spaceBefore + spaceAfter;
}

function blockHeightEmu(
  paragraphs: PptxParagraph[],
  boxWEmu: number,
  scalePct: number,
): number {
  let total = 0;
  for (const para of paragraphs) {
    total += paraBlockHeightEmu(para, boxWEmu, scalePct);
  }
  return total;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 二分收缩字号：初始 100%，若文本装不下则对半收缩，直到装得下或触及下限。
 *
 * 循环不变量：`lo`（装得下的最大已知百分比）与 `hi`（装不下的最小已知百分比）
 * 之间始终夹着答案；每轮取中点，装得下则抬 `lo`，否则压 `hi`。
 * 终止条件：区间宽度 ≤ 0.5 个百分点（避免浮点精度死循环），或触及下限。
 * 确定性：纯算术、无随机、无外部状态，同输入两次调用逐字段相等。
 */
export function normAutofit(
  paragraphs: PptxParagraph[],
  boxWEmu: number,
  boxHEmu: number,
  opts: LayoutOpts = {},
): { fontScalePct: number; lnSpcReductionPct: number; overflow: boolean } {
  const minScale = Math.max(1, opts.minFontScalePct ?? MIN_FONT_SCALE_PCT);
  const fits = (scalePct: number): boolean =>
    blockHeightEmu(paragraphs, boxWEmu, scalePct) <= boxHEmu;
  if (fits(100))
    return { fontScalePct: 100, lnSpcReductionPct: 0, overflow: false };

  let lo = minScale;
  let hi = 100;
  if (fits(lo)) {
    while (hi - lo > 0.5) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    return { fontScalePct: round2(lo), lnSpcReductionPct: 0, overflow: false };
  }
  const reduced = blockHeightEmu(paragraphs, boxWEmu, minScale) * 0.6;
  if (reduced <= boxHEmu) {
    return { fontScalePct: minScale, lnSpcReductionPct: 40, overflow: false };
  }
  return { fontScalePct: minScale, lnSpcReductionPct: 40, overflow: true };
}

/** 排版段落为文本行 + autofit 结果（垂直锚只决定渲染期 y 偏移，不改变行内容）。 */
export function layoutParagraphs(
  paragraphs: PptxParagraph[],
  boxWEmu: number,
  boxHEmu: number,
  opts: LayoutOpts = {},
): PptxTextLayout {
  const safeBoxW = Math.max(boxWEmu, 1);
  const safeBoxH = Math.max(boxHEmu, 0);
  const autofitEnabled = opts.autofit ?? true;
  const explicitScale =
    typeof opts.fontScalePct === "number" && opts.fontScalePct > 0
      ? opts.fontScalePct
      : undefined;
  const fit =
    explicitScale !== undefined
      ? {
          fontScalePct: explicitScale,
          lnSpcReductionPct: 0,
          overflow:
            blockHeightEmu(paragraphs, safeBoxW, explicitScale) > safeBoxH,
        }
      : autofitEnabled
        ? normAutofit(paragraphs, safeBoxW, safeBoxH, opts)
        : { fontScalePct: 100, lnSpcReductionPct: 0, overflow: false };
  const scale = fit.fontScalePct;
  const lines: PptxRenderLine[] = [];
  for (const para of paragraphs) {
    // marL>0 时正文从 marL 起排，可用宽度相应缩减（与 paraBlockHeightEmu 一致，
    // 否则 autofit 行数估算与实际断行宽度不符）。
    const reserve = Math.max(0, para.marginLeft ?? 0);
    // 断行按缩放后字号：与 normAutofit 的行数估算一致，否则渲染行数与
    // 收缩判定各说各话（视觉行数与实际装下的行数不符）。
    const scaledRuns = (para.runs ?? []).map((r) => ({
      ...r,
      size: (r.size && r.size > 0 ? r.size : 18) * (scale / 100),
    }));
    const wrapped = wrapRunsToLines(
      scaledRuns,
      Math.max(1, safeBoxW - reserve),
    );
    wrapped.forEach((runLine, lineIndex) => {
      lines.push({
        runs: runLine,
        align: normAlign(para.align),
        // bullet / indent 只属于段落首行：续行若重复会每行都画一个项目符号
        // （真机 slide6 的「矩形 143」被画成 3 个圆点），且负 indent 在
        // WebKit 下会把首行项目符号甩到形状边框外。
        bullet: lineIndex === 0 ? (para.bullet ?? undefined) : undefined,
        indent: lineIndex === 0 ? (para.indent ?? undefined) : undefined,
        // marginLeft 每行保留：续行左缘对齐 marL（悬挂缩进的文字列）。
        marginLeft: para.marginLeft ?? undefined,
        tabs: para.tabs && para.tabs.length > 0 ? para.tabs : undefined,
        spaceBefore: para.spaceBefore ?? undefined,
        spaceAfter: para.spaceAfter ?? undefined,
        lineSpacing: para.lineSpacing ?? undefined,
        lineSpacingPt: para.lineSpacingPt ?? undefined,
      });
    });
  }
  return {
    lines,
    anchor: opts.anchor ?? "top",
    fontScalePct: scale,
    lnSpcReductionPct: fit.lnSpcReductionPct,
    overflow: fit.overflow,
  };
}
