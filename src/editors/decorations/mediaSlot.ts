/* 编辑态媒体占位注册（video-embed-artplayer / #2254）。
 *
 * 编辑态的 MD 视频块与预览态内嵌视频走同一机制：widget / 容器节点输出带
 * `data-media-slot`（所属格 paneId）与 `data-media-src`（`media://` URL）的
 * 占位容器，由既有常驻播放器宿主 `MediaPlayerHost` 的 embedded 分支定位并
 * 覆盖（`MediaPlayerHost.tsx` 的 `readSlotRect`）。占位自身留在 DOM 里供定位，
 * 播放器实例按格持有，不在 widget 内直接挂 React 根。
 *
 * 注册口径与预览态一致（`PreviewView.tsx` 的 `MediaPreviewRegistrar`）：
 * `mediaPlayer.show({ filePath, url, fileKind:"video", paneId, embedded:true })`，
 * 卸载走 `minimize(paneId)`。
 *
 * 为什么扫描 DOM 而不是在 widget 的 `toDOM` 里注册：CM6 的 `toDOM` 不是
 * React 生命周期，且 `updateDOM` 会复用同一占位 DOM。注册由伴生 ViewPlugin
 * 在 DOM 落地后统一做，卸载在插件销毁 / 占位移除时收敛，避免「注册了但永不
 * 卸载」的孤儿源。
 */
import { mediaUrlToPath } from "../../lib/mediaUrl";
import { mediaPlayer } from "../../components/Content/mediaPlayerState";

/** 占位容器的 data 属性名（与预览态 `.preview-media-slot` 同形）。 */
export const MEDIA_SLOT_ATTR = "data-media-slot";
export const MEDIA_SRC_ATTR = "data-media-src";

/** 编辑态视频占位的块级 key：同格多个视频块按此区分（`data-media-from`）。 */
export const MEDIA_FROM_ATTR = "data-media-from";

/** 占位容器的类型标记（视频 / 音频），供 CSS 与测试定位。 */
export const MEDIA_KIND_ATTR = "data-media-kind";

/**
 * 容器内嵌视频占位（video-embed-artplayer / #2256）。
 *
 * 与顶层 `MediaWidget` 的 video 分支同形：一个稳定盒（16:9 + 类型色底），
 * 带 `data-media-slot`（所属格 paneId）/ `data-media-src`（`media://` URL）/
 * `data-media-from`（块级 key）。播放器由 `MediaPlayerHost` 的 embedded 分支
 * 覆盖，不在容器里直接挂 React 根。
 *
 * `from` 是媒体 run 在**容器文本**内的偏移；调用方（容器 widget）传入
 * `mediaFromBase`（容器块在文档里的起点）时，key = base + from，保证同格
 * 不同容器的视频块互不覆盖。
 */
export function renderContainerMediaSlot(init: {
  paneId: string;
  src: string;
  /** 容器文本内的局部偏移。 */
  from: number;
  /** 容器块在文档里的起点偏移（缺省 0）。 */
  baseFrom?: number;
  align?: "left" | "center" | "right";
  width?: number | null;
}): HTMLElement {
  const box = document.createElement("div");
  box.className = "cm-media-widget cm-media-video";
  box.setAttribute(MEDIA_KIND_ATTR, "video");
  box.setAttribute(MEDIA_SLOT_ATTR, init.paneId);
  box.setAttribute(MEDIA_SRC_ATTR, init.src);
  box.setAttribute(
    MEDIA_FROM_ATTR,
    String((init.baseFrom ?? 0) + init.from),
  );
  box.dataset.align = init.align ?? "center";
  if (init.width !== null && init.width !== undefined) {
    box.style.width = `${init.width}px`;
    box.dataset.width = String(init.width);
  }
  return box;
}

/**
 * 占位注册记录（按格 + 块 key 去重）。
 *
 * 同一格同一块重复注册（StrictMode / 装饰重建）不重复 `show`；源变化才更新。
 * `minimize` 只在占位真正卸载时调用，避免「重建即卸载」把播放器移出视口。
 */
const registered = new Map<string, string>();

function slotKeyOf(el: HTMLElement): string | null {
  const slot = el.getAttribute(MEDIA_SLOT_ATTR);
  const from = el.getAttribute(MEDIA_FROM_ATTR);
  if (!slot) return null;
  return from ? `${slot}@${from}` : slot;
}

/** 读占位上的媒体源；解析不出本地路径（非 Tauri / 远程链接）返回 null。 */
function sourceOf(el: HTMLElement): {
  filePath: string;
  url: string;
  paneId: string;
  slotKey: string;
} | null {
  const slot = el.getAttribute(MEDIA_SLOT_ATTR);
  const src = el.getAttribute(MEDIA_SRC_ATTR);
  const from = el.getAttribute(MEDIA_FROM_ATTR);
  if (!slot || !src || from === null) return null;
  const filePath = mediaUrlToPath(src);
  if (!filePath) return null;
  return { filePath, url: src, paneId: slot, slotKey: from };
}

/**
 * 扫描 `root` 下的编辑态视频占位并注册到常驻播放器。
 *
 * 返回注册的占位 key 集合，供调用方对比「消失」的占位做卸载。
 */
export function syncEditMediaSlots(root: ParentNode): Set<string> {
  const seen = new Set<string>();
  root
    .querySelectorAll<HTMLElement>(
      `[${MEDIA_SLOT_ATTR}][${MEDIA_SRC_ATTR}]`,
    )
    .forEach((el) => {
      // 只认编辑态占位：预览态的 `.preview-media-slot` 由 PreviewView 自己注册，
      // 且不带 `data-media-from`。两者同形但归属不同，避免重复注册互相覆盖。
      if (el.getAttribute(MEDIA_FROM_ATTR) === null) return;
      const key = slotKeyOf(el);
      const source = sourceOf(el);
      if (!key || !source) return;
      seen.add(key);
      const previous = registered.get(key);
      if (previous === source.url) return;
      registered.set(key, source.url);
      mediaPlayer.show({
        filePath: source.filePath,
        url: source.url,
        fileKind: "video",
        paneId: source.paneId,
        embedded: true,
        slotKey: source.slotKey,
      });
    });
  // 卸载：占位已从 DOM 消失（块被删 / 模式切换拆除视图）。
  for (const key of Array.from(registered.keys())) {
    if (seen.has(key)) continue;
    registered.delete(key);
    mediaPlayer.minimize(key);
  }
  return seen;
}

/** 测试用：清空注册表（不触碰播放器状态）。 */
export function resetEditMediaSlotsForTest(): void {
  registered.clear();
}
