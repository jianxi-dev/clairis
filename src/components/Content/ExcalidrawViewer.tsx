import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  useLayoutEffect,
  useId,
} from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores/index";
import { ViewerZoomBar, useViewerZoom } from "./ViewerZoom";
import { excalidrawErrorMessage } from "./excalidrawSaveBridge";
import {
  renderExcalidrawStaticSvg,
  sceneBounds,
  diagnosticLabel,
  type ExcalidrawDiagnostic,
  type ExcalidrawElement,
  type ExcalidrawFile,
  type ExcalidrawScene,
} from "./excalidrawStaticSvg";

/**
 * excalidraw 只读查看（format-readonly-diagrams task3）。
 *
 * 后端 `read_excalidraw_document` 把 `.excalidraw` JSON 解析为受控静态场景
 * 节点（`elements[]`：类型 + 位置 / 尺寸 / 颜色 / 文本 / 点集），本组件直接
 * 渲染为只读 SVG：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口、不发起网络请求；
 * - 绑定文字（containerId）在容器内按对齐规则居中/换行，不再沿用保存时
 *   存储的 x/y（不同来源的文件里绑定文字坐标可能以容器中心存盘）；
 * - 按 viewBox 自适应，支持查看缩放（⌘+/-/0、捏合、Ctrl/⌘+滚轮与工具条）；
 * - 深色主题下按 Excalidraw 官方深色手段做画布颜色反转（html.dark 滤镜）；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

export type {
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawDiagnostic,
  ExcalidrawScene,
} from "./excalidrawStaticSvg";

/** 路径是否为图片容器（`.excalidraw.svg` / `.excalidraw.png`）。 */
function isExcalidrawImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".excalidraw.svg") || lower.endsWith(".excalidraw.png");
}

/** 错误是否为「图片容器无内嵌 scene」（降级为普通图片，而非错误态）。 */
function isNoSceneError(e: unknown): boolean {
  const message = excalidrawErrorMessage(e, "");
  return message.includes("没有内嵌");
}

interface ExcalidrawViewerProps {
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}


