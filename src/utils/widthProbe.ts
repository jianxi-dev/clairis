/**
 * 页面宽度回写探针（仅 DEV 构建启用；#1748）。
 *
 * 真机现象：状态栏改宽度后会被「还原上一次」，前端三条推断均未命中，
 * 故改为取证：记录每一次 readerWidth 变化（谁改的、从多少到多少）、
 * 保存载荷、重载读回值，落到 `<docPath>.width-debug.log`。
 *
 * 纯观察者：不改行为；浏览器 / mock 环境只入 ring buffer 不写文件。
 */
import { invoke } from "@tauri-apps/api/core";
import { useEditorStore } from "../stores/editorStore";
import { useStore } from "../stores/index";
import { isTauriEnv } from "./tauri";

/**
 * 默认休眠：只有显式开启才取证，避免开发时持续往文档目录写 `.width-debug.log`。
 * 开启：dev 控制台 `localStorage.setItem("biaoyue:width-probe", "1")` 后重启。
 */
const OPT_IN_KEY = "biaoyue:width-probe";

function probeEnabled(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

const lines: string[] = [];
let installed = false;
let flushTimer: number | null = null;
let sessionText = "";

function logPath(): string | null {
  const state = useStore.getState();
  const tabId = state.activeTabId;
  const path = tabId ? state.tabs[tabId]?.path : null;
  return path ? `${path}.width-debug.log` : null;
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flush();
  }, 400);
}

async function flush(): Promise<void> {
  if (!isTauriEnv() || lines.length === 0) return;
  const path = logPath();
  if (!path) return;
  const payload = `${lines.join("\n")}\n`;
  lines.length = 0;
  sessionText += payload;
  try {
    // 与 cropJumpProbe 同语义：探针自持全文，save_file 整文件覆写。
    await invoke("save_file", { path, content: sessionText });
  } catch {
    /* 落盘失败静默：探针绝不影响主流程 */
  }
}

/** 记一条宽度事件。事件名大写，data 里带 t（ms 相对时间）。 */
export function widthProbe(event: string, data: Record<string, unknown> = {}): void {
  if (!probeEnabled()) return;
  lines.push(
    `${event} ${JSON.stringify({ t: Math.round(performance.now()), ...data })}`,
  );
  scheduleFlush();
}

/** 订阅 store，捕获**任何**来源的 readerWidth 变化（含未预期来源）。 */
export function installWidthProbe(): void {
  if (installed || !probeEnabled()) return;
  installed = true;
  useEditorStore.subscribe((next, prev) => {
    const from = prev.config.readerWidth;
    const to = next.config.readerWidth;
    if (from !== to) widthProbe("MEM", { from, to });
  });
  widthProbe("INSTALL", {});
}
