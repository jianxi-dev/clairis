/**
 * 文档属性面板（DocPropertyBar）的纯几何 / 选项聚合函数。
 *
 * 从 `DocPropertyBar.tsx` 抽出：该文件含组件，混出非组件导出会触发
 * `react-refresh/only-export-components`（fast refresh 要求组件文件只导出组件）。
 * 逻辑逐字沿用原实现，单测仍在 `__tests__/components/Content/DocPropertyBar.test.tsx`。
 */

import {
  dedupeValues,
  parseFrontmatter,
  toListValue,
} from "../../lib/frontmatter";

/** A 态行盒（相对面板），用于推导竖向指示条位置。 */
export interface DropRowBox {
  id: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A 态竖向指示条：把 `computeDropIndex` 的 gap index 映射到目标视觉行上的
 * 竖条几何——x 落在相邻两胶囊之间（行首贴左缘），y/height 覆盖整行高。
 * 纯函数，行盒由调用方从 DOM 量取。
 */
export function aDropIndicator(
  index: number,
  rows: DropRowBox[],
  fieldsLength: number,
): { left: number; top: number; height: number } {
  if (rows.length === 0) return { left: 0, top: 0, height: 0 };
  // 与 computeDropIndex 同判据：中心 Y 相差 ≤2px 视为同一视觉行。
  const groups: {
    top: number;
    bottom: number;
    center: number;
    chips: DropRowBox[];
  }[] = [];
  for (const el of rows) {
    const cy = el.top + el.height / 2;
    const g = groups.find((v) => Math.abs(v.center - cy) <= 2);
    if (g) {
      g.top = Math.min(g.top, el.top);
      g.bottom = Math.max(g.bottom, el.top + el.height);
      g.chips.push(el);
    } else {
      groups.push({
        top: el.top,
        bottom: el.top + el.height,
        center: cy,
        chips: [el],
      });
    }
  }
  groups.sort((a, b) => a.top - b.top);
  const group =
    groups.find((g) => g.chips.some((c) => c.id === index)) ??
    groups[groups.length - 1];
  const chips = [...group.chips].sort((a, b) => a.left - b.left);
  const span = {
    top: group.top,
    height: group.bottom - group.top,
  };
  if (index >= fieldsLength) {
    const last = chips[chips.length - 1];
    return { left: last.left + last.width, ...span };
  }
  const pos = chips.findIndex((c) => c.id === index);
  if (pos <= 0) return { left: chips[0].left, ...span };
  const prev = chips[pos - 1];
  const cur = chips[pos];
  return { left: (prev.left + prev.width + cur.left) / 2, ...span };
}

export interface ChipBox {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 视觉行分组（中心 Y ≤2px）后的阅读顺序插入位置，0..boxes.length。 */
export function chipDragTarget(boxes: ChipBox[], x: number, y: number): number {
  if (boxes.length === 0) return 0;
  const rows: { center: number; chips: ChipBox[] }[] = [];
  for (const b of boxes) {
    const cy = b.top + b.height / 2;
    const row = rows.find((r) => Math.abs(r.center - cy) <= 2);
    if (row) row.chips.push(b);
    else rows.push({ center: cy, chips: [b] });
  }
  rows.sort((a, b) => a.center - b.center);
  const order = rows.flatMap((r) => r.chips.sort((a, b) => a.left - b.left));
  for (let i = 0; i < order.length; i += 1) {
    const c = order[i];
    const cy = c.top + c.height / 2;
    if (y < cy - 2) return i;
    if (Math.abs(y - cy) <= 2 && x < c.left + c.width / 2) return i;
  }
  return order.length;
}

/**
 * 同键选项聚合：已打开页签 frontmatter 中同键值去重（保序）后并入本字段自身值。
 * 下拉 / 复选菜单的行集唯一来源，不读配置、不落盘（D9 / #1316）。纯函数便于单测。
 */
export function collectFieldOptions(
  tabs: readonly { content: string }[],
  key: string,
  self: readonly string[] = [],
): string[] {
  const raw: string[] = [];
  for (const tab of tabs) {
    const field = parseFrontmatter(tab.content).fields.find(
      (f) => f.key === key,
    );
    if (!field) continue;
    raw.push(...toListValue(field.value));
  }
  raw.push(...self);
  return dedupeValues(raw);
}