export default function ExcalidrawViewer({
  filePath,
  sessionKey,
}: ExcalidrawViewerProps) {
  const [scene, setScene] = useState<ExcalidrawScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [baseSize, setBaseSize] = useState({ width: 0, height: 0 });
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  // 编辑态（excalidraw-editor 1.1）：默认只读；点「编辑」才动态加载官方引擎。
  // 1.2：进入编辑前读原始源码（read_excalidraw_source），保留 base_sha256 供保存冲突校验。
  const [editing, setEditing] = useState(false);
  const [editorModule, setEditorModule] = useState<
    typeof import("./ExcalidrawEditor") | null
  >(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorTheme, setEditorTheme] = useState<"light" | "dark">("light");
  const [editSource, setEditSource] = useState<{
    initialData: unknown;
    baseSha256: string;
    format: string;
  } | null>(null);
  // 锁定（excalidraw-plugin: locked）文档只读：无编辑入口，给可读提示。
  const [readonlyReason, setReadonlyReason] = useState<string | null>(null);
  // 图片容器（`.excalidraw.svg` / `.excalidraw.png`）无内嵌 scene：降级为普通
  // 图片查看 + 可读提示，无编辑入口（2.2 / D4）。
  const [plainImage, setPlainImage] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const dragRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);
  const markerScope = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const themePref = useEditorStore((s) => s.config.theme ?? "system");

  // 换文件 / 退出编辑时重置编辑态，避免把上一张图的编辑状态带到新画布。
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setDragging(false);
    setDiagnosticsOpen(false);
    setEditing(false);
    setEditorModule(null);
    setEditorError(null);
    setEditSource(null);
    setReadonlyReason(null);
    dragRef.current = null;
  }, [filePath]);

  // 解析应用主题 → 官方编辑器 "light" / "dark"（system 跟随系统深色外观）。
  useEffect(() => {
    if (!editing) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const resolve = (): "light" | "dark" => {
      const dark =
        themePref === "dark" ||
        (themePref !== "light" && themePref !== "warm" && mq.matches);
      return dark ? "dark" : "light";
    };
    setEditorTheme(resolve());
    const onChange = () => setEditorTheme(resolve());
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [editing, themePref]);

  useEffect(() => {
    if (!filePath) {
      setScene(null);
      setError(null);
      setPlainImage(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlainImage(false);
    invoke<ExcalidrawScene>("read_excalidraw_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setScene(result ?? { elements: [] });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawViewer", "读取 excalidraw 失败", e);
        // 图片容器无内嵌 scene：降级为普通图片查看（2.2 / D4），不是错误。
        if (isExcalidrawImagePath(filePath) && isNoSceneError(e)) {
          setPlainImage(true);
          setLoading(false);
          return;
        }
        setError(excalidrawErrorMessage(e, "无法预览：画布读取失败"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, reloadToken]);

  // `.excalidraw.md` 锁定态探测：locked 文档只读、无编辑入口（原生 `.excalidraw`
  // 无此状态）。失败静默——只读预览仍可用，编辑入口是否出现由这次探测决定。
  useEffect(() => {
    if (!filePath || !isTauriEnv()) return;
    if (!filePath.toLowerCase().endsWith(".excalidraw.md")) return;
    let cancelled = false;
    invoke<{ editable: boolean }>("read_excalidraw_source", { path: filePath })
      .then((src) => {
        if (cancelled) return;
        if (!src.editable) setReadonlyReason("该文档已锁定，不可编辑");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const elements = useMemo(
    () => (scene?.elements ?? []).filter((el) => !el.isDeleted),
    [scene],
  );
  const bounds = useMemo(() => sceneBounds(elements), [elements]);
  const diagnostics = useMemo(() => scene?.diagnostics ?? [], [scene]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const bindViewport = useCallback(
    (node: HTMLDivElement | null) => {
      viewportRef.current = node;
      attachContainer(node);
    },
    [attachContainer],
  );
  const bindCanvas = useCallback((node: HTMLDivElement | null) => {
    canvasRef.current = node;
  }, []);

  // 基准尺寸 = 100% 布局下 svg 撑开的宽高（宽随容器，高按 viewBox 比例并受
  // 70vh 上限约束）；缩放时按 base×zoom 显式撑开 sizer 的布局尺寸。
  useLayoutEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const measure = () => {
      const width = node.clientWidth;
      if (width <= 0) return;
      const height = Math.min(
        (width * bounds.height) / bounds.width,
        window.innerHeight * 0.7,
      );
      setBaseSize((prev) =>
        Math.abs(prev.width - width) > 0.5 ||
        Math.abs(prev.height - height) > 0.5
          ? { width, height }
          : prev,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [bounds]);

  const zoomed = zoom !== 1 && baseSize.width > 0 && baseSize.height > 0;

  // 静态 SVG 由共享渲染器绘制（与 Markdown 内嵌白板同一份几何），挂在 canvas 内，
  // 缩放 / 平移仍由外层包裹层负责。场景变化时重绘。
  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    node.replaceChildren(
      renderExcalidrawStaticSvg({
        scene: { elements, files: scene?.files ?? [], diagnostics },
        markerScope,
        testId: "excalidraw-svg",
      }),
    );
  }, [elements, scene, diagnostics, markerScope]);

  // 点「编辑」：先读原始源码（拿 base_sha256），再动态 import 编辑宿主（独立
  // chunk，读路径不加载），加载完成后挂载。读失败给出可读错误，不进编辑态。
  const startEditing = useCallback(async () => {
    if (editing) return;
    setEditorError(null);
    let source: { content: string; baseSha256: string; format: string; editable: boolean };
    try {
      source = await invoke<{
        content: string;
        baseSha256: string;
        format: string;
        editable: boolean;
      }>("read_excalidraw_source", { path: filePath });
    } catch (e) {
      log.warn("ExcalidrawViewer", "读取 excalidraw 源码失败", e);
      setEditorError(
        excalidrawErrorMessage(e, "无法读取 Excalidraw 源码，请重试"),
      );
      return;
    }
    if (!source.editable) {
      setReadonlyReason("该文档已锁定，不可编辑");
      return;
    }
    try {
      const parsed = JSON.parse(source.content) as Record<string, unknown>;
      const mod = await import("./ExcalidrawEditor");
      setEditSource({
        initialData: parsed,
        baseSha256: source.baseSha256,
        format: source.format,
      });
      setEditorModule(() => mod);
      setEditing(true);
    } catch (e) {
      log.warn("ExcalidrawViewer", "进入 excalidraw 编辑失败", e);
      setEditorError(excalidrawErrorMessage(e, "无法加载编辑引擎，请重试"));
    }
  }, [editing, filePath]);

  // 内嵌白板的「编辑白板」请求（excalidraw-editor 2.4）：打开本路径页签后自动
  // 进入编辑态。订阅 store 瞬态（页签已挂载时也能收到），消费后即清，避免切回
  // 页签重复触发。
  const editRequest = useStore((s) => s.excalidrawEditRequest);
  useEffect(() => {
    if (!filePath || editRequest !== filePath) return;
    useStore.getState().consumeExcalidrawEditRequest(filePath);
    void startEditing();
  }, [filePath, editRequest, startEditing]);

  const stopEditing = useCallback(() => {
    setEditing(false);
    setEditorModule(null);
    setEditSource(null);
    // 取消 / 退出后从磁盘刷新只读预览（保存成功时磁盘已是新内容）。
    setReloadToken((n) => n + 1);
  }, []);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          无法预览：文件路径缺失
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Excalidraw 画布…
        </div>
      </div>
    );
  }

  // 图片容器无内嵌 scene：按普通图片渲染（asset 协议直载），给可读提示、无编辑入口。
  if (plainImage) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          data-testid="excalidraw-plain-image"
          style={{ padding: "16px", overflow: "auto" }}
        >
          <div
            data-testid="excalidraw-plain-image-hint"
            style={{
              color: "var(--viewer-ink-3)",
              fontSize: "var(--fs-12)",
              marginBottom: "8px",
            }}
          >
            该图片没有内嵌 Excalidraw 场景（在 Excalidraw 中开启「Embed scene」后导出即可编辑）
          </div>
          <img
            src={convertFileSrc(filePath)}
            alt={filePath.split("/").pop() ?? ""}
            data-testid="excalidraw-plain-image-el"
            style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }}
          />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--app-danger)",
          }}
        >
          {error}
        </div>
      </div>
    );
  }

  if (editing) {
    const EditorHost = editorModule?.default ?? null;
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        {editorError ? (
          <div
            className="viewer-scope excalidraw-readonly"
            style={{
              padding: "24px",
              textAlign: "center",
              color: "var(--app-danger)",
            }}
            role="alert"
          >
            {editorError}
          </div>
        ) : EditorHost && editSource ? (
          <EditorHost
            tabId={sessionKey ?? ""}
            filePath={filePath}
            initialData={editSource.initialData}
            theme={editorTheme}
            baseSha256={editSource.baseSha256}
            onExit={stopEditing}
            onSaved={stopEditing}
          />
        ) : (
          <div
            className="viewer-scope excalidraw-readonly"
            style={{
              padding: "24px",
              textAlign: "center",
              color: "var(--viewer-ink-3)",
            }}
          >
            正在加载编辑引擎…
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="excalidraw-viewer">
      <div
        className="viewer-scope excalidraw-readonly"
        data-testid="excalidraw-viewer-content"
      >
        <ViewerZoomBar
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onReset={() => {
            reset();
            setPan({ x: 0, y: 0 });
            setDiagnosticsOpen(false);
          }}
          leading={
            <div className="excalidraw-readonly-leading">
              {readonlyReason ? (
                <span
                  data-testid="excalidraw-readonly-reason"
                  style={{ color: "var(--viewer-ink-3)", fontSize: "var(--fs-12)" }}
                >
                  {readonlyReason}
                </span>
              ) : (
                <button
                  type="button"
                  className="excalidraw-edit-entry"
                  data-testid="excalidraw-edit-entry"
                  onClick={startEditing}
                >
                  编辑
                </button>
              )}
              {editorError ? (
                <span
                  data-testid="excalidraw-edit-error"
                  role="alert"
                  style={{
                    color: "var(--app-danger)",
                    fontSize: "var(--fs-12)",
                  }}
                >
                  {editorError}
                </span>
              ) : null}
              {diagnostics.length > 0 ? (
                <>
                  <span
                    className="excalidraw-diagnostics-badge"
                    data-testid="excalidraw-diagnostics"
                    role="button"
                    tabIndex={0}
                    aria-expanded={diagnosticsOpen}
                    onClick={() => setDiagnosticsOpen((v) => !v)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setDiagnosticsOpen((v) => !v);
                      }
                    }}
                  >
                    {diagnostics.length} 项不支持元素
                  </span>
                  {diagnosticsOpen ? (
                    <ul
                      className="excalidraw-diagnostics-list"
                      data-testid="excalidraw-diagnostics-list"
                    >
                      {diagnostics.map((d, i) => (
                        <li key={i}>
                          <strong>{diagnosticLabel(d.kind)}</strong>
                          <span>{d.detail}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          }
        />
        {elements.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空白画布）</p>
        ) : (
          <div
            className="excalidraw-viewport"
            ref={bindViewport}
            data-testid="excalidraw-viewport"
            data-dragging={dragging ? "true" : "false"}
            data-zoomed={zoomed ? "true" : "false"}
            onPointerDown={(event) => {
              if (dragRef.current) return;
              if (event.pointerType === "mouse" && event.button !== 0) return;
              if (event.pointerType === "touch" && !event.isPrimary) return;
              dragRef.current = {
                id: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                originX: pan.x,
                originY: pan.y,
              };
              setDragging(true);
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // jsdom / 不支持 pointer capture 的环境忽略
              }
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              setPan({
                x: drag.originX + (event.clientX - drag.startX),
                y: drag.originY + (event.clientY - drag.startY),
              });
            }}
            onPointerUp={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              dragRef.current = null;
              setDragging(false);
              try {
                event.currentTarget.releasePointerCapture(event.pointerId);
              } catch {
                // 忽略
              }
            }}
            onPointerCancel={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              dragRef.current = null;
              setDragging(false);
            }}
          >
            <div
              className="excalidraw-sizer"
              style={
                zoomed
                  ? {
                      width: baseSize.width * zoom,
                      height: baseSize.height * zoom,
                    }
                  : undefined
              }
            >
              <div
                className="excalidraw-canvas"
                ref={bindCanvas}
                style={{
                  ...(zoomed
                    ? { width: baseSize.width, height: baseSize.height }
                    : {}),
                  transform:
                    zoom !== 1 || pan.x !== 0 || pan.y !== 0
                      ? `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
                      : undefined,
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
