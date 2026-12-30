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

/** 该页签是否已创建子 webview（区分「首次打开」与「已开导航」）。 */
export function hasBrowserWebview(tabId: string): boolean {
  return opened.has(tabId);
}

/** 处于激活展示态的浏览器视图（多窗格计数，0 时移除透明样式）。 */
const sinkStyleTabs = new Set<string>();

/** 诊断开关：跳过前端透明样式（下沉链路二分用，VITE_BIAOYUE_NO_TRANSPARENT=1）。 */
const noTransparent = import.meta.env.VITE_BIAOYUE_NO_TRANSPARENT === "1";

/** 抑制子 webview 期间（suppressBrowserWebviews）透明样式必须暂时关闭：
 *  webview 全部隐藏后 DOM 透明会直接透出桌面。 */
let sinkSuppressed = false;

function applySinkClass(): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle(
    "sink-probe",
    !noTransparent && !sinkSuppressed && sinkStyleTabs.size > 0,
  );
}

/**
 * 维护 html.sink-probe 透明样式（下沉链路 DOM 侧一环）。Rust 侧的层级
 * 反转/窗口透明由 showBrowser（真实激活）/browser_hide/browser_set_bounds
 * 触发，此处只跟随激活态同步样式，避免隐藏 pane 的 resize 误开透明。
 */
export function setSinkStyle(tabId: string, on: boolean): void {
  if (on) sinkStyleTabs.add(tabId);
  else sinkStyleTabs.delete(tabId);
  applySinkClass();
}

/**
 * 弹层豁免登记（下沉 hitTest）：任一弹层打开时指针穿透整体失效，
 * 主 webview 接管指针保证弹层可交互；关闭后网页恢复直连。
 * source 由调用方自取（如 "tab-info" / "addr-suggest"），卸载时必须传
 * active=false 释放。
 */
export function setSinkPopupExempt(source: string, active: boolean): void {
  if (!isTauriEnv()) return;
  void invoke("browser_probe_popups", { source, active }).catch(
    () => undefined,
  );
}

/**
 * 区域豁免登记（下沉 hitTest）：悬浮于内容区之上的 DOM 浮层（状态栏/
 * 主题菜单/宽度面板等常驻或临时浮层）注册自身 rect，rect 内指针不挖除、
 * 主 webview 接管。与弹层豁免（全局失效式）不同，区域豁免只覆盖浮层
 * 自身区域，网页其余部分保持直连。
 */
export function setSinkExemptRect(
  source: string,
  active: boolean,
  rect?: DOMRect | null,
): void {
  if (!isTauriEnv()) return;
  if (!active || !rect) {
    void invoke("browser_probe_exempt", {
      source,
      active: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }).catch(() => undefined);
    return;
  }
  void invoke("browser_probe_exempt", {
    source,
    active: true,
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  }).catch(() => undefined);
}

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

/**
 * 显示子 webview。sinkOn=真实激活（BrowserView active 分支）；suppress/
 * restore 恢复非激活页签时传 false——非激活页签不下沉，避免 sunk 集合
 * 积累隐藏页签造成窗口透明脏态。
 */
export async function showBrowser(tabId: string, sinkOn = true): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  try {
    // sink 随 browser_show 原子执行（Rust 侧 show 后立即反转层级），子层
    // 不再有一帧黑层压 DOM。suppress/restore 直接 invoke 不带 sink，保持
    // 非激活页签不下沉的旧行为。
    await invoke("browser_show", {
      tabId,
      sink: sinkOn ? true : null,
    });
    if (sinkOn) {
      // 幂等兜底：Rust 侧已下沉时此调用短路（sunk 集合命中）；保留它是为
      // mock/e2e 的调用日志断言与历史兼容。
      await invoke("browser_probe_sink", { tabId, enable: true }).catch(
        () => undefined,
      );
    }
  } catch {
    // ignore
  }
}

