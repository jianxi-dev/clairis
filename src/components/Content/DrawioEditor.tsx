import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { sanitizeDrawioModel } from "./DrawioViewer";

/**
 * drawio 编辑态（drawio-editing 1.1 / D3）。
 *
 * 单入口页方案：iframe 只用 `src` 指向自建 `editor/biaoyue.html`（不改动官方
 * 文件）。该页按官方顺序加载 `js/bootstrap.js`（定义 urlParams / mxscript /
 * checkAllLoaded）→ `js/app.min.js`（完整 drawio webapp）→ `js/main.js`
 * （触发 `App.main` 自建 EditorUi UI）；页内桥脚本包装 `App.main`，用官方
 * 回调契约捕获自建 EditorUi 实例，再 postMessage `drawio:editor:ready` 给宿主。
 *
 * 安全边界（与只读视图同口径）：
 * - iframe `sandbox="allow-scripts"`（不含 `allow-same-origin`，opaque origin）；
 * - 官方页 CSP 由页内 meta 提供；宿主经 postMessage 传净化后的 mxfile XML；
 * - 上游 `save` / `saveAs` / `new` / `open` / `export` / `print` 改为 flush
 *   回宿主（不触发官方保存 / 打开 / 导出）；
 * - 退出编辑 → 卸载 iframe 回只读，无残留监听 / timer。
 *
 * 范围红线（本票）：不做保存 / 写盘（1.3）、不做大小上限（1.4）。
 * 编辑变更经 200ms 防抖回传，宿主存 buffer（1.3 保存消费）。
 */

/** 自建单入口页（同源，离线）。 */
const EDITOR_ENTRY_PATH = "/viewers/drawio/editor/biaoyue.html";

interface DrawioEditorProps {
  filePath: string;
  /** 原始 mxfile XML（净化前）。 */
  initialXml: string;
  dark: boolean;
  onExit: () => void;
}

/** 宿主 → iframe 的消息类型。 */
type HostMessage =
  | { type: "drawio:editor:load"; xml: string; dark: boolean }
  | { type: "drawio:editor:theme"; dark: boolean };

/** iframe → 宿主的消息类型。 */
type FrameMessage =
  | { type: "drawio:editor:ready" }
  | { type: "drawio:editor:loaded" }
  | { type: "drawio:editor:changed"; xml: string; seq: number }
  | { type: "drawio:editor:error"; message: string };

/**
 * 净化 mxfile XML 文本：解析为 DOM → 复用只读视图净化 → 序列化回文本。
 * 解析失败返回 null（宿主据此发 error）。
 */
function sanitizeXmlText(xml: string): string | null {
  try {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) return null;
    const root = doc.documentElement;
    if (!root) return null;
    sanitizeDrawioModel(root);
    return new XMLSerializer().serializeToString(doc);
  } catch {
    return null;
  }
}

export default function DrawioEditor({
  initialXml,
  dark,
  onExit,
}: DrawioEditorProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  // 编辑变更 200ms 防抖回传的 mxfile 暂存（1.3 保存路径消费；本票只存不写盘）。
  const bufferRef = useRef<string>(initialXml);

  const sanitizedXml = useMemo(() => sanitizeXmlText(initialXml), [initialXml]);
  const xmlInvalid = ready && sanitizedXml === null;

  // iframe 消息监听（仅接受来自当前 iframe 的消息）。
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || ev.source !== frameWindow) return;
      const data = ev.data as FrameMessage | undefined;
      if (!data || typeof data !== "object" || typeof data.type !== "string") {
        return;
      }
      if (data.type === "drawio:editor:ready") {
        setReady(true);
      } else if (data.type === "drawio:editor:loaded") {
        setLoaded(true);
        setError(null);
      } else if (data.type === "drawio:editor:changed") {
        bufferRef.current = data.xml;
        setDirty(true);
      } else if (data.type === "drawio:editor:error") {
        log.warn("DrawioEditor", "编辑器初始化失败", data.message);
        setError("无法加载 Draw.io 编辑器，请重试");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // iframe 就绪 → 发送净化后的 mxfile XML。
  useEffect(() => {
    if (!ready) return;
    const iframe = iframeRef.current;
    if (!iframe || sanitizedXml === null) return;
    const msg: HostMessage = {
      type: "drawio:editor:load",
      xml: sanitizedXml,
      dark,
    };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [ready, sanitizedXml, dark]);

  const statusText = xmlInvalid
    ? "不是有效的 Draw.io 图（XML 解析失败）"
    : error
      ? "编辑器加载失败"
      : loaded
        ? dirty
          ? "编辑中（有改动，暂存内存，退出丢弃）"
          : "编辑中（改动暂存内存，退出丢弃）"
        : "正在加载编辑引擎…";

  // 主题切换 → 通知 iframe。
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !loaded) return;
    const msg: HostMessage = { type: "drawio:editor:theme", dark };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [dark, loaded]);

  const handleExit = useCallback(() => {
    setReady(false);
    setLoaded(false);
    setDirty(false);
    if (iframeRef.current) {
      iframeRef.current.src = "about:blank";
    }
    onExit();
  }, [onExit]);

  if (!isTauriEnv()) {
    return (
      <div className="preview-shell" data-testid="drawio-editor">
        <div
          className="viewer-scope drawio-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--app-danger)",
          }}
        >
          无法编辑：非桌面环境
        </div>
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="drawio-editor">
      <div
        className="viewer-scope drawio-editor-host"
        data-testid="drawio-editor-host"
      >
        <div className="drawio-editor-leading">
          <span
            data-testid="drawio-editor-status"
            style={{ color: "var(--viewer-ink-3)", fontSize: "var(--fs-12)" }}
          >
            {statusText}
          </span>
          <button
            type="button"
            className="drawio-tool"
            data-testid="drawio-editor-exit"
            onClick={handleExit}
          >
            退出编辑
          </button>
        </div>
        {error ? (
          <div
            className="drawio-decode-failed"
            data-testid="drawio-editor-error"
            role="alert"
          >
            {error}
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            className="drawio-frame"
            data-testid="drawio-editor-frame"
            title="Draw.io 编辑器"
            sandbox="allow-scripts"
            src={EDITOR_ENTRY_PATH}
          />
        )}
      </div>
    </div>
  );
}
