import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAssetBytes, isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import {
  applyDocxAnchors,
  applyDocxTableInfo,
  applySliceCounterOffsets,
  applyUnitsToSliceElementChunked,
  armDocxSliceImageLoad,
  buildDocxOutline,
  buildOutlineFromUnits,
  captureDocxStyleSnapshot,
  collectBlobUrls,
  markDocxHeadingNodes,
  renderDocxSlice,
  renderDocxToContainer,
  revokeBlobUrls,
  unitsForSlice,
  type DocxOutlineEntry,
  type DocxStreamManifest,
  type DocxStreamSliceInfo,
  type DocxStructureUnit,
} from "../../lib/docxRender";
import { ViewerZoomBar, useViewerZoom } from "./ViewerZoom";

/**
 * docx 只读查看（format-fidelity-a 票 2.3 / #2794）。
 *
 * 视觉层用 `docx-preview` 在独立容器渲染（L2 版面忠实）：
 * - 字节：asset URL + `fetch` → `ArrayBuffer` → `Uint8Array`；
 * - 结构锚点：`read_docx_structure_document` → `DocxStructureUnit[]`，
 *   渲染后按 `<article>` 直子顺序对位打 `data-biaoyue-anchor`（A-3.1）；
 * - 安全：渲染选项禁 altChunk / 远程字体，图片走 base64 data URL；渲染后
 *   DOMPurify 净化 + 清远程 img/a 外链（零执行、零外发）；
 * - 只读：不进 CM6、无 contenteditable、无编辑 / 保存入口；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css）。
 *
 * 容器常驻（不随 error 卸载），否则异步渲染完成时 ref 已不存在，
 * 渲染结果无处落地；加载期不出现整页文字占位。
 */

interface DocxViewerProps {
  /** docx 绝对路径；为空时显示占位。 */
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
  /**
   * 本查看器当前是否处于活动（可见）页签。keep-alive 隐藏（display:none）时
   * false：暂停后续分片挂载，避免后台逐片 parse/render 占满 WebView 主线程
   * 拖慢其它页签 / 图片打开（#3156）；切回可见再续挂未挂载片。
   */
  active?: boolean;
}

interface DocxCacheEntry {
  /** 片 0 字节（≈0.2MB，二次打开首帧复用）；片 1+ 字节不缓存（D2 内存纪律）。 */
  bytes: Uint8Array;
  units: DocxStructureUnit[];
  manifest: DocxStreamManifest | null;
}

/**
 * 取最近的可滚动祖先（docx 正文滚在外层 `.content-scroll`，不在 .docx-body 上）。
 * 逐片挂载要按视口位置决定优先级，必须读真正滚动的那一层。
 */
function scrollAncestorOf(node: HTMLElement): HTMLElement {
  let cur: HTMLElement | null = node.parentElement;
  while (cur) {
    const overflow =
      typeof window !== "undefined"
        ? window.getComputedStyle(cur).overflowY
        : "";
    if (/(auto|scroll)/.test(overflow)) return cur;
    cur = cur.parentElement;
  }
  if (typeof document !== "undefined" && document.scrollingElement) {
    const scrolling: Element = document.scrollingElement;
    if (scrolling instanceof HTMLElement) return scrolling;
  }
  return node;
}

/**
 * #3529：取 body/container 的直接子元素里带 data-slice 的片宿主 / 占位
 * （`.docx-slice[data-slice]` / `.docx-slice-placeholder[data-slice]`），按 DOM
 * 顺序返回。片 1+ 的宿主与占位都是 `.docx-body` 的直接子元素（见 insertSliceHost
 * 的 insertBefore/appendChild），片 0 是 body 本体（自身带 data-slice="0"，不是
 * 子元素，故不在返回内——调用方按既有语义单独处理片 0）。
 *
 * 旧实现用 `container.querySelectorAll(".docx-slice[data-slice], …")` 扫整棵
 * 子树：33MB 文档正文数万节点，每次 onScroll 都全树遍历 + 逐片
 * getBoundingClientRect，是滚动 / 停手仍卡的第二根因（#3529）。直接子元素遍历
 * 只触及片宿主层（≤ 片数 + 少量正文直子），语义与旧实现一致。
 */
function directSliceChildren(
  container: HTMLElement,
  index?: number,
): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of Array.from(container.children)) {
    if (!(el instanceof HTMLElement)) continue;
    const n = Number(el.getAttribute("data-slice"));
    if (!Number.isInteger(n)) continue;
    if (
      !el.classList.contains("docx-slice") &&
      !el.classList.contains("docx-slice-placeholder")
    ) {
      continue;
    }
    if (index !== undefined && n !== index) continue;
    out.push(el);
  }
  return out;
}

/**
 * 把片容器按片序号插入 docx-body：片 0 是 body 本体，片 1+ 是子 div。
 * 滚动补片可能跳号挂载，必须按 data-slice 顺序落位，保证跨片编号接续依赖的
 * DOM 串联稳定（1.3 编号实验前提）。
 */
function insertSliceHost(
  container: HTMLElement,
  host: HTMLElement,
  index: number,
): void {
  // 真实片与占位节点都参与排序：重挂时 host 插到同片占位节点之前，
  // 挂载成功后再移除占位，避免窗口收缩 / 重排时顺序错位。
  // #3529：只遍历直接子元素（片宿主 / 占位），不再 querySelectorAll 全树。
  for (const el of directSliceChildren(container)) {
    const n = Number(el.getAttribute("data-slice"));
    if (Number.isInteger(n) && n >= index) {
      container.insertBefore(host, el);
      return;
    }
  }
  container.appendChild(host);
}

/** 分片之间的调度让帧时长（ms）：回退 setTimeout 必须有间隔，否则 WKWebView
 * 无 requestIdleCallback 时（典型）分片会背靠背连续占用主线程，点击/切页签
 * 被下一个 chunk 卡住（#3156 真机 1–2s / 5s / 3–7s）。 */
const SLICE_IDLE_YIELD_MS = 100;

/**
 * #3438 空闲预取专用延迟：WKWebView 无 requestIdleCallback 时 scheduleIdle 回退
 * setTimeout(cb, 100)，100ms 太激进——用户停手 / 滚动 quiet 刚结束就被相邻预取
 * 抢占主线程，正是「滚动途中仍同步渲染分片」的根因之一。lookahead 用更长静默
 * 延迟（250ms），确保真空闲才预取；既有队列推进仍用 100ms 让帧。
 */
const SLICE_IDLE_LOOKAHEAD_MS = 250;

/**
 * 调度空闲回调：优先 requestIdleCallback（带 timeout 兜底），回退 setTimeout 让帧。
 * delayMs 仅作用于回退路径（rIC 存在时由浏览器空闲时机决定）；默认 100ms。
 */
function scheduleIdle(
  callback: () => void,
  delayMs = SLICE_IDLE_YIELD_MS,
): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(() => callback(), { timeout: 500 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
}

/** 窗口半径：视口中心片 ±1 片（D1）。 */
const VIRTUAL_WINDOW_RADIUS = 1;

/** 小文档阈值：片数不超过此值时窗口覆盖全部片，不卸载（D1 edge case）。 */
const VIRTUAL_WINDOW_FULL_LIMIT = 8;

/**
 * #3425 有界空闲预取上限：单个空闲周期内最多调度的相邻预取片数。
 * 2 片覆盖「用户读完当前窗口、滚到下一片」的典型步长；更多片在 WKWebView
 * 上仍会背靠背占主线程（#3203 的根因），故硬停。
 * #3445 曾提到 4 片（慢滚动连读 4 片），但 #3458 真机反馈：4 片让大纲点击
 * 前的空闲预取把主线程占住，点击响应被拖慢。回退到 2——仍受单周期上限 +
 * 交互取消 + 新周期重置约束，不会退回 #3203 的无界续排；点击延迟优先于
 * 极限滚动步长的预取覆盖。
 */
const IDLE_LOOKAHEAD_LIMIT = 2;

/**
 * #3457 晚到 units 的后续补偿时序：首次 backfill 后，片 1 可能仍在挂载
 * （sync 93–183ms）。120ms 覆盖典型挂载收尾，400ms 覆盖 WKWebView 上较慢的
 * 首次挂载；两次都为幂等补齐，不会重复出错。
 */
const ANCHOR_BACKFILL_DELAYS = [120, 400] as const;

/**
 * #3438 滚动静默期：scroller 的 scroll/wheel/touchstart/touchmove 事件后，
 * 主线程在 quiet 窗口内不得启动「后台 / 非优先」分片挂载（idle 预取、队列续排），
 * 否则 WKWebView 上 300–630ms 的同步渲染会直接卡住滚动。占位已预留高度，
 * 静默期不挂载不会跳动；停手 ~150ms 后由 quiet 定时器恢复调度。
 * #3440：视口优先片（prioritySliceRef）与 pending 跳转不受此门禁限制——它们
 * 承载用户当前视口，静默期不挂载会让旧窗已卸载、新窗未挂，视口只剩占位 = 黑屏。
 */
const SCROLL_QUIET_MS = 150;

/**
 * 由视口中心片 + 视口覆盖片算出窗口 `[start, end]`（含端点，夹到 manifest 边界）。
 *
 * 常规视口落在单片内时与旧 `[center-1, center+1]` 一致；视口跨多片（大视口 /
 * 缩放）时按 first/last 撑开，保证视口内片不卸载。
 */
function virtualWindowAround(
  center: number,
  sliceCount: number,
  first?: number,
  last?: number,
): { start: number; end: number } {
  if (sliceCount <= 0) return { start: 0, end: -1 };
  const maxIndex = sliceCount - 1;
  if (sliceCount <= VIRTUAL_WINDOW_FULL_LIMIT) {
    return { start: 0, end: maxIndex };
  }
  const c = Math.max(0, Math.min(center, maxIndex));
  const lo = first === undefined ? c : Math.max(0, Math.min(first, maxIndex));
  const hi = last === undefined ? c : Math.max(0, Math.min(last, maxIndex));
  const start = Math.max(0, Math.min(c - VIRTUAL_WINDOW_RADIUS, lo));
  const end = Math.max(start, Math.max(c + VIRTUAL_WINDOW_RADIUS, hi));
  return { start, end: Math.min(end, maxIndex) };
}

/**
 * 布局高度 → 片号：按 manifest 顺序累加每片当前布局高度（`sliceLayoutRef` 优先，
 * 无条目回退估算 / 整屏高），找包含 offset 的片；超出返回最后一片。
 * 与 DOM 滚动几何一致，替代按块数比例估算（#3375）。
 */
function sliceIndexAtOffset(
  manifest: DocxStreamManifest,
  layout: Map<number, number>,
  offset: number,
  fallbackHeight: number,
): number {
  const slices = manifest.slices;
  if (slices.length === 0) return 0;
  let acc = 0;
  for (const slice of slices) {
    const h = layout.get(slice.index) ?? 0;
    const height =
      h > 0 ? h : estimateSliceHeight(layout, manifest, slice, fallbackHeight);
    if (offset < acc + height) return slice.index;
    acc += height;
  }
  return slices[slices.length - 1].index;
}

/**
 * 某片在 body 内容坐标中的顶部偏移（#3382）：按布局高度累加其前的片高，
 * 缺失布局项按 0 处理（与 sliceIndexAtOffset 的几何一致）。
 */
function sliceOffset(layout: Map<number, number>, index: number): number {
  let top = 0;
  for (let i = 0; i < index; i += 1) {
    top += layout.get(i) ?? 0;
  }
  return top;
}

interface DomSliceRect {
  index: number;
  /** 相对 body 矩形顶（与 onScroll 的 viewportTop 同一坐标系）。 */
  top: number;
  height: number;
}

/**
 * #3453 DOM 几何：收集片元素在 body 内容坐标中的真实矩形。
 *
 * 片 0 的宿主是 body 本体（`.docx-body.docx-slice[data-slice="0"]`）；片 1+ 是子
 * `.docx-slice[data-slice]` 宿主或 `.docx-slice-placeholder[data-slice]` 占位。
 * body 本体矩形覆盖整篇（高度 = 全篇内容），不能直接当片 0 高度；片 0 高度取
 * 第一片子元素（片 1）相对 body 顶的实测顶——真实 DOM 里片 0 内容只占片 1 之前。
 * 同片号暂存双节点（挂载中 host 插在占位之前，两者顺序相邻不重叠）不合并：
 * 按 DOM 顺序取首个正高元素（host），否则 host+placeholder 会被算成两倍高，
 * 瞬时污染 onScroll 的几何。零高元素跳过；jsdom rect 全 0 / 无子片元素时返回
 * 空数组 → 调用方回退布局估算。
 *
 * bodyRect 由调用方传入时复用（滚动处理保证容器矩形每帧只读一次）。
 */
export function readDomSliceRects(
  body: HTMLElement,
  bodyRect?: DOMRectReadOnly,
): DomSliceRect[] {
  const bodyTop = (bodyRect ?? body.getBoundingClientRect()).top;
  const byIndex = new Map<number, { top: number; bottom: number }>();
  let firstChildTop: number | null = null;
  // #3529：片宿主 / 占位是 body 直接子元素，只遍历该层，不再 querySelectorAll
  // 扫整棵正文子树（33MB 文档数万节点，每次 onScroll 都全树遍历是卡顿根因）。
  const children = directSliceChildren(body);
  for (const el of children) {
    const rect = el.getBoundingClientRect();
    const relTop = rect.top - bodyTop;
    if (firstChildTop === null) firstChildTop = relTop;
    const n = Number(el.getAttribute("data-slice"));
    if (!Number.isInteger(n) || n <= 0) continue;
    if (rect.height <= 0) continue;
    // 同片号 host 与占位并存时按 DOM 顺序取首个正高元素（host 插在占位前）：
    // 相邻不重叠，合并会把片高算成 host+placeholder 两倍。
    if (byIndex.has(n)) continue;
    byIndex.set(n, { top: relTop, bottom: relTop + rect.height });
  }
  // 片 1 顶 ≤ body 顶：子片矩形与 body 顶重叠（jsdom 全零桩 / 退化布局），
  // 无有效几何，整体回退布局估算。
  if (firstChildTop !== null && firstChildTop <= 0) return [];
  const out: DomSliceRect[] = Array.from(byIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, span]) => ({
      index,
      top: span.top,
      height: span.bottom - span.top,
    }));
  if (firstChildTop !== null && out.length > 0) {
    out.unshift({ index: 0, top: 0, height: firstChildTop });
  }
  return out;
}

/**
 * #3453 DOM 几何：body 内容偏移 → 片号。按实测矩形扫描，优先返回包含 offset 的
 * 片（`top <= offset < top + height`）；落在片间空隙时归属其前一片（getBoundingClientRect
 * 高度不含外边距，片间可有空隙），offset 大于最后一片顶时归属最后一片。
 * 无 DOM 几何时返回 null，由调用方回退 `sliceIndexAtOffset` 的布局估算。
 */
function sliceIndexAtDomOffset(
  rects: DomSliceRect[],
  offset: number,
): number | null {
  if (rects.length === 0) return null;
  let candidate = rects[0].index;
  for (const r of rects) {
    if (r.top <= offset) candidate = r.index;
    if (offset >= r.top && offset < r.top + r.height) return r.index;
  }
  return candidate;
}

/**
 * #3453 DOM 几何：某片元素在 scroller 滚动坐标中的实际顶部
 * （`scroller.scrollTop + (elRect.top - scrollerRect.top)`）。
 * 目标片未挂载时其元素是占位；挂载中 host 与占位并存时取首个正高元素（host 在前）。
 * 元素缺失 / 无几何（jsdom rect 全 0）时返回 null，调用方回退布局估算。
 */
function sliceTopInDom(
  container: HTMLElement,
  scroller: HTMLElement,
  index: number,
): number | null {
  // 片 0 的宿主就是 container 本体：直接取 body 在 scroller 中的偏移（与旧估算
  // 路径同源的 bodyTop）；scroller === container（测试退化布局）时恒为 0。
  if (index === 0) {
    return scroller === container
      ? 0
      : bodyOffsetInScroller(scroller, container);
  }
  // #3529：只遍历直接子元素（片宿主 / 占位），不再 querySelectorAll 全树。
  const candidates = directSliceChildren(container, index);
  if (candidates.length === 0) return null;
  const scrollerRect = scroller.getBoundingClientRect();
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) continue;
    return scroller.scrollTop + (rect.top - scrollerRect.top);
  }
  return null;
}

/** blockKey → 所属片号（#3382）：pending 清理与放弃挂载判定共用同一几何。 */
function sliceIndexForKey(
  manifest: DocxStreamManifest | null,
  units: DocxStructureUnit[],
  key: string,
): number | null {
  if (!manifest) return null;
  const unit = units.find((u) => u.blockKey === key);
  if (!unit) return null;
  const slice = manifest.slices.find(
    (s) =>
      unit.blockIndex >= s.blockIndexStart &&
      unit.blockIndex < s.blockIndexStart + s.blockCount,
  );
  return slice?.index ?? null;
}

/**
 * 一次大纲跳转的落位状态（#3423）：从点击开始，到目标片挂载、±1 邻片挂载、
 * 落位复核（至多一次有界校正）结束为止。期间窗口钉在目标片、队列绕过交互暂停。
 */