export async function navigateBrowser(
  tabId: string,
  url: string,
): Promise<void> {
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

// ── JS 注入桥（browser-batch4 design D1）────────────────────
// guest→宿主单向消息通道：guest post() → biaoyue-bridge:// → Rust
// on_navigation 拦截 → browser://bridge 事件 → BrowserView 监听分发至此。

/** 桥消息（与 Rust decode_bridge_payload 事件负载对齐）。 */
export interface BridgeMessage {
  tabId: string;
  type: string;
  payload: unknown;
}

type BridgeHandler = (msg: BridgeMessage) => void;
const bridgeHandlers = new Map<string, Set<BridgeHandler>>();

/** 订阅某类型的桥消息（如 find/context）；返回取消订阅函数。 */
export function onBridgeMessage(
  type: string,
  handler: BridgeHandler,
): () => void {
  let set = bridgeHandlers.get(type);
  if (!set) {
    set = new Set();
    bridgeHandlers.set(type, set);
  }
  set.add(handler);
  return () => {
    set.delete(handler);
    if (set.size === 0) bridgeHandlers.delete(type);
  };
}

/** 分发桥消息（BrowserView 的 browser://bridge 监听调用；应用内接线入口）。 */
export function dispatchBridgeMessage(msg: BridgeMessage): void {
  const set = bridgeHandlers.get(msg.type);
  if (!set) return;
  for (const handler of set) handler(msg);
}

/** 查找条回传负载（guest __biaoyueFind 结果，与 FIND_JS 对齐）。 */
export interface BrowserFindResult {
  action: "result";
  total: number;
  /** 1 起始的当前匹配序号；无当前项为 0。 */
  current: number;
}

/** 提取选区视口矩形（browser-agent-evidence-6a D2）。 */
export interface BrowserExtractRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 提取正文块（Readability 风格，id 形如 b-<n>，1 起）。 */
export interface BrowserExtractBlock {
  id: string;
  kind: "paragraph" | "heading" | "list" | "quote" | "code" | "table";
  text: string;
  headingPath?: string[];
}

/** browser_extract 结果外层形状（selection / page 共用，gaps 显式诊断缺口）。 */
export interface BrowserExtractResult {
  mode: "selection" | "page";
  title: string;
  url: string;
  text?: string;
  rect?: BrowserExtractRect;
  blocks?: BrowserExtractBlock[];
  quality?: number;
  gaps: string[];
}

/**
 * 只读提取（browser-agent-evidence-6a 1.1）：宿主经提取桥下发 selection /
 * page 提取，Rust 侧按 requestId 关联并做 5s 超时；负载超 64KB 截断并记
 * gaps=truncated。仅读当前页签，不点击 / 不输入 / 不导航。
 */
export async function browserExtract(
  tabId: string,
  mode: "selection" | "page",
): Promise<BrowserExtractResult> {
  const raw = (await invoke("browser_extract", { tabId, mode })) as
    | Partial<BrowserExtractResult>
    | null
    | undefined;
  return {
    mode: (raw?.mode ?? mode) as "selection" | "page",
    title: raw?.title ?? "",
    url: raw?.url ?? "",
    ...(raw?.text !== undefined ? { text: raw.text } : {}),
    ...(raw?.rect !== undefined ? { rect: raw.rect } : {}),
    ...(raw?.blocks !== undefined ? { blocks: raw.blocks } : {}),
    ...(raw?.quality !== undefined ? { quality: raw.quality } : {}),
    gaps: Array.isArray(raw?.gaps)
      ? raw.gaps.filter((g): g is string => typeof g === "string")
      : [],
  };
}

/** 浏览器页签缩放（#3401）：按 tab 记忆，0.5..=3.0，步长 0.1；delta=0 复位 1.0。 */
export const BROWSER_ZOOM_MIN = 0.5;
export const BROWSER_ZOOM_MAX = 3;
export const BROWSER_ZOOM_STEP = 0.1;
const browserZoomByTab = new Map<string, number>();
const browserZoomListeners = new Set<(tabId: string, zoom: number) => void>();

export function getBrowserZoom(tabId: string): number {
  return browserZoomByTab.get(tabId) ?? 1;
}

export function onBrowserZoomChange(
  listener: (tabId: string, zoom: number) => void,
): () => void {
  browserZoomListeners.add(listener);
  return () => {
    browserZoomListeners.delete(listener);
  };
}

/** 纯函数：按步长推进缩放倍率，0 复位 1.0，钳制在 0.5..=3.0（两位小数）。 */
export function applyBrowserZoomDelta(current: number, delta: number): number {
  if (delta === 0) return 1;
  const stepped = current + (delta > 0 ? BROWSER_ZOOM_STEP : -BROWSER_ZOOM_STEP);
  return Math.round(
    Math.min(BROWSER_ZOOM_MAX, Math.max(BROWSER_ZOOM_MIN, stepped)) * 100,
  ) / 100;
}

export async function browserZoomStep(
  tabId: string,
  delta: number,
): Promise<number> {
  const next = applyBrowserZoomDelta(getBrowserZoom(tabId), delta);
  browserZoomByTab.set(tabId, next);
  for (const listener of browserZoomListeners) {
    try {
      listener(tabId, next);
    } catch {
      /* 监听器失败不影响其它订阅者 */
    }
  }
  if (isTauriEnv()) {
    try {
      await invoke("browser_set_zoom", { tabId, zoom: next });
    } catch (e) {
      console.error("[browser] zoom dispatch failed", e);
    }
  }
  return next;
}

/**
 * 纯函数（#3401）：guest 选区 rect 是 webview 内 CSS 像素，宿主占位区是缩放后
 * 的逻辑像素；页面缩放后按倍率换算，证据卡按钮才能继续贴合选区。
 */
export function scaleSelectionRect(
  rect: BrowserExtractRect | null,
  zoom: number,
): BrowserExtractRect | null {
  if (!rect) return null;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return {
    x: rect.x * z,
    y: rect.y * z,
    w: rect.w * z,
    h: rect.h * z,
  };
}

/** 页内查找指令下发（BR-14）：find=查询词 / goto=1 起始序号 / clear。 */
export async function browserFind(
  tabId: string,
  action: "find" | "goto" | "clear",
  arg?: string,
): Promise<void> {
  if (!isTauriEnv() || !opened.has(tabId)) return;
  try {
    await invoke("browser_find", { tabId, action, arg: arg ?? null });
  } catch (e) {
    console.error("[browser] find dispatch failed", e);
  }
}

/**
 * 地址栏行内补全（BR-17，纯函数）：取全局历史中第一个匹配输入的 URL 作候选。
 * 两类匹配：① 含 scheme 或点的输入 → 完整 URL 前缀匹配；② 裸词（无 scheme
 * 无点，如 `git`）→ host 前缀匹配（补全到完整 URL）。输入与候选全等（补全
 * 长 = 0）或无匹配时返回 null。
 */
export function inlineCompletion(
  input: string,
  entries: readonly BrowserHistoryEntry[],
): string | null {
  const needle = input.trim().toLowerCase();
  if (!needle) return null;
  const looksUrl =
    /^[a-z][a-z0-9+.-]*:\/\//.test(needle) || needle.includes(".");
  // 两轮匹配：① URL 前缀（含 scheme/点的输入）；② 无命中再按 host 前缀
  // 回落（剥掉 scheme 与 www. 前缀——晨测三轮：历史存 www.bilibili.com，
  // 输入 bilibili 也应命中）——覆盖部分域名（如 `example.co`）与裸词（如 `git`）。
  let hostMatch: string | null = null;
  for (const entry of entries) {
    const url = entry.url.toLowerCase();
    const bare = url.replace(/^https?:\/\//, "");
    const bareNoWww = bare.replace(/^www\./, "");
    if (url.startsWith(needle) && url !== needle) {
      return entry.url;
    }
    if (
      !hostMatch &&
      (bare.startsWith(needle) || bareNoWww.startsWith(needle)) &&
      bare !== needle &&
      bareNoWww !== needle
    ) {
      hostMatch = entry.url;
    }
  }
  return hostMatch;
}

/** URL 归一化（切页签比对用）：去尾部斜杠、小写、去前导空白。 */
function normalizeUrlForTabMatch(url: string): string {
  return url.trim().replace(/\/+$/, "").toLowerCase();
}

/**
 * 已开页签切换提示（BR-17，纯函数）：输入归一化后与已开 browser 页签 URL
 * 比对全等，命中返回该页签（取最先命中的）。input 空时不匹配。
 */
export function matchingOpenTab(
  input: string,
  tabs: readonly {
    id: string;
    title?: string;
    path?: string | null;
    fileKind?: string;
  }[],
): { tabId: string; title: string } | null {
  const needle = normalizeUrlForTabMatch(input);
  if (!needle) return null;
  for (const tab of tabs) {
    if (tab.fileKind !== "browser" || !tab.path) continue;
    if (normalizeUrlForTabMatch(tab.path) === needle) {
      return { tabId: tab.id, title: tab.title ?? tab.path };
    }
  }
  return null;
}

/**
 * 地址匹配展示（#2806，纯函数）：去掉 http(s):// 与 www. 前缀、尾部斜杠，
 * 保留路径/查询/片段。仅用于建议/补全等展示，导航仍用原始完整 URL。
 */
export function compactAddress(url: string): string {
  return url
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");
}

/** 行内补全幽灵后缀：原串前缀命中按原串截取，否则按 compact 形态截取。 */
export function completionGhost(input: string, completion: string): string {
  const trimmed = input.trim();
  const needle = trimmed.toLowerCase();
  if (!needle || !completion) return "";
  if (completion.toLowerCase().startsWith(needle)) {
    return completion.slice(trimmed.length);
  }
  const compact = compactAddress(completion);
  if (compact.toLowerCase().startsWith(needle)) {
    return compact.slice(trimmed.length);
  }
  return "";
}

/**
 * 地址栏显示策略（BR-17，纯函数）：非聚焦且 https 时去前缀；聚焦或非 https
 * 恒完整。内部真实 URL 不变——仅展示层裁剪，防把裁剪值当输入提交。
 */
export function displayAddress(url: string, focused: boolean): string {
  if (!url || focused) return url;
  if (/^https:\/\//i.test(url)) {
    return url.slice("https://".length);
  }
  return url;
}

/** 公网 http 判定（BR-17 警示样式用）：localhost/127.0.0.1 不视为公网。 */
export function isPublicHttpUrl(url: string): boolean {
  if (!/^http:\/\//i.test(url)) return false;
  const host = url
    .slice("http://".length)
    .split(/[/:?#]/)[0]
    .toLowerCase();
  return host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]";
}

// ── DOM 浮层期间的子 webview 抑制（tab-info 遮挡修复）────────────
// 原生子 webview 恒在 DOM 之上：页签信息窗等 DOM 浮层伸进内容区的部分
// 会被盖住。浮层显示期间临时隐藏全部子 webview（计数式，支持嵌套），
// 关闭时恢复。隐藏会启动 Rust 侧休眠计时（hidden_at），浮层关闭即清位。

let suppressCount = 0;

/** DOM 浮层打开：隐藏所有已创建的浏览器子 webview（幂等，计数式）。 */
export function suppressBrowserWebviews(): void {
  suppressCount += 1;
  if (suppressCount > 1) return;
  for (const tabId of opened) {
    void invoke("browser_hide", { tabId }).catch(() => {});
  }
  // webview 全部隐藏后，DOM 透明区域会直接透出桌面——暂时关掉下沉透明。
  sinkSuppressed = true;
  applySinkClass();
}

/** DOM 浮层关闭：恢复显示（计数归零才真正恢复）。 */
export function restoreBrowserWebviews(): void {
  if (suppressCount === 0) return;
  suppressCount -= 1;
  if (suppressCount > 0) return;
  for (const tabId of opened) {
    void invoke("browser_show", { tabId }).catch(() => {});
  }
  // 恢复激活页签的下沉态：browser_show 只还原顶层，show 前处于沉态的
  // 激活页签需要重新反转（非激活页签不下沉，见 showBrowser sinkOn）。
  sinkSuppressed = false;
  applySinkClass();
  for (const tabId of sinkStyleTabs) {
    if (opened.has(tabId)) {
      void invoke("browser_probe_sink", { tabId, enable: true }).catch(
        () => {},
      );
    }
  }
}

// ── 视频全屏期间的可见浏览器子 webview 抑制（计数式）──────────────
// 视频网页全屏（webFullscreen）会同步进窗口全屏并覆盖整窗：但其他窗格里可见
// 的浏览器原生子 webview 仍处于下沉态、参与主 webview 的命中挖除（cutout）。
// 点击落在挖除区时主 webview hitTest 返回 nil、事件落到下面那个网页上——
// 真机反馈：全屏视频时点到网页链接莫名开新页签、点「取消全屏」没反应。
// 全屏期间只隐藏当前正在展示的页签（sinkStyleTabs），隐藏态页签保持隐藏，
// 退出全屏按原样恢复（含重新下沉）。
let visibleSuppressCount = 0;
let suspendedVisible = new Set<string>();

export function suspendVisibleBrowserWebviews(): void {
  visibleSuppressCount += 1;
  if (visibleSuppressCount > 1) return;
  suspendedVisible = new Set(sinkStyleTabs);
  for (const tabId of suspendedVisible) {
    void invoke("browser_hide", { tabId }).catch(() => {});
  }
  sinkSuppressed = true;
  applySinkClass();
}

export function resumeVisibleBrowserWebviews(): void {
  if (visibleSuppressCount === 0) return;
  visibleSuppressCount -= 1;
  if (visibleSuppressCount > 0) return;
  for (const tabId of suspendedVisible) {
    if (!opened.has(tabId)) continue;
    void invoke("browser_show", {
      tabId,
      sink: sinkStyleTabs.has(tabId) ? true : null,
    }).catch(() => {});
  }
  suspendedVisible = new Set();
  sinkSuppressed = false;
  applySinkClass();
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

/** 纯函数：bounds 去重键（相同 bounds 不重复下发 IPC）。 */
export function boundsKey(b: BrowserBounds): string {
  return `${b.x},${b.y},${b.width},${b.height}`;
}

/** 判断输入是否为 http(s) URL；否则视为搜索词。 */
export function parseAddress(
  input: string,
): { kind: "url"; url: string } | { kind: "search"; query: string } {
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
  const hostMatch = trimmed.match(/^([\w-]+(?:\.[\w-]+)*)(:\d+)?([/?#].*)?$/);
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

/**
 * 常用站点（BR-21 初始页，纯函数）：按 url 去重（保留最近 visitedAt），
 * 按最近访问排序取前 limit 个。
 */
export function historyTopSites(
  entries: readonly BrowserHistoryEntry[],
  limit = 8,
): BrowserHistoryEntry[] {
  const byUrl = new Map<string, BrowserHistoryEntry>();
  for (const entry of entries) {
    const existing = byUrl.get(entry.url);
    if (!existing || entry.visitedAt > existing.visitedAt) {
      byUrl.set(entry.url, entry);
    }
  }
  return [...byUrl.values()]
    .sort((a, b) => (a.visitedAt < b.visitedAt ? 1 : -1))
    .slice(0, limit);
}

/** 初始页/空 path 页签的导航入口：未创建 webview 时 ensure，否则导航。 */
export async function openOrNavigate(
  tabId: string,
  url: string,
  bounds: BrowserBounds,
): Promise<void> {
  if (opened.has(tabId)) {
    await navigateBrowser(tabId, url);
  } else {
    await ensureBrowser(tabId, url, bounds);
  }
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
