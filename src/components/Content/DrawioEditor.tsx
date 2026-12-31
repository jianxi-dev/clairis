import { useCallback, useEffect, useRef, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { sanitizeDrawioModel } from "./DrawioViewer";

/**
 * drawio 编辑态（drawio-editing 1.1 / D3）。
 *
 * 复用 `DrawioViewer` 的宿主侧契约：sandbox iframe（`allow-scripts` 无
 * `allow-same-origin`）、per-response CSP（`default-src 'none'`、
 * `connect-src 'none'` 零远程）、postMessage 链路、mxGraphModel 净化。
 *
 * 与只读视图的差异：
 * - iframe 内加载官方 editor 构建（`editor/index.html` → `js/app.min.js`），
 *   `new EditorUi(new Editor())` 渲染可编辑画布；
 * - 宿主经 postMessage 传净化后的 mxfile XML，编辑器内 `setGraphXml`；
 * - 屏蔽上游 `save` / `saveAs` / `new` / `open` / `export` / `print` 动作
 *   （置 disabled，本票不做保存路径，退出丢弃）；
 * - 退出编辑 → 卸载 iframe 回只读，无残留监听 / timer。
 *
 * 范围红线（本票）：不做保存 / 写盘、不做 200ms 防抖回传、不做大小上限。
 */

/** 本地打包的官方 editor 构建入口（同源，离线）。 */
const EDITOR_ENTRY_PATH = "/viewers/drawio/editor/index.html";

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
  | { type: "drawio:editor:error"; message: string };

/** 净化 mxfile DOM（复用只读视图的净化函数，原地修改）。 */
function sanitizeDocument(doc: Document): void {
  const root = doc.documentElement;
  if (!root) return;
  sanitizeDrawioModel(root);
}

/**
 * iframe 内联 bootstrap：加载官方 editor 构建 + 离线配置覆盖 + 净化 +
 * `new EditorUi(new Editor())` + 屏蔽上游菜单。
 *
 * 该脚本内联进 srcdoc（opaque origin 无法跨源加载脚本）；官方 editor 的
 * `index.html` 由 iframe `src` 加载（同源静态资源，走 CSP `script-src 'self'`）。
 */
function buildEditorBootstrap(): string {
  const sanitizerSource = sanitizeDocument.toString();
  return `
(function () {
  var sanitizeDoc = ${sanitizerSource};

  // ── 离线配置覆盖（与只读视图同口径）──
  window.STYLE_PATH = "";
  window.RESOURCE_BASE = "";
  window.SHAPES_PATH = "";
  window.STENCIL_PATH = "";
  window.DRAWIO_BASE_URL = "";
  window.DRAWIO_VIEWER_BASE = "";
  window.PROXY_URL = "";
  window.mxLanguage = "en";
  window.mxLoadResources = false;
  window.mxLoadStylesheets = false;
  try {
    if (window.mxStencilRegistry) {
      window.mxStencilRegistry.dynamicLoading = false;
      window.mxStencilRegistry.allowEval = false;
    }
  } catch (e) { /* 忽略 */ }

  var container = document.getElementById("drawio-editor-canvas");
  var editorUi = null;
  var ready = false;

  function post(msg) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, "*");
      }
    } catch (e) { /* 宿主已卸载 */ }
  }

  function disableAction(ui, name) {
    try {
      var action = ui.actions && ui.actions.get(name);
      if (action) {
        action.enabled = false;
        if (action.funct) action.funct = function () {};
      }
    } catch (e) { /* 忽略 */ }
  }

  function disableUpstreamMenus(ui) {
    // 本票不做保存路径：屏蔽上游保存 / 另存 / 新建 / 打开 / 导出 / 打印。
    ["save", "saveAs", "new", "open", "export", "print"].forEach(function (name) {
      disableAction(ui, name);
    });
    // 菜单项置 disabled（DOM 断言用）。
    try {
      ["save", "saveAs", "new", "open", "export", "print"].forEach(function (name) {
        var el = document.querySelector('[data-action="' + name + '"]');
        if (el) el.setAttribute("disabled", "disabled");
      });
    } catch (e) { /* 忽略 */ }
  }

  function loadXml(xml, dark) {
    if (!editorUi) return;
    try {
      var doc = mxUtils.parseXml(xml);
      if (!doc || !doc.documentElement) throw new Error("notADiagramFile");
      sanitizeDoc(doc);
      var codec = new mxCodec(doc);
      var model = codec.decode(doc.documentElement);
      editorUi.editor.setGraphXml(model);
      editorUi.editor.modified = false;
      try { document.documentElement.classList.toggle("dark", !!dark); } catch (e) {}
      post({ type: "drawio:editor:loaded" });
    } catch (e) {
      post({ type: "drawio:editor:error", message: String(e && e.message ? e.message : e) });
    }
  }

  function init() {
    try {
      if (typeof EditorUi === "undefined" || typeof Editor === "undefined") {
        throw new Error("editor-missing");
      }
      editorUi = new EditorUi(new Editor());
      disableUpstreamMenus(editorUi);
      ready = true;
      post({ type: "drawio:editor:ready" });
    } catch (e) {
      post({ type: "drawio:editor:error", message: String(e && e.message ? e.message : e) });
    }
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var data = ev.data;
    if (!data || typeof data !== "object" || typeof data.type !== "string") return;
    if (data.type === "drawio:editor:load") {
      loadXml(data.xml, !!data.dark);
    } else if (data.type === "drawio:editor:theme") {
      try { document.documentElement.classList.toggle("dark", !!data.dark); } catch (e) {}
    }
  });

  // 官方 editor 由 iframe src 加载（index.html 内联 bootstrap.js + app.min.js）。
  // 这里等 iframe 内脚本就绪后初始化。
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
`;
}

/**
 * 构造 iframe srcdoc：CSP + 内联 bootstrap。
 *
 * 官方 editor 的 `index.html` 由 iframe `src` 加载（同源静态资源）；srcdoc
 * 只承载 CSP 与内联 bootstrap（opaque origin 下内联脚本允许）。
 */
function buildEditorSrcdoc(): string {
  const csp = [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' data: blob: 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  #drawio-editor-canvas { width: 100%; height: 100%; overflow: hidden; }
  html.dark, html.dark body, html.dark #drawio-editor-canvas,
  html.dark #drawio-editor-canvas * { color-scheme: dark !important; }
</style>
</head>
<body class="geEditor">
<div id="drawio-editor-canvas"></div>
<script>${buildEditorBootstrap()}</script>
</body>
</html>`;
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
    if (!iframe) return;
    const msg: HostMessage = {
      type: "drawio:editor:load",
      xml: initialXml,
      dark,
    };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [ready, initialXml, dark]);

  // 主题切换 → 通知 iframe。
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !loaded) return;
    const msg: HostMessage = { type: "drawio:editor:theme", dark };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [dark, loaded]);

  const handleExit = useCallback(() => {
    // 退出：卸载 iframe（srcdoc 置空 + 移除监听），回只读。
    setReady(false);
    setLoaded(false);
    if (iframeRef.current) {
      iframeRef.current.srcdoc = "";
    }
    onExit();
  }, [onExit]);

  // 卸载清理：清 iframe 引用，避免残留。
  useEffect(() => {
    const iframe = iframeRef.current;
    return () => {
      if (iframe) {
        iframe.srcdoc = "";
      }
    };
  }, []);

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
            {error
              ? "编辑器加载失败"
              : loaded
                ? "编辑中（改动暂存内存，退出丢弃）"
                : "正在加载编辑引擎…"}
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
            srcDoc={buildEditorSrcdoc()}
          />
        )}
      </div>
    </div>
  );
}
