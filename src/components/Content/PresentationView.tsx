import { useEffect, useMemo, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  renderMarkdown,
  renderMermaid,
  takeDarkVars,
  wireMediaFallbacks,
  wirePreviewCropImages,
  wireVideoFirstFrames,
} from "../../renderers";
import type { PresentationSlide } from "../../lib/presentation/paginate";

/**
 * 全屏演示视图（markdown-presentation change 任务 2）。
 *
 * 只读：逐页把当前幻灯片的 Markdown 交给既有 `renderMarkdown` 管线（sanitize /
 * callout / 图片属性 / 公式 / 链接 / 深色变量），注入 `.preview-content` 排版
 * 容器；不挂 EditorView、不进编辑 / 源码模式、不改文档字节。
 *
 * 零执行：HTML 由 DOMPurify 白名单清洗（脚本 / 事件属性 / 外链资源被剥离），
 * 演示态再把文档内链接的点击抑制掉（D6：不触发跳转）。
 *
 * 页码指示 `n / N` 在右下角，是本视图唯一 chrome（design D3）。
 */

interface PresentationViewProps {
  /** 分页后的幻灯片序列（`paginateSlides` 产物）。 */
  slides: PresentationSlide[];
  /** 当前页序号（0 起）。越界时夹取到有效范围。 */
  currentIndex: number;
  /**
   * 相对媒体（图片 / 视频 / 音频）解析回调；缺省走原始 href（与预览态同口径，
   * 由调用方按当前文档目录解析）。
   */
  resolveMedia?: (href: string) => string | null;
  /** 外层附加内容（如演讲者视图的备注区）；本任务只用单页布局。 */
  leading?: ReactNode;
}

/** 越界 / 负数 / 非有限 index 一律夹取到 `[0, total-1]`；空序列回落 0。 */
function clampIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  const n = Number.isFinite(index) ? Math.trunc(index) : 0;
  return Math.min(Math.max(n, 0), total - 1);
}

export default function PresentationView({
  slides,
  currentIndex,
  resolveMedia,
  leading,
}: PresentationViewProps) {
  const total = slides.length;
  const safeIndex = clampIndex(currentIndex, total);
  const slide = total > 0 ? slides[safeIndex] : null;
  const hostRef = useRef<HTMLDivElement | null>(null);

  // 当前页 Markdown → HTML：复用既有渲染管线（含 sanitize 与 post-process）。
  const html = useMemo(
    () => (slide ? renderMarkdown(slide.markdown, { resolveMedia }) : ""),
    [slide, resolveMedia],
  );

  // 深色变量：renderMarkdown 把内联色改写成 var(--dc-N)，演示层注入同名变量值，
  // 与预览态一致（深浅切换无需重渲）。takeDarkVars 读模块级快照，html 变化后
  // 必须重算。
  const darkVarsCss = useMemo(() => {
    const vars = takeDarkVars();
    const body = Object.entries(vars)
      .map(([k, v]) => `--${k}:${v}`)
      .join(";");
    return body ? `.presentation-content{${body}}` : "";
    // html 是 takeDarkVars 快照的唯一来源，必须随它重算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  // 挂载后处理：mermaid 水合 + 媒体首帧 / 回退（与预览态同接线）。
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    void renderMermaid(el);
    wireVideoFirstFrames(el);
    wireMediaFallbacks(el);
    const cleanupCropImages = wirePreviewCropImages(el);
    return () => cleanupCropImages();
  }, [html]);

  // 只读：演示态内文档链接不触发跳转（D6）。事件委托到宿主，捕获阶段拦截。
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("a")) e.preventDefault();
    };
    el.addEventListener("click", onClick, true);
    return () => el.removeEventListener("click", onClick, true);
  }, []);

  const stageStyle = useMemo(
    () =>
      ({
        "--type-font-size": "clamp(20px, 3.2vw, 40px)",
        "--type-measure": "min(1100px, 88vw)",
        "--type-measure-wide": "min(1280px, 92vw)",
      }) as CSSProperties,
    [],
  );

  return (
    <div className="presentation-view" data-testid="presentation-view">
      {darkVarsCss && <style>{darkVarsCss}</style>}
      <div className="presentation-stage" style={stageStyle}>
        <div className="presentation-content preview-content">
          {leading}
          {slide ? (
            <div
              ref={hostRef}
              className="preview-prose presentation-slide"
              data-testid="presentation-slide"
              // renderMarkdown 已 sanitize；此处仅注入当前页 HTML。
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <div
              className="presentation-empty"
              data-testid="presentation-empty"
            >
              无内容可演示
            </div>
          )}
        </div>
      </div>
      <div
        className="presentation-page-indicator"
        data-testid="presentation-page-indicator"
      >
        {total > 0 ? `${safeIndex + 1} / ${total}` : "0 / 0"}
      </div>
    </div>
  );
}
