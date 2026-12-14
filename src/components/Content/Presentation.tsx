import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import PresentationView from "./PresentationView";
import type { PresentationSlide } from "../../lib/presentation/paginate";

/**
 * 演示控制器（markdown-presentation change 任务 3）。
 *
 * 以任务 2 的 `PresentationView` 为受控展示层（slides / currentIndex /
 * resolveMedia / leading），本控制器只负责状态与键盘上下文：
 * - `currentIndex` 从 0 起，越界夹取（首页 / 末页停住，不循环）；
 * - 键盘：→ / 空格 / PageDown 下一页，← / PageUp 上一页，Home 首页，
 *   End 末页，Esc 调 `onClose` 退出；
 * - 监听挂在 `window`，卸载时移除；无关键不拦截（不 preventDefault）；
 * - 演讲者视图（可选最小实现）：`s` 或按钮切换，用 `leading` 插槽显示
 *   当前页备注与下一页预览。
 *
 * 键位是演示态局部上下文键（design D4）：不注册进全局 keybindings 数据面，
 * 退出即失效。
 */

/** 越界 / 负数 / 非有限 index 一律夹取到 `[0, total-1]`；空序列回落 0。 */
function clampIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  const n = Number.isFinite(index) ? Math.trunc(index) : 0;
  return Math.min(Math.max(n, 0), total - 1);
}

export interface UsePresentationOptions {
  /** 分页后的幻灯片序列。 */
  slides: PresentationSlide[];
  /** 退出演示回调（Esc 触发）。 */
  onClose: () => void;
  /** 初始页序号（0 起），越界夹取。 */
  initialIndex?: number;
}

export interface UsePresentationResult {
  /** 受控当前页序号（已夹取）。 */
  currentIndex: number;
  /** 总页数。 */
  total: number;
  /** 演讲者视图开关。 */
  speakerMode: boolean;
  /** 切换演讲者视图。 */
  toggleSpeaker: () => void;
  /** 演讲者视图的 `leading` 内容（关闭时为 null）。 */
  speakerLeading: ReactNode;
}

/**
 * 演示状态与键盘上下文。纯 hook，不渲染；展示交给 `PresentationView`。
 */
export function usePresentation({
  slides,
  onClose,
  initialIndex = 0,
}: UsePresentationOptions): UsePresentationResult {
  const total = slides.length;
  const [rawIndex, setRawIndex] = useState(() =>
    clampIndex(initialIndex, total),
  );
  const [speakerMode, setSpeakerMode] = useState(false);

  const goNext = useCallback(() => {
    setRawIndex((i) => clampIndex(i + 1, total));
  }, [total]);

  const goPrev = useCallback(() => {
    setRawIndex((i) => clampIndex(i - 1, total));
  }, [total]);

  const goFirst = useCallback(() => setRawIndex(0), []);
  const goLast = useCallback(
    () => setRawIndex(Math.max(total - 1, 0)),
    [total],
  );

  const toggleSpeaker = useCallback(() => setSpeakerMode((v) => !v), []);

  // 键盘上下文：挂在 window，卸载时移除。只拦截演示键位，其余放行。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case "ArrowRight":
        case " ":
        case "PageDown":
          e.preventDefault();
          goNext();
          return;
        case "ArrowLeft":
        case "PageUp":
          e.preventDefault();
          goPrev();
          return;
        case "Home":
          e.preventDefault();
          goFirst();
          return;
        case "End":
          e.preventDefault();
          goLast();
          return;
        case "Escape":
          e.preventDefault();
          onClose();
          return;
        case "s":
        case "S":
          // 演讲者视图开关：仅无修饰键时生效，避免与 ⌘S 保存等冲突。
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          toggleSpeaker();
          return;
        default:
          // 无关键：不拦截、不 preventDefault。
          return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goNext, goPrev, goFirst, goLast, onClose, toggleSpeaker]);

  const currentIndex = clampIndex(rawIndex, total);

  const speakerLeading = useMemo<ReactNode>(() => {
    if (!speakerMode) return null;
    const safeIndex = currentIndex;
    const slide = total > 0 ? slides[safeIndex] : null;
    const next = total > 0 ? slides[safeIndex + 1] : null;
    return (
      <div className="presentation-speaker" data-testid="presentation-speaker">
        <div className="presentation-speaker-notes">
          <div className="presentation-speaker-label">备注</div>
          {slide ? (
            <div className="presentation-speaker-text">
              {slide.markdown.trim().slice(0, 200) || "（本页无正文）"}
            </div>
          ) : (
            <div className="presentation-speaker-text">无内容</div>
          )}
        </div>
        <div className="presentation-speaker-next">
          <div className="presentation-speaker-label">下一页</div>
          {next ? (
            <div className="presentation-speaker-text">
              {next.markdown.trim().slice(0, 200)}
            </div>
          ) : (
            <div className="presentation-speaker-text">（已是末页）</div>
          )}
        </div>
      </div>
    );
  }, [speakerMode, currentIndex, slides, total]);

  return {
    currentIndex,
    total,
    speakerMode,
    toggleSpeaker,
    speakerLeading,
  };
}

export interface PresentationProps {
  /** 分页后的幻灯片序列。 */
  slides: PresentationSlide[];
  /** 退出演示回调。 */
  onClose: () => void;
  /** 相对媒体解析回调，透传给渲染管线。 */
  resolveMedia?: (href: string) => string | null;
  /** 初始页序号（0 起），越界夹取。 */
  initialIndex?: number;
}

export default function Presentation({
  slides,
  onClose,
  resolveMedia,
  initialIndex,
}: PresentationProps) {
  const { currentIndex, speakerLeading } = usePresentation({
    slides,
    onClose,
    initialIndex,
  });

  return (
    <PresentationView
      slides={slides}
      currentIndex={currentIndex}
      resolveMedia={resolveMedia}
      leading={speakerLeading}
    />
  );
}
