/**
 * pptx 幻灯片浏览视图的选中模型纯函数（pptx-pages-view 1.2 / D4）。
 *
 * 选中集与当前页（activeIndex）解耦：selected 只描述「哪些页被选中」，
 * anchor 只服务 Shift 连选的区间起点。四态语义：
 * - 无修饰键单击：单选 {i}（调用方另设 anchor / activeIndex）；
 * - Ctrl/⌘ 单击：在既有集合上切换 i；
 * - Shift 单击：从 anchor（缺省回落 activeIndex）到 i 的闭区间整体替换；
 * - 空白拖拽圈选：与矩形相交的页，无修饰键替换、有修饰键并入。
 *
 * 全部为纯函数，不触碰 DOM / React，便于单测与复用。
 */

/** 单选：只保留 index 一项。 */
export function singleSelection(index: number): Set<number> {
  return new Set<number>([index]);
}

/** Ctrl/⌘ 跳选：已选则移除，未选则加入（不改 anchor / activeIndex）。 */
export function toggleSelection(
  selected: ReadonlySet<number>,
  index: number,
): Set<number> {
  const next = new Set(selected);
  if (next.has(index)) next.delete(index);
  else next.add(index);
  return next;
}

/** Shift 连选：anchor 到 index 的闭区间（两端顺序无关）整体替换选中集。 */
export function rangeSelection(anchor: number, index: number): Set<number> {
  const from = Math.min(anchor, index);
  const to = Math.max(anchor, index);
  const next = new Set<number>();
  for (let i = from; i <= to; i += 1) next.add(i);
  return next;
}

/**
 * 整组并入：把分组全部页 indices 并入当前选中集（并集，返回新 Set）。
 * 不清空其他已选页、重复点击不取消（并集幂等）、忽略修饰键（调用方不读修饰键）。
 * indices 为空时返回原集合的副本（守卫空组）。
 */
export function groupSelection(
  selected: ReadonlySet<number>,
  indices: ReadonlyArray<number>,
): Set<number> {
  const next = new Set(selected);
  for (const i of indices) next.add(i);
  return next;
}

/** 圈选命中项：与矩形相交（左闭右开边界语义）的页序号集合。 */
export function marqueeHits(
  items: ReadonlyArray<{
    index: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  }>,
  rect: { left: number; top: number; right: number; bottom: number },
): Set<number> {
  const hits = new Set<number>();
  for (const item of items) {
    if (
      rect.left < item.right &&
      rect.right > item.left &&
      rect.top < item.bottom &&
      rect.bottom > item.top
    ) {
      hits.add(item.index);
    }
  }
  return hits;
}
