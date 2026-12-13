/* 缩放把手的共享几何与构建（#2456）。
 *
 * 三处共用同一套 8 向把手：编辑态图片（`imageToolbar.ts`）、编辑态视频块
 * （`MediaPlayerHost.tsx` 的覆盖层把手层）、预览态内嵌视频（`PreviewView.tsx`）。
 * 方位、光标、尺寸、描边与 `data-handle` 逐字一致，避免「同一产品里三个把手
 * 三种大小」。
 *
 * 视频块特殊处：播放器覆盖层（`[data-media-pane]`，z-index 40）画在编辑器
 * 正文流之上。编辑态视频块的把手若留在 widget 里，会被覆盖层的画面压住
 * （#2456 真机不可见）。故把手画进覆盖层；预览态的把手留在 slot 层
 * （z-index 41，同样压住覆盖层）。
 */
import { IMAGE_RESIZE_HANDLES, type ImageHandleSpec } from "./imageToolbar";

export type { ImageHandleSpec };

export const RESIZE_HANDLE_TITLE = "拖动调整视频大小";

const HANDLE_POSITION_CSS: Record<ImageHandleSpec["handle"], string> = {
  e: "top:50%;right:-5px;transform:translateY(-50%);",
  w: "top:50%;left:-5px;transform:translateY(-50%);",
  n: "top:-5px;left:50%;transform:translateX(-50%);",
  s: "bottom:-5px;left:50%;transform:translateX(-50%);",
  ne: "top:-5px;right:-5px;",
  nw: "top:-5px;left:-5px;",
  se: "bottom:-5px;right:-5px;",
  sw: "bottom:-5px;left:-5px;",
};

export interface ResizeHandle {
  readonly el: HTMLSpanElement;
  readonly spec: ImageHandleSpec;
}

/**
 * 构建 8 个缩放把手（顺序 = `IMAGE_RESIZE_HANDLES`，e 在首位）。
 *
 * 几何走内联样式：把手挂在 React 管理的覆盖层 / slot 里（非 React 子节点），
 * 走 CSS 类会与既有 `.cm-image-handle[data-handle]` 规则重复一份；内联让
 * 「同一份几何」在三种宿主里逐字一致，新增宿主不必再抄 8 条定位。
 */
export function buildResizeHandles(): ResizeHandle[] {
  return IMAGE_RESIZE_HANDLES.map((spec) => {
    const el = document.createElement("span");
    el.className = "cm-image-handle";
    el.dataset.handle = spec.handle;
    el.style.cursor = spec.cursor;
    el.style.position = "absolute";
    el.style.width = "10px";
    el.style.height = "10px";
    el.style.border = "none";
    el.style.borderRadius = "50%";
    el.style.background = "var(--app-accent)";
    el.style.boxShadow = "0 0 0 1px var(--app-surface)";
    el.style.zIndex = "21";
    el.style.cssText += HANDLE_POSITION_CSS[spec.handle];
    el.title = RESIZE_HANDLE_TITLE;
    return { el, spec };
  });
}
