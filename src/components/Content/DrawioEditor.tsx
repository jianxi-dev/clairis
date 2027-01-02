import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { sanitizeDrawioModel } from "./DrawioViewer";
import {
  drawioErrorMessage,
  registerDrawioSave,
  unregisterDrawioSave,
} from "./drawioSaveBridge";
import { readDrawioSource } from "./drawioSource";
import { useStore } from "../../stores/index";
import { useEditorStore } from "../../stores/editorStore";
import { defaultSaveNameFor } from "../../lib/pathName";
import { printDrawioSvg } from "../../lib/printPreview";
import { preferredDrawioLang } from "../../lib/drawioLocale";
import { readDrawioThemeVars } from "../../lib/drawioTheme";
import { readDrawioStorage, writeDrawioStorage } from "../../lib/drawioStorage";
import {
  EMPTY_SHAPE_LIBRARY,
  loadShapeLibrary,
  onShapeLibraryChanged,
  type ShapeLibraryDoc,
} from "../../lib/shapeLibrary";
import {
  registerDrawioSvgProvider,
  unregisterDrawioSvgProvider,
} from "../../lib/drawioSvgRegistry";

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
  tabId: string;
  filePath: string;
  /** 原始 mxfile XML（净化前）；vsdx 编辑态为 null。 */
  initialXml: string | null;
  /** vsdx 原始字节 base64（仅 format=vsdx 时非空）。 */
  initialVsdxBase64?: string | null;
  /** 打开时的磁盘 sha256（保存冲突校验基线）。 */
  baseSha256: string;
  dark: boolean;
  onExit: () => void;
  /** 保存成功回调：宿主据此刷新只读预览。 */
  onSaved: () => void;
}

/** 宿主 → iframe 的消息类型。 */
type HostMessage =
  | { type: "drawio:editor:load"; xml: string; dark: boolean }
  | { type: "drawio:editor:import-vsdx"; base64: string; fileName: string }
  | { type: "drawio:editor:flush"; seq: number }
  | {
      type: "drawio:editor:boot";
      lang: "zh" | "en";
      dark: boolean;
      storage: Record<string, string>;
      colors?: Record<string, string>;
      fonts?: DrawioFont[];
      shapeLibrary?: ShapeLibraryDoc;
    }
  | { type: "drawio:editor:shape-library"; library: ShapeLibraryDoc }
  | { type: "drawio:editor:saved" }
  | { type: "drawio:get-svg"; requestId: number }
  | {
      type: "drawio:editor:theme";
      dark: boolean;
      colors?: Record<string, string>;
    }
  | { type: "drawio:editor:fonts"; fonts: DrawioFont[] };

export interface DrawioFont {
  family: string;
  localized: string;
}

