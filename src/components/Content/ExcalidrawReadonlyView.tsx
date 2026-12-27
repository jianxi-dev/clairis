import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { log } from "../../utils/log";
import { loadExcalidraw } from "./excalidrawInitialData";
import { preferredExcalidrawLang } from "../../lib/excalidrawLocale";
import {
  resolveCanvasBackgroundColor,
  resolveEngineTheme,
  type ExcalidrawAppTheme,
} from "../../lib/excalidrawTheme";
import { useEditorStore } from "../../stores/editorStore";
import {
  nextExcalidrawZoom,
  normalizeExcalidrawZoom,
  readExcalidrawZoom,
  readPreviewScaleDetail,
  previewScaleMatchesPane,
} from "./excalidrawZoom";
import type { ExcalidrawScene } from "./ExcalidrawViewer";

export type ExcalidrawReadonlyTheme = ExcalidrawAppTheme;

/** 官方只读视图暴露的缩放面（宿主用它注册 zoom 控制器）。 */
export interface ExcalidrawReadonlyZoom {
  /** 当前官方 zoom 值（1 = 100%）。 */
  getZoom: () => number;
  /** 按 delta 调整：0 复位 1，正负对应 ±步长。 */
  zoomBy: (delta: number) => void;
  /** 直接设置 zoom 值（捏合手势用，调用方负责归一化）。 */
  zoomTo: (value: number) => void;
}

interface ExcalidrawReadonlyViewProps {
  scene: ExcalidrawScene | null;
  theme: ExcalidrawReadonlyTheme;
  /** 宿主 data-testid（默认 excalidraw-readonly-host）。 */
  testId?: string;
  /** 加载 / 失败态文案（中文）。 */
  loadingText?: string;
  errorText?: string;
  className?: string;
  /** 官方 API 就绪回调（宿主据此注册缩放控制器）。 */
  onApi?: (api: ExcalidrawReadonlyZoom | null) => void;
}

/**
 * 官方引擎只读视图（excalidraw-editor-2 1.1）。
 *
 * 用官方 `<Excalidraw viewModeEnabled />` 挂载：无编辑工具条、无保存入口、
 * 不可改场景；`initialData` 由受控场景映射，背景强制应用主题色（亮 / 暗 / 暖
 * 三态，暗色传预补偿色）。页签预览与 Markdown 内嵌共用同一组件（内嵌经
 * createRoot 挂载）。
 */
