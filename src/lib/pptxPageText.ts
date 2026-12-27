/**
 * pptx 页面文本提取（pptx-pages-view 1.4 / #3307）：
 * 复制选中页全部可读文本（标题 / 文本块 / 形状段落 / 表格单元格 / 图表 /
 * 导图 / OLE），供「复制所选页内容」使用。
 *
 * 结构类型在此本地声明（不 import PptxViewer，避免循环依赖），字段与
 * PptxViewer 的 PptxSlide / PptxShape 对齐；只读所需的最小字段集。
 */

export interface PptxPageRun {
  text?: string | null;
}

export interface PptxPageParagraph {
  runs?: PptxPageRun[] | null;
}

export interface PptxPageTableCell {
  paragraphs?: PptxPageParagraph[] | null;
  hidden?: boolean;
}

export interface PptxPageTableRow {
  cells?: PptxPageTableCell[] | null;
}

export interface PptxPageTable {
  rows?: PptxPageTableRow[] | null;
}

export interface PptxPageChartSeries {
  name?: string | null;
  values?: number[] | null;
}

export interface PptxPageChart {
  title?: string | null;
  categories?: string[] | null;
  series?: PptxPageChartSeries[] | null;
}

export interface PptxPageDiagramNode {
  text?: string | null;
}

export interface PptxPageDiagram {
  nodes?: PptxPageDiagramNode[] | null;
}

export interface PptxPageOle {
  name?: string | null;
}

export interface PptxPageShape {
  paragraphs?: PptxPageParagraph[] | null;
  table?: PptxPageTable | null;
  chart?: PptxPageChart | null;
  diagram?: PptxPageDiagram | null;
  ole?: PptxPageOle | null;
  imageEntry?: string | null;
}

export interface PptxPageSlide {
  title?: string | null;
  blocks?: string[] | null;
  shapes?: PptxPageShape[] | null;
}

/** 折叠空白串（含换行 / 制表）为单个空格并 trim，用于去重比较。 */
export function collapseText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** 段落全文（各 run 拼接）。 */
function paragraphText(p: PptxPageParagraph): string {
  return (p.runs ?? []).map((r) => r.text ?? "").join("");
}

/**
 * 一组段落的文本：整段全文 + 每段折叠文本（跳过空段）。
 * 标题 / 文本块只要与其中任一相等即视为「已被形状覆盖」。
 */
export function paragraphTexts(
  paragraphs: PptxPageParagraph[] | null | undefined,
): string[] {
  const list = paragraphs ?? [];
  const full = list.map(paragraphText).join(" ");
  const texts = [collapseText(full)];
  for (const p of list) {
    const t = collapseText(paragraphText(p));
    if (t) texts.push(t);
  }
  return texts;
}

/**
 * 形状的全部文本：形状自身段落 + 表格每个单元格的段落（含 hidden 单元格，
 * 其文本可能仍存在——漏掉会把表格文字当作未覆盖块重复倾倒）。
 */
export function shapeTexts(shape: PptxPageShape): string[] {
  const texts = paragraphTexts(shape.paragraphs);
  const table = shape.table;
  if (table) {
    for (const row of table.rows ?? []) {
      for (const cell of row.cells ?? []) {
        texts.push(...paragraphTexts(cell.paragraphs));
      }
    }
  }
  return texts;
}

/**
 * 结构化页中未被形状覆盖的标题 / 文本块（与 PptxViewer 的 uncoveredSlideText
 * 同规则）：title 有值且不等于任何形状全文 / 段文本时才返回；blocks 过滤掉
 * 被形状覆盖的、以及与 title 相同的条目。
 */
export function uncoveredSlideText(slide: PptxPageSlide): {
  title: string | null;
  blocks: string[];
} {
  const covered = new Set<string>();
  for (const shape of slide.shapes ?? []) {
    for (const t of shapeTexts(shape)) {
      if (t) covered.add(t);
    }
  }
  const title = slide.title ? collapseText(slide.title) : "";
  const uncoveredTitle =
    title && !covered.has(title) ? (slide.title ?? null) : null;
  const blocks = (slide.blocks ?? []).filter((b) => {
    const t = collapseText(b);
    if (!t) return false;
    if (covered.has(t)) return false;
    if (uncoveredTitle && t === collapseText(uncoveredTitle)) return false;
    return true;
  });
  return { title: uncoveredTitle, blocks };
}

/**
 * 一页的全部可读文本，按阅读顺序用 `\n` 连接（跳过空行）：
 * - 未被形状覆盖的标题 / 文本块；
 * - 每个形状：自身段落 → 表格单元格 → 图表（标题 / 分类 / 系列名）→
 *   导图节点 → OLE 名称。
 */
export function slidePageText(slide: PptxPageSlide): string {
  const { title: uncoveredTitle, blocks } = uncoveredSlideText(slide);

  const lines: string[] = [];
  if (uncoveredTitle) lines.push(uncoveredTitle);
  for (const b of blocks) lines.push(b);

  for (const shape of slide.shapes ?? []) {
    for (const p of shape.paragraphs ?? []) {
      const t = paragraphText(p);
      if (t.trim()) lines.push(t);
    }
    const table = shape.table;
    if (table) {
      for (const row of table.rows ?? []) {
        for (const cell of row.cells ?? []) {
          for (const p of cell.paragraphs ?? []) {
            const t = paragraphText(p);
            if (t.trim()) lines.push(t);
          }
        }
      }
    }
    const chart = shape.chart;
    if (chart) {
      if (chart.title && chart.title.trim()) lines.push(chart.title);
      for (const c of chart.categories ?? []) {
        if (c && c.trim()) lines.push(c);
      }
      for (const s of chart.series ?? []) {
        if (s.name && s.name.trim()) lines.push(s.name);
        const values = (s.values ?? []).filter(
          (v): v is number => typeof v === "number",
        );
        if (values.length > 0) lines.push(values.join(" "));
      }
    }
    const diagram = shape.diagram;
    if (diagram) {
      for (const n of diagram.nodes ?? []) {
        if (n.text && n.text.trim()) lines.push(n.text);
      }
    }
    if (shape.ole && shape.ole.name && shape.ole.name.trim()) {
      lines.push(shape.ole.name);
    }
  }

  return lines.filter((l) => l.trim().length > 0).join("\n");
}

/**
 * 选中页的文本：
 * - 归一化唯一有效下标（0 ≤ i < slides.length），按页序升序；
 * - 恰好 1 页：无页头，直接返回该页文本；
 * - 多页：每页非空文本块为 `第 ${i + 1} 页\n${text}`，块间用 `\n\n` 连接
 *   （跳过空页；全空返回 ""）。
 */
export function selectionPageText(
  slides: readonly PptxPageSlide[],
  indices: Iterable<number>,
): string {
  const valid = new Set<number>();
  for (const raw of indices) {
    const i = Number(raw);
    if (!Number.isInteger(i) || i < 0 || i >= slides.length) continue;
    valid.add(i);
  }
  const sorted = [...valid].sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  if (sorted.length === 1) return slidePageText(slides[sorted[0]]);
  const blocks: string[] = [];
  for (const i of sorted) {
    const text = slidePageText(slides[i]);
    if (text.trim()) blocks.push(`第 ${i + 1} 页\n${text}`);
  }
  return blocks.join("\n\n");
}
