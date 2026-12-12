/**
 * 原生子 webview 生命周期桥接（页签内浏览器）。
 *
 * store 保持纯（不碰 IPC）；本模块负责把「browser 页签」映射到 Rust 侧以
 * tabId 为 label 的子 webview。浏览器页签切换 pane / 窗口 resize / 全屏时
 * 由 BrowserView 调用 syncBounds 更新定位；页签真正关闭时由 App 层的对账
 * effect 调用 closeBrowser 销毁。
 *
 * 切走页签只 hide（不 close），以保留历史；再次激活 show。
 */
import { invoke } from "@tauri-apps/api/core";
import { isTauriEnv } from "../utils/tauri";

/** 已创建的 webview（按 tabId）。避免重开丢历史。 */
const opened = new Set<string>();

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 确保 tabId 对应的子 webview 已创建并加载 url。幂等。 */
export async function ensureBrowser(
  tabId: string,
  url: string,
  bounds: BrowserBounds,
): Promise<void> {
  if (!isTauriEnv()) return;
  if (!opened.has(tabId)) {
    opened.add(tabId);
    try {
      await invoke("browser_open", {
        tabId,
        url,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      });
    } catch (e) {
      opened.delete(tabId);
      throw e;
    }
  } else {
    await syncBounds(tabId, bounds);
  }
}

/** 更新子 webview 相对主窗口的 bounds（逻辑像素）。 */
export async function syncBounds(
  tabId: string,
  bounds: BrowserBounds,
): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  try {
    await invoke("browser_set_bounds", {
      tabId,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    });
  } catch {
    // 页签可能刚关闭；忽略竞态。
  }
}

export async function hideBrowser(tabId: string): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  try {
    await invoke("browser_hide", { tabId });
  } catch {
    // ignore
  }
}

export async function showBrowser(tabId: string): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  try {
    await invoke("browser_show", { tabId });
  } catch {
    // ignore
  }
}

export async function navigateBrowser(tabId: string, url: string): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  await invoke("browser_navigate", { tabId, url });
}

export async function browserHistory(
  tabId: string,
  action: "back" | "forward" | "reload",
): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  const cmd =
    action === "back"
      ? "browser_back"
      : action === "forward"
        ? "browser_forward"
        : "browser_reload";
  await invoke(cmd, { tabId });
}

/** 关闭并销毁子 webview。 */
export async function closeBrowser(tabId: string): Promise<void> {
  if (!opened.delete(tabId)) return;
  if (!isTauriEnv()) return;
  try {
    await invoke("browser_close", { tabId });
  } catch {
    // ignore
  }
}

// ── DOM 浮层期间的子 webview 抑制（tab-info 遮挡修复）────────────
// 原生子 webview 恒在 DOM 之上：页签信息窗等 DOM 浮层伸进内容区的部分
// 会被盖住。浮层显示期间临时隐藏全部子 webview（计数式，支持嵌套），
// 关闭时恢复。隐藏会启动 Rust 侧休眠计时（hidden_at），浮层关闭即清位。

let suppressCount = 0;

export interface SuppressVisual {
  tabId: string;
  image: string;
}

let suppressVisualCb: ((v: SuppressVisual | null) => void) | null = null;

/** 订阅抑制视觉状态：suppress 时回调（占位区渲染网页快照），restore
 * 时回调 null。BrowserView 注册；返回注销函数。 */
export function onSuppressVisual(
  cb: (v: SuppressVisual | null) => void,
): () => void {
  suppressVisualCb = cb;
  return () => {
    if (suppressVisualCb === cb) suppressVisualCb = null;
  };
}

/** DOM 浮层打开（幂等，计数式）：激活页签先抓网页快照铺占位区（视觉
 * 连续），再 hide 子 webview——原生层恒在 DOM 之上，hide 后主 webview
 * 的浮层与快照可见。快照失败时仍 hide（退化为占位区底色）。 */
export async function suppressBrowserWebviews(
  activeTabId?: string,
): Promise<void> {
  suppressCount += 1;
  if (suppressCount > 1) return;
  let image: string | null = null;
  if (activeTabId && opened.has(activeTabId)) {
    try {
      image = await invoke<string | null>("browser_snapshot", {
        tabId: activeTabId,
      });
    } catch {
      image = null;
    }
  }
  for (const tabId of opened) {
    void invoke("browser_hide", { tabId }).catch(() => {});
  }
  suppressVisualCb?.(
    image && activeTabId ? { tabId: activeTabId, image } : null,
  );
}