/** iframe → 宿主的消息类型。 */
type FrameMessage =
  | { type: "drawio:editor:hello" }
  | { type: "drawio:editor:ready" }
  | { type: "drawio:editor:loaded" }
  | { type: "drawio:editor:changed"; xml: string; seq: number }
  | { type: "drawio:editor:saveRequest" }
  | { type: "drawio:editor:saveAsRequest" }
  | { type: "drawio:editor:exitRequest" }
  | { type: "drawio:editor:printRequest"; svg: string }
  | { type: "drawio:editor:storage"; storage: unknown }
  | { type: "drawio:svg"; requestId: number; svg: string }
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
  tabId,
  filePath,
  initialXml,
  initialVsdxBase64,
  baseSha256,
  dark,
  onExit,
  onSaved,
}: DrawioEditorProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  // readyNonce 每次 iframe 重发 ready 自增（iframe 重载后需重发 load）。
  const [readyNonce, setReadyNonce] = useState(0);
  const ready = readyNonce > 0;
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [, setDirty] = useState(false);
  const [, setSaving] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  // 编辑变更 200ms 防抖回传的 mxfile 暂存（1.3 保存路径消费）。
  const bufferRef = useRef<string>(initialXml ?? "");
  // 保存成功后 Rust 返回的新磁盘 sha256：作为下一次保存的冲突校验基线。
  const baseShaRef = useRef(baseSha256);
  const savingRef = useRef(false);
  // 保存前请求桥 flush 最新内容（防抖窗口内 buffer 可能滞后）。
  const flushRequestAtRef = useRef(0);
  // 桥回传 changed 的时刻：保存等待按此匹配，避免 buffer 未变时空等超时。
  const lastChangedAtRef = useRef(0);
  // 消息监听在 save 之前挂载：用 ref 暴露最新 save 供 saveRequest 调用。
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const saveAsRef = useRef<() => Promise<void>>(async () => {});
  const exitRef = useRef<() => void>(() => {});
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const svgPendingRef = useRef(new Map<number, (svg: string | null) => void>());
  const svgReqRef = useRef(0);
  const fontsRef = useRef<DrawioFont[]>([]);
  const shapeLibraryRef = useRef<ShapeLibraryDoc>(EMPTY_SHAPE_LIBRARY);
  const readyRef = useRef(false);
  // 首帧主题：iframe 地址带 ?dark=0/1，drawio 初始化就按应用主题（避免系统暗色先闪）。
  const entrySrcRef = useRef<string>(
    `${EDITOR_ENTRY_PATH}?dark=${dark ? "1" : "0"}`,
  );
  const [themeRev, setThemeRev] = useState(0);
  useEffect(() => {
    if (
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return;
    }
    const obs = new MutationObserver(() => setThemeRev((n) => n + 1));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => obs.disconnect();
  }, []);
  // 本机字体（复用 list_system_fonts；失败静默降级默认字体）。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = await invoke<unknown>("list_system_fonts");
        if (cancelled) return;
        const seen = new Set<string>();
        const list: DrawioFont[] = [];
        if (Array.isArray(raw)) {
          for (const item of raw) {
            let family = "";
            let localized = "";
            if (typeof item === "string") {
              family = item.trim();
              localized = family;
            } else if (item && typeof item === "object") {
              const rec = item as { family?: unknown; localized?: unknown };
              if (typeof rec.family === "string") family = rec.family.trim();
              if (typeof rec.localized === "string")
                localized = rec.localized.trim();
            }
            if (!family || seen.has(family)) continue;
            // 符号/图标字体在其自身字体下会把名称渲染成图标，过滤兜底。
            if (
              /(wingdings|webdings|dingbats|\bsymbol\b|emoji|ornament|braille|marlett)/i.test(
                family,
              )
            )
              continue;
            if (!localized) localized = family;
            seen.add(family);
            list.push({ family, localized });
          }
        }
        fontsRef.current = list;
        const frame = iframeRef.current;
        frame?.contentWindow?.postMessage(
          {
            type: "drawio:editor:fonts",
            fonts: fontsRef.current,
          } satisfies HostMessage,
          "*",
        );
      } catch {
        /* 枚举失败：降级默认字体 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  // 消息监听闭包稳定（[] 依赖）：用 ref 读 vsdx 模式，避免把模式变化重挂监听。
  const isVsdxRef = useRef(false);
  isVsdxRef.current = initialVsdxBase64 != null;

  const sanitizedXml = useMemo(
    () => (initialXml === null ? null : sanitizeXmlText(initialXml)),
    [initialXml],
  );
  const xmlInvalid = ready && initialXml !== null && sanitizedXml === null;

  // 响应 iframe hello / iframe onLoad：发 boot（语言 + 主题 + 持久化存储快照）。
  const postShapeLibrary = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(
        {
          type: "drawio:editor:shape-library",
          library: shapeLibraryRef.current,
        } satisfies HostMessage,
        "*",
      );
    } catch {
      /* 宿主已卸载 */
    }
  }, []);
  const sendBoot = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow) return;
    const msg: HostMessage = {
      type: "drawio:editor:boot",
      lang: preferredDrawioLang(
        useEditorStore.getState().config as Record<string, unknown> | undefined,
      ),
      dark: darkRef.current,
      storage: readDrawioStorage(),
      colors: readDrawioThemeVars(),
      fonts: fontsRef.current,
      shapeLibrary: shapeLibraryRef.current,
    };
    try {
      iframe.contentWindow.postMessage(msg, "*");
    } catch {
      /* 宿主已卸载 */
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const load = await loadShapeLibrary();
      if (cancelled) return;
      shapeLibraryRef.current = load.library;
      if (readyRef.current) postShapeLibrary();
    };
    void refresh();
    const unsubscribe = onShapeLibraryChanged(() => {
      void refresh();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [postShapeLibrary]);
  const notifySaved = useCallback(() => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: "drawio:editor:saved" } satisfies HostMessage,
        "*",
      );
    } catch {
      /* 忽略 */
    }
  }, []);

  // iframe 消息监听（仅接受来自当前 iframe 的消息）。
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || ev.source !== frameWindow) return;
      const data = ev.data as FrameMessage | undefined;
      if (!data || typeof data !== "object" || typeof data.type !== "string") {
        return;
      }
      if (data.type === "drawio:editor:hello") {
        sendBoot();
      } else if (data.type === "drawio:editor:ready") {
        readyRef.current = true;
        setReadyNonce((n) => n + 1);
        postShapeLibrary();
      } else if (data.type === "drawio:editor:loaded") {
        setLoaded(true);
        setError(null);
      } else if (data.type === "drawio:editor:changed") {
        bufferRef.current = data.xml;
        lastChangedAtRef.current = Date.now();
        setDirty(true);
        useStore.getState().setTabDirty?.(tabId, true);
      } else if (data.type === "drawio:editor:saveRequest") {
        void saveRef.current();
      } else if (data.type === "drawio:editor:saveAsRequest") {
        void saveAsRef.current();
      } else if (data.type === "drawio:editor:exitRequest") {
        exitRef.current();
      } else if (data.type === "drawio:editor:printRequest") {
        if (data.svg) printDrawioSvg(data.svg);
      } else if (data.type === "drawio:editor:storage") {
        writeDrawioStorage(data.storage);
      } else if (data.type === "drawio:svg") {
        const resolve = svgPendingRef.current.get(data.requestId);
        if (resolve) {
          svgPendingRef.current.delete(data.requestId);
          resolve(data.svg || null);
        }
      } else if (data.type === "drawio:editor:error") {
        log.warn("DrawioEditor", "编辑器初始化失败", data.message);
        // vsdx 导入失败：引导另存为 .drawio（reading 规格「不可用时降级为可读提示」）。
        setError(
          isVsdxRef.current
            ? "无法离线导入该 Visio 图，请另存为 .drawio 后重试"
            : "无法加载 Draw.io 编辑器，请重试",
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sendBoot, postShapeLibrary, tabId]);

  // 保存前请求桥 flush 最新 mxfile：桥收到后同步回传一条 changed。
  const requestFlush = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe || !loaded) return 0;
    const at = Date.now();
    flushRequestAtRef.current = at;
    const msg: HostMessage = { type: "drawio:editor:flush", seq: at };
    iframe.contentWindow?.postMessage(msg, "*");
    return at;
  }, [loaded]);

  const save = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setAlert(null);
    try {
      // 先请求桥 flush，等回传晚于请求时刻的 changed（有界等待，避免竞态下存旧文）。
      const requestedAt = requestFlush();
      const xml = await new Promise<string>((resolve) => {
        const start = Date.now();
        const tick = () => {
          if (lastChangedAtRef.current >= requestedAt) {
            resolve(bufferRef.current);
            return;
          }
          if (Date.now() - start >= 1500) {
            resolve(bufferRef.current);
            return;
          }
          setTimeout(tick, 15);
        };
        tick();
      });
      // 未落盘新建图（filePath 为空）：走另存为落盘 `.drawio`，回写路径与标题。
      if (filePath === "") {
        const tab = useStore.getState().tabs[tabId];
        let saved: { path: string } | null = null;
        try {
          saved = await invoke<{ path: string }>("save_as_file", {
            content: xml,
            defaultName: defaultSaveNameFor(tab?.title ?? "", "drawio"),
            defaultDir:
              useEditorStore.getState().config.defaultSavePath ?? null,
          });
        } catch (e: unknown) {
          // 取消另存为（Rust AppError::Cancelled 序列化为 "Cancelled"）：保持编辑态、
          // 不弹错误、不清脏（用户只是放弃落盘，不是保存失败）。
          if (drawioErrorMessage(e, "") === "Cancelled") return;
          throw e;
        }
        if (saved?.path) {
          useStore.getState().setTabPath(tabId, saved.path);
          useStore.getState().markClean();
        }
        // 另存为落盘后磁盘 sha 才是冲突校验基线：save_as_file 不返回 sha，
        // 回读新路径取 baseSha256（否则再次 ⌘S 用空基线必被 Rust 拒收）。
        // 回读的磁盘内容同时作为新 buffer：桥回传的 mxfile 可能带 XML 声明 /
        // 规范化差异，与种子原文 sha 不同，用磁盘内容对齐才不会二次保存冲突。
        let sha = "";
        try {
          const source = await readDrawioSource(saved?.path ?? "");
          sha = source.baseSha256;
          bufferRef.current = source.content;
        } catch {
          // 回读失败不阻塞保存（磁盘已写）；基线留空，下次保存按既有冲突态处理。
        }
        baseShaRef.current = sha;
        setDirty(false);
        useStore.getState().setTabDirty?.(tabId, false);
        notifySaved();
        onSaved();
        return;
      }
      // vsdx 是导入源，保存产出 .drawio（另存为到同级 .drawio，绝不回写 .vsdx）。
      const isVsdx = filePath.toLowerCase().endsWith(".vsdx");
      if (isVsdx) {
        const stem = filePath.replace(/\.vsdx$/i, "");
        const saved = await invoke<{ path: string }>("save_as_file", {
          content: xml,
          defaultName: `${stem.split("/").pop() ?? "未命名"}.drawio`,
          defaultDir: filePath.split("/").slice(0, -1).join("/") || null,
        });
        if (saved?.path) {
          useStore.getState().setTabPath(tabId, saved.path);
          useStore.getState().markClean();
        }
        setDirty(false);
        useStore.getState().setTabDirty?.(tabId, false);
        notifySaved();
        onSaved();
        return;
      }
      const result = await invoke<{ sha256: string; bytes: number }>(
        "save_drawio_document",
        {
          path: filePath,
          content: xml,
          baseSha256: baseShaRef.current,
        },
      );
      baseShaRef.current = result.sha256;
      bufferRef.current = xml;
      setDirty(false);
      useStore.getState().setTabDirty?.(tabId, false);
      notifySaved();
      onSaved();
    } catch (e: unknown) {
      log.warn("DrawioEditor", "保存 drawio 失败", e);
      setAlert(drawioErrorMessage(e, "保存失败，请重试"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [filePath, notifySaved, onSaved, requestFlush, tabId]);

  // 另存为（drawio File→Save As 请求）：走宿主 save_as_file 对话框落盘并重绑基线。
  const saveAs = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setAlert(null);
    try {
      const requestedAt = requestFlush();
      const xml = await new Promise<string>((resolve) => {
        const start = Date.now();
        const tick = () => {
          if (lastChangedAtRef.current >= requestedAt) {
            resolve(bufferRef.current);
            return;
          }
          if (Date.now() - start >= 1500) {
            resolve(bufferRef.current);
            return;
          }
          setTimeout(tick, 15);
        };
        tick();
      });
      const tab = useStore.getState().tabs[tabId];
      const isVsdxPath = filePath.toLowerCase().endsWith(".vsdx");
      const defaultName = isVsdxPath
        ? `${
            filePath
              .replace(/\.vsdx$/i, "")
              .split("/")
              .pop() ?? "未命名"
          }.drawio`
        : defaultSaveNameFor(tab?.title ?? "", "drawio");
      let saved: { path: string } | null = null;
      try {
        saved = await invoke<{ path: string }>("save_as_file", {
          content: xml,
          defaultName,
          defaultDir: useEditorStore.getState().config.defaultSavePath ?? null,
        });
      } catch (e: unknown) {
        if (drawioErrorMessage(e, "") === "Cancelled") return;
        throw e;
      }
      if (saved?.path) {
        useStore.getState().setTabPath(tabId, saved.path);
        useStore.getState().markClean();
      }
      let sha = "";
      try {
        const source = await readDrawioSource(saved?.path ?? "");
        sha = source.baseSha256;
        bufferRef.current = source.content;
      } catch {
        // 回读失败不阻塞保存（磁盘已写）；基线留空。
      }
      baseShaRef.current = sha;
      setDirty(false);
      useStore.getState().setTabDirty?.(tabId, false);
      notifySaved();
      onSaved();
    } catch (e: unknown) {
      log.warn("DrawioEditor", "另存 drawio 失败", e);
      setAlert(drawioErrorMessage(e, "另存失败，请重试"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [filePath, notifySaved, onSaved, requestFlush, tabId]);

  // 注册保存桥（App 的 ⌘S 派发转调）；卸载注销。
  useEffect(() => {
    saveRef.current = save;
    saveAsRef.current = saveAs;
    registerDrawioSave(tabId, save);
    return () => {
      unregisterDrawioSave(tabId);
    };
  }, [tabId, save, saveAs]);

  // 页签右键打印 / drawio get-svg 的 SVG 提供者（经 postMessage 向 iframe 要）。
  useEffect(() => {
    if (!tabId) return;
    registerDrawioSvgProvider(tabId, () => {
      const iframe = iframeRef.current;
      if (!iframe || !iframe.contentWindow) return Promise.resolve(null);
      const win = iframe.contentWindow;
      return new Promise<string | null>((resolve) => {
        const id = ++svgReqRef.current;
        const timer = window.setTimeout(() => {
          svgPendingRef.current.delete(id);
          resolve(null);
        }, 1500);
        svgPendingRef.current.set(id, (svg) => {
          window.clearTimeout(timer);
          resolve(svg);
        });
        try {
          win.postMessage({ type: "drawio:get-svg", requestId: id }, "*");
        } catch {
          window.clearTimeout(timer);
          svgPendingRef.current.delete(id);
          resolve(null);
        }
      });
    });
    return () => {
      unregisterDrawioSvgProvider(tabId);
    };
  }, [tabId]);

  // 进入编辑态把页签带回干净基线；卸载清干净，避免取消 / 退出后残留脏标志。
  useEffect(() => {
    useStore.getState().setTabDirty?.(tabId, false);
    return () => {
      useStore.getState().setTabDirty?.(tabId, false);
    };
  }, [tabId]);

  // iframe 就绪 → 发送净化后的 mxfile XML，或 vsdx 字节走官方离线导入。
  useEffect(() => {
    if (readyNonce === 0) return;
    const iframe = iframeRef.current;
    if (!iframe) return;
    if (initialVsdxBase64) {
      const msg: HostMessage = {
        type: "drawio:editor:import-vsdx",
        base64: initialVsdxBase64,
        fileName: filePath.split("/").pop() ?? "import.vsdx",
      };
      iframe.contentWindow?.postMessage(msg, "*");
      return;
    }
    if (sanitizedXml === null) return;
    const msg: HostMessage = {
      type: "drawio:editor:load",
      xml: sanitizedXml,
      dark,
    };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [readyNonce, sanitizedXml, initialVsdxBase64, filePath, dark]);

  // 主题切换（含亮/暗/暖等 html class 变化）→ 通知 iframe dark + 主题色变量。
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !loaded) return;
    const msg: HostMessage = {
      type: "drawio:editor:theme",
      dark,
      colors: readDrawioThemeVars(),
    };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [dark, loaded, themeRev]);

  const handleExit = useCallback(() => {
    readyRef.current = false;
    setLoaded(false);
    setDirty(false);
    try {
      if (iframeRef.current) {
        iframeRef.current.src = "about:blank";
      }
    } catch {
      /* 忽略 */
    }
    onExit();
  }, [onExit]);
  exitRef.current = handleExit;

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
        {alert ? (
          <div
            className="drawio-editor-alert"
            data-testid="drawio-editor-alert"
            role="alert"
          >
            {alert}
            <button
              type="button"
              data-testid="drawio-editor-alert-dismiss"
              onClick={() => setAlert(null)}
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        ) : null}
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
            title=""
            aria-label="Draw.io 编辑器"
            sandbox="allow-scripts"
            src={entrySrcRef.current}
            onLoad={() => sendBoot()}
          />
        )}
      </div>
    </div>
  );
}
