import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { log } from "../../utils/log";
import type { MappedInitialData } from "./excalidrawInitialData";

type ExcalidrawTheme = "light" | "dark";

interface ExcalidrawProps {
  initialData: MappedInitialData;
  theme: ExcalidrawTheme;
  UIOptions?: Record<string, unknown>;
}

type ExcalidrawComponent = (props: ExcalidrawProps) => JSX.Element;

interface EditorModule {
  Excalidraw: ExcalidrawComponent;
}

const MODULE_CACHE: { current: EditorModule | null } = { current: null };

async function loadExcalidraw(): Promise<EditorModule> {
  if (MODULE_CACHE.current) return MODULE_CACHE.current;
  const mod = (await import("@excalidraw/excalidraw")) as unknown as EditorModule;
  await import("@excalidraw/excalidraw/index.css");
  MODULE_CACHE.current = mod;
  return mod;
}

export interface ExcalidrawEditorProps {
  initialData: MappedInitialData;
  theme: ExcalidrawTheme;
  onExit: () => void;
}

function ExcalidrawCanvas({
  initialData,
  theme,
  onStatus,
}: {
  initialData: MappedInitialData;
  theme: ExcalidrawTheme;
  onStatus: (status: "loading" | "ready" | "error", message?: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    onStatus("loading");

    loadExcalidraw()
      .then(({ Excalidraw }) => {
        if (cancelled) return;
        const root = createRoot(host);
        rootRef.current = root;
        root.render(
          <Excalidraw
            initialData={initialData as never}
            theme={theme}
            UIOptions={
              {
                canvasActions: {
                  loadScene: false,
                  saveToActiveFile: false,
                  export: { saveFileToDisk: false },
                },
              } as never
            }
          />,
        );
        onStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawEditor", "加载编辑引擎失败", e);
        onStatus(
          "error",
          typeof e === "string" ? e : "无法加载编辑引擎",
        );
      });

    return () => {
      cancelled = true;
    };
  }, [initialData, theme, onStatus]);

  useEffect(() => {
    return () => {
      // 父组件卸载时同步 unmount 会落进 React 正在渲染的窗口（并发/重入警告）；
      // 推迟到微任务再卸，保证离开编辑态回只读预览时无警告、无残留节点。
      const root = rootRef.current;
      rootRef.current = null;
      if (root) queueMicrotask(() => root.unmount());
    };
  }, []);

  return (
    <div
      className="excalidraw-editor-canvas"
      data-testid="excalidraw-editor-canvas"
      ref={hostRef}
    />
  );
}

export default function ExcalidrawEditor({
  initialData,
  theme,
  onExit,
}: ExcalidrawEditorProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState<string | null>(null);

  const [handleStatus] = useState(
    () => (next: "loading" | "ready" | "error", message?: string) => {
      setStatus(next);
      setError(message ?? null);
    },
  );

  return (
    <div
      className="excalidraw-editor-host"
      data-testid="excalidraw-editor-host"
      data-status={status}
    >
      <div
        className="excalidraw-editor-toolbar"
        data-testid="excalidraw-editor-toolbar"
        role="toolbar"
        aria-label="Excalidraw 编辑工具"
      >
        <span className="excalidraw-editor-title">编辑画布</span>
        <button
          type="button"
          className="excalidraw-editor-exit"
          data-testid="excalidraw-exit-edit"
          onClick={onExit}
        >
          退出编辑
        </button>
      </div>
      {status === "loading" || status === "error" ? (
        <div className="excalidraw-editor-status" role="alert">
          {status === "loading" ? "正在加载编辑引擎…" : (error ?? "无法加载编辑引擎")}
        </div>
      ) : null}
      <ExcalidrawCanvas
        initialData={initialData}
        theme={theme}
        onStatus={handleStatus}
      />
    </div>
  );
}
