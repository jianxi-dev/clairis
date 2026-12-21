import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { rewriteHtmlPaths, buildAssetUrl } from "../../renderers";
import { useEditorStore } from "../../stores/editorStore";
import { isTauriEnv } from "../../utils/tauri";

/** 外链（CDN 脚本/字体）未就绪时的首屏兜底时限：超时即降级，正文先可读。 */
export const EXTERNAL_SETTLE_MS = 2000;

/** 禁脚本 srcdoc 文档（dirty 分支与 live 降级正文层共用，保持同一安全模型）。 */
function buildSandboxedHtml(
  content: string,
  filePath: string | null,
  fontSize: number,
): string {
  if (!content) {
    return "<!DOCTYPE html><html><head><meta charset='utf-8'></head><body></body></html>";
  }

  // 仅 srcdoc 路径需要重写相对路径与注入禁脚本 CSP
  const processed = rewriteHtmlPaths(content, filePath);

  return `<!DOCTYPE html><html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'self' 'unsafe-inline'; img-src 'self' data: asset:; style-src 'self' 'unsafe-inline' asset:; font-src 'self' asset: data:; media-src 'self' asset:; frame-src 'self' asset:; script-src 'none';">
<style>html { font-size: ${fontSize}px; }</style>
</head>
<body>
<!-- Preview rendered by Biaoyue — paths rewritten for local asset loading -->
${processed}
</body></html>`;
}

interface HtmlPreviewProps {
  content: string;
  filePath?: string | null;
  /** 整体缩放比例（iframe 元素 zoom，视觉缩放不重排） */
  zoom?: number;
  /**
   * 直载磁盘文件（asset URL）：脚本与 CDN/字体等外链照常执行/加载。
   * 仅已保存文件可直载；未保存（dirty）必须回退 srcdoc + 禁脚本 CSP。
   */
  live?: boolean;
}

export default function HtmlPreview({
  content,
  filePath,
  zoom = 1,
  live = false,
}: HtmlPreviewProps) {
  const [error, setError] = useState<string | null>(null);
  // 首帧骨架：iframe 文档（尤其带 CDN 脚本/字体的页面）加载期间不再是一片空白。
  // 切文件 / 切加载方式即重新进入骨架态；srcDoc 内容变化不重置，避免编辑时闪烁。
  const [loaded, setLoaded] = useState<{
    filePath?: string | null;
    live: boolean;
  } | null>(null);
  const settleKey = useMemo(() => ({ filePath, live }), [filePath, live]);
  const [timedOutKey, setTimedOutKey] = useState<typeof settleKey | null>(null);
  const loading =
    !loaded || loaded.filePath !== filePath || loaded.live !== live;
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const fontSize = useEditorStore((s) => s.fontSize);

  // 外链（CDN 脚本/字体）不可控：超过 EXTERNAL_SETTLE_MS 仍未 load 就移除骨架，
  // 让正文先可读；外链稍后到达时 iframe 自行增强（样式/字体生效），不重建、不闪烁。
  useEffect(() => {
    if (!loading) return;
    const id = setTimeout(() => setTimedOutKey(settleKey), EXTERNAL_SETTLE_MS);
    return () => clearTimeout(id);
  }, [loading, settleKey]);

  const timedOut = timedOutKey === settleKey;
  const showSkeleton = loading && !timedOut && !error;
  // live 直载超时仍未 load：阻塞型外链（CDN 脚本/样式）可能让 iframe 保持空白。
  // 叠加一层禁脚本 srcdoc 正文先行层；真实 iframe 继续后台加载，load 到达即撤层增强。
  const showFallback = live && loading && timedOut && !error;

  // WKWebView 有时要一次布局失效才绘制 iframe 首帧（打开本地 HTML 空白，
  // 拖一下窗口才出现）。onLoad 后强制一次 1px 宽度往返即可触发重绘。
  // 双 rAF：把这次强制重排推到首帧绘制之后，避开首帧关键路径（#258）。
  const nudgePaint = useCallback(() => {
    const el = frameRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const prev = el.style.width;
        el.style.width = "100.01%";
        void el.offsetWidth;
        el.style.width = prev || "100%";
      });
    });
  }, []);

  const onFrameLoad = useCallback(() => {
    setLoaded({ filePath, live });
    nudgePaint();
  }, [filePath, live, nudgePaint]);

  // 已保存文件走 asset 直载：脚本能跑、相对引用天然解析、CDN/外链字体不被拦。
  // dirty 内容仍走 srcdoc——预览必须反映未保存的编辑（E-15），且未保存内容
  // 不可信，绝不给它脚本执行权。

  const sandboxed = useMemo(() => {
    // live（asset 直载）分支不使用 srcdoc：跳过 rewriteHtmlPaths 与整段拼接，
    // 大文档首屏不必白算一遍正则重写（#258）。
    if (live) return "";
    return buildSandboxedHtml(content, filePath ?? null, fontSize);
  }, [content, filePath, fontSize, live]);

  // 降级正文层只在超时后才构建（不拖慢正常首屏）；load 后自动清空。
  const fallbackDoc = useMemo(
    () =>
      showFallback
        ? buildSandboxedHtml(content, filePath ?? null, fontSize)
        : "",
    [showFallback, content, filePath, fontSize],
  );

  const handleError = () => {
    setError("HTML 预览加载失败。尝试右键 → 在浏览器打开。");
  };

  if (error) {
    return (
      <div
        style={{
          padding: "24px",
          textAlign: "center",
          color: "#666",
        }}
      >
        <p>{error}</p>
      </div>
    );
  }

  const skeleton = showSkeleton ? (
    <div
      data-testid="html-preview-skeleton"
      role="status"
      aria-live="polite"
      className="html-preview-loading absolute inset-0 z-10 flex flex-col items-center justify-center bg-[var(--app-sunken)]"
    >
      <span className="html-preview-spinner" />
      <span
        data-testid="html-preview-loading-text"
        className="html-preview-loading-text"
      >
        正在加载 HTML 预览…
      </span>
    </div>
  ) : null;

  if (live && filePath && isTauriEnv()) {
    return (
      <div className="relative h-full w-full">
        {skeleton}
        <iframe
          ref={frameRef}
          src={buildAssetUrl(filePath)}
          sandbox="allow-scripts allow-same-origin allow-popups"
          aria-hidden={fallbackDoc ? true : undefined}
          tabIndex={fallbackDoc ? -1 : undefined}
          style={{
            ...(zoom === 1 ? {} : { zoom }),
            width: "100%",
            height: "100%",
            border: "none",
          }}
          title="HTML 预览"
          onLoad={onFrameLoad}
          onError={handleError}
        />
        {fallbackDoc ? (
          <iframe
            data-testid="html-preview-fallback"
            title="HTML 预览（正文先行）"
            srcDoc={fallbackDoc}
            sandbox="allow-same-origin allow-popups"
            className="absolute inset-0 z-10"
            style={{
              ...(zoom === 1 ? {} : { zoom }),
              width: "100%",
              height: "100%",
              border: "none",
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      {skeleton}
      <iframe
        ref={frameRef}
        srcDoc={sandboxed}
        sandbox="allow-same-origin allow-popups"
        style={{
          ...(zoom === 1 ? {} : { zoom }),
          width: "100%",
          height: "100%",
          border: "none",
        }}
        title="HTML 预览"
        onLoad={onFrameLoad}
        onError={handleError}
      />
    </div>
  );
}
