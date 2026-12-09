/**
 * 多窗格全屏进出探针（#1838，仅 DEV 构建启用）。
 *
 * 真机现象（WKWebView 专属，headless 不复现）：多格 + PiP + 全屏查看其他文档，
 * Esc 退出卡顿 / 画面错乱，双击全屏再退出偶发崩溃。崩溃为 P1，需真机日志定位。
 *
 * 纯观察者：不改行为、不写 store。默认关闭；开启后每次全屏进出打三条标记：
 *   FS_ENTER / FS_EXIT   状态切换时刻（含触发源与目标格）
 *   FS_LAYOUT            两帧 rAF 后布局落定（各格 rect + 媒体宿主 rect）
 *   FS_STABLE            再两帧后 rect 未再变（用于识别「整树重排」与残留抖动）
 *
 * 落盘：开启时写 `<activeTabPath>.fullscreen-debug.log`（与 widthProbe 同构），
 * 并把同文打印到 console，便于真机 Console.app 直接抓取。
 *
 * 开启：dev 控制台 `localStorage.setItem("biaoyue:fullscreen-probe", "1")` 后重启。
 */
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../stores/index";
import { isTauriEnv } from "./tauri";

const OPT_IN_KEY = "biaoyue:fullscreen-probe";

function probeEnabled(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function readRect(el: Element | null): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    w: Math.round(r.width),
    h: Math.round(r.height),
  };
}

function snapshot(): Record<string, unknown> {
  const panes = Array.from(document.querySelectorAll("[data-pane-id]")).map(
    (el) => {
      const id = el.getAttribute("data-pane-id");
      return {
        id,
        fullscreen: el.getAttribute("data-fullscreen"),
        rect: readRect(el),
      };
    },
  );
  const media = Array.from(document.querySelectorAll("[data-media-pane]")).map(
    (el) => ({
      pane: el.getAttribute("data-media-pane"),
      rect: readRect(el),
    }),
  );
  const editors = Array.from(
    document.querySelectorAll(".cm-editor-container"),
  ).map((el) => ({ rect: readRect(el) }));
  return {
    panes,
    media,
    editors,
    paneResizing: document.documentElement.dataset.paneResizing ?? null,
    bodyScroll: { x: window.scrollX, y: window.scrollY },
  };
}

const raf2 = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

let sessionText = "";
let installed = false;

function logPath(): string | null {
  const state = useStore.getState();
  const tabId = state.activeTabId;
  const path = tabId ? state.tabs[tabId]?.path : null;
  return path ? `${path}.fullscreen-debug.log` : null;
}

async function flush(line: string): Promise<void> {
  if (!isTauriEnv()) return;
  const path = logPath();
  if (!path) return;
  sessionText += `${line}\n`;
  try {
    await invoke("save_file", { path, content: sessionText });
  } catch {
    /* 落盘失败静默：探针绝不影响主流程 */
  }
}

function emit(event: string, data: Record<string, unknown>): void {
  const line = `${event} ${JSON.stringify({ t: Math.round(performance.now()), ...data })}`;
  console.info(`[fullscreen-probe] ${line}`);
  void flush(line);
}

/**
 * 记一次全屏状态切换并跟踪布局落定。
 * @param entering true=进入全屏，false=退出全屏
 * @param source 触发源（按钮 / Esc / 双击 / 对账）
 */
export async function fullscreenProbe(
  entering: boolean,
  source: string,
): Promise<void> {
  if (!probeEnabled()) return;
  const state = useStore.getState();
  const target = entering ? state.focusedPaneId : state.fullscreenPaneId;
  emit(entering ? "FS_ENTER" : "FS_EXIT", {
    source,
    target,
    paneCount: document.querySelectorAll("[data-pane-id]").length,
    mediaCount: document.querySelectorAll("[data-media-pane]").length,
  });
  await raf2();
  const laidOut = snapshot();
  emit("FS_LAYOUT", laidOut);
  await raf2();
  const settled = snapshot();
  const stable = JSON.stringify(laidOut) === JSON.stringify(settled);
  emit("FS_STABLE", { stable, rect: settled });
}

/** 安装探针（App 挂载时调用一次）。 */
export function installFullscreenProbe(): void {
  if (installed || !probeEnabled()) return;
  installed = true;
  console.info("[fullscreen-probe] installed");
}