interface OutlineJumpState {
  token: number;
  key: string;
  sliceIndex: number;
  /** 目标锚点所在片是否已挂载（挂载后才会复核落位）。 */
  targetMounted: boolean;
  /** 是否已做过一次有界补滚（#3423：最多一次，不循环）。 */
  corrected: boolean;
  checkTimer: ReturnType<typeof setTimeout> | null;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

/** 在指定片容器内找目标锚点（#3423；目标片 0 的容器就是 docx-body 本体）。 */
function findAnchorInSlice(
  container: HTMLElement,
  sliceIndex: number,
  key: string,
): HTMLElement | null {
  const scope =
    sliceIndex === 0
      ? container
      : (container.querySelector<HTMLElement>(
          `.docx-slice[data-slice="${sliceIndex}"]`,
        ) ?? container);
  return (
    Array.from(
      scope.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
    ).find((node) => node.getAttribute("data-biaoyue-anchor") === key) ?? null
  );
}

/**
 * 目标片 ±1 窗口是否已全部挂载 / 判定失败（#3423）：邻片挂载完成会改变
 * 目标片上方高度，必须等它们落定后再复核落位，避免校正到旧几何。
 */
function isJumpWindowSettled(
  manifest: DocxStreamManifest | null,
  mounted: Set<number>,
  failed: Set<number>,
  targetIndex: number,
): boolean {
  if (!manifest) return true;
  const max = manifest.slices.length - 1;
  for (
    let i = Math.max(0, targetIndex - VIRTUAL_WINDOW_RADIUS);
    i <= Math.min(max, targetIndex + VIRTUAL_WINDOW_RADIUS);
    i += 1
  ) {
    if (i === 0) continue;
    if (mounted.has(i)) continue;
    if (failed.has(i)) continue;
    return false;
  }
  return true;
}

/**
 * 锚点相对滚动视口是否已漂出「顶部落位区」（#3423）。
 * 正常 scrollIntoView({block:"start"}) + scroll-margin-top(4.5rem) 会把锚点放在
 * 视口顶部附近；邻片挂载 / 异步高度变化把锚点推高或推出首屏时判为漂移。
 * 判定同时覆盖正向与负向漂移；jsdom 无布局（rect 全 0）时自然为 false。
 */
function isAnchorOutOfTopRegion(
  anchor: HTMLElement,
  scroller: HTMLElement,
): boolean {
  const scrollerRect = scroller.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const offset = anchorRect.top - scrollerRect.top;
  if (!Number.isFinite(offset)) return false;
  const viewport =
    scroller.clientHeight > 0
      ? scroller.clientHeight
      : typeof window !== "undefined"
        ? window.innerHeight
        : 0;
  if (viewport <= 0) return false;
  const topMin = -Math.max(48, Math.round(viewport * 0.1));
  const topMax = Math.max(120, Math.round(viewport * 0.3));
  return offset < topMin || offset > topMax;
}

/** #3423 真机取证探针：仅 DEV 输出到统一日志，不随生产包输出噪音。 */
function logDocxJump(message: string, data?: unknown): void {
  if (!import.meta.env.DEV) return;
  log.info("DocxViewer", `[docx-jump] ${message}`, data);
}

/**
 * #3425/#3438 真机取证探针：分片挂载耗时 / 字节 / 触发来源 / 三段分解。
 *
 * 33MB docx 滚动周期性卡顿的两条根因（视口片同步挂载阻塞主线程、data-URI 图片
 * 同步解码）在 headless 不复现，真机证据只能靠 DEV 打点。格式固定为
 * `[docx-perf] MOUNT slice=N duration=Xms bytes=Y trigger=... ipcMs=.. syncMs=.. layoutMs=..`，
 * duration 在挂载 bookkeeping（高度 / 占位 / 滚动补偿 / 结构属性）之后输出，覆盖
 * render + insert + 高度测量的完整主线程占用；#3438 追加 ipcMs（异步等待
 * invoke / 缓存）/ syncMs（主线程同步渲染或缓存重放）/ layoutMs（强制布局）。
 * #3473：首挂不再同步量高（layoutMs 恒 0），改报 `MEASURE {slice,duration,delta}`。
 */
function logDocxPerf(message: string, data?: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  log.info("DocxViewer", `[docx-perf] ${message}`, data);
}

/**
 * #3457 真机取证探针：晚到 units 的锚点补齐与跳转重试。
 * BACKFILL 记录每次 backfill 后各已挂载片的锚点数（判断「units 已到但片仍缺
 * 锚点」的竞态）；JUMP_RETRY 记录跳转重试的 key / 片 / 第几次尝试。
 */
function logDocxAnchor(message: string, data?: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  log.info("DocxViewer", `[docx-anchor] ${message}`, data);
}

/** body 内容相对 scroller 内容顶部的偏移（scroller === body 时为 0）。 */
function bodyOffsetInScroller(
  scroller: HTMLElement,
  body: HTMLElement,
  bodyRect?: DOMRectReadOnly,
): number {
  if (scroller === body) return 0;
  const bodyTop = (bodyRect ?? body.getBoundingClientRect()).top;
  const scrollerTop = scroller.getBoundingClientRect().top;
  return Math.max(0, bodyTop - scrollerTop + scroller.scrollTop);
}

/**
 * #3476 片 0 自身内容高度：片 0 宿主是 body 本体，其矩形覆盖整篇（高度 = 全篇
 * 内容），不能当片 0 高度用（#3473 移除了 recordSliceHeight(container,0) 后
 * sliceHeightsRef 缺片 0 → estimateSliceHeight 对片 1..N 的估算严重偏小 →
 * 延迟测量补 12k–18k px 并补偿滚动 = 大幅跳动）。
 *
 * 取「片 1 占位 / 宿主相对 body 顶的实测顶」作为片 0 内容高度（与 #3453
 * readDomSliceRects 的几何口径一致：片 0 高 = 第一片子片顶）。片 1 尚未挂载 /
 * 无占位时返回 null（保持旧估算，不猜）。
 */
function measureSlice0Height(body: HTMLElement): number | null {
  // #3529：片 1 宿主 / 占位是 body 直接子元素，只遍历该层。
  const slice1 = directSliceChildren(body, 1)[0];
  if (!slice1) return null;
  const bodyTop = body.getBoundingClientRect().top;
  const top = slice1.getBoundingClientRect().top - bodyTop;
  if (!Number.isFinite(top) || top <= 0) return null;
  return Math.round(top);
}

/**
 * 估算未挂载片高度（D1）：优先用该片实测值；无实测时用已挂载片的
 * 平均块高（总实测高度 / 总块数）乘该片块数；无任何实测时回退 1 屏高。
 */
function estimateSliceHeight(
  heights: Map<number, number>,
  manifest: DocxStreamManifest,
  slice: DocxStreamSliceInfo,
  fallbackHeight: number,
): number {
  const measured = heights.get(slice.index);
  if (measured !== undefined && measured > 0) return measured;
  let totalHeight = 0;
  let totalBlocks = 0;
  for (const candidate of manifest.slices) {
    const height = heights.get(candidate.index);
    if (height === undefined || height <= 0) continue;
    totalHeight += height;
    totalBlocks += Math.max(1, candidate.blockCount);
  }
  if (totalBlocks === 0 || totalHeight <= 0) return fallbackHeight;
  const avgBlockHeight = totalHeight / totalBlocks;
  const blocks = Math.max(1, slice.blockCount);
  return Math.max(1, Math.round(blocks * avgBlockHeight));
}

// 会话级只读缓存（#2947）：同一文件二次打开跳过字节 + 结构两次 IPC，
// 直接进渲染。按路径 FIFO 限 4 条，关页签 / 重启即失效。
const docxCache = new Map<string, DocxCacheEntry>();
const DOCX_CACHE_LIMIT = 4;

// 预览体积上限（#2998 / #3041）：与 Rust 端 MAX_ZIP_FILE_BYTES 对齐。超过此体积的
// docx 解压后 XML 可达数十 MB，docx-preview 在渲染进程内会 OOM，故取字节前
// 先用 get_file_info 拦截，给出可读提示而不是渲染崩溃。上限 16MB → 64MB 后，
// 33MB docx（document.xml 45.7MB）不再被拒；表格版面信息已移出前端二次解析
// （#3042），33MB 打开不再有前端 2.2s 的重复解析开销。
const DOCX_PREVIEW_MAX_BYTES = 64 * 1024 * 1024;

/** 把未知异常归一为可读文案：Error 取 message，字符串原样，其余 String()。 */
function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  return String(e);
}

/** #3507 测试专用：组件把内部高度表 ref 注册到这里，供测试构造非零 delta 重挂。 */
const docxHeightTablesRef: {
  heights: { current: Map<number, number> } | null;
  layout: { current: Map<number, number> } | null;
} = { heights: null, layout: null };

export const __docxTestHooks = {
  clearCache: () => docxCache.clear(),
  getCacheEntry: (path: string): DocxCacheEntry | undefined =>
    docxCache.get(path),
  /**
   * #3507 测试专用：组件把内部高度表注册到这里，测试直接写片实测 / 布局高度，
   * 构造「占位高度 != 已存实测高度」的缓存重挂场景（真机上占位按实测建，delta
   * 恒 0；这里用于验证补偿分支仍按 #3375 口径在贴底 / 片在视口上方时调整
   * scrollTop）。
   */
  setSliceHeightsForTests: (
    index: number,
    measured: number,
    layout: number,
  ): void => {
    docxHeightTablesRef.heights?.current.set(index, measured);
    docxHeightTablesRef.layout?.current.set(index, layout);
  },
  /** 仅供测试观察 HTML 缓存状态（#3394 T3）。 */
  getSliceHtmlCacheSize: () => sliceHtmlCache.size,
  /** 仅供测试断言缓存条目记录的 blob: 地址（#3500 所有权语义）。 */
  getSliceHtmlCacheBlobUrls: (): string[] =>
    Array.from(sliceHtmlCache.values()).flatMap((entry) => entry.blobUrls),
  getSliceHtmlCacheKeys: (): string[] => Array.from(sliceHtmlCache.keys()),
  getSliceHtmlCacheEntryBlobUrls: (key: string): string[] | undefined =>
    sliceHtmlCache.get(key)?.blobUrls,
  cacheSliceHtml: (
    filePath: string | null,
    index: number,
    hash: string,
    host: HTMLElement,
  ): void => cacheSliceHtml(filePath, index, hash, host),
  refreshSliceHtmlCacheAfterUnits: (
    filePath: string | null,
    index: number,
    host: HTMLElement,
    manifest: DocxStreamManifest,
    units: DocxStructureUnit[],
    anchorCount: number,
  ): void =>
    refreshSliceHtmlCacheAfterUnits(
      filePath,
      index,
      host,
      manifest,
      units,
      anchorCount,
    ),
  clearSliceHtmlCache: () => {
    // #3500 / #3516：清空缓存即废弃所有重放 HTML。条目里的 blob: 地址先转入
    // pending 再 prune：仍被活跃 DOM（已挂载片 / 片 0）引用的地址必须保留，
    // 否则清缓存瞬间仍在显示的图片会破图；无 DOM 引用的立即释放。
    for (const entry of sliceHtmlCache.values()) {
      for (const url of entry.blobUrls) pendingBlobUrls.add(url);
    }
    sliceHtmlCache.clear();
    prunePendingBlobUrls();
  },
};

// 分片净化 HTML 缓存（#3374 / #3394 T3，D4）：回滚重挂已访问片时跳过取字节 +
// renderDocxSlice（renderAsync + DOMPurify 全量重跑），直接插回上次净化后的 HTML。
// key = (filePath, sliceIndex, 片内块 contentHash 拼接)：filePath 是文档身份，
// 缺它则两份内容恰好相同的文档会互相串用片产物（A 的片 1 HTML 被 B 命中）；
// 片内块 hash 判定同一文档内片内容是否变化。上限 LRU 8 片（每片数百 KB，上界
// 数 MB，计入首帧稳态预算，见 design D4 Risks）。
const SLICE_HTML_CACHE_LIMIT = 8;

interface SliceHtmlCacheEntry {
  /**
   * 净化后的最终 innerHTML：锚点 / 标题标记 / 表格版面 / 主题色 / 编号 offset
   * 均在净化之后写入，已序列化进 HTML，命中时直接重放即可，无需再补结构属性。
   */
  html: string;
  /**
   * #3500：该 HTML 引用的 `blob:` 图片地址（去重）。缓存命中重放时这些 URL
   * 必须仍然有效，故只在条目被驱逐 / 覆盖 / 清空时释放；卸载片不释放（缓存
   * 可能再命中重放同一 HTML）。
   */
  blobUrls: string[];
}

/**
 * #3516：待释放的 Blob URL 集合。
 *
 * 缓存条目被驱逐 / 覆盖 / 清空时，其 blob: 地址可能仍被活跃 DOM（已挂载片、
 * 片 0）或其它缓存条目引用。立即 revoke 会让仍在显示的 `<img>` 变成破图
 * （#3516 现象：图片先破后恢复）。故先入 `pendingBlobUrls`，等引用真正消失
 * 时再由 `prunePendingBlobUrls()` 释放。
 */
const pendingBlobUrls = new Set<string>();

/**
 * #3516：释放 `pendingBlobUrls` 中已无任何引用的 Blob URL。
 *
 * 「在用」= 任一缓存条目的 `blobUrls` ∪ 当前 `document` 内所有 `img[src^="blob:"]`。
 * 仍被引用的一律保留在 pending，等引用消失后的下一次 prune 释放。守卫非浏览器
 * 环境（document / querySelectorAll 缺失）时退化为「无 DOM 引用」，直接释放。
 */
function prunePendingBlobUrls(): void {
  if (pendingBlobUrls.size === 0) return;
  const inUse = new Set<string>();
  for (const entry of sliceHtmlCache.values()) {
    for (const url of entry.blobUrls) inUse.add(url);
  }
  if (typeof document !== "undefined" && document.querySelectorAll) {
    for (const img of document.querySelectorAll('img[src^="blob:"]')) {
      const src = img.getAttribute("src");
      if (src) inUse.add(src);
    }
  }
  for (const url of Array.from(pendingBlobUrls)) {
    if (inUse.has(url)) continue;
    pendingBlobUrls.delete(url);
    revokeBlobUrls([url]);
  }
}

/**
 * #3500 / #3516：从缓存条目集合里移除指定键，并把其 Blob URL 转入待释放集合。
 *
 * #3516 起不再直接 revoke：被驱逐条目的地址可能仍被活跃 DOM 引用（LRU 驱逐
 * 发生在图片密集的片仍挂载时即打断其 `<img>`）。统一走「入 pending → prune」
 * 延迟释放，引用消失时才真正 revoke。`preserve` 保留旧语义用于测试断言与
 * 内部调用方的显式豁免，但释放动作本身已延迟。
 */
function dropSliceHtmlCacheEntry(
  key: string | undefined,
  preserve?: ReadonlySet<string>,
): void {
  if (key === undefined) return;
  const entry = sliceHtmlCache.get(key);
  if (!entry) return;
  sliceHtmlCache.delete(key);
  const urls =
    preserve === undefined || preserve.size === 0
      ? entry.blobUrls
      : entry.blobUrls.filter((u) => !preserve.has(u));
  for (const url of urls) pendingBlobUrls.add(url);
  prunePendingBlobUrls();
}

// 片内容指纹：块区间 + 每块 contentHash（Rust 结构层已算好的 sha256 短哈希）。
// 文档改动 → 块 hash 变 → miss；未改 → 命中。
function sliceContentHash(
  units: DocxStructureUnit[],
  slice: DocxStreamSliceInfo,
): string {
  const start = slice.blockIndexStart;
  const end = start + slice.blockCount;
  let out = `${slice.blockIndexStart}:${slice.blockCount}`;
  for (const u of units) {
    if (u.blockIndex < start || u.blockIndex >= end) continue;
    out += `|${u.blockIndex}:${u.contentHash}`;
  }
  return out;
}

const sliceHtmlCache = new Map<string, SliceHtmlCacheEntry>();

function sliceHtmlCacheKey(
  filePath: string | null,
  index: number,
  hash: string,
): string {
  return `${filePath ?? ""}#${index}:${hash}`;
}

/** #3529：该片在当前 units 指纹下是否已缓存（挂载前命中判定 / idle 预取跳过共用）。 */
function isSliceCached(
  filePath: string | null,
  index: number,
  slice: DocxStreamSliceInfo,
  units: DocxStructureUnit[],
): boolean {
  return sliceHtmlCache.has(
    sliceHtmlCacheKey(filePath, index, sliceContentHash(units, slice)),
  );
}

// 卸载的片进入「待重挂」状态，是缓存的主要服务对象：把它的条目移到 LRU 尾部，
// 避免回滚重挂时已被后续片挤出（回滚命中是缓存的核心价值）。
function touchSliceHtmlCache(filePath: string | null, index: number): void {
  const prefix = `${filePath}#${index}:`;
  const matched: Array<[string, SliceHtmlCacheEntry]> = [];
  for (const [key, entry] of sliceHtmlCache) {
    if (key.startsWith(prefix)) matched.push([key, entry]);
  }
  for (const [key, entry] of matched) {
    sliceHtmlCache.delete(key);
    sliceHtmlCache.set(key, entry);
  }
}

function cacheSliceHtml(
  filePath: string | null,
  index: number,
  hash: string,
  host: HTMLElement,
): void {
  // innerHTML 重放经 HTML 解析器规范化（table 补 tbody / 非法嵌套重排）。首次
  // 挂载的 DOM 是 docx-preview 直接 createElement 的产物（无 tbody），若直接
  // 缓存其 innerHTML，重放后会与首次不一致。这里先规范化一次，使缓存与重放
  // 处于同一 DOM 形态（幂等），保证命中恢复与首次渲染逐字节一致。
  host.innerHTML = host.innerHTML;
  // #3500：条目记录 blob: 地址，驱逐 / 覆盖 / 清空时据此释放。规范化只重排
  // DOM 结构，img.src 原样保留，故此处收集即最终条目引用的地址。
  const newUrls = collectBlobUrls(host);
  const entry: SliceHtmlCacheEntry = {
    html: host.innerHTML,
    blobUrls: newUrls,
  };
  const key = sliceHtmlCacheKey(filePath, index, hash);
  // 覆盖同键条目时，旧条目与本条目共享同一 host 的 blob: 地址，只释放真正失效的。
  dropSliceHtmlCacheEntry(key, new Set(newUrls));
  sliceHtmlCache.set(key, entry);
  while (sliceHtmlCache.size > SLICE_HTML_CACHE_LIMIT) {
    const oldest = sliceHtmlCache.keys().next().value;
    dropSliceHtmlCacheEntry(oldest);
  }
}

/**
 * #3476：units 就绪后刷新该片的 HTML 缓存条目。
 *
 * 缓存键含片内块 contentHash（由 units 计算）。若条目以「无 units」的指纹写入
 * （首帧 units 未就绪），其键与当前 units 指纹不同；这里按当前 units 重算键，
 * 把已补锚点的 innerHTML 写回去，使后续命中直接拿到带锚点的 HTML，跳过回退重放。
 * 旧的「无 units」指纹条目一并删除，避免残留在 LRU 里占位。
 *
 * 已存在「当前指纹且 HTML 带锚点」的条目时跳过序列化（避免对已正确缓存的片
 * 反复做 innerHTML 规范化 / 重写，大 DOM 上这是同步长任务）。片 0 常驻 body，
 * 不参与重挂命中，同样跳过。
 */
function refreshSliceHtmlCacheAfterUnits(
  filePath: string | null,
  index: number,
  host: HTMLElement,
  manifest: DocxStreamManifest,
  units: DocxStructureUnit[],
  anchorCount: number,
): void {
  if (index === 0) return;
  if (anchorCount <= 0) return;
  const slice = manifest.slices[index];
  if (!slice) return;
  const hash = sliceContentHash(units, slice);
  const key = sliceHtmlCacheKey(filePath, index, hash);
  const prefix = `${filePath ?? ""}#${index}:`;
  // 旧指纹条目与当前 host 是同一渲染产物，共享同一批 blob: 地址；只释放不再被
  // host 引用的那些，活跃 DOM 与即将写入的新条目才不会被打断。
  const liveUrls = new Set(collectBlobUrls(host));
  for (const [k] of Array.from(sliceHtmlCache.entries())) {
    if (k !== key && k.startsWith(prefix)) {
      dropSliceHtmlCacheEntry(k, liveUrls);
    }
  }
  const existing = sliceHtmlCache.get(key);
  if (existing && existing.html.includes("data-biaoyue-anchor")) return;
  cacheSliceHtml(filePath, index, hash, host);
}

