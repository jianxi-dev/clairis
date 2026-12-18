/**
 * 分栏降级标记（#2069 / 真机反馈轮 1；#2814 v2 扩展）。
 *
 * 「正在拖分隔线 / 正在窗口 resize」与「格宽低于可读阈值」两种时机都让
 * 预览正文走降级排版（reader.css 的 content-visibility + 普通换行）：
 * 拖没（#464 特性）后松手不再有一次性全量重排的卡顿，拖宽过阈值自动恢复。
 *
 * #2814 v2：同一时机冻结编辑态纸面。WKWebView 在宽度连续变化时逐 tile
 * 重绘正文与装饰层（图片/表格/引用块/高亮/标注），表现为百叶窗式闪烁；
 * v1 关闭装饰过渡不动布局本身，真机复测仍闪。冻结 = 激活瞬间把每个
 * .cm-content 锁在当前像素宽（内联 border-box 宽度），拖动期正文完全不
 * reflow、不重绘，超出部分由 .cm-scroller 的 overflow-x:hidden 裁剪，
 * 配合 editor.css 冻结期 margin-inline:0 防止 auto 居中随格宽平移；
 * 松手移除内联宽度，内容一次性重排（与预览态松手行为一致）。
 *
 * 标记挂在 html dataset / DOM 内联样式上、不走 React 状态——写它们
 * 不能又触发重渲染。冻结以 data-pane-frozen 标记幂等：重复 On 不重复锁。
 */
import {
  paneResizeProbeOff,
  paneResizeProbeOn,
} from "../utils/paneResizeProbe";

export function paneDegradationOn(): void {
  freezeEditorPaper();
  paneResizeProbeOn();
  document.documentElement.dataset.paneResizing = "true";
  // #2814：布局落盘与 config 热应用订阅此事件，拖动期静默、松手补做。
  window.dispatchEvent(
    new CustomEvent("biaoyue:pane-resizing", { detail: { active: true } }),
  );
}

export function paneDegradationOff(): void {
  unfreezeEditorPaper();
  paneResizeProbeOff();
  delete document.documentElement.dataset.paneResizing;
  window.dispatchEvent(
    new CustomEvent("biaoyue:pane-resizing", { detail: { active: false } }),
  );
}

function freezeEditorPaper(): void {
  document.querySelectorAll<HTMLElement>(".cm-content").forEach((el) => {
    if (el.dataset.paneFrozen) return;
    const w = el.getBoundingClientRect().width;
    if (!(w > 0)) return;
    el.dataset.paneFrozen = "1";
    // CM6 base 给 .cm-content 设了 flex-grow:2（.cm-scroller 是 flex 容器），
    // 内联 width 只会被当作 flex-basis：窗格更宽时 grow 直接把纸面拉到窗格宽，
    // 冻结被击穿（#2814 v5 日志：contentW 恒 == max(paneW, min-content)）。
    // flex:none 关掉 grow/shrink，内联 width 才是最终宽度。
    el.style.flex = "none";
    // 显式 border-box + 总宽：不依赖全局 box-sizing，锁定后总宽不变。
    el.style.boxSizing = "border-box";
    el.style.width = `${Math.round(w)}px`;
    if (import.meta.env.DEV) {
      console.info(`[pane-freeze] ON w=${Math.round(w)}`);
    }
  });
}

function unfreezeEditorPaper(): void {
  document.querySelectorAll<HTMLElement>(".cm-content").forEach((el) => {
    if (!el.dataset.paneFrozen) return;
    delete el.dataset.paneFrozen;
    el.style.flex = "";
    el.style.boxSizing = "";
    el.style.width = "";
    if (import.meta.env.DEV) {
      console.info("[pane-freeze] OFF");
    }
  });
}
