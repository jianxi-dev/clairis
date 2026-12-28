import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { log } from "../../utils/log";
import Icon from "../Icon";
import { loadExcalidraw } from "./excalidrawInitialData";
import type { IconName } from "../../ui/icons";
import { preferredExcalidrawLang } from "../../lib/excalidrawLocale";
import {
  resolveAppTheme,
  resolveCanvasBackgroundColor,
  resolveEngineTheme,
  subscribeAppTheme,
  type ExcalidrawAppTheme,
} from "../../lib/excalidrawTheme";
import { useEditorStore } from "../../stores/editorStore";
import {
  elementsBounds,
  fitToWidth as planFitToWidth,
  nextExcalidrawZoom,
  normalizeExcalidrawZoom,
  readExcalidrawZoom,
  readPreviewScaleDetail,
  previewScaleMatchesPane,
} from "./excalidrawZoom";
import type { ExcalidrawScene } from "./ExcalidrawViewer";

export type ExcalidrawReadonlyTheme = ExcalidrawAppTheme;

/**
 * 只读视图官方主菜单顶部的自定义项（excalidraw-editor-6 1.1 / D1）。
 * 预览态传「编辑」（pencil），内嵌传「编辑」（1.3 复用）；不传则官方默认菜单不变。
 */
export interface ExcalidrawReadonlyMenuEntry {
  label: string;
  icon: IconName;
  onSelect: () => void;
}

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
  /**
   * 内嵌专用（excalidraw-editor-5 1.1 / D1）：初始按容器宽度等比适配并居中，
   * 容器 resize 后重新适配；用户手动缩放 / 平移后不再强制覆盖。
   * 页签预览不传（保持既有全幅行为，不回归）。
   */
  fitToWidth?: boolean;
  /**
   * 官方主菜单顶部自定义项（excalidraw-editor-6 1.1 / D1）：传则用自定义
   * `<MainMenu>` 覆盖官方 fallback（官方 children 渲染在 DefaultMainMenu 之前），
   * 组合保留官方默认项；不传则官方默认菜单不变（页签预览默认不回归）。
   */
  menuEntry?: ExcalidrawReadonlyMenuEntry;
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
  fitToWidth = false,
  menuEntry,
}: ExcalidrawReadonlyViewProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [initialData, setInitialData] = useState<unknown>(null);
  // 1.4 / D3：内嵌宿主（CM6 widget / 预览 DOM）不在 React 树里，主题切换不会
  // 重渲染 props；订阅 html class 变化，本地同步三态，交给既有 [scene, theme]
  // 依赖重挂载刷新背景 / 官方 theme。
  const [resolvedTheme, setResolvedTheme] = useState<ExcalidrawAppTheme>(theme);
  const [canvasBackground, setCanvasBackground] = useState(() =>
    resolveCanvasBackgroundColor(document.documentElement),
  );
  useEffect(() => {
    const sync = () => {
      setResolvedTheme(resolveAppTheme(document.documentElement));
      setCanvasBackground(resolveCanvasBackgroundColor(document.documentElement));
    };
    sync();
    return subscribeAppTheme(sync);
  }, [theme]);
  useEffect(() => {
    if (theme === resolvedTheme) return;
    setResolvedTheme(theme);
    setCanvasBackground(resolveCanvasBackgroundColor(document.documentElement));
  }, [theme, resolvedTheme]);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);
  const apiRef = useRef<ExcalidrawReadonlyZoom | null>(null);
  const onApiRef = useRef(onApi);
  onApiRef.current = onApi;
  const menuEntryRef = useRef(menuEntry);
  menuEntryRef.current = menuEntry;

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
            mod.mapSceneToInitialData(scene, canvasBackground),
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
  }, [scene, resolvedTheme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || status !== "loading" || initialData === null) return;
    let cancelled = false;
    loadExcalidraw()
      .then(({ Excalidraw, MainMenu }) => {
        if (cancelled) return;
        const root = createRoot(host);
        rootRef.current = root;
        // fit-to-width（1.1 / D1）：内嵌专用。初始按容器宽度适配居中；容器
        // resize 后重新适配；用户手动缩放 / 平移后置标记不再覆盖。
        let manualZoom = false;
        let fitting = false;
        let fitObserver: ResizeObserver | null = null;
        let lastFitWidth = 0;
        let lastFitHeight = 0;
        let lastPlan: { zoom: number; scrollX: number; scrollY: number } | null =
          null;
        const imperativeRef = {
          current: null as null | {
            updateScene: (scene: { appState?: Record<string, unknown> }) => void;
            getAppState: () => Record<string, unknown>;
            getSceneElements: () => readonly Record<string, unknown>[];
          },
        };
        const applyFit = () => {
          const imperative = imperativeRef.current;
          if (!imperative || manualZoom) return;
          const bounds = elementsBounds(imperative.getSceneElements());
          if (!bounds) return;
          const width = host.clientWidth;
          const height = host.clientHeight;
          if (width <= 0 || height <= 0) return;
          const plan = planFitToWidth({
            bounds,
            containerWidth: width,
            containerHeight: height,
          });
          fitting = true;
          lastPlan = plan;
          imperative.updateScene({
            appState: {
              scrollX: plan.scrollX,
              scrollY: plan.scrollY,
              zoom: { value: plan.zoom },
            },
          });
          // 官方 onScrollChange 在 componentDidUpdate 异步触发，晚于本次
          // updateScene 返回；用 rAF 清 fitting，避免 fit 自身被误判为手动缩放。
          if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => {
              fitting = false;
            });
          } else {
            fitting = false;
          }
        };
        const scheduleFit = () => {
          if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(applyFit);
          } else {
            queueMicrotask(applyFit);
          }
        };
        const uiOptions = {
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            // `false` 隐藏官方「保存到...」菜单项（否则渲染空弹窗）；
            // 与编辑态 ExcalidrawEditor 一致，只读预览无保存入口。
            export: false,
            changeViewBackgroundColor: false,
            saveAsImage: true,
          },
        } as const;
        // 自定义菜单（excalidraw-editor-6 1.1 / D1）：官方 LayerUI 把 children 放在
        // DefaultMainMenu 之前，自定义 <MainMenu> 覆盖官方 fallback（__fallback 在
        // 双渲染时返回 null），故此处必须组合官方默认项，不能只放自定义项。
        const menuEntry = menuEntryRef.current;
        const mainMenu = menuEntry && MainMenu ? (
          <MainMenu>
            <MainMenu.Item
              icon={<Icon name={menuEntry.icon} size={18} />}
              onSelect={menuEntry.onSelect}
            >
              {menuEntry.label}
            </MainMenu.Item>
            <MainMenu.DefaultItems.LoadScene />
            <MainMenu.DefaultItems.SaveToActiveFile />
            {uiOptions.canvasActions.export ? (
              <MainMenu.DefaultItems.Export />
            ) : null}
            {uiOptions.canvasActions.saveAsImage ? (
              <MainMenu.DefaultItems.SaveAsImage />
            ) : null}
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.Group title="Excalidraw links">
              <MainMenu.DefaultItems.Socials />
            </MainMenu.Group>
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ToggleTheme />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        ) : null;
        root.render(
          <Excalidraw
            initialData={initialData as never}
            theme={resolveEngineTheme(resolvedTheme)}
            langCode={preferredExcalidrawLang(useEditorStore.getState().config)}
            viewModeEnabled
            excalidrawAPI={(api) => {
              if (rootRef.current !== root) return;
              const imperative = api as unknown as {
                updateScene: (scene: {
                  appState?: Record<string, unknown>;
                }) => void;
                getAppState: () => Record<string, unknown>;
                getSceneElements: () => readonly Record<string, unknown>[];
              };
              imperativeRef.current = imperative;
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
              if (fitToWidth) {
                if (typeof ResizeObserver !== "undefined") {
                  // 首次布局完成（宽度 > 0）即适配；之后容器 resize 重新适配。
                  // ResizeObserver 首帧必触发，比 rAF 更可靠（CM6 widget 的
                  // frame 布局可能跨多帧）。
                  fitObserver = new ResizeObserver(() => {
                    const width = host.clientWidth;
                    const height = host.clientHeight;
                    if (width <= 0 || height <= 0) return;
                    if (width === lastFitWidth && height === lastFitHeight) return;
                    lastFitWidth = width;
                    lastFitHeight = height;
                    applyFit();
                  });
                  fitObserver.observe(host);
                } else {
                  scheduleFit();
                }
              }
            }}
            onScrollChange={(scrollX, scrollY, zoom) => {
              if (!fitToWidth || manualZoom) return;
              // fit 自身引起的 scroll / zoom 变化（值与 lastPlan 一致）不算手动。
              if (lastPlan) {
                const same =
                  Math.abs(zoom.value - lastPlan.zoom) < 1e-6 &&
                  Math.abs(scrollX - lastPlan.scrollX) < 1e-3 &&
                  Math.abs(scrollY - lastPlan.scrollY) < 1e-3;
                if (same) return;
              }
              manualZoom = true;
            }}
            UIOptions={uiOptions as never}
          >
            {mainMenu}
          </Excalidraw>,
        );
        setStatus("ready");
        return () => {
          fitObserver?.disconnect();
          fitObserver = null;
        };
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawReadonlyView", "加载只读引擎失败", e);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [initialData, status, resolvedTheme, fitToWidth]);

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
      data-theme={resolvedTheme}
      data-canvas-bg={canvasBackground}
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
  fitToWidth = false,
  menuEntry?: ExcalidrawReadonlyMenuEntry,
): () => void {
  const root = createRoot(host);
  root.render(
    <ExcalidrawReadonlyView
      scene={scene}
      theme={theme}
      className="excalidraw-readonly-fill"
      fitToWidth={fitToWidth}
      menuEntry={menuEntry}
    />,
  );
  return () => queueMicrotask(() => root.unmount());
}
