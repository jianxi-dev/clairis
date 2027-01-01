import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { useState, useEffect, useRef, useCallback } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores/index";
import { isExcalidrawMarkdownContent } from "../../lib/excalidrawContent";
import { ignoreStoredViewport } from "./excalidrawInitialData";
import { excalidrawErrorMessage } from "./excalidrawSaveBridge";
import ExcalidrawReadonlyView, {
  type ExcalidrawReadonlyZoom,
} from "./ExcalidrawReadonlyView";
import { eventTargetInside, normalizeExcalidrawZoom } from "./excalidrawZoom";
import {
  resolveAppTheme,
  type ExcalidrawAppTheme,
} from "../../lib/excalidrawTheme";
import type {
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawDiagnostic,
  ExcalidrawScene,
} from "./excalidrawTypes";

/**
 * excalidraw 只读查看 + 编辑入口（excalidraw-editor-2 1.1）。
 *
 * 预览挂官方引擎只读视图（`ExcalidrawReadonlyView`，`viewModeEnabled`）：
 * - 保真优先：压感 / 字体 / 填充等由官方引擎渲染，不再有「N 项不支持元素」；
 * - 背景随应用主题（亮 / 暗 / 暖，覆盖 scene 的 viewBackgroundColor）；
 * - 全幅画布（无正文阅读栏列宽限制）；
 * - 无编辑工具条、无保存入口、不进编辑链路（保存 / ⌘S 只在编辑态）。
 *
 * 点「编辑」才动态加载编辑宿主（独立 chunk），读原始源码（base_sha256）。
 */

export type {
  ExcalidrawElement,
  ExcalidrawFile,
  ExcalidrawDiagnostic,
  ExcalidrawScene,
} from "./excalidrawTypes";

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
  /** 未落盘新建白板的种子场景 JSON；有值时跳过读盘直接进编辑态。 */
  unsavedContent?: string | null;
}

