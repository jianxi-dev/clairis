/**
 * 搜索命中高亮链真机诊断探针（仅 DEV 构建启用）。
 *
 * 真机 WKWebView 症状（#2031）：编辑态首次搜索就无高亮，预览态正常；headless
 * Chromium / Playwright WebKit 全绿（含编辑↔预览回环 e2e），所以断链点只能靠
 * 真机日志定位。断链大概率在三处之一：D6 effect 派发 / field 接收 / DOM 渲染。
 *
 * 日志路径：`<docPath>.search-debug.log`（文档同目录，维护者直接读文件）。
 * 读取方法：
 *   - 真机：在文档目录找 `<文件名>.search-debug.log`；
 *   - 测试 / 人工：`window.__searchProbeLines__`（数组，整段读）。
 *
 * 排查指引（编辑→预览→编辑回环）：
 *   1. 看 PANEL_EFFECT 序列：每次 effect 运行都记（含 view 为 null 的早退）。
 *      若编辑态某次 effect 缺失 → effect 没跑（依赖 / 门控问题）。
 *      若 PANEL_EFFECT 有 viewFound=true 但 DISPATCHED 缺失 → 命中 appliedKey
 *      早退（键未变），即去重键吞掉了派发。
 *   2. 看 FIELD_EFFECT：dispatch 后 field 是否收到 effect。
 *      DISPATCHED 有、FIELD_EFFECT 无 → effect 没进事务（视图 / 字段未装配）。
 *      FIELD_EFFECT rangesCount>0 但 DOM inEditorMarks=0 → 装饰没渲染（DOM 层）。
 *   3. 看 DOM：inEditorMarks 是 `.cm-editor .cm-search-hit` 数量，computedBg 是
 *      首个节点的计算背景色。marks>0 但 computedBg 透明 → CSS 没命中（样式层）。
 *
 * 纯观察者：不改任何行为。所有方法 try/catch 包裹，落盘失败静默。
 */
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../stores/index";
import { isTauriEnv } from "./tauri";

const lines: string[] = [];
let installed = false;
let flushTimer: number | null = null;
/** 探针自持全文（本会话内）：save_file 为整文件覆写，追加语义靠自持全文实现。 */
let sessionText = "";

function logPath(): string | null {
  try {
    const state = useStore.getState();
    const tabId = state.activeTabId;
    const path = tabId ? state.tabs[tabId]?.path : null;
    return path ? `${path}.search-debug.log` : null;
  } catch {
    return null;
  }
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
  try {
    const session = sessionText;
    const next = session === "" ? payload : `${session}${payload}`;
    sessionText = next;
    await invoke("save_file", { path, content: next });
  } catch {
    /* 落盘失败静默：探针绝不影响主流程 */
  }
}

/** 安装探针（DEV-only，幂等）。 */
export function installSearchHighlightProbe(): void {
  if (installed || !import.meta.env.DEV) return;
  installed = true;
  // DEV 诊断出口：模块实例可能因 HMR 带 ?t= 分成多份，缓冲挂到 window 上
  // 才能被测试/人工稳定读到。
  (window as unknown as Record<string, unknown>).__searchProbeLines__ = lines;
}

/**
 * 通用打点。label 为事件名（PANEL_EFFECT / DISPATCHED / FIELD_EFFECT / DOM），
 * detail 为附加字段。所有调用点都经此函数，保持格式一致。
 */
export function markSearchProbe(
  label: string,
  detail?: Record<string, unknown>,
): void {
  if (!installed) return;
  try {
    const record = {
      t: Math.round(performance.now()),
      label,
      ...(detail ?? {}),
    };
    lines.push(`${label} ${JSON.stringify(record)}`);
    scheduleFlush();
  } catch {
    /* 打点失败静默 */
  }
}

/**
 * DOM 层打点：编辑态装饰节点数与首个节点计算背景色。
 * fieldSize 由调用方（field update 尾部）传入，避免探针反向依赖 field 模块。
 */
export function markSearchProbeDom(fieldSize: number): void {
  if (!installed) return;
  try {
    const nodes = document.querySelectorAll(".cm-editor .cm-search-hit");
    const first = nodes[0];
    const computedBg = first
      ? window.getComputedStyle(first).backgroundColor
      : "";
    markSearchProbe("DOM", {
      inEditorMarks: nodes.length,
      computedBg,
      fieldSize,
    });
  } catch {
    /* DOM 读取失败静默 */
  }
}

/** DEV 诊断出口：测试与人工排查直接读整段日志。 */
export function readSearchProbeLog(): string[] {
  return [...lines];
}

/** 会话结束后清空本地缓冲（不删落盘文件，由维护者读完手动清理）。 */
export function resetSearchProbe(): void {
  sessionText = "";
}
