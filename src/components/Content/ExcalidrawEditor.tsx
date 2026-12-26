import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { log } from "../../utils/log";
import {
  excalidrawErrorMessage,
  registerExcalidrawSave,
  unregisterExcalidrawSave,
} from "./excalidrawSaveBridge";
import { mergeExcalidrawSavedScene } from "./excalidrawMerge";
import {
  loadExcalidraw,
  type ExcalidrawElementData,
  type ExcalidrawModule,
} from "./excalidrawInitialData";
import { useStore } from "../../stores/index";
import {
  exportExcalidrawImage,
  type ExcalidrawImageFormat,
} from "./excalidrawExport";

/** 字节 → base64（浏览器安全实现，避免依赖 Node Buffer）。 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 路径是否为图片容器（`.excalidraw.svg` / `.excalidraw.png`），返回格式或 null。 */
function excalidrawImageFormatOf(filePath: string): ExcalidrawImageFormat | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".excalidraw.svg")) return "svg";
  if (lower.endsWith(".excalidraw.png")) return "png";
  return null;
}

/**
 * 导出默认文件名：原文件名去扩展名 + `.excalidraw.svg` / `.excalidraw.png`。
 * 导出文件仍是图片容器，2.1 / 2.2 的识别链路可把它当白板重新打开编辑。
 */
function excalidrawExportDefaultName(
  filePath: string,
  format: ExcalidrawImageFormat,
): string {
  const name = filePath.split("/").pop() || "画布";
  const stem = name.replace(/\.[^.]*$/, "") || "画布";
  return `${stem}.excalidraw.${format}`;
}

type ExcalidrawTheme = "light" | "dark";