export default function ExcalidrawViewer({
  filePath,
  sessionKey,
  unsavedContent,
}: ExcalidrawViewerProps) {
  const [scene, setScene] = useState<ExcalidrawScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 编辑态（excalidraw-editor 1.1）：默认只读；点「编辑」才动态加载官方引擎。
  // 1.2：进入编辑前读原始源码（read_excalidraw_source），保留 base_sha256 供保存冲突校验。
  // 1.7 / D7a：编辑态按页签 id 存 store，切页签 / 重挂载后仍处编辑态。
  const storeEditing = useStore((s) =>
    sessionKey ? !!s.excalidrawEditSessions[sessionKey] : false,
  );
  const [editing, setEditingState] = useState(storeEditing);
  const editingRef = useRef(editing);
  const setEditing = useCallback(
    (next: boolean) => {
      editingRef.current = next;
      setEditingState(next);
      if (sessionKey) {
        useStore.getState().setExcalidrawEditSession(sessionKey, next);
      }
    },
    [sessionKey],
  );
  const [editorModule, setEditorModule] = useState<
    typeof import("./ExcalidrawEditor") | null
  >(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  // 进入编辑的过渡态：点击后立即显示加载反馈，与编辑宿主 chunk 的加载解耦
  // （否则冷动态 import 期间界面停在只读预览，用户看不到任何反馈 → 误以为卡死）。
  const [editStarting, setEditStarting] = useState(false);
  const [editSource, setEditSource] = useState<{
    initialData: unknown;
    baseSha256: string;
    format: string;
  } | null>(null);
  // 1.7 / D7a：store 里的会话标记是本页签跨挂载的持久层。挂载时若 store
  // 已记编辑态（切页签 / LRU 淘汰重挂），立即恢复：先读源码挂载编辑宿主，
  // 避免「切回来变回只读预览」。
  useEffect(() => {
    if (!storeEditing) return;
    // 点击「编辑」已置编辑态时不再重跑（否则 startEditing 二次执行 → 双挂载）。
    if (editingRef.current) return;
    void startEditing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeEditing]);

  // 未落盘新建白板：无磁盘源码可读，用种子内容直接进编辑态（可画）。
  useEffect(() => {
    if (filePath || !unsavedContent) return;
    if (editingRef.current) return;
    let cancelled = false;
    void (async () => {
      try {
        const mod = await import("./ExcalidrawEditor");
        if (cancelled) return;
        setEditSource({
          initialData: ignoreStoredViewport(
            JSON.parse(unsavedContent) as Record<string, unknown>,
          ),
          baseSha256: "",
          format: "excalidraw",
        });
        setEditorModule(() => mod);
        setEditing(true);
      } catch (e) {
        if (cancelled) return;
        log.warn("ExcalidrawViewer", "新建白板进入编辑失败", e);
        setEditorError("无法加载编辑引擎，请重试");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filePath, unsavedContent, setEditing]);
  // 锁定（excalidraw-plugin: locked）文档只读：无编辑入口，给可读提示。
  const [readonlyReason, setReadonlyReason] = useState<string | null>(null);
  // 图片容器（`.excalidraw.svg` / `.excalidraw.png`）无内嵌 scene：降级为普通
  // 图片查看 + 可读提示，无编辑入口（2.2 / D4）。
  const [plainImage, setPlainImage] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const tabContent = useStore((s) => {
    if (!filePath) return null;
    const tab = Object.values(s.tabs).find((t) => t.path === filePath);
    return tab?.content ?? null;
  });
  // 换文件 / 退出编辑时重置编辑态，避免把上一张图的编辑状态带到新画布。
  // 首次另存为（null → path）不算换文件：保存后必须留在编辑态，否则画布会因
  // filePath 变化被卸载。
  const prevFilePathRef = useRef(filePath);
  useEffect(() => {
    const prev = prevFilePathRef.current;
    prevFilePathRef.current = filePath;
    if (prev === null && filePath !== null) return;
    setEditing(false);
    setEditorModule(null);
    setEditorError(null);
    setEditSource(null);
    setEditStarting(false);
    setReadonlyReason(null);
  }, [filePath, setEditing]);

  // 解析应用主题 → 三态（亮 / 暗 / 暖）。只读预览与编辑态共用同一解析：主题
  // 切换时重挂载只读视图以换背景色。应用主题由 useConfig.applyTheme 落到 html
  // 的 class（dark / warm）：记录整个 class 串作为签名（亮→暖背景色也变，只看
  // dark 布尔会漏掉暖主题切换）。
  const [themeSignature, setThemeSignature] = useState(() =>
    typeof document === "undefined" ? "" : document.documentElement.className,
  );
  const resolvedTheme: ExcalidrawAppTheme =
    typeof document === "undefined"
      ? "light"
      : resolveAppTheme(document.documentElement);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setThemeSignature(document.documentElement.className);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    mq.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      mq.removeEventListener("change", sync);
    };
  }, []);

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

  // `.excalidraw.md` / 裸 `.md` 白板的锁定态探测：locked 文档只读、无编辑入口
  // （原生 `.excalidraw` 无此状态）。失败静默——只读预览仍可用，编辑入口是否出现
  // 由这次探测决定。
  useEffect(() => {
    if (!filePath || !isTauriEnv()) return;
    const lower = filePath.toLowerCase();
    if (
      !lower.endsWith(".excalidraw.md") &&
      !isExcalidrawMarkdownContent(tabContent ?? "")
    )
      return;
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
  }, [filePath, tabContent]);

  // 捏合手势（WebKit gesture*）：官方引擎在 document 级监听，同页多个实例会
  // 同时响应 → 在舞台容器层拦截并自行缩放，阻止冒泡（1.8 容器级隔离的等价回归）。
  // 绑在稳定的 `.excalidraw-readonly-stage`（不随官方引擎重挂），避免闭包 host 过期。
  const stageRef = useRef<HTMLDivElement | null>(null);
  const readonlyZoomRef = useRef<ExcalidrawReadonlyZoom | null>(null);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let baseZoom = 1;
    const onStart = (event: Event) => {
      if (!eventTargetInside(event, stage)) return;
      baseZoom = readonlyZoomRef.current?.getZoom() ?? 1;
      event.stopPropagation();
    };
    const onChange = (event: Event) => {
      if (!eventTargetInside(event, stage)) return;
      const scale = (event as Event & { scale?: number }).scale;
      if (typeof scale === "number" && Number.isFinite(scale) && scale > 0) {
        readonlyZoomRef.current?.zoomTo(
          normalizeExcalidrawZoom(baseZoom * scale),
        );
      }
      event.stopPropagation();
    };
    const onEnd = (event: Event) => {
      if (!eventTargetInside(event, stage)) return;
      event.stopPropagation();
    };
    stage.addEventListener("gesturestart", onStart);
    stage.addEventListener("gesturechange", onChange);
    stage.addEventListener("gestureend", onEnd);
    return () => {
      stage.removeEventListener("gesturestart", onStart);
      stage.removeEventListener("gesturechange", onChange);
      stage.removeEventListener("gestureend", onEnd);
    };
  }, []);

  // 1.7：只读预览 ready 后预加载编辑宿主 chunk（idle / 微任务），让首次点击
  // 编辑时模块已在手，消掉冷 import 的等待。失败静默——真点击时再走可读错误。
  useEffect(() => {
    if (!scene || editing) return;
    let cancelled = false;
    const preload = () => {
      if (cancelled) return;
      void import("./ExcalidrawEditor").catch(() => {});
    };
    if (typeof requestIdleCallback === "function") {
      const handle = requestIdleCallback(preload, { timeout: 1500 });
      return () => {
        cancelled = true;
        cancelIdleCallback(handle);
      };
    }
    const handle = setTimeout(preload, 300);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [scene, editing]);

  // 点「编辑」：先读原始源码（拿 base_sha256），再动态 import 编辑宿主（独立
  // chunk，读路径不加载），加载完成后挂载。读失败给出可读错误，不进编辑态。
  // 1.7：点击即置 editStarting 显示加载反馈，与宿主 chunk 加载解耦（冷 import
  // 期间不再停在无反馈的只读预览）；并发点击用 ref 锁挡掉。
  const startingRef = useRef(false);
  const startEditing = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setEditStarting(true);
    setEditorError(null);
    try {
      // 1.7 / D7a：有未保存草稿时直接用草稿恢复（切页签 / 浏览器页签激活会卸载
      // 编辑宿主，重新进编辑若从磁盘重载会丢未保存改动）。草稿 baseSha256 与
      // 当前磁盘一致时才可用；不一致（磁盘被外部改写）则丢弃草稿从磁盘读。
      const draft = sessionKey
        ? useStore.getState().excalidrawDrafts[sessionKey]
        : null;
      if (draft) {
        try {
          const mod = await import("./ExcalidrawEditor");
          setEditSource({
            initialData: ignoreStoredViewport(
              JSON.parse(draft.content) as Record<string, unknown>,
            ),
            baseSha256: draft.baseSha256,
            format: draft.format,
          });
          setEditorModule(() => mod);
          setEditing(true);
          return;
        } catch {
          // 草稿损坏：丢弃，走磁盘读取。
          if (sessionKey) {
            useStore.getState().setExcalidrawDraft(sessionKey, null);
          }
        }
      }
      let source: {
        content: string;
        baseSha256: string;
        format: string;
        editable: boolean;
      };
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
          // 1.2 / D2：进入编辑忽略文件自带视口，按内容适配居中。
          initialData: ignoreStoredViewport(parsed),
          baseSha256: source.baseSha256,
          format: source.format,
        });
        setEditorModule(() => mod);
        setEditing(true);
      } catch (e) {
        log.warn("ExcalidrawViewer", "进入 excalidraw 编辑失败", e);
        setEditorError(excalidrawErrorMessage(e, "无法加载编辑引擎，请重试"));
      }
    } finally {
      startingRef.current = false;
      setEditStarting(false);
    }
  }, [filePath, sessionKey]);

  // 内嵌白板的「编辑」请求（excalidraw-editor 2.4；1.3 入口移入官方菜单）：打开本路径页签后自动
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
    setEditStarting(false);
    // 退出编辑清草稿（1.7 / D7a）：磁盘内容为准，不再恢复。
    if (sessionKey) {
      useStore.getState().setExcalidrawDraft(sessionKey, null);
    }
    // 取消 / 退出后从磁盘刷新只读预览（保存成功时磁盘已是新内容）。
    setReloadToken((n) => n + 1);
  }, [sessionKey, setEditing]);

  // 保存成功留在编辑态（1.4 / D5）：只把新磁盘 sha 记为冲突校验基线，
  // 不清编辑态、不刷新只读预览；取消 / 退出仍走 stopEditing。
  const handleSaved = useCallback((sha256: string) => {
    setEditSource((prev) => (prev ? { ...prev, baseSha256: sha256 } : prev));
  }, []);

  // 未落盘新建白板：无路径可读，直接用种子内容挂载编辑宿主（可画，首次 ⌘S 另存为）。
  if (!filePath && unsavedContent) {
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
            filePath=""
            initialData={editSource.initialData}
            theme={resolvedTheme}
            baseSha256={editSource.baseSha256}
            format={editSource.format}
            onExit={stopEditing}
            onSaved={handleSaved}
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
            该图片没有内嵌 Excalidraw 场景（在 Excalidraw 中开启「Embed
            scene」后导出即可编辑）
          </div>
          <img
            src={convertFileSrc(filePath)}
            alt={filePath.split("/").pop() ?? ""}
            data-testid="excalidraw-plain-image-el"
            style={{
              maxWidth: "100%",
              maxHeight: "80vh",
              objectFit: "contain",
            }}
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
            theme={resolvedTheme}
            baseSha256={editSource.baseSha256}
            format={editSource.format}
            onExit={stopEditing}
            onSaved={handleSaved}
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
        <div className="excalidraw-readonly-leading">
          {readonlyReason ? (
            <span
              data-testid="excalidraw-readonly-reason"
              style={{ color: "var(--viewer-ink-3)", fontSize: "var(--fs-12)" }}
            >
              {readonlyReason}
            </span>
          ) : editStarting ? (
            <span
              data-testid="excalidraw-edit-starting"
              role="status"
              style={{ color: "var(--viewer-ink-3)", fontSize: "var(--fs-12)" }}
            >
              正在加载编辑引擎…
            </span>
          ) : null}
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
        </div>
        <div
          ref={stageRef}
          className="excalidraw-readonly-stage"
          data-testid="excalidraw-readonly-stage"
        >
          {scene && scene.elements.length > 0 ? (
            <ExcalidrawReadonlyView
              key={`${filePath ?? ""}-${themeSignature}-${resolvedTheme}`}
              scene={scene}
              theme={resolvedTheme}
              className="excalidraw-readonly-fill"
              menuEntry={
                readonlyReason
                  ? undefined
                  : { label: "编辑", icon: "pencil", onSelect: startEditing }
              }
              onApi={(api) => {
                readonlyZoomRef.current = api;
              }}
            />
          ) : (
            <p style={{ color: "var(--viewer-ink-3)" }}>（空白画布）</p>
          )}
        </div>
      </div>
    </div>
  );
}
