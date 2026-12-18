/**
 * 分栏拖动真机探针（#2814 v3，仅 DEV 构建启用）。
 *
 * 真机现象（WKWebView 专属，headless 不复现）：v2 冻结 .cm-content 后，
 * 拉大拉小窗格装饰块仍百叶窗闪烁。本探针二分定位剩余闪烁来源：
 *   PR_ON / PR_OFF / PR_TICK  拖动期各格纸面 rect 与滚动采样（rect 变化
 *                             = 冻结失效；rect 稳定仍闪 = 渲染层问题）
 *   PR_MUTS                   拖动期 DOM 变更计数与样本（非零 = 有组件
 *                             在每帧改 DOM，据此追变更源）
 *
 * 落盘：`<activeTabPath>.pane-resize-debug.log`（与 fullscreenProbe 同构），
 * 同时打印 console，真机 Console.app 可直接抓取。
 */
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../stores/index";
import { isTauriEnv } from "./tauri";

const TICK_MS = 500;
const MUT_SAMPLE_MAX = 8;

let installed = false;
let observer: MutationObserver | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let mutCount = 0;
let mutSamples: string[] = [];

function probeEnabled(): boolean {
  return import.meta.env.DEV && typeof window !== "undefined";
}

function logPath(): string | null {
  const state = useStore.getState();
  const tabId = state.activeTabId;
  const path = tabId ? state.tabs[tabId]?.path : null;
  return path ? `${path}.pane-resize-debug.log` : null;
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

let sessionText = "";

function emit(event: string, data: Record<string, unknown>): void {
  const line = `${event} ${JSON.stringify({
    t: Math.round(performance.now()),
    ...data,
  })}`;
  console.info(`[pane-resize-probe] ${line}`);
  void flush(line);
}

function snapshot(tag: string): void {
  const panes = Array.from(document.querySelectorAll("[data-pane-id]")).map(
    (el) => {
      const content = el.querySelector<HTMLElement>(".cm-content");
      const scroller = el.querySelector<HTMLElement>(".cm-scroller");
      const r = content?.getBoundingClientRect();
      return {
        pane: el.getAttribute("data-pane-id"),
        paneW: Math.round(el.getBoundingClientRect().width),
        contentW: r ? Math.round(r.width) : null,
        contentH: r ? Math.round(r.height) : null,
        frozen: content?.dataset.paneFrozen ?? null,
        inlineWidth: content?.style.width || null,
        flex: content?.style.flex || null,
        scroll: scroller
          ? `${Math.round(scroller.scrollLeft)},${Math.round(scroller.scrollTop)}`
          : null,
      };
    },
  );
  emit(tag, { panes });
}

/** 拖动激活时安装观察器（DEV 构建；对非 Tauri 环境只打 console）。 */
export function paneResizeProbeOn(): void {
  if (!probeEnabled() || observer) return;
  installed = true;
  mutCount = 0;
  mutSamples = [];
  snapshot("PR_ON");
  observer = new MutationObserver((muts) => {
    mutCount += muts.length;
    for (const m of muts) {
      if (mutSamples.length < MUT_SAMPLE_MAX) {
        const target =
          m.target instanceof Element
            ? `${m.target.tagName.toLowerCase()}.${String(m.target.className).slice(0, 60)}`
            : m.target.nodeName;
        mutSamples.push(`${m.type}:${target}`);
      }
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  tickTimer = setInterval(() => {
    snapshot("PR_TICK");
    if (mutCount > 0) {
      emit("PR_MUTS", { count: mutCount, samples: mutSamples });
      mutCount = 0;
      mutSamples = [];
    }
  }, TICK_MS);
}

/** 拖动结束时卸载观察器并打终态快照。 */
export function paneResizeProbeOff(): void {
  if (!installed || !probeEnabled()) return;
  observer?.disconnect();
  observer = null;
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  snapshot("PR_OFF");
  installed = false;
}