function cacheDocx(path: string, entry: DocxCacheEntry): void {
  docxCache.delete(path);
  docxCache.set(path, entry);
  while (docxCache.size > DOCX_CACHE_LIMIT) {
    const oldest = docxCache.keys().next().value;
    if (oldest === undefined) break;
    docxCache.delete(oldest);
  }
}

export default function DocxViewer({
  filePath,
  sessionKey,
  active = true,
}: DocxViewerProps) {
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const unitsRef = useRef<DocxStructureUnit[]>([]);
  const [outline, setOutline] = useState<DocxOutlineEntry[]>([]);
  const [showOutline, setShowOutline] = useState(true);
  const [activeOutlineKey, setActiveOutlineKey] = useState<string | null>(null);
  /** 大纲跳转等待挂载的目标块 key（挂载完成后消费并滚动）。 */
  const pendingOutlineKeyRef = useRef<string | null>(null);
  /** 等待挂载的目标片号（#3423）：窗口收敛 / 过期判定按片号钉住 pending。 */
  const pendingSliceIndexRef = useRef<number | null>(null);
  /** 当前大纲跳转的落位状态（#3423）：窗口钉住 + 邻片优先 + 有界复核。 */
  const activeJumpRef = useRef<OutlineJumpState | null>(null);
  /**
   * #3457 跳转重试定时器：目标片已挂载但锚点缺失（units 晚到 / 对位未成）时，
   * 首次 applyUnits 后仍缺 → 80ms 后重试一次。新跳转 / 切文件时清掉，避免旧
   * 重试把新文档的片滚走。
   */
  const jumpRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** #3457 跳转重试序号：每次 jumpToOutline 递增，定时器回调据此判断是否已过期。 */
  const jumpRetryTokenRef = useRef(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const pendingBytes = useRef<Uint8Array | null>(null);
  const slice0UnitsRef = useRef<DocxStructureUnit[] | null>(null);
  const renderChain = useRef<Promise<void>>(Promise.resolve());
  const renderToken = useRef(0);
  const [renderTick, setRenderTick] = useState(0);
  const manifestRef = useRef<DocxStreamManifest | null>(null);
  // 片 1+ 的样式写入离屏容器（#3160）：docx-preview 每次 renderAsync 都会清空并
  // 重写传入的 styleContainer；写到活动样式表会让已挂载的全部片做一次全量样式
  // 重算。各片 styles.xml / numbering / theme 一致，片 0 的样式已覆盖全部片。
  const sliceStyleHostRef = useRef<HTMLDivElement | null>(null);
  // 片 0 样式快照（#3393 T2）：片 0 渲染后抓下 styleContainer 的 CSS 文本，片 1+
  // 经 cachedStylesHtml 复用，跳过 docx-preview 每片 ~190KB CSS 重生成（#3374 P0）。
  // 切文件（filePath 变化）时清空，避免跨文档复用。
  const sliceStyleSnapshotRef = useRef<string | null>(null);
  const sliceQueueRef = useRef<number[]>([]);
  const sliceMountingRef = useRef(false);
  /** 已失败片不再重试（否则每次激活都重挂同一片，无限失败循环）。 */
  const sliceFailedRef = useRef<Set<number>>(new Set());
  /** 片失败重试计数（#3423）：每片最多自动重试 1 次，仍失败才进 sliceFailed。 */
  const sliceRetryRef = useRef<Map<number, number>>(new Map());
  const idleCancelRef = useRef<(() => void) | null>(null);
  /**
   * #3425 空闲预取调度器的独立取消句柄。
   * 不能复用 idleCancelRef：队列推进（scheduleIdle(pumpSliceQueue)）也用它，
   * pause() 若一并取消会让持续交互期间队列推进永久停摆（resumeTimer 被反复
   * 清，不再有补调度），目标 ±1 邻片挂载不出来。
   */
  const idleLookaheadCancelRef = useRef<(() => void) | null>(null);
  const interactionPauseRef = useRef(false);
  const mountedRef = useRef<Set<number>>(new Set());
  /** #3201：激活恢复的延迟定时器（隐藏 / 卸载 / 路径切换时清掉）。 */
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 滚动命中的视口片：插到队首并标优先，绕过交互暂停立即挂载（#3203；#3201 曾改为同受门禁）。 */
  const prioritySliceRef = useRef<number | null>(null);
  /**
   * 本次挂载的触发来源（#3425 探针）：scroll-priority（视口/IO 标优先）/
   * idle（空闲调度）/ jump（大纲跳转重挂）/ cache（命中 HTML 缓存）。
   * mountSlice 入口采样，探针随挂载行输出。
   */
  const mountTriggerRef = useRef<string>("idle");
  /**
   * #3425 有界空闲预取：单个空闲周期内已调度的预取片数（上限 2，#3457 从 4 回退）。
   * 交互事件（pause()）清零并取消已调度的空闲回调，故连续滚动不会累积成
   * 无界续排；新空闲周期重新获得 2 片额度。
   */
  const idlePrefetchCountRef = useRef(0);
  /**
   * #3500 / #3516 片 0（body 本体，不进 sliceHtmlCache）引用的 `blob:` 图片地址。
   * 切文件 / 卸载（load effect cleanup）时先转入 pending，待容器清空、DOM 引用
   * 消失后再由 prune 释放；`replaceChildren()` 前同样先入 pending，避免旧文档
   * blob: 永久驻留，也不在 DOM 仍引用时打断显示。
   */
  const slice0BlobUrlsRef = useRef<string[]>([]);
  /** #3438 滚动静默标记：滚动事件后 quiet 窗口内为 true，期间禁止启动挂载。 */
  const scrollingRef = useRef(false);
  /** #3438 滚动静默定时器句柄（清 / 重排 quiet 窗口）。 */
  const scrollQuietTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  /**
   * #3425 空闲预取在途片集合：挂载完成时据此豁免窗口过期丢弃。
   * 不能复用 mountTriggerRef（它会被 onScroll 的 scroll-priority 覆盖），
   * 故独立记录「本次挂载是否来自空闲预取」。
   */
  const idlePrefetchSetRef = useRef<Set<number>>(new Set());
  // ── 视口虚拟化窗口（docx-viewport-virtualization D1）──────────────────────
  // 窗口 `[start, end]`（含端点）内的片保留真实 DOM；窗口外的片卸载为占位。
  // 窗口大小 ±1 片（共 3 片），以视口中心片为基准。
  const virtualWindowRef = useRef<{ start: number; end: number } | null>(null);
  /** 片实测高度（卸载后写占位，重挂后高度不跳）。 */
  const sliceHeightsRef = useRef<Map<number, number>>(new Map());
  /**
   * 每片当前在布局中的高度（已挂载=实测；占位=占位高度），与 DOM 滚动几何一致。
   * 视口窗口按它映射（#3375），避免占位→实测高度变化把用户推离底部。
   */
  const sliceLayoutRef = useRef<Map<number, number>>(new Map());
  /** 占位 DOM 节点（用于 IntersectionObserver 检测重挂时机）。 */
  const placeholderRefs = useRef<Map<number, HTMLElement>>(new Map());
  /** 已卸载、等待重挂的片（滚动到占位附近时优先挂载）。 */
  const remountQueueRef = useRef<number[]>([]);
  /** 已挂载片的 IntersectionObserver（rootMargin 200%，提前 2 屏触发）。 */
  const sliceObserverRef = useRef<IntersectionObserver | null>(null);
  /** 结构单元（锚点/表格版面/大纲）晚到时就地补齐已挂载片；由 backfillStructure 同步。 */
  const backfillStructureRef = useRef<() => boolean>(() => false);
  /**
   * #3457 晚到 units 的后续补偿定时器：units 到达时片 1 可能正在挂载中，
   * 挂载完成时 units 尚未就绪 → 该片缺锚点。首次 backfill 后再排 120ms / 400ms
   * 两次有界补偿，覆盖「挂载完成时 units 刚到」的竞态。切文件 / 卸载时清掉。
   */
  const anchorBackfillTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>(
    [],
  );
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);
  const setBodyNode = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      attachContainer(node);
    },
    [attachContainer],
  );

  // 片 0 首帧渲染 + 启动后续片渐现（viewer-stream-open #3088，1.2）。
  // 渲染任务串行排在 renderChain 上：路径切换时旧任务先收尾并清理自己的 DOM，
  // 新任务随后才落盘，避免并发渲染互相覆盖。
  // 大纲由 Rust 结构层 units 纯数据派生（D3 / P1-3）：不扫描 DOM，故不受
  // 视口虚拟化卸载影响，始终覆盖全文档标题。units 就绪 / 变化时重算。
  const rebuildOutline = useCallback(() => {
    try {
      setOutline(
        buildOutlineFromUnits(unitsRef.current).map((e) => ({
          key: e.key,
          level: e.level,
          text: e.text,
        })),
      );
    } catch (e: unknown) {
      log.warn("DocxViewer", "构建 docx 大纲失败", e);
      setOutline([]);
    }
  }, []);

  // 把已就绪的结构单元应用到某一片（锚点 + 表格版面）；units 未就绪时无操作。
  const applyUnitsToSliceElement = useCallback(
    (el: HTMLElement, index: number): void => {
      const manifest = manifestRef.current;
      const units = unitsRef.current;
      if (!manifest || units.length === 0) return;
      const slice = manifest.slices[index];
      if (!slice) return;
      const sliceUnits = unitsForSlice(units, slice);
      applyDocxTableInfo(el, sliceUnits);
      applyDocxAnchors(el, sliceUnits);
      markDocxHeadingNodes(el, sliceUnits);
    },
    [],
  );

  /**
   * #3476 分块异步版：与 `applyUnitsToSliceElement` 同一组逻辑，但按块让出主线程。
   * 用于「缓存 HTML 缺锚点」的回退路径——旧同步实现在 33MB 文档上约 300ms 长任务
   * （真机 cache-hit MOUNT duration 286–429ms 而 syncMs 仅 12–29ms 的未计时缺口）。
   * 返回耗时（ms），供挂载探针把这段工作计入 syncMs。
   */
  const applyUnitsToSliceElementAsync = useCallback(
    async (el: HTMLElement, index: number): Promise<number> => {
      const manifest = manifestRef.current;
      const units = unitsRef.current;
      if (!manifest || units.length === 0) return 0;
      const slice = manifest.slices[index];
      if (!slice) return 0;
      const sliceUnits = unitsForSlice(units, slice);
      const start = typeof performance !== "undefined" ? performance.now() : 0;
      await applyUnitsToSliceElementChunked(el, sliceUnits);
      return typeof performance !== "undefined"
        ? Math.round(performance.now() - start)
        : 0;
    },
    [],
  );

  // 结构单元可能晚于首帧到达：给已挂载的各片补锚点 / 表格版面 / 大纲。
  // 幂等：先到先补、后到再补都不重复出错；仅当片 0 已挂载后生效。
  // 返回是否真的做了补齐（units / 容器 / 片 0 就绪），供 #3457 排后续补偿。
  const backfillStructure = useCallback((): boolean => {
    const container = containerRef.current;
    const manifest = manifestRef.current;
    const units = unitsRef.current;
    if (!container || !manifest || units.length === 0) return false;
    if (!mountedRef.current.has(0)) return false;
    const anchors: Record<string, number> = {};
    for (const slice of manifest.slices) {
      if (!mountedRef.current.has(slice.index)) continue;
      const el =
        slice.index === 0
          ? container
          : container.querySelector<HTMLElement>(
              `.docx-slice[data-slice="${slice.index}"]`,
            );
      if (!el) continue;
      applyUnitsToSliceElement(el, slice.index);
      const anchorCount = el.querySelectorAll("[data-biaoyue-anchor]").length;
      anchors[String(slice.index)] = anchorCount;
      // #3476：该片若曾因 units 未就绪被缓存（HTML 缺锚点），现在 units 已补齐
      // 且锚点已写入 DOM —— 用当前 units 指纹重写缓存条目，后续命中即带锚点，
      // 不再走 ~300ms 的回退重放。
      refreshSliceHtmlCacheAfterUnits(
        filePath,
        slice.index,
        el,
        manifest,
        units,
        anchorCount,
      );
    }
    rebuildOutline();
    // #3457 探针：每次补齐后各已挂载片的锚点数，用于判断「units 已到但片仍缺
    // 锚点」的竞态（0 = 对位失败或 units 区间不覆盖该片）。
    logDocxAnchor("BACKFILL", {
      slices: Object.keys(anchors),
      anchors,
    });
    return true;
  }, [applyUnitsToSliceElement, filePath, rebuildOutline]);

  useEffect(() => {
    backfillStructureRef.current = backfillStructure;
  }, [backfillStructure]);

  // #3507：把高度表注册给测试钩子（模块级 __docxTestHooks 无法访问组件 ref）。
  useEffect(() => {
    docxHeightTablesRef.heights = sliceHeightsRef;
    docxHeightTablesRef.layout = sliceLayoutRef;
  }, []);

  /** #3457：清掉在途的跳转重试（新跳转 / 切文件 / 卸载）。 */
  const clearJumpRetry = useCallback(() => {
    jumpRetryTokenRef.current += 1;
    if (jumpRetryTimerRef.current !== null) {
      clearTimeout(jumpRetryTimerRef.current);
      jumpRetryTimerRef.current = null;
    }
  }, []);

  // #3423：结束一次大纲跳转（清定时器 / 释放窗口钉住）。expected 用于避免
  // 旧跳转的定时器误清新跳转。
  const finishActiveJump = useCallback((expected?: OutlineJumpState) => {
    const jump = activeJumpRef.current;
    if (!jump || (expected && jump !== expected)) return;
    if (jump.checkTimer !== null) {
      clearTimeout(jump.checkTimer);
      jump.checkTimer = null;
    }
    if (jump.fallbackTimer !== null) {
      clearTimeout(jump.fallbackTimer);
      jump.fallbackTimer = null;
    }
    activeJumpRef.current = null;
  }, []);

  // #3423：开启新跳转状态；取消上一次的待挂目标与定时器。
  const beginActiveJump = useCallback(
    (key: string, sliceIndex: number, targetMounted: boolean) => {
      finishActiveJump();
      clearJumpRetry();
      pendingOutlineKeyRef.current = null;
      pendingSliceIndexRef.current = null;
      const jump: OutlineJumpState = {
        token: renderToken.current,
        key,
        sliceIndex,
        targetMounted,
        corrected: false,
        checkTimer: null,
        fallbackTimer: null,
      };
      activeJumpRef.current = jump;
      return jump;
    },
    [clearJumpRetry, finishActiveJump],
  );

  // #3423：落位复核（有界一次）。目标片与 ±1 邻片都挂载完成后，若锚点被邻片
  // 挂载 / 高度变化推离视口顶部区域，补滚一次即收手；不循环。
  const verifyJumpLanding = useCallback(
    (jump: OutlineJumpState, force: boolean) => {
      if (activeJumpRef.current !== jump) return;
      if (jump.token !== renderToken.current) {
        finishActiveJump(jump);
        return;
      }
      if (!jump.targetMounted) return;
      if (
        !force &&
        !isJumpWindowSettled(
          manifestRef.current,
          mountedRef.current,
          sliceFailedRef.current,
          jump.sliceIndex,
        )
      ) {
        return;
      }
      const container = containerRef.current;
      if (!container) {
        finishActiveJump(jump);
        return;
      }
      const scroller = scrollAncestorOf(container);
      let anchor = findAnchorInSlice(container, jump.sliceIndex, jump.key);
      if (!anchor) {
        // 目标片已挂但锚点缺失（units 晚到 / 对位未成）：补一次结构属性再滚。
        const host =
          jump.sliceIndex === 0
            ? container
            : container.querySelector<HTMLElement>(
                `.docx-slice[data-slice="${jump.sliceIndex}"]`,
              );
        if (host && !jump.corrected) {
          jump.corrected = true;
          applyUnitsToSliceElement(host, jump.sliceIndex);
          anchor = findAnchorInSlice(container, jump.sliceIndex, jump.key);
          if (anchor) scrollToOutlineKeyRef.current(jump.key);
        }
        logDocxJump("VERIFY", {
          key: jump.key,
          slice: jump.sliceIndex,
          anchor: anchor ? "hit" : "miss",
          corrected: jump.corrected,
        });
        finishActiveJump(jump);
        return;
      }
      let anchorOffset = Math.round(
        anchor.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top,
      );
      if (!jump.corrected && isAnchorOutOfTopRegion(anchor, scroller)) {
        jump.corrected = true;
        logDocxJump("RECORRECT", {
          key: jump.key,
          slice: jump.sliceIndex,
          anchorOffset,
          scrollTop: Math.round(scroller.scrollTop),
        });
        scrollToOutlineKeyRef.current(jump.key);
        anchor = findAnchorInSlice(container, jump.sliceIndex, jump.key);
        anchorOffset = anchor
          ? Math.round(
              anchor.getBoundingClientRect().top -
                scroller.getBoundingClientRect().top,
            )
          : anchorOffset;
      }
      logDocxJump("VERIFY", {
        key: jump.key,
        slice: jump.sliceIndex,
        anchor: "hit",
        anchorOffset,
        scrollTop: Math.round(scroller.scrollTop),
        corrected: jump.corrected,
      });
      finishActiveJump(jump);
    },
    [applyUnitsToSliceElement, finishActiveJump],
  );

  const scheduleJumpVerify = useCallback(
    (jump: OutlineJumpState, delay: number) => {
      if (activeJumpRef.current !== jump) return;
      if (jump.checkTimer !== null) clearTimeout(jump.checkTimer);
      jump.checkTimer = setTimeout(() => {
        jump.checkTimer = null;
        verifyJumpLanding(jump, false);
      }, delay);
    },
    [verifyJumpLanding],
  );

  const armJumpFallback = useCallback(
    (jump: OutlineJumpState) => {
      if (activeJumpRef.current !== jump || jump.fallbackTimer !== null) return;
      jump.fallbackTimer = setTimeout(() => {
        jump.fallbackTimer = null;
        verifyJumpLanding(jump, true);
      }, 2000);
    },
    [verifyJumpLanding],
  );

  /**
   * #3457：目标片已挂载但锚点缺失时的有界重试。首次 applyUnits 后锚点仍缺，
   * 80ms 后重试一次（units 可能刚到 / 对位未成）；重试后仍缺才回退片顶。
   * token 过期（新跳转 / 切文件）即放弃，避免旧重试滚走新文档。
   */
  const armJumpAnchorRetry = useCallback(
    (key: string, sliceIndex: number, token: number, attempt: number) => {
      if (jumpRetryTimerRef.current !== null) {
        clearTimeout(jumpRetryTimerRef.current);
      }
      jumpRetryTimerRef.current = setTimeout(() => {
        jumpRetryTimerRef.current = null;
        if (jumpRetryTokenRef.current !== token) return;
        const container = containerRef.current;
        if (!container) return;
        const host =
          sliceIndex === 0
            ? container
            : container.querySelector<HTMLElement>(
                `.docx-slice[data-slice="${sliceIndex}"]`,
              );
        if (host) applyUnitsToSliceElement(host, sliceIndex);
        const anchor = host
          ? findAnchorInSlice(container, sliceIndex, key)
          : null;
        logDocxAnchor("JUMP_RETRY", {
          key,
          slice: sliceIndex,
          attempt,
          anchor: anchor ? "hit" : "miss",
        });
        // #3457：统一经 scrollToOutlineKey 滚动——命中则滚到锚点；重试仍缺
        // （或片已卸载）则由其既有回退落到片顶，恢复原路径行为。
        scrollToOutlineKeyRef.current(key);
        const jump = activeJumpRef.current;
        if (jump && jump.key === key && jump.sliceIndex === sliceIndex) {
          scheduleJumpVerify(jump, 0);
        }
      }, 80);
    },
    [applyUnitsToSliceElement, scheduleJumpVerify],
  );

  /**
   * #3438 探针：layoutMs 记录点。recordSliceHeight 会读 getBoundingClientRect
   * 强制同步布局，是主线程同步开销的一部分；传入非空 out 时把耗时（ms）写回。
   */
  const recordSliceHeight = useCallback(
    (el: HTMLElement, index: number, out?: { layoutMs: number }): void => {
      const start =
        out && typeof performance !== "undefined" ? performance.now() : 0;
      const height = el.getBoundingClientRect().height;
      if (height > 0) {
        sliceHeightsRef.current.set(index, height);
        sliceLayoutRef.current.set(index, height);
      }
      if (out && typeof performance !== "undefined") {
        out.layoutMs = Math.round(performance.now() - start);
      }
    },
    [],
  );

  /**
   * #3473 延迟高度测量：首挂不再同步读 getBoundingClientRect（真机 83–273ms
   * 的强制整片布局，卡住滚动 / 停手）。首帧用占位 / 旧高度先挂上，测量排到
   * 绘制之后（rAF 优先，回退 setTimeout 0），有界、切文件 / token 变化 / 卸载
   * 时清掉。
   */
  const pendingMeasureRef = useRef<
    Map<number, { timer: ReturnType<typeof setTimeout>; raf: number | null }>
  >(new Map());
  /**
   * #3476 片 0 延迟测量的重试状态：片 0 高度取「片 1 顶 − body 顶」，必须等
   * 片 1 的占位 / 宿主已插入 DOM 才能测。首帧渲染时片 1 尚未挂载，测量会返回
   * null（无效）；此时按 50ms 间隔重试（上限 20 次 = 1s），片 1 挂载后即测到，
   * 避免过早用旧几何（片 1 未就位时量到错误高度）触发滚动补偿把片 1 推走。
   */
  const slice0MeasureRetryRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    raf: number | null;
    attempts: number;
  }>({ timer: null, raf: null, attempts: 0 });
  /**
   * #3476：片 0 高度是否已测过。首测只是把缺失的片 0 高度补上（修正占位估算），
   * 此时若按 #3375 补偿滚动，会把用户刚预滚 / 跳转到的位置推走（真机即「点大纲
   * 后视图上跳」）。故首测只写高度、不补偿滚动；后续真实高度变化才补偿。
   */
  const slice0HeightMeasuredRef = useRef(false);

  const cancelPendingMeasure = useCallback((index?: number) => {
    const pending = pendingMeasureRef.current;
    if (pending.size === 0) return;
    const cancelOne = (i: number) => {
      const entry = pending.get(i);
      if (!entry) return;
      clearTimeout(entry.timer);
      if (entry.raf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(entry.raf);
      }
      pending.delete(i);
    };
    if (index === undefined) {
      for (const key of Array.from(pending.keys())) cancelOne(key);
      return;
    }
    cancelOne(index);
  }, []);

  /**
   * 高度变化时的滚动补偿（#3375）：片在视口上方或贴底时才动 scrollTop，
   * 否则用户正在看的位置会被高度差推走。挂载期与 #3473 延迟测量回调共用。
   */
  const compensateScrollForHeight = useCallback(
    (index: number, oldHeight: number, newHeight: number): void => {
      const delta = newHeight - oldHeight;
      if (delta === 0) return;
      const container = containerRef.current;
      if (!container) return;
      const scroller = scrollAncestorOf(container);
      const bodyTop = bodyOffsetInScroller(scroller, container);
      const sliceTop = sliceOffset(sliceLayoutRef.current, index);
      const prevScrollTop = scroller.scrollTop;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      const atBottom = maxScroll - prevScrollTop <= 2;
      const aboveViewport = sliceTop + oldHeight <= prevScrollTop - bodyTop + 1;
      if (atBottom || aboveViewport) {
        scroller.scrollTop = Math.max(0, prevScrollTop + delta);
      }
    },
    [],
  );

  /**
   * 排一次延迟测量：`measure` 在绘制后执行，返回实测高度（0 / NaN 视为无效）。
   * 同一片重复排期时先清掉前一次，避免叠加。
   */
  const scheduleSliceMeasure = useCallback(
    (index: number, measure: () => number): void => {
      const token = renderToken.current;
      cancelPendingMeasure(index);
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let raf: number | null = null;
      const clearPending = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (raf !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(raf);
          raf = null;
        }
        pendingMeasureRef.current.delete(index);
      };
      const run = () => {
        // rAF 与兜底超时二选一：先到者兑现，后到者必须成为空操作，避免
        // 同一片测两次 / 补偿两次。
        if (done) return;
        done = true;
        clearPending();
        if (token !== renderToken.current) return;
        const start =
          typeof performance !== "undefined" ? performance.now() : 0;
        const prev = sliceLayoutRef.current.get(index) ?? 0;
        const height = measure();
        if (typeof performance !== "undefined") {
          logDocxPerf("MEASURE", {
            slice: index,
            duration: Math.round(performance.now() - start),
            delta: Math.round(height - prev),
          });
        }
        if (!Number.isFinite(height) || height <= 0) return;
        sliceHeightsRef.current.set(index, height);
        sliceLayoutRef.current.set(index, height);
        if (prev === height) return;
        compensateScrollForHeight(index, prev, height);
      };
      // rAF 优先（绘制后测量）；同时排一个 50ms 有界超时兜底——rAF 在后台
      // 标签页 / WKWebView 节流时可能迟迟不触发，超时保证高度终会被修正。
      if (typeof requestAnimationFrame === "function") {
        raf = requestAnimationFrame(run);
      }
      timer = setTimeout(run, 50);
      pendingMeasureRef.current.set(index, { timer, raf });
    },
    [cancelPendingMeasure, compensateScrollForHeight],
  );

  const observePlaceholder = useCallback((placeholder: HTMLElement) => {
    sliceObserverRef.current?.observe(placeholder);
  }, []);

  /** #3476：清掉片 0 高度测量的重试定时器与 rAF（切文件 / 卸载）。 */
  const cancelSlice0MeasureRetry = useCallback(() => {
    const retry = slice0MeasureRetryRef.current;
    if (retry.timer !== null) {
      clearTimeout(retry.timer);
      retry.timer = null;
    }
    if (retry.raf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(retry.raf);
      retry.raf = null;
    }
    retry.attempts = 0;
  }, []);

  /**
   * #3476 片 0 高度测量：片 1 占位 / 宿主就位后按「片 1 顶 − body 顶」量片 0
   * 自身内容高度（非 body 整篇高）。片 1 未就位时按 50ms 重试（上限 20 次），
   * 避免首帧过早测量拿到旧几何、触发滚动补偿把片 1 占位推走。
   */
  const scheduleSlice0Measure = useCallback(() => {
    const token = renderToken.current;
    cancelSlice0MeasureRetry();
    const body = containerRef.current;
    const manifestAtStart = manifestRef.current;
    if (!body || !manifestAtStart || manifestAtStart.slices.length <= 1) {
      return;
    }
    const retry = slice0MeasureRetryRef.current;
    const attempt = () => {
      if (token !== renderToken.current) return;
      if (retry.timer !== null) {
        clearTimeout(retry.timer);
        retry.timer = null;
      }
      if (retry.raf !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(retry.raf);
      }
      retry.raf = null;
      const start = typeof performance !== "undefined" ? performance.now() : 0;
      const height = measureSlice0Height(body);
      if (height === null) {
        // 片 1 尚未挂载：有界重试，等占位 / 宿主就位。
        if (retry.attempts >= 20) return;
        retry.attempts += 1;
        retry.timer = setTimeout(attempt, 50);
        return;
      }
      retry.attempts = 0;
      const prev = sliceLayoutRef.current.get(0) ?? 0;
      if (typeof performance !== "undefined") {
        logDocxPerf("MEASURE", {
          slice: 0,
          duration: Math.round(performance.now() - start),
          delta: Math.round(height - prev),
        });
      }
      sliceHeightsRef.current.set(0, height);
      sliceLayoutRef.current.set(0, height);
      const firstMeasure = !slice0HeightMeasuredRef.current;
      slice0HeightMeasuredRef.current = true;
      // #3476：用片 0 实测均块高重估 1..N 占位高度。占位在 #3473 后只能拿到
      // 1 屏 fallback（片 0 高度缺失 → estimateSliceHeight 无均块高），不重估
      // 则延迟测量仍会补 12k–18k px 并补偿滚动。校正排在首帧渲染后的 rAF 内
      // （不阻塞渲染主链）；已实测片/已挂载片不覆盖。
      const manifestNow = manifestRef.current;
      if (manifestNow && firstMeasure) {
        const fallback =
          typeof window !== "undefined" ? Math.round(window.innerHeight) : 800;
        for (const [idx, placeholder] of placeholderRefs.current) {
          if (idx <= 0) continue;
          const measured = sliceHeightsRef.current.get(idx);
          if (measured !== undefined && measured > 0) continue;
          const slice = manifestNow.slices[idx];
          if (!slice) continue;
          const next = Math.max(
            1,
            Math.round(
              estimateSliceHeight(
                sliceHeightsRef.current,
                manifestNow,
                slice,
                fallback,
              ),
            ),
          );
          if (next === (sliceLayoutRef.current.get(idx) ?? 0)) continue;
          placeholder.style.height = `${next}px`;
          sliceLayoutRef.current.set(idx, next);
        }
      }
      if (prev === height) return;
      // 片 0 首测是补缺（#3473 移除同步量高后 prev=0，并不代表片 0 在视口
      // 上方）：若补偿会把 scrollTop 加上片 0 高度、把文档顶离视口，故只写
      // 高度不补偿；后续真实高度变化才按 #3375 补偿。
      if (firstMeasure) return;
      compensateScrollForHeight(0, prev, height);
    };
    // 首帧绘制后先试一次（rAF 优先，50ms 超时兜底）。
    if (typeof requestAnimationFrame === "function") {
      retry.raf = requestAnimationFrame(attempt);
    }
    retry.timer = setTimeout(attempt, 50);
  }, [cancelSlice0MeasureRetry, compensateScrollForHeight]);

  const makeSlicePlaceholder = useCallback(
    (index: number): HTMLElement | null => {
      const manifest = manifestRef.current;
      const slice = manifest?.slices[index];
      if (!slice) return null;
      const fallback =
        typeof window !== "undefined" ? Math.round(window.innerHeight) : 800;
      const measured = sliceHeightsRef.current.get(index);
      const prior = sliceLayoutRef.current.get(index);
      const height =
        measured !== undefined && measured > 0
          ? measured
          : prior !== undefined && prior > 0
            ? prior
            : estimateSliceHeight(
                sliceHeightsRef.current,
                manifest,
                slice,
                fallback,
              );
      const rounded = Math.max(1, Math.round(height));
      sliceLayoutRef.current.set(index, rounded);
      const placeholder = document.createElement("div");
      placeholder.className = "docx-slice-placeholder";
      placeholder.setAttribute("data-slice", String(index));
      placeholder.style.height = `${rounded}px`;
      placeholderRefs.current.set(index, placeholder);
      return placeholder;
    },
    [],
  );

  // 大文档给窗口外每一片先建高度占位，整篇高度与滚动比例从首帧起就稳定。
  const ensureVirtualPlaceholders = useCallback(() => {
    const container = containerRef.current;
    const manifest = manifestRef.current;
    if (!container || !manifest) return;
    if (manifest.slices.length <= VIRTUAL_WINDOW_FULL_LIMIT) return;
    for (const slice of manifest.slices) {
      if (slice.index === 0) continue;
      if (mountedRef.current.has(slice.index)) continue;
      if (sliceFailedRef.current.has(slice.index)) continue;
      if (placeholderRefs.current.has(slice.index)) continue;
      // #3529：只查直接子元素，不再 querySelectorAll 全树。
      if (directSliceChildren(container, slice.index).length > 0) {
        continue;
      }
      const placeholder = makeSlicePlaceholder(slice.index);
      if (!placeholder) continue;
      insertSliceHost(container, placeholder, slice.index);
      observePlaceholder(placeholder);
    }
  }, [makeSlicePlaceholder, observePlaceholder]);

  const cancelQueuedSlice = useCallback((index: number) => {
    const queue = sliceQueueRef.current;
    const at = queue.indexOf(index);
    if (at >= 0) queue.splice(at, 1);
    if (prioritySliceRef.current === index) prioritySliceRef.current = null;
  }, []);

  // 片 0 是首帧锚点，常驻；其余片卸载为已测 / 估算高度占位（D1）。
  const unmountSlice = useCallback(
    (index: number) => {
      if (index === 0) return;
      const container = containerRef.current;
      if (!container) return;
      cancelQueuedSlice(index);
      // #3529：只遍历直接子元素（片宿主 / 占位），不再 querySelectorAll 全树。
      const host = directSliceChildren(container, index).find((el) =>
        el.classList.contains("docx-slice"),
      );
      if (!host) {
        mountedRef.current.delete(index);
        return;
      }
      sliceObserverRef.current?.unobserve(host);
      // #3473：该片即将卸载，未兑现的延迟测量不得再改高度 / 补偿滚动。
      cancelPendingMeasure(index);
      // 卸载前记录实测高度：占位高度 = 实测（delta 0），重挂不跳。
      const hostHeight = host.getBoundingClientRect().height;
      if (hostHeight > 0) {
        sliceHeightsRef.current.set(index, hostHeight);
        sliceLayoutRef.current.set(index, hostHeight);
      }
      const placeholder = makeSlicePlaceholder(index);
      if (placeholder) {
        host.replaceWith(placeholder);
        observePlaceholder(placeholder);
      } else {
        host.remove();
      }
      // #3516：host 已移出 DOM，其引用的 blob: 若不再被缓存 / 其它 DOM 引用，
      // 此时 prune 释放；仍被缓存条目（待重挂命中）引用的保留。
      prunePendingBlobUrls();
      mountedRef.current.delete(index);
      touchSliceHtmlCache(filePath, index);
      if (!remountQueueRef.current.includes(index)) {
        remountQueueRef.current.push(index);
      }
    },
    [
      cancelPendingMeasure,
      cancelQueuedSlice,
      filePath,
      makeSlicePlaceholder,
      observePlaceholder,
    ],
  );

  // 占位保留到真实 DOM 渲染成功后才移除，避免挂载期间高度塌陷 / 滚动跳动。
  const remountSlice = useCallback((index: number) => {
    if (index === 0) return;
    if (mountedRef.current.has(index)) return;
    if (sliceFailedRef.current.has(index)) return;
    const queue = sliceQueueRef.current;
    const at = queue.indexOf(index);
    if (at >= 0) queue.splice(at, 1);
    queue.unshift(index);
    prioritySliceRef.current = index;
    // #3425 探针：IO 触发的窗口内重挂按视口优先计。
    mountTriggerRef.current = "scroll-priority";
    pumpSliceQueueRef.current();
  }, []);

  // 窗口管理：按视口中心片收敛到 ±1，窗口外卸载、窗口内缺的按距视口远近入队（D1）。
  const reconcileVirtualWindow = useCallback(
    (center: number, first?: number, last?: number) => {
      const manifest = manifestRef.current;
      if (!manifest || manifest.slices.length <= 1) return;
      if (!mountedRef.current.has(0)) return;
      if (renderToken.current === 0) return;
      // #3423：pending 大纲目标片存在时窗口钉在目标片 ±1，忽略视口中心估算。
      // 程序化预滚 / 邻片挂载补偿会触发 onScroll，按估算高度反推中心会把目标片
      // 挤出窗口并 cancel / 过期弃单，跳转静默失效。钉住后窗口与目标同生命周期。
      const pendingKey = pendingOutlineKeyRef.current;
      const rawPinned =
        pendingSliceIndexRef.current ??
        activeJumpRef.current?.sliceIndex ??
        (pendingKey
          ? sliceIndexForKey(manifest, unitsRef.current, pendingKey)
          : null);
      const pinned =
        rawPinned !== null &&
        manifest.slices.length > VIRTUAL_WINDOW_FULL_LIMIT &&
        rawPinned >= 0 &&
        rawPinned < manifest.slices.length
          ? rawPinned
          : null;
      const target =
        pinned !== null
          ? virtualWindowAround(pinned, manifest.slices.length)
          : virtualWindowAround(center, manifest.slices.length, first, last);
      virtualWindowRef.current = target;
      for (const slice of manifest.slices) {
        const inWindow =
          slice.index >= target.start && slice.index <= target.end;
        if (inWindow) continue;
        cancelQueuedSlice(slice.index);
        if (mountedRef.current.has(slice.index)) {
          unmountSlice(slice.index);
        }
      }
      // 小文档沿用既有逐片预取；大文档只挂当前窗口内的片。
      if (manifest.slices.length <= VIRTUAL_WINDOW_FULL_LIMIT) return;
      const missing: number[] = [];
      for (let i = target.start; i <= target.end; i += 1) {
        if (mountedRef.current.has(i)) continue;
        if (sliceFailedRef.current.has(i)) continue;
        if (sliceQueueRef.current.includes(i)) continue;
        missing.push(i);
      }
      if (missing.length === 0) return;
      // 待重挂片（曾在缓存里、刚出窗）优先于从未挂载的新片：回滚时先恢复
      // 已访问片，命中缓存后再挂新片，避免新片把待重挂片挤出 LRU 缓存。
      // #3423：跳转期间目标片必须排在邻片之前，整窗（目标 ±1）同一优先级挂载。
      const remounting = remountQueueRef.current;
      const sortCenter = pinned ?? center;
      missing.sort((a, b) => {
        if (pinned !== null) {
          if (a === pinned && b !== pinned) return -1;
          if (b === pinned && a !== pinned) return 1;
        }
        const ra = remounting.includes(a) ? 0 : 1;
        const rb = remounting.includes(b) ? 0 : 1;
        if (ra !== rb) return ra - rb;
        const da = Math.abs(a - sortCenter);
        const db = Math.abs(b - sortCenter);
        return da - db || a - b;
      });
      for (const i of missing) sliceQueueRef.current.push(i);
      prioritySliceRef.current = missing[0];
      // #3425 探针：窗口收敛 / 大纲跳转的整窗挂载按视口优先计。
      mountTriggerRef.current = "scroll-priority";
      pumpSliceQueueRef.current();
    },
    [cancelQueuedSlice, unmountSlice],
  );

  // 观察已挂载片：离开视口超过窗口 → 卸载；占位进入 → 按窗口优先重挂。
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          const index = Number(el.getAttribute("data-slice"));
          if (!Number.isInteger(index)) continue;
          const isPlaceholder = el.classList.contains("docx-slice-placeholder");
          if (isPlaceholder) {
            // 占位进入视口只重挂「窗口内」的片；窗口由布局高度 onScroll /
            // 大纲跳转驱动，IO 不得反抢窗口（#3382：旧占位回调曾把窗口拉回旧
            // 位置并 cancel 掉刚排队的远片，导致大纲点击无反应）。
            if (
              entry.isIntersecting &&
              !mountedRef.current.has(index) &&
              !sliceFailedRef.current.has(index)
            ) {
              const window = virtualWindowRef.current;
              if (window && index >= window.start && index <= window.end) {
                remountSlice(index);
              }
            }
          } else if (!entry.isIntersecting) {
            const window = virtualWindowRef.current;
            // 窗口未初始化（尚未滚动收敛）时不卸载：否则打开时视口外的片
            // 会被 IO 立刻卸载，窗口永远建立不起来。
            if (window === null) continue;
            const outside = index < window.start || index > window.end;
            if (outside) unmountSlice(index);
          }
        }
      },
      { root: null, rootMargin: "200% 0px" },
    );
    sliceObserverRef.current = observer;
    return () => {
      observer.disconnect();
      sliceObserverRef.current = null;
    };
  }, [filePath, remountSlice, unmountSlice]);

  const mountSlice = useCallback(
    async (index: number) => {
      const container = containerRef.current;
      const styleContainer = styleRef.current;
      const manifest = manifestRef.current;
      if (!container || !styleContainer || !manifest) return;
      const slice: DocxStreamSliceInfo | undefined = manifest.slices[index];
      if (!slice) return;
      if (mountedRef.current.has(index)) return;
      const token = renderToken.current;
      if (token === 0) return;
      sliceMountingRef.current = true;
      // #3425/#3438 探针：入口采样触发来源 + 起始时间；duration 在 bookkeeping
      // 后输出。#3438 增加 ipcMs（异步等待）/ syncMs（主线程同步）/ layoutMs
      // （强制布局）三段分解，真机日志才能区分「等 IPC」与「真卡主线程」。
      const perfStart =
        typeof performance !== "undefined" ? performance.now() : 0;
      const perfTrigger = mountTriggerRef.current;
      let ipcMs = 0;
      let syncMs = 0;
      // #3473 起首挂不再同步量高；延迟测量另报 MEASURE 探针。#3507：缓存命中
      // 重挂的滚动补偿改用 DOM 变更前捕获的几何做算术，layoutMs 只含捕获读取
      // （预期 ~0–3ms），不再被补偿的强制布局读取抬高。
      let layoutMs = 0;
      let compensateMs = 0;
      // #3476 缓存命中路径的分段计时：真机 cache-hit MOUNT duration 286–429ms
      // 而 syncMs 仅 12–29ms，~300ms 同步工作未计时。逐段计时定位元凶。
      let insertHostMs = 0;
      let innerHtmlMs = 0;
      let anchorCheckMs = 0;
      let placeholderRemoveMs = 0;
      let fallbackUnitsMs = 0;
      let bytes: Uint8Array | null = null;
      let host: HTMLElement | null = null;
      let didFallback = false;
      // #3476：锚点存在性检查也计时（querySelectorAll 对刚重放的大 DOM 可能不便宜）。
      const countAnchors = (el: HTMLElement): number => {
        const s = typeof performance !== "undefined" ? performance.now() : 0;
        const n = el.querySelectorAll("[data-biaoyue-anchor]").length;
        if (typeof performance !== "undefined") {
          anchorCheckMs += Math.round(performance.now() - s);
        }
        return n;
      };
      // 命中缓存时不再取字节 / 不渲染，只插回缓存 HTML 并重放结构属性；后续
      // 挂载 bookkeeping（高度 / 占位 / 滚动补偿 / pending）与常规路径一致。
      let cached: SliceHtmlCacheEntry | null = null;
      // #3446：本次挂载在「取字节之前」是否已命中缓存。缓存命中无 await，不受
      // 在途抢占影响；只有真取字节（await invoke）的挂载才需要让位给跳转 / 滚动。
      const cacheHitBeforeIpc = isSliceCached(
        filePath,
        index,
        slice,
        unitsRef.current,
      );
      try {
        // 补偿前置：占位高度（#3375 补偿口径由 compensateScrollForHeight 统一计算）。
        const oldHeight = sliceLayoutRef.current.get(index) ?? 0;
        // #3507：滚动补偿几何必须在任何 DOM 变更之前捕获。#3473 把 #3375 的补偿
        // 收敛进 compensateScrollForHeight 后，缓存命中重挂会在 host.innerHTML
        // 重放 / 占位移除之后再读 scrollHeight / getBoundingClientRect，强制
        // WKWebView 对刚重放的整片 DOM 做完整布局（真机 layoutMs==compensateMs
        // 42–194ms，每隔几秒一次）。#3375 原实现在 DOM 变更前捕获（已稳定布局，
        // 读取近乎免费），补偿用算术完成。这里恢复该口径：插入宿主 / 写 innerHTML
        // / 移除占位之前先抓状态，缓存命中分支只吃捕获值，不再读几何。
        const captureStart =
          typeof performance !== "undefined" ? performance.now() : 0;
        const scroller = scrollAncestorOf(container);
        const prevScrollTop = scroller.scrollTop;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        const atBottom = maxScroll - prevScrollTop <= 2;
        const bodyTop = bodyOffsetInScroller(scroller, container);
        const sliceTop = sliceOffset(sliceLayoutRef.current, index);
        const aboveViewport =
          sliceTop + oldHeight <= prevScrollTop - bodyTop + 1;
        if (typeof performance !== "undefined") {
          // 捕获在已稳定布局上读取，预期 ~0–3ms；并入 layoutMs 便于真机核对。
          layoutMs += Math.round(performance.now() - captureStart);
        }
        const insertStart =
          typeof performance !== "undefined" ? performance.now() : 0;
        host = document.createElement("div");
        const sliceHost = host;
        sliceHost.className = "docx-slice";
        insertSliceHost(container, sliceHost, index);
        // #3500：图片懒加载 / 异步解码完成时重排该片测量，让 #3375 滚动几何补偿
        // 跟上图片撑开的实际高度。事件在 host 移除时随之失效，无需清理。
        const onImgLoad = (): void => {
          if (token !== renderToken.current) return;
          if (!sliceHost.isConnected) return;
          scheduleSliceMeasure(
            index,
            () => sliceHost.getBoundingClientRect().height,
          );
        };
        sliceHost.addEventListener("docx-slice-img-load", onImgLoad);
        if (typeof performance !== "undefined") {
          insertHostMs = Math.round(performance.now() - insertStart);
          syncMs += insertHostMs;
        }
        const sliceUnits = unitsForSlice(unitsRef.current, slice);
        const renderedWithUnits = sliceUnits.length > 0;
        const hash = sliceContentHash(unitsRef.current, slice);
        const hit = sliceHtmlCache.get(
          sliceHtmlCacheKey(filePath, index, hash),
        );
        if (hit) {
          cached = hit;
          // #3425 探针：命中缓存的重挂按 cache 计（不跑 render，duration 应显著低）。
          mountTriggerRef.current = "cache";
          const syncStart =
            typeof performance !== "undefined" ? performance.now() : 0;
          host.innerHTML = hit.html;
          // data-slice 是片容器契约属性，常规路径由 renderDocxSlice 在净化后
          // 补回；缓存命中不跑渲染，必须显式补回，否则片容器无法被窗口 / 占位
          // 选择器识别（重挂会静默失效）。
          host.setAttribute("data-slice", String(index));
          if (typeof performance !== "undefined") {
            innerHtmlMs = Math.round(performance.now() - syncStart);
            syncMs += innerHtmlMs;
          }
        } else {
          const ipcStart =
            typeof performance !== "undefined" ? performance.now() : 0;
          const buffer = await invoke<ArrayBuffer>("docx_stream_slice", {
            path: filePath,
            index,
            blockIndexStart: slice.blockIndexStart,
            blockCount: slice.blockCount,
          });
          if (token !== renderToken.current) return;
          bytes = new Uint8Array(buffer);
          if (typeof performance !== "undefined") {
            ipcMs += Math.round(performance.now() - ipcStart);
          }
          // #3446：IPC 等待结束后、同步渲染开始前做「在途抢占」检查。单挂载槽
          // （sliceMountingRef）在 await 期间一直被占用，期间用户点击大纲 / 开始
          // 滚动都无法启动自己的挂载；等 IPC 回来再跑 100–385ms 同步渲染，目标片
          // 只能干等 → 真机 33MB docx 点大纲后约 1.2s 黑屏。这里主动让路。
          if (!cacheHitBeforeIpc && sliceMountingRef.current) {
            const pendingKeyNow = pendingOutlineKeyRef.current;
            const pendingSliceNow = pendingSliceIndexRef.current;
            const pendingTargetNow = pendingKeyNow
              ? sliceIndexForKey(
                  manifestRef.current,
                  unitsRef.current,
                  pendingKeyNow,
                )
              : null;
            // a. 已有 pending 跳转目标且不是本片：丢弃本次挂载，立即续排目标片。
            const preemptByJump =
              pendingSliceNow !== null &&
              pendingSliceNow !== index &&
              pendingTargetNow !== index;
            // b. 后台（idle）预取在 IPC 等待期间用户开始滚动 / 交互：丢弃本次
            // 挂载，不跑同步渲染，避免滚动途中主线程被 100–385ms 渲染卡住。
            const preemptByScroll =
              perfTrigger === "idle" &&
              (scrollingRef.current || interactionPauseRef.current);
            if (preemptByJump || preemptByScroll) {
              host.remove();
              logDocxJump(preemptByJump ? "ABORT_JUMP" : "ABORT_SCROLL", {
                slice: index,
                trigger: perfTrigger,
                pendingSlice: pendingSliceNow ?? "null",
                ipcMs,
              });
              if (preemptByJump) {
                // 目标片必须立刻开始挂载：finally 释放挂载槽后马上续排队列
                // （目标片已在队列中，由 jumpToOutline / reconcile 插入）。
                void Promise.resolve().then(() => pumpSliceQueueRef.current());
              } else {
                // 额度不永久消耗：回退一片额度，quiet 窗口结束的新空闲周期可重试。
                idlePrefetchCountRef.current = Math.max(
                  0,
                  idlePrefetchCountRef.current - 1,
                );
                idlePrefetchSetRef.current.delete(index);
                // 重新入队，remountQueue 的既有语义（unmountSlice 亦如此）会把它
                // 排在「从未挂载的新片」之前，quiet 结束后由 lookahead 重试。
                if (
                  !sliceQueueRef.current.includes(index) &&
                  !remountQueueRef.current.includes(index)
                ) {
                  remountQueueRef.current.push(index);
                }
              }
              return;
            }
          }
          if (!sliceStyleHostRef.current) {
            sliceStyleHostRef.current = document.createElement("div");
          }
          const sliceStyleHost =
            index === 0 ? styleContainer : sliceStyleHostRef.current;
          const renderStart =
            typeof performance !== "undefined" ? performance.now() : 0;
          await renderDocxSlice(
            bytes,
            host,
            sliceStyleHost,
            sliceUnits,
            index,
            slice.counterOffsets,
            // 片 1+ 复用片 0 样式快照（#3393 T2）：跳过 docx-preview 的 CSS 重生成。
            index === 0
              ? undefined
              : (sliceStyleSnapshotRef.current ?? undefined),
          );
          if (typeof performance !== "undefined") {
            syncMs += Math.round(performance.now() - renderStart);
          }
          if (token !== renderToken.current) {
            host.remove();
            return;
          }
          cacheSliceHtml(filePath, index, hash, host);
        }
        // #3500：渲染 / 缓存重放后给未解码图片挂一次性监听（缓存重放的是带
        // blob: src 的 HTML，同样需要几何补偿）。
        armDocxSliceImageLoad(host);
        // 过期挂载放弃（#3382）：切窗口时旧片可能已在途，渲染完成后其目标
        // 已被 cancel。此时不得插进新窗口 DOM（保留占位、不记高度、不消费
        // pending），否则 pumpSliceQueue 的 .then 仍会续排，但目标片早已出队。
        const win = virtualWindowRef.current;
        const pendingSlice = pendingSliceIndexRef.current;
        const hangingKey = pendingOutlineKeyRef.current;
        const pendingSliceForKey = hangingKey
          ? sliceIndexForKey(manifestRef.current, unitsRef.current, hangingKey)
          : null;
        const isPendingTarget =
          pendingSlice === index || pendingSliceForKey === index;
        // #3425：空闲预取片允许落在窗口外——它的价值是把渲染 / 解码挪进空闲
        // 窗口并写入片 HTML 缓存，滚到边界时命中缓存不再阻塞主线程。窗口收敛
        // 时它会被 IO 卸载，但缓存条目保留（见 unmountSlice → touchSliceHtmlCache）。
        const isIdlePrefetch = idlePrefetchSetRef.current.has(index);
        const outOfWindow =
          win !== null &&
          manifest.slices.length > VIRTUAL_WINDOW_FULL_LIMIT &&
          (index < win.start || index > win.end);
        if (outOfWindow && !isPendingTarget && !isIdlePrefetch) {
          host.remove();
          logDocxJump("EXPIRY", {
            slice: index,
            win: win ? `${win.start}..${win.end}` : "null",
            pendingSlice: pendingSlice ?? "null",
          });
          // #3423：此处不得清 pendingOutlineKeyRef —— pending 目标走上面的
          // 保留分支，普通过期片与 pending 无关；清掉会让跳转静默弃单。
          const remountAt = remountQueueRef.current.indexOf(index);
          if (remountAt >= 0) remountQueueRef.current.splice(remountAt, 1);
          idlePrefetchSetRef.current.delete(index);
          return;
        }
        if (outOfWindow && isPendingTarget) {
          // #3423：pending 目标片即使窗口意外漂移也不得弃单：保留本次挂载并
          // 把窗口钉回目标片 ±1、补齐邻片队列，目标完成后仍能滚到锚点。
          logDocxJump("KEEP_PENDING", {
            slice: index,
            win: win ? `${win.start}..${win.end}` : "null",
          });
          const pinnedWindow = virtualWindowAround(
            index,
            manifest.slices.length,
          );
          virtualWindowRef.current = pinnedWindow;
          pendingSliceIndexRef.current = index;
          for (let i = pinnedWindow.start; i <= pinnedWindow.end; i += 1) {
            if (
              i === index ||
              i === 0 ||
              mountedRef.current.has(i) ||
              sliceFailedRef.current.has(i) ||
              sliceQueueRef.current.includes(i)
            ) {
              continue;
            }
            sliceQueueRef.current.push(i);
          }
        }
        mountedRef.current.add(index);
        idlePrefetchSetRef.current.delete(index);
        sliceRetryRef.current.delete(index);
        // #3446：缓存命中重挂时若已有实测高度，直接复用、跳过强制布局。
        // recordSliceHeight 每次都读 getBoundingClientRect，强制同步布局
        // （真机 26–70ms）——缓存重挂本来就不重渲染，再搭一次布局纯属浪费。
        // 高度缺失（首次真实挂载 / 老条目）时仍走实测。
        const storedHeight = sliceHeightsRef.current.get(index);
        if (cached && storedHeight !== undefined && storedHeight > 0) {
          sliceLayoutRef.current.set(index, storedHeight);
        } else if (host) {
          // #3473：首次真实挂载（及缓存命中但无实测高度的老条目）不再同步读
          // getBoundingClientRect（真机 83–273ms 强制整片布局）。首帧沿用占位 /
          // 旧高度，测量排到绘制之后；高度差的滚动补偿在测量回调里按 #3375 口径做。
          const measuredHost = host;
          scheduleSliceMeasure(
            index,
            () => measuredHost.getBoundingClientRect().height,
          );
        }
        const placeholderStart =
          typeof performance !== "undefined" ? performance.now() : 0;
        const placeholder = placeholderRefs.current.get(index);
        if (placeholder) {
          sliceObserverRef.current?.unobserve(placeholder);
          placeholder.remove();
          placeholderRefs.current.delete(index);
        }
        if (typeof performance !== "undefined") {
          placeholderRemoveMs = Math.round(
            performance.now() - placeholderStart,
          );
          syncMs += placeholderRemoveMs;
        }
        // 缓存命中且复用已存实测高度时，占位 → 实测的高度差仍需按 #3375 补偿；
        // 其余情形由延迟测量回调补偿（见 scheduleSliceMeasure）。
        // #3507：补偿用 DOM 变更前捕获的几何做算术，不再调用
        // compensateScrollForHeight——后者会读 scrollHeight / getBoundingClientRect，
        // 在刚重放的大 DOM 上强制整片布局（真机 layoutMs==compensateMs 42–194ms）。
        if (cached && storedHeight !== undefined && storedHeight > 0) {
          if (token === renderToken.current) {
            const compStart =
              typeof performance !== "undefined" ? performance.now() : 0;
            const delta = storedHeight - oldHeight;
            if (delta !== 0 && (atBottom || aboveViewport)) {
              scroller.scrollTop = Math.max(0, prevScrollTop + delta);
            }
            if (typeof performance !== "undefined") {
              // 纯算术，预期 ~0ms；不再并入 layoutMs（无强制布局读取）。
              compensateMs = Math.round(performance.now() - compStart);
            }
          }
        }
        const remountAt = remountQueueRef.current.indexOf(index);
        if (remountAt >= 0) remountQueueRef.current.splice(remountAt, 1);
        // 缓存命中：结构属性已随 innerHTML 重放；仅当仍缺锚点（老条目 / 首帧
        // units 未就绪时缓存的条目 / 块数不等）时回退到 units 直算。
        // #3476：回退走分块异步（旧同步版在 33MB 文档约 300ms 长任务，正是
        // cache-hit MOUNT duration 286–429ms 而 syncMs 仅 12–29ms 的未计时缺口）。
        if (cached) {
          if (host && countAnchors(host) === 0) {
            didFallback = true;
            const ms = await applyUnitsToSliceElementAsync(host, index);
            fallbackUnitsMs += ms;
            syncMs += ms;
          }
        } else if (!renderedWithUnits && host) {
          // 仅当渲染时结构单元尚未就绪、渲染完成时已到达，才补锚点/表格版面。
          // 同样是「渲染后回补」路径，走分块异步避免同步长任务。
          didFallback = true;
          const ms = await applyUnitsToSliceElementAsync(host, index);
          fallbackUnitsMs += ms;
          syncMs += ms;
        }
        // 分块回退让出主线程期间用户可能切文件 / 滚出窗口：放弃后续 bookkeeping。
        if (token !== renderToken.current) return;
        if (host && !host.isConnected) return;
        // #3457：无论走哪个分支，只要 units 已就绪就必须保证本片有锚点。
        // units 晚到时本片可能已挂载完成（renderedWithUnits=false 但 units 为空
        // → 上面分支不补），或缓存命中但条目缺锚点；统一兜底一次（幂等）。
        if (host && unitsRef.current.length > 0 && countAnchors(host) === 0) {
          didFallback = true;
          const ms = await applyUnitsToSliceElementAsync(host, index);
          fallbackUnitsMs += ms;
          syncMs += ms;
          if (token !== renderToken.current) return;
          if (!host.isConnected) return;
        }
        // #3476：回退补齐后按当前 units 指纹刷新缓存，下次命中直接带锚点。
        if (didFallback && host && unitsRef.current.length > 0) {
          const manifestNow = manifestRef.current;
          if (manifestNow) {
            refreshSliceHtmlCacheAfterUnits(
              filePath,
              index,
              host,
              manifestNow,
              unitsRef.current,
              countAnchors(host),
            );
          }
        }
        // #3476：observer.observe 会强制 WKWebView 对刚重放的大块 DOM 做一次同步
        // 样式 / 布局计算（真机 cache-hit 未计时缺口的一部分）。排到绘制之后
        // （rAF 优先，回退 setTimeout 0），不阻塞挂载关键路径；卸载由 observer
        // 的 disconnect 统一处理，延迟注册不改变窗口语义。耗费单独报 OBSERVE 探针。
        const observeHost = () => {
          if (token !== renderToken.current) return;
          if (!host || !host.isConnected) return;
          const obsStart =
            typeof performance !== "undefined" ? performance.now() : 0;
          sliceObserverRef.current?.observe(host);
          const observerMs =
            typeof performance !== "undefined"
              ? Math.round(performance.now() - obsStart)
              : 0;
          logDocxPerf("OBSERVE", {
            slice: index,
            trigger: perfTrigger,
            observerMs,
          });
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(observeHost);
        } else {
          setTimeout(observeHost, 0);
        }
        // 大纲跳转等待本片挂载：挂载完成后滚到目标锚点。
        const pendingKey = pendingOutlineKeyRef.current;
        const pendingTargetSlice = pendingSliceIndexRef.current;
        const matchesPendingSlice =
          pendingTargetSlice !== null
            ? pendingTargetSlice === index
            : pendingKey
              ? sliceIndexForKey(
                  manifestRef.current,
                  unitsRef.current,
                  pendingKey,
                ) === index
              : false;
        if (pendingKey && matchesPendingSlice) {
          pendingOutlineKeyRef.current = null;
          pendingSliceIndexRef.current = null;
          let jump = activeJumpRef.current;
          if (
            !jump ||
            jump.key !== pendingKey ||
            jump.sliceIndex !== index ||
            jump.token !== token
          ) {
            jump = beginActiveJump(pendingKey, index, true);
          }
          jump.targetMounted = true;
          const anchorBefore = findAnchorInSlice(container, index, pendingKey);
          scrollToOutlineKeyRef.current(pendingKey);
          const scrollerAfter = scrollAncestorOf(container);
          const anchorAfter = findAnchorInSlice(container, index, pendingKey);
          logDocxJump("MARK", {
            key: pendingKey,
            slice: index,
            anchor: anchorBefore ? "hit" : "miss",
            scrollTop: Math.round(scrollerAfter.scrollTop),
            anchorOffset: anchorAfter
              ? Math.round(
                  anchorAfter.getBoundingClientRect().top -
                    scrollerAfter.getBoundingClientRect().top,
                )
              : null,
          });
          // #3423：目标挂载后起落位复核；等 ±1 邻片挂载完成再复核，漂移则
          // 有界补滚一次（fallback 2s 兜底，避免邻片失败/卡住时永不收尾）。
          // #3440：目标片挂载已把 prioritySliceRef 清空，邻片虽在队列却失去优先
          // 标记；若不重标，静默 / 暂停门禁会挡住它们 → 旧窗已卸载、新窗未挂，
          // 视口只剩占位 = 黑屏。这里把队列中第一个窗口内邻片重标为视口优先。
          for (const queued of sliceQueueRef.current) {
            if (
              queued !== index &&
              Math.abs(queued - index) <= VIRTUAL_WINDOW_RADIUS &&
              !mountedRef.current.has(queued)
            ) {
              prioritySliceRef.current = queued;
              break;
            }
          }
          scheduleJumpVerify(jump, 0);
          armJumpFallback(jump);
        }
        const activeJump = activeJumpRef.current;
        if (
          activeJump &&
          activeJump.token === token &&
          activeJump.targetMounted &&
          Math.abs(activeJump.sliceIndex - index) <= VIRTUAL_WINDOW_RADIUS
        ) {
          scheduleJumpVerify(activeJump, 0);
        }
        // #3425 探针：挂载 + bookkeeping 全部落定后输出，duration 覆盖
        // render/cache 重放 + insert + 高度测量 + 滚动补偿。
        // #3438：附加 ipcMs（异步等待）/ syncMs（主线程同步渲染 + 缓存重放）/
        // layoutMs（recordSliceHeight / 补偿滚动读取几何），三段均为整数 ms。
        // #3476：缓存命中路径追加 insertHostMs / innerHtmlMs / anchorCheckMs /
        // placeholderRemoveMs / fallbackUnitsMs / compensateMs 分段；observer 注册
        // 已排到绘制后，另报 OBSERVE 探针。各段并入 syncMs/layoutMs，缺口可查。
        syncMs += anchorCheckMs;
        logDocxPerf("MOUNT", {
          slice: index,
          duration: Math.round(
            (typeof performance !== "undefined" ? performance.now() : 0) -
              perfStart,
          ),
          bytes: bytes ? bytes.byteLength : null,
          trigger: perfTrigger,
          ipcMs,
          syncMs,
          layoutMs,
          insertHostMs,
          innerHtmlMs,
          anchorCheckMs,
          placeholderRemoveMs,
          fallbackUnitsMs,
          compensateMs,
        });
      } catch (e: unknown) {
        // 渲染到一半失败：移除半成品片容器，避免空白 / 残缺区块残留。
        host?.remove();
        if (token !== renderToken.current) return;
        // #3423：失败片先自动重试一次（仅一次，避免无限失败循环）；仍失败才
        // 标记 sliceFailed，并给该片占位写入可见错误态，避免永久空白。
        const retries = sliceRetryRef.current.get(index) ?? 0;
        if (retries < 1) {
          sliceRetryRef.current.set(index, retries + 1);
          if (!sliceQueueRef.current.includes(index)) {
            sliceQueueRef.current.unshift(index);
          }
          prioritySliceRef.current = index;
          // #3425 探针：失败重试沿用触发来源（视口优先 / 跳转），不新造标签。
          // finally 先清 sliceMounting，再立刻续排重试。
          void Promise.resolve().then(() => pumpSliceQueueRef.current());
          log.warn("DocxViewer", `渲染 docx 分片 ${index} 失败，重试一次`, e);
          return;
        }
        sliceFailedRef.current.add(index);
        let failedPlaceholder =
          placeholderRefs.current.get(index) ??
          container.querySelector<HTMLElement>(
            `.docx-slice-placeholder[data-slice="${index}"]`,
          );
        if (!failedPlaceholder) {
          failedPlaceholder = makeSlicePlaceholder(index);
          if (failedPlaceholder) {
            insertSliceHost(container, failedPlaceholder, index);
          }
        }
        if (failedPlaceholder) {
          failedPlaceholder.setAttribute("data-render-failed", "true");
          failedPlaceholder.textContent = "该片内容渲染失败";
          // #3423：错误态文字在占位顶部、占位本身仍是估算的整片高度（1056px 级），
          // 用户看到的是「顶部一行字 + 大片空白」。高度改为自适应 + 下限，让
          // 错误块紧凑可读；sliceLayoutRef 的布局高度不动，滚动几何不受影响。
          failedPlaceholder.style.height = "auto";
          failedPlaceholder.style.minHeight = "7.5rem";
        }
        // 目标片渲染失败：清掉指向该片的 pending 与跳转状态，避免大纲跳转卡死。
        const pendingKey = pendingOutlineKeyRef.current;
        const pendingSlice = pendingSliceIndexRef.current;
        if (
          pendingKey &&
          (pendingSlice === index ||
            sliceIndexForKey(
              manifestRef.current,
              unitsRef.current,
              pendingKey,
            ) === index)
        ) {
          pendingOutlineKeyRef.current = null;
          pendingSliceIndexRef.current = null;
          const jump = activeJumpRef.current;
          if (jump && jump.sliceIndex === index) finishActiveJump(jump);
        }
        const activeJump = activeJumpRef.current;
        if (
          activeJump &&
          activeJump.targetMounted &&
          Math.abs(activeJump.sliceIndex - index) <= VIRTUAL_WINDOW_RADIUS
        ) {
          scheduleJumpVerify(activeJump, 0);
        }
        log.warn("DocxViewer", `渲染 docx 分片 ${index} 失败，跳过该片`, e);
      } finally {
        bytes = null;
        // 旧文件的迟到片不得把新文件的挂载状态清掉。
        if (token === renderToken.current) sliceMountingRef.current = false;
      }
    },
    [
      applyUnitsToSliceElement,
      applyUnitsToSliceElementAsync,
      armJumpFallback,
      beginActiveJump,
      filePath,
      finishActiveJump,
      compensateScrollForHeight,
      makeSlicePlaceholder,
      scheduleJumpVerify,
      scheduleSliceMeasure,
    ],
  );

  const pumpSliceQueueRef = useRef<() => void>(() => {});

  /**
   * #3425 有界空闲预取：挂载成功后，若文档已虚拟化（> VIRTUAL_WINDOW_FULL_LIMIT）、
   * 存在与已挂载窗口相邻的未挂载片、且用户未交互（无交互暂停 / 无在途大纲跳转），
   * 则经 scheduleIdle 调度「一片」相邻预取。
   *
   * 硬上限 2 片 / 空闲周期（#3457 从 4 回退）：idlePrefetchCountRef 计数，交互立即
   * 取消已调度的空闲回调，额度只在停手后的新空闲周期（resume 定时器）清零（#3438）。
   * 不标 prioritySliceRef、不绕交互暂停——视口优先片仍走单槽队列优先。
   * 不复现 #3203 的「无后台续排」：那是打开后逐片挂满 33/64 片（33.4s / 1.93GB）
   * 的根因；此处把空闲时间利用起来，但用 ≤2 上限 + 交互取消把它约束成有界。
   */
  const scheduleIdleLookahead = useCallback(() => {
    if (idlePrefetchCountRef.current >= IDLE_LOOKAHEAD_LIMIT) return;
    if (interactionPauseRef.current) return;
    // #3438：滚动静默期内不调度预取（pumpSliceQueue 亦会被门禁挡住，双保险）。
    // #3440：idle 预取是后台 / 非优先挂载，静默期一律不调度。
    if (scrollingRef.current) return;
    if (sliceMountingRef.current) return;
    const jumpActive =
      (activeJumpRef.current !== null &&
        activeJumpRef.current.token === renderToken.current) ||
      pendingOutlineKeyRef.current !== null ||
      pendingSliceIndexRef.current !== null;
    if (jumpActive) return;
    const manifest = manifestRef.current;
    if (!manifest || manifest.slices.length <= VIRTUAL_WINDOW_FULL_LIMIT) {
      return;
    }
    const mounted = mountedRef.current;
    const maxMounted = Math.max(...mounted);
    // 阅读方向：已挂载窗口的最高片 + 1（文档顺序相邻）；到末片则不再预取。
    const candidate = manifest.slices.find((s) => s.index === maxMounted + 1);
    if (!candidate) return;
    if (mounted.has(candidate.index)) return;
    if (sliceFailedRef.current.has(candidate.index)) return;
    if (sliceQueueRef.current.includes(candidate.index)) return;
    // #3529：已缓存的候选不得再 idle 预取。否则该片被窗口收敛卸载后，每次
    // 停手 250ms 的新空闲周期又会从缓存把它挂回窗口外（cache-hit 重挂），
    // 下一次滚动再卸载，形成周期性主线程 / 布局抖动（真机 SS26/33MB 日志即
    // 「重复 idle cache-hit 重挂」）。缓存命中重挂本就更便宜，idle 预取的价值是
    // 「把未渲染的片挪进空闲窗口」；已缓存的片再挂一次只是 churn。
    // 注意：remountQueue 里「未缓存」的片（#3446 在途让路回退额度后推入）仍要
    // 允许 idle 预取重试，故此处只查缓存，不查 remountQueue。
    if (isSliceCached(filePath, candidate.index, candidate, unitsRef.current)) {
      // #3529 门禁命中打点（AGENTS.md：新增门禁须证明被执行）：真机日志出现
      // `IDLE_SKIP_CACHED` 即证明缓存跳过分支真的跑到，而非死代码。
      logDocxPerf("IDLE_SKIP_CACHED", { slice: candidate.index });
      return;
    }
    idlePrefetchCountRef.current += 1;
    if (idlePrefetchCountRef.current > IDLE_LOOKAHEAD_LIMIT) {
      idlePrefetchCountRef.current = IDLE_LOOKAHEAD_LIMIT;
      return;
    }
    sliceQueueRef.current.push(candidate.index);
    idlePrefetchSetRef.current.add(candidate.index);
    mountTriggerRef.current = "idle";
    idleLookaheadCancelRef.current?.();
    // #3438：lookahead 用更长静默延迟（250ms），WKWebView 回退路径不会在用户
    // 刚停手 / 滚动 quiet 刚结束时抢占主线程。
    idleLookaheadCancelRef.current = scheduleIdle(() => {
      idleLookaheadCancelRef.current = null;
      pumpSliceQueueRef.current();
    }, SLICE_IDLE_LOOKAHEAD_MS);
  }, [filePath]);

  const pumpSliceQueue = useCallback(() => {
    // 页签不可见（keep-alive 隐藏）时整体暂停：不在后台抢主线程（#3156）。
    if (!activeRef.current) return;
    // 交互暂停只挡「队列后续推进」；视口优先片（滚动近底插入）立即挂载，
    // 绕过暂停——#3203：512KB 片阻塞约 0.2s，可接受；若也等 250ms 停手，
    // 用户滚到边缘会看到空白。非优先片仍受门禁（停手后由 resume 定时器挂）。
    // #3423：pending 目标片挂载阶段整窗（目标 ±1）都按优先队列处理，绕过交互
    // 暂停门禁，避免跳转后邻片空白；落位复核阶段（targetMounted=true）不再
    // 绕过——见 jumpNeedsMount。
    // #3438：#3424 回归修复——只有 pending 目标片未挂载阶段才绕过暂停/静默门
    // 禁；落位复核阶段（targetMounted=true）用户继续滚动时不得再同步挂邻片。
    // #3440：优先判定必须早于门禁——视口优先片（prioritySliceRef，onScroll /
    // reconcile / IO 指派）与 pending 跳转承载用户当前视口，静默期不挂载会让
    // 旧窗已卸载、新窗未挂，视口只剩占位 = 黑屏。故 hasPriority 先算，门禁只
    // 挡后台 / 非优先挂载（idle 预取、队列续排）。
    const pendingJump =
      pendingOutlineKeyRef.current !== null ||
      pendingSliceIndexRef.current !== null;
    const jumpNeedsMount =
      pendingJump ||
      (activeJumpRef.current !== null &&
        activeJumpRef.current.token === renderToken.current &&
        !activeJumpRef.current.targetMounted);
    const hasPriority = prioritySliceRef.current !== null || jumpNeedsMount;
    // #3438 滚动静默门禁：滚动事件后的 quiet 窗口内不得启动「后台 / 非优先」
    // 挂载（idle 预取、队列续排），否则 WKWebView 上 300–630ms 的同步渲染直接
    // 卡住滚动。例外：视口优先片与 pending 大纲目标片——它们承载用户当前视口，
    // 且占位已预留高度，静默期不挂载不会跳动（#3440）。
    if (scrollingRef.current && !hasPriority) return;
    if (interactionPauseRef.current && !hasPriority) return;
    if (sliceMountingRef.current) return;
    let next: number | undefined;
    while (sliceQueueRef.current.length > 0) {
      const candidate = sliceQueueRef.current.shift()!;
      if (candidate === prioritySliceRef.current) {
        prioritySliceRef.current = null;
      }
      // 队列里可能残留已挂载（或正在挂载途中被重复插入）的片号：#3179 顺序补片
      // 时滚动事件会重复 unshift 下一片，这里跳过避免重复 DOM / 重复取片。
      if (mountedRef.current.has(candidate)) continue;
      next = candidate;
      break;
    }
    if (next === undefined) return;
    const token = renderToken.current;
    void mountSlice(next).then(() => {
      if (token !== renderToken.current) return;
      // 挂载期间页签被切走：不续排；切回可见由 active effect 续上。
      if (!activeRef.current) return;
      // #3203：视口驱动——挂载成功后不后台逐片续排（否则打开后仍会逐片挂满
      // 33/64 片：33.4s / 1.93GB，点击与切回被阻塞）。下一片只在滚动近底
      // （onScroll 标优先）或重新激活时预取。
      // #3425：改为「有界空闲预取」——队列空时经 scheduleIdle 预取相邻片，
      // 上限 2 片 / 空闲周期（idlePrefetchCountRef，#3457 从 4 回退），交互事件
      // （pause()）取消已调度的空闲回调，新空闲周期才清零额度（#3438）。既利用
      // 阅读空闲时间藏掉下一片挂载，又不退回 #3203 的无界续排。详见 scheduleIdleLookahead。
      // 例外：本次片失败时跳过失败片、再预取下一未挂载片，避免坏片卡住后续补齐。
      if (
        sliceQueueRef.current.length === 0 &&
        sliceFailedRef.current.has(next)
      ) {
        const manifest = manifestRef.current;
        if (manifest && manifest.slices.length <= VIRTUAL_WINDOW_FULL_LIMIT) {
          const nextUnmounted = manifest.slices.find(
            (s) =>
              s.index !== 0 &&
              !mountedRef.current.has(s.index) &&
              !sliceFailedRef.current.has(s.index) &&
              !remountQueueRef.current.includes(s.index) &&
              !sliceQueueRef.current.includes(s.index),
          );
          if (nextUnmounted) sliceQueueRef.current.push(nextUnmounted.index);
        }
      }
      // #3440：落位复核阶段（targetMounted=true）队列里可能还有目标 ±1 邻片。
      // 单槽 prioritySliceRef 会被刚挂载片出队时清空，邻片随之失去优先标记；
      // 若不重标，静默 / 暂停门禁会挡住它们 → 旧窗已卸载、新窗未挂，视口只剩
      // 占位 = 黑屏。这里每挂一片后都把队列中下一个邻片重标为视口优先。
      const jump = activeJumpRef.current;
      if (
        jump &&
        jump.token === token &&
        jump.targetMounted &&
        sliceQueueRef.current.length > 0
      ) {
        for (const queued of sliceQueueRef.current) {
          if (
            queued !== jump.sliceIndex &&
            Math.abs(queued - jump.sliceIndex) <= VIRTUAL_WINDOW_RADIUS &&
            !mountedRef.current.has(queued)
          ) {
            prioritySliceRef.current = queued;
            break;
          }
        }
      }
      if (sliceQueueRef.current.length > 0) {
        idleCancelRef.current = scheduleIdle(() => pumpSliceQueueRef.current());
      } else {
        // #3425：队列已空时尝试有界空闲预取（≤2 片 / 空闲周期，交互即取消；
        // #3457 从 4 回退）。
        scheduleIdleLookahead();
      }
    });
  }, [mountSlice, scheduleIdleLookahead]);

  useEffect(() => {
    pumpSliceQueueRef.current = pumpSliceQueue;
  }, [pumpSliceQueue]);

  // #3203：只预取「下一个未挂载片」1 片，不再把全部未挂载片一次入队，也
  // 不在挂载成功后后台续排（见 pumpSliceQueue）。后续片只在滚动近底时插队
  // 挂载（onScroll）或重新激活时再预取 1 片。
  const startSliceProgression = useCallback(() => {
    if (!activeRef.current) return;
    const manifest = manifestRef.current;
    if (!manifest || manifest.slices.length <= 1) return;
    // 视口虚拟化：大文档只挂当前窗口（由 reconcileVirtualWindow 驱动），
    // 不顺序预取窗口外片，避免破坏 ±1 窗口不变量。
    if (manifest.slices.length > VIRTUAL_WINDOW_FULL_LIMIT) return;
    const mounted = mountedRef.current;
    const nextUnmounted = manifest.slices.find(
      (s) =>
        s.index !== 0 &&
        !mounted.has(s.index) &&
        !sliceFailedRef.current.has(s.index),
    );
    if (nextUnmounted === undefined) return;
    // 追加而非覆盖：滚动近底已 unshift 的优先片必须留在队首（#3203）。
    if (!sliceQueueRef.current.includes(nextUnmounted.index)) {
      sliceQueueRef.current.push(nextUnmounted.index);
    }
    // #3446：初始窗口预取是「用户当前视口的一部分」，不是后台 idle 预取——
    // 若沿用 idle 触发标签，用户在其 IPC 在途时滚动会被在途抢占检查误中止，
    // 视口片要等滚动停手才补挂（真机即黑屏）。标为视口优先后不受抢占门禁约束。
    mountTriggerRef.current = "scroll-priority";
    idleCancelRef.current?.();
    idleCancelRef.current = scheduleIdle(() => pumpSliceQueueRef.current());
  }, []);

  const cancelSliceProgression = useCallback(() => {
    idleCancelRef.current?.();
    idleCancelRef.current = null;
    idleLookaheadCancelRef.current?.();
    idleLookaheadCancelRef.current = null;
    sliceQueueRef.current = [];
    sliceMountingRef.current = false;
    interactionPauseRef.current = false;
    prioritySliceRef.current = null;
    // #3425：切文件 / 卸载时清空空闲预取额度与在途标记，避免跨文档残留。
    idlePrefetchCountRef.current = 0;
    idlePrefetchSetRef.current.clear();
    // #3438：切文件 / 卸载时清滚动静默窗口，避免跨文档残留「禁止挂载」状态。
    scrollingRef.current = false;
    if (scrollQuietTimerRef.current) {
      clearTimeout(scrollQuietTimerRef.current);
      scrollQuietTimerRef.current = null;
    }
    if (activationTimerRef.current) {
      clearTimeout(activationTimerRef.current);
      activationTimerRef.current = null;
    }
    // #3457：清掉晚到 units 的后续补偿定时器，避免跨文档 / 卸载后仍跑。
    for (const timer of anchorBackfillTimersRef.current) clearTimeout(timer);
    anchorBackfillTimersRef.current = [];
    // #3473：清掉未兑现的延迟高度测量，避免切文件 / 卸载后仍改高度 / 补偿滚动。
    cancelPendingMeasure();
    // #3476：片 0 高度测量的有界重试同样在切文件 / 卸载时清掉。
    cancelSlice0MeasureRetry();
    clearJumpRetry();
  }, [cancelSlice0MeasureRetry, clearJumpRetry, cancelPendingMeasure]);

  // 活动态切换（keep-alive 隐藏 / 显示）：隐藏立即取消后续分片调度（在途片完成
  // 后也不再续排，见 pumpSliceQueue）；重新可见时预取下一片（#3156/#3203）。
  // #3201：重新激活先等 ~300ms 再调度——后台分片若与点击/切页签同时恢复，
  // 首片渲染会挡住这些交互（真机「点击其他文档也卡」）。
  useEffect(() => {
    if (!active) {
      idleCancelRef.current?.();
      idleCancelRef.current = null;
      if (activationTimerRef.current) {
        clearTimeout(activationTimerRef.current);
        activationTimerRef.current = null;
      }
      return;
    }
    const manifest = manifestRef.current;
    if (!manifest || manifest.slices.length <= 1) return;
    if (activationTimerRef.current) {
      clearTimeout(activationTimerRef.current);
    }
    activationTimerRef.current = setTimeout(() => {
      activationTimerRef.current = null;
      if (!activeRef.current) return;
      if (sliceQueueRef.current.some((i) => !mountedRef.current.has(i))) {
        idleCancelRef.current?.();
        idleCancelRef.current = scheduleIdle(() => pumpSliceQueueRef.current());
      } else {
        startSliceProgression();
      }
    }, 300);
    return () => {
      if (activationTimerRef.current) {
        clearTimeout(activationTimerRef.current);
        activationTimerRef.current = null;
      }
    };
  }, [active, startSliceProgression]);

  // 第二阶段：容器就位后渲染。片 0（或回退全量）走既有管线即首帧。
  const scheduleRender = useCallback(() => {
    const container = containerRef.current;
    const styleContainer = styleRef.current;
    const bytes = pendingBytes.current;
    if (!container || !styleContainer || !bytes) return;
    pendingBytes.current = null;
    const token = renderToken.current;
    const unitsForRender = slice0UnitsRef.current ?? unitsRef.current;
    const renderHadUnits = unitsForRender.length > 0;
    const isSlice = slice0UnitsRef.current !== null;
    const task = renderChain.current.then(async () => {
      if (token !== renderToken.current) return;
      try {
        await renderDocxToContainer(
          bytes,
          container,
          styleContainer,
          unitsForRender,
        );
        // DOMPurify 白名单 ALLOW_DATA_ATTR:false 会清掉渲染期写入的 data-*，
        // 片容器契约属性在净化后补回（片 0 首帧即此容器）。回退全量路径不写
        // data-slice，避免 1.2 调度把全量容器误判为片 0。
        if (isSlice) {
          container.setAttribute("data-slice", "0");
          // #3500：片 0 不进 HTML 缓存，单独跟踪其 blob: 地址，供切文件 / 卸载释放。
          slice0BlobUrlsRef.current = collectBlobUrls(container);
          const slice0 = manifestRef.current?.slices[0];
          if (slice0?.counterOffsets) {
            applySliceCounterOffsets(container, slice0.counterOffsets);
          }
          // 片 0 样式快照（#3393 T2）：抓下已写入 styleContainer 的 CSS 文本，
          // 供片 1+ 经 cachedStylesHtml 复用，跳过每片 ~190KB CSS 重生成。
          sliceStyleSnapshotRef.current =
            captureDocxStyleSnapshot(styleContainer);
          mountedRef.current.add(0);
          // #3476：片 0 高度按「自身内容」异步测量（片 1 顶 − body 顶，非 body
          // 整篇高）。#3473 移除同步 recordSliceHeight(container,0) 后
          // sliceHeightsRef 缺片 0，estimateSliceHeight 对片 1..N 的估算严重偏小，
          // 延迟测量补 12k–18k px 并补偿滚动 = 大幅跳动。排到绘制后测量（与 #3473
          // 首挂延迟量高同策略），有界、切文件 / token 变化时清掉。
          scheduleSlice0Measure();
          sliceObserverRef.current?.observe(container);
          const manifest = manifestRef.current;
          if (manifest && manifest.slices.length > VIRTUAL_WINDOW_FULL_LIMIT) {
            ensureVirtualPlaceholders();
            reconcileVirtualWindow(0);
          }
        }
      } catch (e: unknown) {
        if (token !== renderToken.current) return;
        log.warn("DocxViewer", "渲染 docx 失败", e);
        setError(errorMessage(e));
        return;
      }
      if (token !== renderToken.current) {
        container.replaceChildren();
        styleContainer.replaceChildren();
        return;
      }
      if (isSlice && !renderHadUnits && unitsRef.current.length > 0) {
        applyUnitsToSliceElement(container, 0);
      } else if (isSlice && renderHadUnits) {
        // 首帧渲染时 units 已就绪：锚点已在 renderDocxToContainer 内写好，
        // 这里补标题定位 key + 标题色标记（D3 / P1-3）。
        markDocxHeadingNodes(container, unitsForRender);
      }
      // 回退全量路径仍走 DOM 扫描（buildDocxOutline 打 data-docx-heading /
      // 编号）；流式路径 units 可能未就绪，先出空大纲，units 到达后由
      // backfillStructure 重算。
      if (isSlice) {
        rebuildOutline();
      } else {
        try {
          setOutline(buildDocxOutline(container, unitsRef.current));
        } catch (e: unknown) {
          log.warn("DocxViewer", "构建 docx 大纲失败", e);
          setOutline([]);
        }
      }
      if (isSlice) startSliceProgression();
    });
    renderChain.current = task;
  }, [
    applyUnitsToSliceElement,
    ensureVirtualPlaceholders,
    reconcileVirtualWindow,
    rebuildOutline,
    scheduleSlice0Measure,
    startSliceProgression,
  ]);

  // 第一阶段：取字节 + 结构（只读命令，无副作用）。容器此时可能尚未挂载
  // （error 态不渲染内容容器），故结果先入 ref，容器就位后由 renderTick 触发第二阶段。
  useEffect(() => {
    let cancelled = false;
    renderToken.current += 1;
    // 路径切换 / 卸载：清掉上一次渲染产物，避免旧文档残留或并发写入。
    pendingBytes.current = null;
    // #3500 / #3516：片 0 的 blob: 地址先转入 pending，replaceChildren 丢弃旧
    // DOM 后再 prune 释放，避免旧文档图片字节驻留，也不在 DOM 仍引用时打断显示。
    for (const url of slice0BlobUrlsRef.current) pendingBlobUrls.add(url);
    slice0BlobUrlsRef.current = [];
    containerRef.current?.replaceChildren();
    styleRef.current?.replaceChildren();
    prunePendingBlobUrls();
    sliceStyleSnapshotRef.current = null;
    setOutline([]);
    setActiveOutlineKey(null);
    unitsRef.current = [];
    slice0UnitsRef.current = null;
    manifestRef.current = null;
    mountedRef.current = new Set();
    sliceFailedRef.current = new Set();
    sliceRetryRef.current = new Map();
    virtualWindowRef.current = null;
    pendingOutlineKeyRef.current = null;
    pendingSliceIndexRef.current = null;
    finishActiveJump();
    sliceHeightsRef.current = new Map();
    sliceLayoutRef.current = new Map();
    slice0HeightMeasuredRef.current = false;
    placeholderRefs.current = new Map();
    remountQueueRef.current = [];
    sliceHtmlCache.clear();
    cancelSliceProgression();

    if (!filePath) {
      setError(null);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    setError(null);

    const cleanup = () => {
      cancelled = true;
      renderToken.current += 1;
      finishActiveJump();
      pendingOutlineKeyRef.current = null;
      pendingSliceIndexRef.current = null;
      cancelSliceProgression();
      // #3500 / #3516：卸载 / 切文件时片 0 的 blob: 地址转入 pending，组件已卸载、
      // DOM 引用消失，prune 随即释放。
      for (const url of slice0BlobUrlsRef.current) pendingBlobUrls.add(url);
      slice0BlobUrlsRef.current = [];
      prunePendingBlobUrls();
    };

    const cached = docxCache.get(filePath);
    if (cached) {
      unitsRef.current = cached.units;
      manifestRef.current = cached.manifest;
      slice0UnitsRef.current = cached.manifest
        ? unitsForSlice(cached.units, cached.manifest.slices[0])
        : null;
      pendingBytes.current = cached.bytes;
      setRenderTick((t) => t + 1);
      return cleanup;
    }

    void (async () => {
      let info: { size: number };
      try {
        info = await invoke<{ size: number }>("get_file_info", {
          path: filePath,
        });
      } catch (e: unknown) {
        throw new Error(`无法读取文件：${errorMessage(e)}`);
      }
      if (cancelled) return;
      if (info.size > DOCX_PREVIEW_MAX_BYTES) {
        const mb = (info.size / (1024 * 1024)).toFixed(1);
        setError(
          `文档过大（${mb} MB），超过预览上限 64 MB；请用 Word / WPS 打开`,
        );
        return;
      }
      // 结构解析（全量 units：锚点 / 表格版面 / 大纲 / 后续片区间）与流式首帧并行，
      // 首帧不等它；就绪后由 backfillStructure 给已挂载片补锚点等。
      const structurePromise = invoke<DocxStructureUnit[]>(
        "read_docx_structure_document",
        { path: filePath },
      ).then((s) => s ?? []);

      // 流式首帧（viewer-stream-open #3087/#3116）：先取轻量 manifest → 片 0 独立
      // zip 字节即首帧；不先取整份文件字节（只有回退全量时才需要）。
      let manifest: DocxStreamManifest | null = null;
      let slice0Bytes: Uint8Array | null = null;
      try {
        manifest = await invoke<DocxStreamManifest>("docx_stream_manifest", {
          path: filePath,
        });
        const slice0 = manifest.slices[0];
        if (!slice0) throw new Error("manifest 无片");
        const slice = await invoke<ArrayBuffer>("docx_stream_slice", {
          path: filePath,
          index: 0,
          blockIndexStart: slice0.blockIndexStart,
          blockCount: slice0.blockCount,
        });
        if (cancelled) return;
        slice0Bytes = new Uint8Array(slice);
      } catch (e: unknown) {
        log.warn("DocxViewer", "docx 流式切片不可用，回退全量渲染", e);
        manifest = null;
        slice0Bytes = null;
      }
      if (cancelled) return;

      if (!manifest || !slice0Bytes) {
        // 回退既有全量路径：此时才读整份字节 + 等结构解析（行为与现状一致）。
        const [bytes, nextUnits] = await Promise.all([
          fetchAssetBytes(filePath),
          structurePromise,
        ]);
        if (cancelled) return;
        unitsRef.current = nextUnits;
        slice0UnitsRef.current = null;
        manifestRef.current = null;
        cacheDocx(filePath, { bytes, units: nextUnits, manifest: null });
        pendingBytes.current = bytes;
        setRenderTick((t) => t + 1);
        return;
      }

      // 流式路径：片 0 立即渲染（slice0UnitsRef 先置空数组=片模式、暂不锚点）；
      // 结构晚到后补 units、锚点、表格版面与大纲，并刷新缓存（重开可命中完整 units）。
      slice0UnitsRef.current = [];
      manifestRef.current = manifest;
      cacheDocx(filePath, { bytes: slice0Bytes, units: [], manifest });
      pendingBytes.current = slice0Bytes;
      setRenderTick((t) => t + 1);

      const loadedManifest = manifest;
      const loadedSlice0 = slice0Bytes;
      void structurePromise
        .then((nextUnits) => {
          if (cancelled) return;
          unitsRef.current = nextUnits;
          slice0UnitsRef.current = unitsForSlice(
            nextUnits,
            loadedManifest.slices[0],
          );
          cacheDocx(filePath, {
            bytes: loadedSlice0,
            units: nextUnits,
            manifest: loadedManifest,
          });
          // #3457：units 到达时可能有片正在挂载中（其挂载完成时 units 尚未就绪，
          // 不会补锚点）。首次补齐后，再排 120ms / 400ms 两次有界补偿，让这些
          // 片在挂载完成后仍能得到锚点；否则首次打开（无 docxCache）点 4.4 前
          // 大纲会落到片顶 / 无反应。切文件 / 卸载（cleanup）时清掉定时器。
          if (backfillStructureRef.current()) {
            for (const delay of ANCHOR_BACKFILL_DELAYS) {
              const timer = setTimeout(() => {
                if (cancelled) return;
                backfillStructureRef.current();
              }, delay);
              anchorBackfillTimersRef.current.push(timer);
            }
          }
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          log.warn("DocxViewer", "docx 结构解析失败，跳过锚点/表格版面", e);
        });
    })().catch((e: unknown) => {
      if (cancelled) return;
      log.warn("DocxViewer", "渲染 docx 失败", e);
      setError(errorMessage(e));
    });

    return cleanup;
  }, [filePath, cancelSliceProgression, finishActiveJump]);

  // 第二阶段触发：renderTick 提交、容器就位后再调度渲染。
  useEffect(() => {
    if (pendingBytes.current) scheduleRender();
  }, [renderTick, scheduleRender]);

  // 滚动补片 + 交互暂停（viewer-stream-open #3088）：
  // - 用户滚到未挂载区：按滚动比例估算视口所在片，插到队列最前优先挂载；
  // - 滚动 / 输入（wheel / pointerdown / keydown / touchstart）期间暂停批量挂载，
  //   停手后恢复，避免与滚动抢主线程。
  useEffect(() => {
    const body = containerRef.current;
    if (!body) return;
    const scroller = scrollAncestorOf(body);
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;

    // #3438 滚动静默：滚动 / 触摸类事件把 quiet 窗口后延，窗口内禁止任何挂载；
    // 窗口到期清标记并恢复调度（队列里可能已有静默期积累的待挂片）。
    const noteScrollActivity = () => {
      scrollingRef.current = true;
      if (scrollQuietTimerRef.current)
        clearTimeout(scrollQuietTimerRef.current);
      scrollQuietTimerRef.current = setTimeout(() => {
        scrollQuietTimerRef.current = null;
        scrollingRef.current = false;
        pumpSliceQueueRef.current();
      }, SCROLL_QUIET_MS);
    };

    const pause = () => {
      interactionPauseRef.current = true;
      // #3438：交互即取消已调度的空闲预取回调；但额度（idlePrefetchCountRef）
      // 不再每个事件清零——否则连续滚动会不断「重置」≤2 上限，使有界约束在
      // 滚动期间失效。额度只在真正的新空闲周期（停手 250ms）归零。
      idleLookaheadCancelRef.current?.();
      idleLookaheadCancelRef.current = null;
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        interactionPauseRef.current = false;
        // #3438：新空闲周期开始才重置预取额度，重新获得 ≤2 片额度。
        idlePrefetchCountRef.current = 0;
        // #3425：停手后队列常已空（无在途挂载），pumpSliceQueue 会直接 return，
        // 故这里补一次有界空闲预取，让「新空闲周期」真正解锁 ≤2 片额度。
        if (sliceQueueRef.current.length === 0) scheduleIdleLookahead();
        else pumpSliceQueueRef.current();
      }, 250);
    };

    const onScroll = () => {
      // 任何滚动都先暂停批量推进（滚动期间不和主线程抢），停手后恢复。
      pause();
      noteScrollActivity();
      // #3529：低频诊断探针——只在本帧滚动处理 ≥8ms 时输出，用于真机判断
      // onScroll 主体（DOM 几何扫描 / 窗口收敛 / 近底预取）是否仍是卡顿瓶颈；
      // 正常帧不打。用 try/finally 覆盖所有正常路径：虚拟化大文档在
      // reconcileVirtualWindow 后提前 return，探针也必须输出（33MB 文档主体
      // 正是这条路径）。计时从 pause/noteScrollActivity 之后开始，只包围滚动处理。
      const scrollStart =
        typeof performance !== "undefined" ? performance.now() : 0;
      let rectCount = 0;
      try {
        const manifest = manifestRef.current;
        if (!manifest || manifest.slices.length <= 1) return;
        if (renderToken.current === 0) return;
        // 片 0 首帧尚未完成时只暂停，不抢首帧渲染；首帧完成后再按视口补片。
        if (!mountedRef.current.has(0)) return;
        // 视口虚拟化（D1）：按布局高度把视口几何映射到片号，收敛 ±1 窗口。
        const fallback =
          typeof window !== "undefined" ? Math.round(window.innerHeight) : 800;
        // #3453：容器矩形每帧只读一次，同时供 bodyOffset 与 DOM 片矩形使用。
        const bodyRect = body.getBoundingClientRect();
        const bodyTop = bodyOffsetInScroller(scroller, body, bodyRect);
        const viewportTop = Math.max(0, scroller.scrollTop - bodyTop);
        const viewportBottom = viewportTop + scroller.clientHeight;
        const layout = sliceLayoutRef.current;
        // #3453：优先按真实 DOM 几何映射视口片。布局高度（sliceLayoutRef）是
        // 占位估算 + 实测的混合，33MB 文档里会累积漂移（实测 ~12k px ≈ 2 片），
        // 用估算中心收敛窗口会把刚跳到的目标片挤出窗口并卸载 → 视口落在占位里
        // 只剩「加载中…」= 黑屏。DOM 几何缺失（jsdom / 元素未及）时回退旧估算。
        const domRects = readDomSliceRects(body, bodyRect);
        rectCount = domRects.length;

        const domFirst =
          sliceIndexAtDomOffset(domRects, viewportTop) ??
          sliceIndexAtOffset(manifest, layout, viewportTop, fallback);
        const domLast =
          sliceIndexAtDomOffset(
            domRects,
            Math.max(viewportTop, viewportBottom - 1),
          ) ??
          sliceIndexAtOffset(
            manifest,
            layout,
            Math.max(viewportTop, viewportBottom - 1),
            fallback,
          );
        const domCenter =
          sliceIndexAtDomOffset(
            domRects,
            viewportTop + scroller.clientHeight / 2,
          ) ??
          sliceIndexAtOffset(
            manifest,
            layout,
            viewportTop + scroller.clientHeight / 2,
            fallback,
          );
        reconcileVirtualWindow(domCenter, domFirst, domLast);
        if (manifest.slices.length > VIRTUAL_WINDOW_FULL_LIMIT) return;
        // #3179：未挂载片没有高度，不能用「已挂载高度比例 × 全文档块数」估算目标
        //（滚一点就跳到尾部片、中间永远不挂 → 空白）。改为：距底部一定屏高内
        // 就优先挂下一个未挂载片（按文档顺序），持续滚动逐片补齐，避免跳号与空白。
        // #3203：边距回到 0.6 屏高（#3201 曾放大到 1.5 屏，配合当时的全量队列；
        // 现在只预取 1 片，过大边距会让用户还没到底就白挂一片）。
        const nearBottom =
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
          Math.max(200, Math.round(scroller.clientHeight * 0.6));
        if (!nearBottom) return;
        // 虚拟化（D1）：已卸载待重挂的片（remountQueue）不算「下一个未挂载片」，
        // 否则 #3203 会把刚卸载的窗口外片立刻挂回来，窗口永远收敛不了。
        const next = manifest.slices.find(
          (s) =>
            !mountedRef.current.has(s.index) &&
            !sliceFailedRef.current.has(s.index) &&
            !remountQueueRef.current.includes(s.index),
        );
        if (!next) return;
        const target = next.index;
        const queue = sliceQueueRef.current;
        const at = queue.indexOf(target);
        if (at >= 0) queue.splice(at, 1);
        // 视口片插队首并标优先：绕过交互暂停立即挂载（见 pumpSliceQueue）。
        queue.unshift(target);
        prioritySliceRef.current = target;
        // #3425 探针：滚动近底预取按视口优先计。
        mountTriggerRef.current = "scroll-priority";
        pumpSliceQueueRef.current();
      } finally {
        // #3529：主体跑完（含虚拟化大文档的提前 return）后判耗时。
        if (typeof performance !== "undefined") {
          const durationMs = Math.round(performance.now() - scrollStart);
          if (durationMs >= 8) {
            logDocxPerf("SCROLL", {
              durationMs,
              rects: rectCount,
              mounted: mountedRef.current.size,
              window: virtualWindowRef.current
                ? `${virtualWindowRef.current.start}..${virtualWindowRef.current.end}`
                : "null",
            });
          }
        }
      }
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", pause, { passive: true });
    scroller.addEventListener("pointerdown", pause, { passive: true });
    scroller.addEventListener("keydown", pause, { passive: true });
    scroller.addEventListener("touchstart", pause, { passive: true });
    // #3438：滚动静默窗口覆盖滚动输入事件本身——wheel 先于 scroll 到达，
    // 触摸滚动是连续手势（touchstart/touchmove），都要延长静默窗口，否则
    // WKWebView 上事件间隙（>100ms）或手指未离开屏幕时就恢复挂载。
    scroller.addEventListener("wheel", noteScrollActivity, { passive: true });
    scroller.addEventListener("touchstart", noteScrollActivity, {
      passive: true,
    });
    scroller.addEventListener("touchmove", noteScrollActivity, {
      passive: true,
    });
    // #3179：交互暂停扩到全局——点标签栏/其它 U/I 同样要立刻让后台分片让路，
    // 否则 1.5MB 级片渲染（~0.4s）会挡住这些点击的响应（真机「点击其他也慢」）。
    const docOpts: AddEventListenerOptions = { passive: true, capture: true };
    document.addEventListener("pointerdown", pause, docOpts);
    document.addEventListener("keydown", pause, docOpts);
    document.addEventListener("wheel", pause, docOpts);
    document.addEventListener("touchstart", pause, docOpts);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", pause);
      scroller.removeEventListener("pointerdown", pause);
      scroller.removeEventListener("keydown", pause);
      scroller.removeEventListener("touchstart", pause);
      scroller.removeEventListener("wheel", noteScrollActivity);
      scroller.removeEventListener("touchstart", noteScrollActivity);
      scroller.removeEventListener("touchmove", noteScrollActivity);
      document.removeEventListener("pointerdown", pause, docOpts);
      document.removeEventListener("keydown", pause, docOpts);
      document.removeEventListener("wheel", pause, docOpts);
      document.removeEventListener("touchstart", pause, docOpts);
      if (resumeTimer) clearTimeout(resumeTimer);
      if (scrollQuietTimerRef.current) {
        clearTimeout(scrollQuietTimerRef.current);
        scrollQuietTimerRef.current = null;
      }
      scrollingRef.current = false;
    };
  }, [renderTick, filePath, reconcileVirtualWindow, scheduleIdleLookahead]);

  // 点击大纲跳转（D3 / P1-3）：目标标题所在片可能已卸载（视口虚拟化），
  // 此时 DOM 无节点。先按 blockIndex 定位片号并优先挂载，挂载后再滚到锚点。
  const scrollToOutlineKey = useCallback((key: string) => {
    const container = containerRef.current;
    if (!container) return;
    const target = Array.from(
      container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
    ).find((node) => node.getAttribute("data-biaoyue-anchor") === key);
    if (target) {
      // 即时滚动（无 smooth）：平滑会沿途触发 onScroll 逐片挂载 / 卸载（#3375）。
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "start" });
        return;
      }
      // jsdom 无 scrollIntoView：按 scroller/rect 手动兜底。
      const scroller = scrollAncestorOf(container);
      scroller.scrollTop +=
        target.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top;
      return;
    }
    // 锚点缺失（目标片未挂载）：按 units + manifest 回退到该片顶部（#3382）。
    const manifest = manifestRef.current;
    const unit = unitsRef.current.find((u) => u.blockKey === key);
    if (!manifest || !unit) return;
    const slice = manifest.slices.find(
      (s) =>
        unit.blockIndex >= s.blockIndexStart &&
        unit.blockIndex < s.blockIndexStart + s.blockCount,
    );
    if (!slice) return;
    const scroller = scrollAncestorOf(container);
    // #3453：目标片未挂载时其元素是占位（高度为估算值），按 DOM 实测顶预滚，
    // 避免布局累积漂移把预滚落点甩到相邻片（真机 ~12k px ≈ 2 片）。
    const domTop = sliceTopInDom(container, scroller, slice.index);
    const top =
      domTop ??
      bodyOffsetInScroller(scroller, container) +
        sliceOffset(sliceLayoutRef.current, slice.index);
    scroller.scrollTop = Math.max(0, top);
  }, []);
  const scrollToOutlineKeyRef = useRef<(key: string) => void>(() => {});
  useEffect(() => {
    scrollToOutlineKeyRef.current = scrollToOutlineKey;
  }, [scrollToOutlineKey]);

  const jumpToOutline = useCallback(
    (entry: DocxOutlineEntry) => {
      const container = containerRef.current;
      if (!container) return;
      setActiveOutlineKey(entry.key);
      const manifest = manifestRef.current;
      const units = unitsRef.current;
      const mounted = mountedRef.current;
      // 目标块落在哪一片：优先用 units 的 blockIndex 区间；units 未就绪时
      // 回退到已挂载 DOM 的直接查找（小文档 / 回退路径）。
      const unit = units.find((u) => u.blockKey === entry.key);
      let sliceIndex: number | null = null;
      if (manifest && unit) {
        const slice = manifest.slices.find(
          (s) =>
            unit.blockIndex >= s.blockIndexStart &&
            unit.blockIndex < s.blockIndexStart + s.blockCount,
        );
        sliceIndex = slice?.index ?? null;
      }
      // #3442：统一走 findAnchorInSlice——片 0 的宿主就是 container 本体（无
      // `.docx-slice` 类），按 `.docx-slice[data-slice="0"]` 查必然落空，会掉进
      // 「已挂载但锚点缺失」分支并静默回退到片顶。
      const target =
        sliceIndex === null
          ? Array.from(
              container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
            ).find(
              (node) => node.getAttribute("data-biaoyue-anchor") === entry.key,
            )
          : findAnchorInSlice(container, sliceIndex, entry.key);
      if (target) {
        if (sliceIndex === null) {
          scrollToOutlineKey(entry.key);
          return;
        }
        const jump = beginActiveJump(entry.key, sliceIndex, true);
        reconcileVirtualWindow(sliceIndex);
        scrollToOutlineKey(entry.key);
        logDocxJump("JUMP", {
          key: entry.key,
          slice: sliceIndex,
          mode: "direct",
          scrollTop: Math.round(scrollAncestorOf(container).scrollTop),
        });
        scheduleJumpVerify(jump, 0);
        armJumpFallback(jump);
        return;
      }
      if (sliceIndex === null) return;
      // 目标片已挂载但锚点暂未找到：补 units 后立即滚动。
      if (mounted.has(sliceIndex)) {
        const host =
          sliceIndex === 0
            ? container
            : container.querySelector<HTMLElement>(
                `.docx-slice[data-slice="${sliceIndex}"]`,
              );
        if (host) {
          applyUnitsToSliceElement(host, sliceIndex);
          const jump = beginActiveJump(entry.key, sliceIndex, true);
          reconcileVirtualWindow(sliceIndex);
          // #3457：补完 units 仍缺锚点（units 晚到 / 对位未成）→ 80ms 后重试
          // 一次；重试仍缺才走落位复核 / 片顶回退，不立即落到片顶。
          const anchorNow = findAnchorInSlice(container, sliceIndex, entry.key);
          if (!anchorNow) {
            const retryToken = ++jumpRetryTokenRef.current;
            logDocxAnchor("JUMP_RETRY", {
              key: entry.key,
              slice: sliceIndex,
              attempt: 0,
              anchor: "miss",
            });
            armJumpAnchorRetry(entry.key, sliceIndex, retryToken, 1);
            armJumpFallback(jump);
            return;
          }
          scrollToOutlineKey(entry.key);
          scheduleJumpVerify(jump, 0);
          armJumpFallback(jump);
        }
        return;
      }
      // 目标片未挂载：先钉 pending 与窗口，再预滚到目标片顶部（立即响应，
      // 显示目标区域占位），随后优先挂载该片；挂载完成后滚到锚点（#3375 /
      // #3382）。#3423：pending 必须先于 scrollTop 设置，程序化滚动触发的
      // scroll 事件才能被窗口钉住逻辑识别，不会反向取消刚排队的目标片。
      const jump = beginActiveJump(entry.key, sliceIndex, false);
      pendingOutlineKeyRef.current = entry.key;
      pendingSliceIndexRef.current = sliceIndex;
      // 用户显式跳转失败的片：清掉失败态允许重新挂载一次（仍受每片重试上限约束）。
      sliceFailedRef.current.delete(sliceIndex);
      sliceRetryRef.current.delete(sliceIndex);
      const failedPlaceholder = placeholderRefs.current.get(sliceIndex);
      if (failedPlaceholder) {
        failedPlaceholder.removeAttribute("data-render-failed");
        failedPlaceholder.textContent = "";
      }
      const scroller = scrollAncestorOf(container);
      // #3453：目标片未挂载时其元素是占位，按 DOM 实测顶预滚；布局估算仅作回退。
      const domTop = sliceTopInDom(container, scroller, sliceIndex);
      const top =
        domTop ??
        bodyOffsetInScroller(scroller, container) +
          sliceOffset(sliceLayoutRef.current, sliceIndex);
      logDocxJump("JUMP", {
        key: entry.key,
        slice: sliceIndex,
        mode: "mount",
        estimatedTop: Math.round(top),
        domTop: domTop === null ? null : Math.round(domTop),
        scrollTop: Math.round(scroller.scrollTop),
      });
      scroller.scrollTop = Math.max(0, top);
      reconcileVirtualWindow(sliceIndex);
      // #3425 探针：跳转触发的重挂按 jump 计（remountSlice 内部会覆盖为
      // scroll-priority，故在其后回写）。
      remountSlice(sliceIndex);
      mountTriggerRef.current = "jump";
      scheduleJumpVerify(jump, 0);
    },
    [
      applyUnitsToSliceElement,
      armJumpAnchorRetry,
      armJumpFallback,
      beginActiveJump,
      reconcileVirtualWindow,
      remountSlice,
      scheduleJumpVerify,
      scrollToOutlineKey,
    ],
  );

  const stateText = error ? error : !filePath ? "无法预览：文件路径缺失" : null;

  // 错误 / 占位态不渲染内容容器（既有 e2e 依赖「错误态无 docx-viewer-content」）。
  // 内容容器常驻：否则异步渲染完成时 ref 不存在，结果无处落地。
  if (error || !filePath) {
    return (
      <div className="preview-shell" data-testid="docx-viewer">
        <div className="viewer-scope docx-readonly">
          <div className={error ? "docx-state docx-error" : "docx-state"}>
            {stateText}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="docx-viewer">
      <div
        className="viewer-scope docx-readonly"
        data-testid="docx-viewer-content"
      >
        <ViewerZoomBar
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onReset={reset}
          leading={
            outline.length > 0 ? (
              <button
                type="button"
                className="viewer-toolbar-button"
                data-testid="docx-outline-toggle"
                aria-pressed={showOutline}
                onClick={() => setShowOutline((v) => !v)}
              >
                {showOutline ? "隐藏大纲" : `大纲（${outline.length}）`}
              </button>
            ) : null
          }
        />
        <div
          className={`docx-shell${showOutline && outline.length > 0 ? " has-outline" : ""}`}
        >
          {showOutline && outline.length > 0 ? (
            <aside
              className="docx-outline"
              data-testid="docx-outline"
              aria-label="文档大纲"
            >
              <div className="docx-outline-title">大纲</div>
              <nav className="docx-outline-list">
                {outline.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    className={`docx-outline-item${activeOutlineKey === entry.key ? " is-active" : ""}`}
                    data-testid="docx-outline-item"
                    data-level={entry.level}
                    style={{
                      paddingLeft: `${0.45 + (entry.level - 1) * 0.75}em`,
                    }}
                    title={entry.text}
                    onClick={() => jumpToOutline(entry)}
                  >
                    {entry.text}
                  </button>
                ))}
              </nav>
            </aside>
          ) : null}
          <div className="docx-main">
            {/* docx-preview 把 <section class="docx"> 写进 bodyContainer、<style> 写进 styleContainer。
             * 流式首帧（#3087）：片 0 容器 .docx-slice[data-slice="0"]，片内仍是
             * section.docx > article 结构；片 1+ 由 1.2 挂载。 */}
            <div
              ref={setBodyNode}
              className="docx-body docx-slice"
              style={{ zoom: zoom !== 1 ? zoom : undefined }}
            />
          </div>
        </div>
        <div ref={styleRef} className="docx-styles" aria-hidden="true" />
      </div>
    </div>
  );
}
