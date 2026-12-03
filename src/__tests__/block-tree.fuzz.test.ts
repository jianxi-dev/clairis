/** 块树核心 property/fuzz 测试（change editor-block-tree / 票 #2057）。
 *
 * 用 xorshift32 定性伪随机（无新依赖）批量生成 Markdown 文档，断言核心
 * 不变量：解析不抛错、列数守恒、切分互不重叠且在界内、比例归一无 NaN/负数、
 * 有序编号在连续自动项上单调。
 */
import { describe, expect, it } from "vitest";
import {
  normalizeRatios,
  orderedNumber,
  parseColumns,
  splitTopLevelBlocks,
  type GridNode,
  type CellBlock,
} from "../editors/block-tree";

/** xorshift32：确定性伪随机数发生器。 */
function xorshift32(seed: number): () => number {
  let x = seed >>> 0;
  if (x === 0) x = 0x9e3779b9;
  return () => {
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    return x >>> 0;
  };
}

/** 生成随机文档的行字母表：标题 / 列表 / 围栏 / 表格 / 段落 / 空行。 */
const LINE_ALPHABET: readonly string[] = [
  "",
  "",
  "# 标题甲",
  "#### 四级标题",
  "段落文字甲乙丙",
  "另一段短语",
  "- 无序项甲",
  "- 无序项乙",
  "* 星号项",
  "  - 嵌套项",
  "1. 有序项",
  "4. 跳号项",
  "2. [x] 任务项",
  "| 表头 | 内容 |",
  "|---|---|",
  "| 单元 | 数据 |",
  "|   |   |",
  "```",
  "```js",
  "代码内容 abc",
  "~~~",
  "::: {.col-2}",
  "::: {.col-3 cols:20,30,50}",
  "::: {.note}",
  ":::",
  "> 引用行",
  "> [!note] 标注",
  "---",
  "***",
];

/** 按字母表随机拼一篇 8~32 行的文档。 */
function randomDoc(rand: () => number): string {
  const count = 8 + (rand() % 25);
  const lines: string[] = [];
  for (let i = 0; i < count; i += 1) {
    lines.push(LINE_ALPHABET[rand() % LINE_ALPHABET.length]!);
  }
  return lines.join("\n");
}

/** 断言切出的块序列互不重叠、按序、且落在 [base, base+len] 内，文本可回切还原。 */
function expectBlockInvariants(
  blocks: CellBlock[],
  base: number,
  source: string,
) {
  let prevTo = base;
  for (const block of blocks) {
    expect(block.from).toBeGreaterThanOrEqual(prevTo);
    expect(block.from).toBeLessThanOrEqual(block.to);
    expect(block.to).toBeLessThanOrEqual(base + source.length);
    expect(block.text).toBe(source.slice(block.from - base, block.to - base));
    prevTo = block.to;
  }
}

/** 单个网格的结构不变量。 */
function expectGridInvariants(grid: GridNode, doc: string) {
  expect(grid.count).toBeGreaterThan(0);
  expect(grid.count).toBeLessThanOrEqual(6);
  expect(grid.columns).toHaveLength(grid.count);
  expect(grid.from).toBeGreaterThanOrEqual(0);
  expect(grid.from).toBeLessThanOrEqual(grid.openFrom);
  expect(grid.openFrom).toBeLessThan(grid.openTo);
  expect(grid.openTo).toBeLessThanOrEqual(grid.to);
  expect(grid.to).toBeLessThanOrEqual(doc.length);
  for (const column of grid.columns) {
    let prevTo = grid.from;
    for (const block of column.blocks) {
      expect(block.from).toBeGreaterThanOrEqual(prevTo);
      expect(block.to).toBeLessThanOrEqual(grid.to);
      prevTo = block.to;
    }
  }
}

describe("块树核心 fuzz 不变量", () => {
  it("200 篇随机文档上解析 / 切分 / 归一 / 编号全部守恒", () => {
    const rand = xorshift32(2057);
    const DOC_COUNT = 200;
    for (let i = 0; i < DOC_COUNT; i += 1) {
      const doc = randomDoc(rand);

      // 1. parseColumns 不抛错，且每个网格 columns.length === count。
      const grids = parseColumns(doc);
      for (const grid of grids) {
        expectGridInvariants(grid, doc);
      }

      // 2. 对随机切片直测 splitTopLevelBlocks：偏移互不重叠且在界内。
      const lines = doc.split("\n");
      const cutAt = Math.floor(rand() % (lines.length + 1));
      const inner = lines.slice(cutAt).join("\n");
      const base = rand() % 97;
      expectBlockInvariants(splitTopLevelBlocks(inner, base), base, inner);

      // 3. normalizeRatios：非空时全有限、非负、累加 ≈ 1；全正输入必非空。
      const ratioCount = 1 + Math.floor(rand() % 6);
      const raw: number[] = [];
      for (let j = 0; j < ratioCount; j += 1) {
        raw.push(rand() % 101);
      }
      const normalized = normalizeRatios(raw);
      if (raw.every((v) => v > 0)) {
        expect(normalized).not.toBeNull();
      }
      if (normalized !== null) {
        for (const value of normalized) {
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
        }
        expect(normalized.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      }

      // 4. orderedNumber：不抛错；连续 ordered 自动项编号不回退且 ≥ 1。
      const sibCount = 1 + Math.floor(rand() % 12);
      const siblings = Array.from({ length: sibCount }, () => ({
        ordered: rand() % 2 === 1,
        seq: rand() % 3 === 0 ? 1 + (rand() % 20) : null,
      }));
      let prev = -Infinity;
      for (let j = 0; j < siblings.length; j += 1) {
        const n = orderedNumber(siblings, j);
        expect(Number.isFinite(n)).toBe(true);
        const sib = siblings[j]!;
        if (sib.ordered) {
          expect(n).toBeGreaterThanOrEqual(0);
        }
        if (sib.ordered && sib.seq === null) {
          expect(n).toBeGreaterThanOrEqual(1);
          if (prev !== -Infinity && siblings[j - 1]!.ordered) {
            expect(n).toBeGreaterThanOrEqual(prev);
          }
          prev = n;
        } else {
          prev = -Infinity;
        }
      }
    }
  });
});
