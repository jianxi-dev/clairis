import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { log } from "../../utils/log";
import { loadExcalidraw } from "./excalidrawInitialData";
import { preferredExcalidrawLang } from "../../lib/excalidrawLocale";
import { useEditorStore } from "../../stores/editorStore";
import type { ExcalidrawScene } from "./ExcalidrawViewer";

export type ExcalidrawReadonlyTheme = "light" | "dark";

/** 应用主题 → 官方 "light" / "dark"（与 useConfig.applyTheme 同口径）。 */
export function resolveExcalidrawTheme(
  themePref: string,
  media: MediaQueryList | null,
): ExcalidrawReadonlyTheme {
  const dark =
    themePref === "dark" ||
    (themePref !== "light" && themePref !== "warm" && !!media?.matches);
  return dark ? "dark" : "light";
}

/** 应用主题背景 token（亮 / 暗 / 暖主题各有一组值，跟随当前生效主题）。 */
const CANVAS_BG_TOKEN = "--app-bg";

const FALLBACK_BG_TOKEN: Record<ExcalidrawReadonlyTheme, string> = {
  light: "--app-surface",
  dark: "--app-sunken",
};

/** 解析当前应用主题色作为白板画布底色（不取 scene 的 viewBackgroundColor）。 */
export function resolveCanvasBackgroundColor(
  theme: ExcalidrawReadonlyTheme,
): string {
  const root = getComputedStyle(document.documentElement);
  const value = root.getPropertyValue(CANVAS_BG_TOKEN).trim();
  if (value) return value;
  return root.getPropertyValue(FALLBACK_BG_TOKEN[theme]).trim();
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
}

/**
 * 官方引擎只读视图（excalidraw-editor-2 1.1）。
 *
 * 用官方 `<Excalidraw viewModeEnabled />` 挂载：无编辑工具条、无保存入口、
 * 不可改场景；`initialData` 由受控场景映射，背景强制应用主题亮/暗两色。
 * 页签预览与 Markdown 内嵌共用同一组件（内嵌经 createRoot 挂载）。
 */
export default function ExcalidrawReadonlyView({
  scene,
  theme,
  testId = "excalidraw-readonly-host",
  loadingText = "正在加载白板…",
  errorText = "无法加载白板",
  className,
}: ExcalidrawReadonlyViewProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [initialData, setInitialData] = useState<unknown>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setInitialData(null);
    import("./excalidrawInitialData")
      .then(({ mapSceneToInitialData }) => {
        if (cancelled) return;
        setInitialData(
          mapSceneToInitialData(scene, resolveCanvasBackgroundColor(theme)),
        );
      })
      .catch((e: unknown) => {
        if (cancelled) return;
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
            theme={theme}
            langCode={preferredExcalidrawLang(useEditorStore.getState().config)}
            viewModeEnabled
            UIOptions={
              {
                canvasActions: {
                  loadScene: false,
                  saveToActiveFile: false,
                  export: { saveFileToDisk: false },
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
      data-canvas-bg={resolveCanvasBackgroundColor(theme)}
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