/** DOM 浮层关闭：恢复显示并清除快照（计数归零才真正恢复）。 */
export async function restoreBrowserWebviews(): Promise<void> {
  if (suppressCount === 0) return;
  suppressCount -= 1;
  if (suppressCount > 0) return;
  for (const tabId of opened) {
    void invoke("browser_show", { tabId }).catch(() => {});
  }
  suppressVisualCb?.(null);
}

/** 纯函数：DOM 占位区矩形 → 相对主窗口的逻辑像素 bounds。 */
export function boundsFromRect(rect: DOMRect): BrowserBounds {
  return {
    x: rect.left,
    y: rect.top,
    width: Math.max(0, rect.width),
    height: Math.max(0, rect.height),
  };
}

/** 子 webview 底部让出的状态栏触发带高度（px，逻辑像素）：状态栏靠全局
 * mousemove 触发（peek），该事件只在主 webview 有——子 webview 占满占位区
 * 会永远挡住它（真机反馈），底部让出一条 DOM 热区。 */
export const STATUS_BAR_TRIGGER_BAND = 36;

/** boundsFromRect + 底部触发带 inset（BrowserView 三处调用统一入口）。 */
export function boundsFromRectWithBand(rect: DOMRect): BrowserBounds {
  const b = boundsFromRect(rect);
  return {
    ...b,
    height: Math.max(0, b.height - STATUS_BAR_TRIGGER_BAND),
  };
}

/** 判断输入是否为 http(s) URL；否则视为搜索词。 */
export function parseAddress(input: string): { kind: "url"; url: string } | { kind: "search"; query: string } {
  const trimmed = input.trim();
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:") {
      return { kind: "url", url: u.toString() };
    }
  } catch {
    // 非 URL
  }
  // 域名启发式：无 scheme 但形如 bilibili.com / www.zhihu.com/question/123 /
  // localhost:3000/app，自动补 https://。要求全程无空白；主机名要么含点分段，
  // 要么是本机名（localhost / 127.0.0.1）且显式带端口——裸单词不当 URL。
  const hostMatch = trimmed.match(
    /^([\w-]+(?:\.[\w-]+)*)(:\d+)?([/?#].*)?$/,
  );
  if (hostMatch && !/\s/.test(trimmed)) {
    const host = hostMatch[1];
    const hasPort = Boolean(hostMatch[2]);
    const looksLikeHost =
      host.includes(".") ||
      ((host === "localhost" || host === "127.0.0.1") && hasPort);
    if (looksLikeHost) {
      try {
        return { kind: "url", url: new URL(`https://${trimmed}`).toString() };
      } catch {
        // 罕见形态解析失败：回落搜索词。
      }
    }
  }
  return { kind: "search", query: trimmed };
}

/** 把搜索词拼成默认搜索引擎 URL（Bing，与 Rust 默认起始页同源）。 */
export function searchUrl(query: string): string {
  return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
}

/** 判断路径是否为 http(s) URL（会话恢复分支：浏览器页签按 URL 重建）。 */
export function isWebUrlPath(path: string): boolean {
  return /^https?:\/\//i.test(path);
}

/** 全局历史条目（与 Rust BrowserHistoryEntry 对齐）。 */
export interface BrowserHistoryEntry {
  url: string;
  title: string;
  visitedAt: string;
}

/**
 * 地址栏历史建议（BR-9，纯函数）：按输入对 URL 与标题做大小写不敏感子串
 * 匹配，去重（同 URL 只留最新），最多 `limit` 条；保持传入序（最新在前）。
 */
export function matchHistorySuggestions(
  query: string,
  entries: readonly BrowserHistoryEntry[],
  limit = 8,
): BrowserHistoryEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const seen = new Set<string>();
  const out: BrowserHistoryEntry[] = [];
  for (const entry of entries) {
    if (out.length >= limit) break;
    if (seen.has(entry.url)) continue;
    const haystack = `${entry.url}\u0000${entry.title}`.toLowerCase();
    if (haystack.includes(needle)) {
      seen.add(entry.url);
      out.push(entry);
    }
  }
  return out;
}
