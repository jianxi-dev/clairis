/**
 * 预览态定位（#1146）：在渲染后的预览子树里按序数找第 N 处命中。
 *
 * 搜索命中集合来自原文（`searchScan`），预览 DOM 是原文的渲染结果，二者在
 * 文档顺序上一一对应。因此按文本节点顺序累计命中词出现次数，第 `ordinal` 处
 * （0 起）即对应该序号的搜索结果——与 ⌘N 的 target、Enter / 点击的选中 index
 * 共用同一套序数语义。同一节点内多次出现逐个计数。
 *
 * 纯查询函数，不滚动：返回应滚动到视口中心的元素（命中所在文本节点的父元素），
 * 越界（序数超出实际出现次数）返回 `null`，由调用方跳过滚动。
 */

/** 单处命中在文本节点内的区间（节点内坐标，0 起、不含尾）。 */
export interface PreviewHitRange {
  /** 命中的文本节点。 */
  node: Text;
  /** 命中在 `node.textContent` 内的起始偏移（含）。 */
  start: number;
  /** 命中在 `node.textContent` 内的结束偏移（不含）。 */
  end: number;
}

/**
 * 预览态命中标记类名：复用编辑态 `cm-search-hit`，同一 token 对（design-system:§6）。
 */
export const PREVIEW_HIT_CLASS = "cm-search-hit";

/**
 * 在 `root` 的文本节点里收集**全部**包含 `needle` 的区间（预览态持久高亮用）。
 *
 * 与 `findPreviewMatchNode` 共用同一套序数 / 大小写语义：按 TreeWalker 的文档
 * 顺序遍历文本节点，节点内从左到右逐个匹配，大小写不敏感。返回顺序即文档顺序，
 * 第 `ordinal` 处与 `findPreviewMatchNode(root, needle, ordinal)` 一致。
 *
 * `needle` 为空时返回空数组（零宽匹配防护由调用方 trim 后传入）。
 */
export function previewHitRanges(
  root: ParentNode,
  needle: string,
): PreviewHitRange[] {
  const lower = needle.toLowerCase();
  if (lower.length === 0) return [];

  const ranges: PreviewHitRange[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    const text = (node.textContent ?? "").toLowerCase();
    let from = 0;
    for (;;) {
      const at = text.indexOf(lower, from);
      if (at < 0) break;
      ranges.push({ node, start: at, end: at + lower.length });
      from = at + lower.length;
    }
    node = walker.nextNode() as Text | null;
  }
  return ranges;
}

/**
 * 在 `root` 的文本节点里找第 `ordinal` 处（0 起）包含 `needle` 的元素。
 *
 * 大小写不敏感；`needle` 为空或 `ordinal < 0` 时无解，返回 `null`。
 */
export function findPreviewMatchNode(
  root: ParentNode,
  needle: string,
  ordinal: number,
): HTMLElement | null {
  const lower = needle.toLowerCase();
  if (lower.length === 0 || ordinal < 0) return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let node = walker.nextNode();
  while (node) {
    const text = (node.textContent ?? "").toLowerCase();
    let from = 0;
    for (;;) {
      const at = text.indexOf(lower, from);
      if (at < 0) break;
      if (seen === ordinal) {
        const parent = node.parentElement as HTMLElement | null;
        if (!parent) return null;
        // 注入的命中标记（C.1）把命中文本节点的父元素变成 <mark>；定位仍应
        // 返回标记的父元素（原段落 / 标题），保持注入前的滚动语义。
        if (parent.tagName === "MARK" && parent.classList.contains(PREVIEW_HIT_CLASS)) {
          return (parent.parentElement as HTMLElement | null) ?? parent;
        }
        return parent;
      }
      seen += 1;
      from = at + lower.length;
    }
    node = walker.nextNode();
  }
  return null;
}

/**
 * 在 `root` 内注入预览态命中标记：先清旧，再按 `previewHitRanges` 把每处命中
 * 包进 `<mark class="cm-search-hit">`。返回注入的标记节点数。
 *
 * 先清后注是为了幂等：React 重渲染或 effect 重跑时不会重复包裹既有标记。
 * 从后往前包裹，避免先包前面导致后面区间的偏移失效。命中落在单个文本节点内
 * （`previewHitRanges` 的区间定义），用 `splitText` 切成三段后包中段，不跨节点。
 */
export function applyPreviewHits(root: ParentNode, needle: string): number {
  clearPreviewHits(root);
  const ranges = previewHitRanges(root, needle);
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    const { node, start, end } = ranges[i];
    const text = node.textContent ?? "";
    if (start >= end || end > text.length) continue;
    const tail = end < text.length ? node.splitText(end) : null;
    const mid = start > 0 ? node.splitText(start) : node;
    const mark = document.createElement("mark");
    mark.className = PREVIEW_HIT_CLASS;
    mid.parentNode?.insertBefore(mark, mid);
    mark.appendChild(mid);
    void tail;
  }
  return ranges.length;
}

/** 移除 `root` 内全部预览态命中标记（把 `<mark>` 解包回原文本）。 */
export function clearPreviewHits(root: ParentNode): void {
  const marks = root.querySelectorAll<HTMLElement>(
    `mark.${PREVIEW_HIT_CLASS}`,
  );
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  }
}
