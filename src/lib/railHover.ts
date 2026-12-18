/**
 * 左侧栏悬停浮层时序纯函数（rail-hover-overlay / 1.1）。
 *
 * 取值来源：`docs/agents/menu-hover-contract.md`（dwell 90ms / 宽限 120ms，
 * 契约上限 150ms）。本文件只做「何时开、何时关」的判定，不碰 DOM / store；
 * 渲染侧（PaneTreeView 入口 + ReadingRail 浮层）消费这些常量与判定。
 *
 * 1.2 票（逃生与可访问性）会复用这里的 open/close 语义，故 open/close 判定
 * 集中在纯函数，组件只负责把指针事件翻译成对这两个函数的调用。
 */

/** 入口悬停到展开的停留时长（dwell）。飞过（<90ms）不开。 */
export const RAIL_HOVER_DWELL_MS = 90;

/** 离开「入口 ∪ 浮层」并集到收起的宽限。契约上限 150ms。 */
export const RAIL_HOVER_GRACE_MS = 120;

/** 浮层宽度：与常驻默认栏宽一致（railView.RAIL_WIDTH_PX = 280）。 */
export const RAIL_HOVER_OVERLAY_WIDTH_PX = 280;

/**
 * 入口 pointerenter：启动 dwell 计时。返回是否应排期（恒 true，供调用方
 * 统一处理；保留函数形式让「飞过不开」的语义在单测里可断言）。
 */
export function planOpen(): { delayMs: number } {
  return { delayMs: RAIL_HOVER_DWELL_MS };
}

/**
 * 入口 pointerleave：判定是否真离开并集。
 *
 * `relatedTarget` 落在入口或浮层内 = 没离开并集，不排期（返回 null）；
 * 否则排期宽限关闭（返回宽限时长）。照抄 menu-hover-contract 的 relatedTarget
 * 判定：比 keep-open 标记更直接。
 */
export function planClose(
  relatedTarget: EventTarget | null,
  union: { entry: Node | null; panel: Node | null },
): { delayMs: number } | null {
  const target = relatedTarget as Node | null;
  if (target) {
    if (union.entry?.contains(target)) return null;
    if (union.panel?.contains(target)) return null;
  }
  return { delayMs: RAIL_HOVER_GRACE_MS };
}

/**
 * 入口 `aria-expanded` 的真实开合态（rail-hover-overlay / 1.2，R6）。
 *
 * 三态语义：隐藏态（collapsed 且无浮层）false；浮层开 true；持久显示
 * （pinned）true。显示态下浮层永不出现，故 `railPinned` 单独决定 true。
 * 纯函数化让「翻转数 = 0」的一致性在单测里可断言。
 */
export function railAriaExpanded(
  railPinned: boolean,
  overlayOpen: boolean,
): boolean {
  return railPinned || overlayOpen;
}

/**
 * 外部 `pointerdown` 是否落在并集之外（rail-hover-overlay / 1.2，R3）。
 *
 * 与 `planClose` 的 relatedTarget 判定同源：入口或面板任一 `contains()`
 * 命中 = 落在并集内，不关；否则关。返回 true 表示应关闭。
 */
export function isOutsideUnion(
  target: EventTarget | null,
  union: { entry: Node | null; panel: Node | null },
): boolean {
  const node = target as Node | null;
  if (node) {
    if (union.entry?.contains(node)) return false;
    if (union.panel?.contains(node)) return false;
  }
  return true;
}

/**
 * 浮层面板内首个可聚焦元素的选择器（rail-hover-overlay / 1.2，R6）。
 *
 * 键盘 Enter 打开后焦点移入面板首项；Esc 关闭后归还入口。选择器与
 * StatusBar 主题菜单同族（`button` / `[href]` / `input` / `select` /
 * `textarea` / `[tabindex]`），过滤 `disabled` 与 `tabindex="-1"`。
 */
export const RAIL_OVERLAY_FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");