export default function ExcalidrawReadonlyView({
  scene,
  theme,
  testId = "excalidraw-readonly-host",
  loadingText = "正在加载白板…",
  errorText = "无法加载白板",
  className,
  onApi,
}: ExcalidrawReadonlyViewProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [initialData, setInitialData] = useState<unknown>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);
  const apiRef = useRef<ExcalidrawReadonlyZoom | null>(null);
  const onApiRef = useRef(onApi);
  onApiRef.current = onApi;

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setInitialData(null);
    // 1.2 / A-2.2：先注册本机字体（族名 → 稳定 id），再映射场景，
    // 只读预览才能把本地中文字体的 id / 族名解析到官方注册表并真实渲染。
    Promise.all([import("./excalidrawInitialData"), loadExcalidraw()])
      .then(([mod]) => {
        if (cancelled) return null;
        return mod
          .registerSystemFontFamilies(invoke)
          .then(() =>
            mod.mapSceneToInitialData(scene, resolveCanvasBackgroundColor()),
          );
      })
      .then((mapped) => {
        if (cancelled || mapped == null) return;
        setInitialData(mapped);
      })
      .catch((e: unknown) => {
        log.warn("ExcalidrawReadonlyView", "映射只读场景失败", e);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [scene, theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || status !== "loading" || initialData === null) return;
    let cancelled = false;
    loadExcalidraw()
      .then(({ Excalidraw }) => {
        if (cancelled) return;
        const root = createRoot(host);
        rootRef.current = root;
        root.render(
          <Excalidraw
            initialData={initialData as never}
            theme={resolveEngineTheme(theme)}
            langCode={preferredExcalidrawLang(useEditorStore.getState().config)}
            viewModeEnabled
            excalidrawAPI={(api) => {
              if (rootRef.current !== root) return;
              const imperative = api as unknown as {
                updateScene: (scene: {
                  appState?: Record<string, unknown>;
                }) => void;
                getAppState: () => Record<string, unknown>;
              };
              apiRef.current = {
                getZoom: () => readExcalidrawZoom(imperative.getAppState()),
                zoomBy: (delta) => {
                  const current = readExcalidrawZoom(
                    imperative.getAppState(),
                  );
                  imperative.updateScene({
                    appState: {
                      zoom: { value: nextExcalidrawZoom(current, delta) },
                    },
                  });
                },
                zoomTo: (value) => {
                  imperative.updateScene({
                    appState: { zoom: { value: normalizeExcalidrawZoom(value) } },
                  });
                },
              };
              onApiRef.current?.(apiRef.current);
            }}
            UIOptions={
              {
                canvasActions: {
                  loadScene: false,
                  saveToActiveFile: false,
                  // `false` 隐藏官方「保存到...」菜单项（否则渲染空弹窗）；
                  // 与编辑态 ExcalidrawEditor 一致，只读预览无保存入口。
                  export: false,
                  changeViewBackgroundColor: false,
                },
              } as never
            }
          />,
        );
        setStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawReadonlyView", "加载只读引擎失败", e);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [initialData, status, theme]);

  // ⌘+ / ⌘- / ⌘0：App 层 preview-scale 事件 → 官方引擎 zoom（1.10 / D10）。
  // 分屏隔离：带 paneId 时只由该窗格的查看器消费。
  useEffect(() => {
    const onScale = (event: Event) => {
      if (!previewScaleMatchesPane(event, hostRef.current)) return;
      const { delta } = readPreviewScaleDetail(event);
      if (delta === undefined || !Number.isFinite(delta)) return;
      apiRef.current?.zoomBy(delta);
    };
    window.addEventListener("preview-scale", onScale);
    return () => {
      window.removeEventListener("preview-scale", onScale);
      apiRef.current = null;
      onApiRef.current?.(null);
    };
  }, []);

  useEffect(() => {
    return () => {
      const root = rootRef.current;
      rootRef.current = null;
      if (root) queueMicrotask(() => root.unmount());
    };
  }, []);

  return (
    <div
      className={className}
      data-testid={testId}
      data-status={status}
      data-theme={theme}
      data-canvas-bg={resolveCanvasBackgroundColor()}
      style={{ position: "relative", width: "100%", height: "100%" }}
    >
      {status === "loading" || status === "error" ? (
        <div
          className="excalidraw-readonly-status"
          role="alert"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--viewer-ink-3)",
            fontSize: "var(--fs-12)",
          }}
        >
          {status === "loading" ? loadingText : errorText}
        </div>
      ) : null}
      <div
        ref={hostRef}
        className="excalidraw-readonly-canvas"
        data-testid="excalidraw-readonly-canvas"
        style={{ position: "absolute", inset: 0 }}
      />
    </div>
  );
}

/**
 * 命令式挂载只读视图到任意宿主（Markdown 内嵌白板用）：CM6 widget / 预览 DOM
 * 不是 React 树，用 `createRoot` 挂载同一组件。返回卸载函数。
 */
export function mountExcalidrawReadonly(
  host: HTMLElement,
  scene: ExcalidrawScene | null,
  theme: ExcalidrawReadonlyTheme,
): () => void {
  const root = createRoot(host);
  root.render(
    <ExcalidrawReadonlyView
      scene={scene}
      theme={theme}
      className="excalidraw-readonly-fill"
    />,
  );
  return () => queueMicrotask(() => root.unmount());
}