interface ExcalidrawImperativeAPI {
  getSceneElements: () => readonly ExcalidrawElementData[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
}

/** 深拷贝纯 JSON 值（官方 restore 会就地改写 initialData，merge 底必须是快照）。 */
function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 场景元素指纹：选中 / 平移等 appState 变化不改变元素，不记脏。 */
function sceneFingerprint(elements: unknown): string {
  if (!Array.isArray(elements)) return "";
  return elements
    .map((raw) => {
      const el = (raw ?? {}) as Record<string, unknown>;
      return `${String(el.id ?? "")}:${String(el.version ?? "")}:${String(el.versionNonce ?? "")}:${el.isDeleted ? "1" : "0"}`;
    })
    .join("|");
}

type EditorModule = ExcalidrawModule;

export interface ExcalidrawEditorProps {
  tabId: string;
  filePath: string;
  initialData: unknown;
  theme: ExcalidrawTheme;
  baseSha256: string;
  onExit: () => void;
  onSaved: (sha256: string) => void;
}

function ExcalidrawCanvas({
  initialData,
  theme,
  onStatus,
  onApi,
  onDirty,
  onCleanBaseline,
}: {
  initialData: unknown;
  theme: ExcalidrawTheme;
  onStatus: (status: "loading" | "ready" | "error", message?: string) => void;
  onApi: (api: ExcalidrawImperativeAPI | null) => void;
  onDirty: () => void;
  onCleanBaseline: (fn: () => void) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);
  const onChangeRef = useRef(onDirty);
  onChangeRef.current = onDirty;
  const baselineRef = useRef<string | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  // 只记录用户真实交互之后的元素变化：Excalidraw 挂载/restore 会规范化元素并触发
  // 若干次 onChange，不能用它们把刚进编辑态误标 dirty（否则未改即脏）。
  const interactedRef = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    onStatus("loading");
    const onInteract = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && host.contains(target)) interactedRef.current = true;
    };
    window.addEventListener("pointerdown", onInteract, true);
    window.addEventListener("keydown", onInteract, true);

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
            excalidrawAPI={(api) => {
              if (cancelled) return;
              apiRef.current = api as ExcalidrawImperativeAPI;
              onApi(api as ExcalidrawImperativeAPI);
              baselineRef.current = sceneFingerprint(
                (api as ExcalidrawImperativeAPI).getSceneElements(),
              );
            }}
            onChange={(elements) => {
              const next = sceneFingerprint(elements);
              if (baselineRef.current === null) {
                baselineRef.current = next;
                return;
              }
              if (interactedRef.current && next !== baselineRef.current) {
                onChangeRef.current();
              }
            }}
          />,
        );
        onStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawEditor", "加载编辑引擎失败", e);
        onStatus("error", excalidrawErrorMessage(e, "无法加载编辑引擎"));
      });

    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", onInteract, true);
      window.removeEventListener("keydown", onInteract, true);
      apiRef.current = null;
      onApi(null);
    };
  }, [initialData, theme, onStatus, onApi]);

  // 保存成功后把脏基线推进到当前元素：官方 onChange 在保存触发的重渲染里
  // 仍会比对「进编辑态时的快照」，不推进会把已保存的画布再次标脏（1.4 / D5）。
  useEffect(() => {
    onCleanBaseline(() => {
      const api = apiRef.current;
      if (!api) return;
      baselineRef.current = sceneFingerprint(api.getSceneElements());
    });
  }, [onCleanBaseline]);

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
  tabId,
  filePath,
  initialData,
  theme,
  baseSha256,
  onExit,
  onSaved,
}: ExcalidrawEditorProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const savingRef = useRef(false);
  const exportingRef = useRef(false);
  // 保存成功后 Rust 返回的新磁盘 sha256：作为下一次保存的冲突校验基线（1.4 / D5）。
  const baseShaRef = useRef(baseSha256);
  // 保存 merge 的原始场景底（深拷贝快照，官方 restore 不改到它）。惰性只克隆一次，
  // 避免编辑态每次重渲染都对大画布重复 JSON.parse/stringify。
  const [originalScene] = useState<unknown>(() => clonePlain(initialData));

  const [handleStatus] = useState(
    () => (next: "loading" | "ready" | "error", message?: string) => {
      setStatus(next);
      setError(message ?? null);
    },
  );

  const [handleApi] = useState(() => (api: ExcalidrawImperativeAPI | null) => {
    apiRef.current = api;
  });

  const [handleDirty] = useState(() => () => {
    setDirty(true);
    useStore.getState().setTabDirty?.(tabId, true);
  });

  const cleanBaselineRef = useRef<() => void>(() => {});
  const [handleCleanBaseline] = useState(() => () => {
    cleanBaselineRef.current();
  });

  const save = useCallback(async () => {
    const api = apiRef.current;
    if (!api || savingRef.current) return;
    const mod = await loadExcalidraw();
    const elements = api.getSceneElements();
    const appState = api.getAppState();
    const files = api.getFiles();
    const serialized = mod.serializeAsJSON(elements, appState, files, "local");
    // 原始 JSON 合并：保留原 source / 未知顶层字段，序列化的 elements / appState /
    // files / type / version 胜出（excalidraw-editor 1.3 / A-3.1）。
    const content = mergeExcalidrawSavedScene(originalScene, serialized);
    // 图片容器（`.excalidraw.svg` / `.excalidraw.png`）：走官方导出重绘整图并内嵌
    // scene（2.2 / D4）；原生 / Markdown 容器仍传场景 JSON 由 Rust 重嵌。
    const imageFormat = excalidrawImageFormatOf(filePath);
    const isImage = imageFormat !== null;
    const payload = isImage
      ? bytesToBase64(
          await exportExcalidrawImage(imageFormat, {
            elements,
            appState,
            files,
          }),
        )
      : content;
    savingRef.current = true;
    setSaving(true);
    setAlert(null);
    try {
      const result = await invoke<{ sha256: string; bytes: number }>(
        "save_excalidraw_document",
        {
          path: filePath,
          content: payload,
          baseSha256: baseShaRef.current,
          format: isImage ? imageFormat : undefined,
        },
      );
      baseShaRef.current = result.sha256;
      handleCleanBaseline();
      setDirty(false);
      useStore.getState().setTabDirty?.(tabId, false);
      onSaved(result.sha256);
    } catch (e: unknown) {
      log.warn("ExcalidrawEditor", "保存 excalidraw 失败", e);
      setAlert(excalidrawErrorMessage(e, "保存失败，请重试"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [filePath, onSaved, tabId, originalScene, handleCleanBaseline]);

  // 导出另存（2.3 / D4）：官方导出重绘 + 内嵌 scene → 宿主保存对话框 → 新文件。
  // 独立于保存链路：不写原文件、不清 dirty、不进 ⌘S 桥。
  const exportImage = useCallback(
    async (format: ExcalidrawImageFormat) => {
      const api = apiRef.current;
      if (!api || exportingRef.current) return;
      exportingRef.current = true;
      setExporting(true);
      setAlert(null);
      try {
        const bytes = await exportExcalidrawImage(format, {
          elements: api.getSceneElements(),
          appState: api.getAppState(),
          files: api.getFiles(),
        });
        const defaultName = excalidrawExportDefaultName(filePath, format);
        const savedPath = await invoke<string | null>("save_binary_as_file", {
          base64: bytesToBase64(bytes),
          defaultName,
        });
        if (savedPath) {
          setAlert(`已导出 ${savedPath}`);
        }
      } catch (e: unknown) {
        log.warn("ExcalidrawEditor", "导出 excalidraw 图片失败", e);
        setAlert(excalidrawErrorMessage(e, "导出失败，请重试"));
      } finally {
        exportingRef.current = false;
        setExporting(false);
      }
    },
    [filePath],
  );

  // 进入编辑态即把页签带回干净基线（restore 规范化不算改动）；卸载时清干净，
  // 避免取消 / 退出 / 强制关闭后残留脏标志。
  useEffect(() => {
    useStore.getState().setTabDirty?.(tabId, false);
    return () => {
      useStore.getState().setTabDirty?.(tabId, false);
    };
  }, [tabId]);

  useEffect(() => {
    registerExcalidrawSave(tabId, save);
    return () => {
      unregisterExcalidrawSave(tabId);
    };
  }, [tabId, save]);

  return (
    <div
      className="excalidraw-editor-host"
      data-testid="excalidraw-editor-host"
      data-status={status}
      data-dirty={dirty ? "true" : "false"}
    >
      <div
        className="excalidraw-editor-toolbar"
        data-testid="excalidraw-editor-toolbar"
        role="toolbar"
        aria-label="Excalidraw 编辑工具"
      >
        <span className="excalidraw-editor-title">编辑画布</span>
        <div className="excalidraw-editor-actions">
          <button
            type="button"
            className="excalidraw-editor-cancel"
            data-testid="excalidraw-cancel-edit"
            onClick={onExit}
          >
            取消
          </button>
          <button
            type="button"
            className="excalidraw-editor-save"
            data-testid="excalidraw-save"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存"}
          </button>
          <button
            type="button"
            className="excalidraw-editor-export"
            data-testid="excalidraw-export-svg"
            disabled={exporting}
            onClick={() => void exportImage("svg")}
          >
            导出 SVG
          </button>
          <button
            type="button"
            className="excalidraw-editor-export"
            data-testid="excalidraw-export-png"
            disabled={exporting}
            onClick={() => void exportImage("png")}
          >
            导出 PNG
          </button>
          <button
            type="button"
            className="excalidraw-editor-exit"
            data-testid="excalidraw-exit-edit"
            onClick={onExit}
          >
            退出编辑
          </button>
        </div>
      </div>
      {alert ? (
        <div
          className="excalidraw-editor-alert"
          data-testid="excalidraw-editor-alert"
          role="alert"
        >
          {alert}
        </div>
      ) : null}
      {status === "loading" || status === "error" ? (
        <div className="excalidraw-editor-status" role="alert">
          {status === "loading"
            ? "正在加载编辑引擎…"
            : (error ?? "无法加载编辑引擎")}
        </div>
      ) : null}
      <ExcalidrawCanvas
        initialData={initialData}
        theme={theme}
        onStatus={handleStatus}
        onApi={handleApi}
        onDirty={handleDirty}
        onCleanBaseline={(fn) => {
          cleanBaselineRef.current = fn;
        }}
      />
    </div>
  );
}
