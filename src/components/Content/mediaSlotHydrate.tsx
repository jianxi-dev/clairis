/**
 * MD 内嵌视频占位的水合（从 `previewMedia.tsx` 抽出）。
 *
 * `previewMedia.tsx` 含组件（MediaPreviewRegistrar），混出非组件导出会触发
 * `react-refresh/only-export-components`（fast refresh 要求组件文件只导出组件）。
 * 逻辑逐字沿用原实现。
 */

import { createRoot, type Root } from "react-dom/client";
import { mediaUrlToPath } from "../../lib/mediaUrl";
import { MediaPreviewRegistrar } from "./previewMedia";
import { FloatingMediaPlayer } from "./FloatingMediaPlayer";

/** 占位解析结果。 */
interface SlotSource {
  filePath: string;
}

/** 读占位上的媒体源；解析不出本地路径（非 Tauri / 远程链接）返回 null。 */
function readSlotSource(slot: HTMLElement): SlotSource | null {
  if (slot.dataset.mediaSlotMounted === "true") return null;
  const filePath = mediaUrlToPath(slot.dataset.mediaSrc ?? "");
  return filePath ? { filePath } : null;
}

/** 占位挂载守卫：同一占位只挂一次（重复 createRoot 会撞「React is already rendering」）。 */
function markSlotMounted(slot: HTMLElement): void {
  slot.dataset.mediaSlotMounted = "true";
}

/**
 * 占位 → React root。`dangerouslySetInnerHTML` 换 HTML 会移除旧占位 DOM，
 * 但 `createRoot` 的 root 不随 DOM 移除自动卸载，`MediaPreviewRegistrar`
 * 的 cleanup（`mediaPlayer.minimize`）就不会跑——源保持可见，浮层残留到
 * 下一份文档（#2746）。故按 DOM 归属显式卸载。
 */
const slotRoots = new Map<HTMLElement, Root>();

/**
 * 卸载已不在 `root` 内的占位 root：切文档 / 重渲染后旧占位被替换，
 * 其媒体源必须最小化，否则常驻播放器继续按旧 slot 定位。
 */
export function releasePreviewMediaSlots(root: HTMLElement): void {
  const live = new Set(
    root.querySelectorAll<HTMLElement>(".preview-media-slot[data-media-src]"),
  );
  for (const [slot, reactRoot] of Array.from(slotRoots.entries())) {
    if (live.has(slot)) continue;
    reactRoot.unmount();
    slotRoots.delete(slot);
  }
}

/**
 * MD 内嵌视频占位：把渲染器出的 `.preview-media-slot` 换成常驻 VideoPlayer 的
 * 注册容器（embedded=true，#1863）。占位自身留在 DOM 里供 MediaPlayerHost
 * 内嵌分支定位（`data-media-slot` = 所属格 id）。
 */
export function hydratePreviewMediaSlots(
  root: HTMLElement,
  onResizeHandle?: (el: HTMLElement) => void,
  resolveSlotKey?: (slot: HTMLElement) => string | null,
  docPath?: string,
): void {
  releasePreviewMediaSlots(root);
  root
    .querySelectorAll<HTMLElement>(".preview-media-slot[data-media-src]")
    .forEach((slot) => {
      const source = readSlotSource(slot);
      if (!source) return;
      const paneId =
        slot.closest("[data-pane-id]")?.getAttribute("data-pane-id") ?? "";
      if (!paneId) return;
      const slotKey = resolveSlotKey?.(slot) ?? null;
      if (slotKey !== null) slot.dataset.mediaFrom = slotKey;
      slot.dataset.mediaSlot = paneId;
      markSlotMounted(slot);
      // 内联 VideoPlayer 的定位基准：占位转 positioning context。宽度/高度仍归
      // CSS（.preview-media-slot width:66.67% / aspect-ratio:16/9）与 `{width}`
      // 内联样式，不在这里写死（写 100% 会盖掉 66.67% 与写回的宽度）。
      slot.style.position = "relative";
      const reactRoot = createRoot(slot);
      slotRoots.set(slot, reactRoot);
      reactRoot.render(
        <MediaPreviewRegistrar
          filePath={source.filePath}
          fileKind="video"
          embedded
          slotKey={slotKey ?? undefined}
          docPath={docPath}
          onResizeHandle={onResizeHandle}
        />,
      );
    });
}

/**
 * 浮层内嵌视频占位（#2255）：占位内联 VideoPlayer（embedded），不注册到
 * MediaPlayerHost（浮层不在格内，宿主定位不到）。
 */
export function hydrateFloatingMediaSlot(slot: HTMLElement): void {
  const source = readSlotSource(slot);
  if (!source) return;
  markSlotMounted(slot);
  // 占位在正文流里只有宽度无高度（未加载时视频无 intrinsic ratio），
  // 故补 minHeight 并转 positioning context 让播放器铺满自身。
  slot.style.position = "relative";
  slot.style.minHeight = "200px";
  createRoot(slot).render(
    <FloatingMediaPlayer filePath={source.filePath} />,
  );
}
