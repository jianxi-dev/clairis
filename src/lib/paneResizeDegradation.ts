/**
 * 分栏预览降级标记（#2069 / 真机反馈轮 1）。
 *
 * 「正在拖分隔线 / 正在窗口 resize」与「格宽低于可读阈值」两种时机都让
 * 预览正文走降级排版（reader.css 的 content-visibility + 普通换行）：
 * 拖没（#464 特性）后松手不再有一次性全量重排的卡顿，拖宽过阈值自动恢复。
 *
 * 标记挂在 html dataset 上、不走 React 状态——写它不能又触发重渲染。
 */
export function paneDegradationOn(): void {
  document.documentElement.dataset.paneResizing = "true";
}

export function paneDegradationOff(): void {
  delete document.documentElement.dataset.paneResizing;
}
