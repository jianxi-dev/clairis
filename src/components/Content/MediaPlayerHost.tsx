import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  mediaKey,
  mediaPlayer,
  type MediaPlayerState,
  type MediaSource,
} from "./mediaPlayerState";
import { useEditorStore } from "../../stores/editorStore";
import VideoPlayer from "./VideoPlayer";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 读出格内容区相对宿主父容器的 rect；leaf 的直接子元素是 [header, 内容区]。 */
function readPaneRect(host: HTMLElement, paneId: string): Rect | null {
  const pane = document.querySelector(`[data-pane-id="${paneId}"]`);
  if (!pane) return null;
  const content =
    pane.children.length > 1 ? (pane.children[1] as HTMLElement) : pane;
  const parent = host.parentElement;
  if (!parent) return null;
  const pr = parent.getBoundingClientRect();
  const r = content.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    left: r.left - pr.left,
    top: r.top - pr.top,
    width: r.width,
    height: r.height,
  };
}

/**
 * 内嵌占位选择器：预览态 `data-media-slot` = paneId（单占位）；编辑态同格多
 * 视频块按 `data-media-from` 区分（#2254），故按 `paneId@from` 精确匹配。
 * `slotKey` 缺省（预览态 / 独立页签）时退化为单占位选择器。
 */
function slotSelector(paneId: string, slotKey?: string): string {
  return slotKey && slotKey !== paneId
    ? `[data-media-slot="${CSS.escape(paneId)}"][data-media-from="${CSS.escape(slotKey)}"]`
    : `[data-media-slot="${CSS.escape(paneId)}"]`;
}

/** 内嵌源：定位到占位元素（MD 内嵌视频在正文流中的位置）。 */
function readSlotRect(
  host: HTMLElement,
  paneId: string,
  slotKey?: string,
): Rect | null {
  const slot = document.querySelector(slotSelector(paneId, slotKey));
  if (!slot) return null;
  const parent = host.parentElement;
  if (!parent) return null;
  const pr = parent.getBoundingClientRect();
  const r = slot.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    left: r.left - pr.left,
    top: r.top - pr.top,
    width: r.width,
    height: r.height,
  };
}

/**
 * 媒体播放器宿主（挂在 PaneTreeView/ContentSplitView 层，不随 tab 卸载）
 *
 * - 媒体 tab 激活 → 覆盖**所属格**内容区（visible=true），不遮挡 rail / 其它格
 * - 切到其他 tab → 播放器移出视口继续播放（无迷你条 UI）
 * - 播放器实例始终挂载，源切换走 switchUrl，画中画不丢失
 * - 无格信息（旧调用 / 独立挂载）时退回全尺寸覆盖
 */
export default function MediaPlayerHost() {
  const [state, setState] = useState<MediaPlayerState>(() =>
    mediaPlayer.getState(),
  );

  useEffect(
    () => mediaPlayer.subscribe(() => setState(mediaPlayer.getState())),
    [],
  );

  if (state.sources.length === 0) return null;
  return (
    <>
      {state.sources.map((source) => (
        <PaneMediaPlayer
          key={mediaKey(source)}
          source={source}
          visible={state.visibility[mediaKey(source)] === true}
        />
      ))}
    </>
  );
}

/** 单个格的播放器：常驻挂载，按格定位；隐藏时移出视口但继续播放。 */
function PaneMediaPlayer({
  source,
  visible,
}: {
  source: MediaSource;
  visible: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mediaDark = useEditorStore(
    (s) => (s.config.mediaTheme ?? "dark") !== "follow",
  );
  const paneId = source.paneId ?? null;
  const embedded = source.embedded === true;
  const slotKey = source.slotKey ?? undefined;
  const [paneRect, setPaneRect] = useState<{
    paneId: string;
    rect: Rect | null;
  } | null>(null);
  const probed = paneRect?.paneId === paneId;
  const rect = probed ? paneRect.rect : null;

  useEffect(() => {
    if (!paneId) {
      setPaneRect(null);
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    let raf = 0;
    let probeRaf = 0;
    const update = () => {
      raf = 0;
      setPaneRect({
        paneId,
        rect: embedded
          ? readSlotRect(host, paneId, slotKey)
          : readPaneRect(host, paneId),
      });
    };
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(update);
    };
    update();
    // 首帧兜底（#2371）：slot / 内容区首帧可能尚未布局（rect 为 0 → readXxxRect
    // 返回 null → offscreen），此后无事件再触发重算。双帧后再补一次；仍为 0
    // 则再追一帧（封顶 3 次），避免覆盖层永久停在屏外。
    let retries = 0;
    const probe = (): void => {
      if (retries >= 3) return;
      retries += 1;
      schedule();
      if (retries < 3) {
        probeRaf = requestAnimationFrame(probe);
      }
    };
    probeRaf = requestAnimationFrame(probe);
    const pane = document.querySelector(`[data-pane-id="${paneId}"]`);
    const content =
      pane && pane.children.length > 1
        ? (pane.children[1] as HTMLElement)
        : pane;
    const slot = embedded
      ? document.querySelector(slotSelector(paneId, slotKey))
      : null;
    const target = slot ?? content;
    // 滚动重算（#2373）：readXxxRect 用视口相对坐标，滚动时占位在动、覆盖层
    // 不动 → 漂移。scroll 不冒泡，但捕获阶段能吃到内滚容器（.preview-content /
    // .cm-scroller / .content-scroll），rAF 节流合并连续滚动。
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    if (typeof ResizeObserver === "undefined" || !target) {
      window.addEventListener("resize", schedule);
      return () => {
        if (raf) cancelAnimationFrame(raf);
        if (probeRaf) cancelAnimationFrame(probeRaf);
        window.removeEventListener("scroll", schedule, { capture: true });
        window.removeEventListener("resize", schedule);
      };
    }
    const ro = new ResizeObserver(schedule);
    ro.observe(target);
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (probeRaf) cancelAnimationFrame(probeRaf);
      ro.disconnect();
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [paneId, embedded, slotKey]);

  const offscreen = !visible || (paneId !== null && (!probed || rect === null));

  const style: CSSProperties = {
    position: "absolute",
    left: offscreen ? -99999 : rect ? rect.left : 0,
    top: rect ? rect.top : 0,
    width: rect ? rect.width : "100%",
    height: rect ? rect.height : "100%",
    zIndex: 40,
    background: "var(--app-bg, #fff)",
    // 编辑态（带块级 slotKey）：覆盖层根不 intercept，占位才能被选中 / 缩放手柄
    // （#2254）；交互由播放器内部控件承担。预览态与独立页签保持全交互。
    pointerEvents: slotKey ? "none" : visible ? "auto" : "none",
  };

  return (
    <div
      ref={hostRef}
      style={style}
      data-media-pane={paneId ?? undefined}
      data-media-theme={mediaDark ? "dark" : undefined}
      data-media-edit={slotKey ? "true" : undefined}
    >
      <VideoPlayer
        filePath={source.filePath}
        url={source.url}
        fileKind={source.fileKind}
        embedded={source.embedded === true}
        paneId={paneId ?? undefined}
        slotKey={slotKey}
        onTimeUpdate={(time) =>
          mediaPlayer.setCurrentTime(mediaKey(source), time)
        }
      />
    </div>
  );
}
