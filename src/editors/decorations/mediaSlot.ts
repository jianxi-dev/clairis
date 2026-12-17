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
 * 卸载按源所属文档是否仍打开分流 minimize / destroy（见 `syncEditMediaSlots`）。
 *
 * 为什么扫描 DOM 而不是在 widget 的 `toDOM` 里注册：CM6 的 `toDOM` 不是
 * React 生命周期，且 `updateDOM` 会复用同一占位 DOM。注册由伴生 ViewPlugin
 * 在 DOM 落地后统一做，卸载在插件销毁 / 占位移除时收敛，避免「注册了但永不
 * 卸载」的孤儿源。
 */
import { mediaUrlToPath } from "../../lib/mediaUrl";
import { mediaPlayer, mediaKey } from "../../components/Content/mediaPlayerState";
import { useStore } from "../../stores/index";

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
  box.className = "cm-media-widget";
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
 * 值存 `{ url, filePath }`：url 用于判断源是否变化，filePath 用于卸载时区分
 * 「占位临时出 DOM（文档仍打开）」与「源所属文档已关闭」。
 */
const registered = new Map<string, { url: string; filePath: string }>();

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
 *
 * `options.skipUnreg === true` 时只注册、跳过函数尾部的卸载循环：滚动中 CM6
 * 虚拟化会把占位短暂移出 DOM，此时卸载判定会让占位 minimize→show 反复翻转，
 * 覆盖层带过期 rect 重现（真机探针：单帧错位 2232px，`.artifacts/r10-video-probe.log`）。
 * 滚动守卫由 `editMediaSlotRegistrar.scan()` 传入；缺省（undefined）保持原行为。
 */
export function syncEditMediaSlots(
  root: ParentNode,
  options?: { skipUnreg?: boolean },
): Set<string> {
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
      if (previous?.url === source.url) {
        // 共享媒体键（pane@from）在预览态会被 MediaPreviewRegistrar 以
        // slotMode=preview 重新 show（预览态每次重渲染都会 show 一遍）。
        // 切回编辑态后不能因「URL 未变」跳过 show——否则源仍带 preview 标记，
        // 被内联分支接管、覆盖层过滤掉 → 真机「切回编辑态视频画面不显示」。
        // 仅当该键当前仍是编辑源时才早退。
        const current = mediaPlayer
          .getState()
          .sources.find((s) => mediaKey(s) === key);
        if (current?.slotMode === "edit") return;
      }
      registered.set(key, { url: source.url, filePath: source.filePath });
      mediaPlayer.show({
        filePath: source.filePath,
        url: source.url,
        fileKind: "video",
        paneId: source.paneId,
        embedded: true,
        slotKey: source.slotKey,
        slotMode: "edit",
      });
    });
  // 卸载：占位已从 DOM 消失。区分两种成因——
  // - 源所属文档仍在打开的页签里（模式切换重配装饰 / 键入重排会让占位短暂出
  //   DOM，随后装回）→ minimize 保留实例，占位回来后 show 续播（#2254 契约：
  //   切预览再切回后播放不重启、不中断）。
  // - 源所属文档已关闭 → destroy，源不再有占位可定位，留着只会残留画面 / 声音
  //   （#2376；页签关闭路径的 stop(path) 也按 filePath 兜底）。
  // 滚动中（skipUnreg）跳过：虚拟化移出是暂时的，卸载会让占位 minimize→show
  // 翻转并带过期 rect 重现（#2722 回归）；滚动停稳后的下一次全量扫描再收尾。
  if (!options?.skipUnreg) {
    const openDirs = Object.values(useStore.getState().tabs)
      .map((t) => t.path)
      .filter((p): p is string => p !== null)
      .map((p) => p.slice(0, p.lastIndexOf("/") + 1));
    for (const [key, entry] of Array.from(registered.entries())) {
      if (seen.has(key)) continue;
      registered.delete(key);
      const dir = entry.filePath.slice(0, entry.filePath.lastIndexOf("/") + 1);
      const docOpen = openDirs.some((open) => dir.startsWith(open));
      if (docOpen) mediaPlayer.minimize(key);
      else mediaPlayer.destroy(key);
    }
  }
  return seen;
}

/** 测试用：清空注册表（不触碰播放器状态）。 */
export function resetEditMediaSlotsForTest(): void {
  registered.clear();
}

/**
 * 释放某格（paneId）的编辑态占位注册（round-11 切页签残留浮层）。
 *
 * 切到预览页签时 CM6 的 `editMediaSlotRegistrar` 不再扫描（文档未同步、插件
 * 已销毁），旧编辑态占位 DOM 仍在，`registered` 里的条目让覆盖层继续按旧
 * rect 显示 → 浮层残留到新文档上（#2746 真机「切换到其他页签显示[Image 1]」）。
 * 此函数在切页签时清掉本格编辑态注册并最小化对应源。
 *
 * 只动 `slotMode === "edit"` 的源：新页签若本身是预览态且同一媒体键已由
 * `previewMedia` 注册为 preview 源，不能把它一起最小化（否则新页签自己的
 * 视频被误关）。
 */
export function releaseEditMediaSlotsForPane(paneId: string): void {
  const prefix = `${paneId}@`;
  const sources = mediaPlayer.getState().sources;
  for (const key of Array.from(registered.keys())) {
    if (key !== paneId && !key.startsWith(prefix)) continue;
    registered.delete(key);
    const source = sources.find((s) => mediaKey(s) === key);
    if (source && source.slotMode === "edit") mediaPlayer.minimize(key);
  }
}

/** 最小化「所属文档 ≠ 指定活动文档」的本格预览态源（round-10 页签切换残留）。 */
export function minimizeForeignPreviewSources(
  paneId: string,
  activeDocPath: string | null,
): void {
  const sources = mediaPlayer.getState().sources;
  for (const s of sources) {
    if (s.slotMode !== "preview") continue;
    if (!s.docPath || !activeDocPath) continue;
    if (mediaKey(s) !== paneId && !mediaKey(s).startsWith(paneId + "@")) continue;
    if (s.docPath !== activeDocPath) mediaPlayer.minimize(mediaKey(s));
  }
}
