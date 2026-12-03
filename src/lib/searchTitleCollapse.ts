/**
 * 标题栏「双击收起」意图判定（#1985 / #1853 / S-3）。
 *
 * 抽成纯函数是为了让 headless 无法合成的「物理抖动双击」仍可测：
 * 浏览器原生 dblclick 只在两次 tap 位移都足够小时才触发，而指针捕获会吞掉
 * 手动 down/move/up 合成的 click/dblclick，真实抖动序列无法在 e2e 里稳定复现。
 * 判定逻辑本身与手势来源无关，因此在此单测覆盖。
 */

/** 与 SearchReplacePanel 的 DOUBLE_CLICK_THRESHOLD_PX 保持一致。 */
export const DOUBLE_CLICK_THRESHOLD_PX = 4;

export interface TitleCollapseInput {
  /** 最近一次 tap 的指针位移（|dx| + |dy|，px）。 */
  tapMove: number;
  /** 前一次 tap 是否起拖（位移超过起拖阈值，面板真的移动了）。 */
  prevTapDragged: boolean;
  /** 最近一次 tap 是否起拖。 */
  lastTapDragged: boolean;
}

/**
 * 是否应执行「双击收起 / 展开」。
 *
 * 否决条件（任一成立即不收起）：
 * - 最近或前一次 tap 起拖过——起拖意味着用户意图是移动面板，原生 dblclick 仍会
 *   照常触发，必须否决，否则出现「面板被拖走 + 内容区收起」的抖动（#1985）。
 * - 最近一次 tap 位移 > 4px——既有的位移阈值判定，保留。
 *
 * 窗口只有两次 tap：干净双击后两个 dragged 标记都会被清掉，不会误伤后续干净双击。
 */
export function shouldToggleTitleCollapse({
  tapMove,
  prevTapDragged,
  lastTapDragged,
}: TitleCollapseInput): boolean {
  if (prevTapDragged || lastTapDragged) return false;
  return tapMove <= DOUBLE_CLICK_THRESHOLD_PX;
}
