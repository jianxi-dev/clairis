import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAssetBytes, isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import {
  applyDocxAnchors,
  applyDocxTableInfo,
  buildDocxOutline,
  renderDocxSlice,
  renderDocxToContainer,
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
 * 把片容器按片序号插入 docx-body：片 0 是 body 本体，片 1+ 是子 div。
 * 滚动补片可能跳号挂载，必须按 data-slice 顺序落位，保证跨片编号接续依赖的
 * DOM 串联稳定（1.3 编号实验前提）。
 */
function insertSliceHost(
  container: HTMLElement,
  host: HTMLElement,
  index: number,
): void {
  const slices = Array.from(
    container.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
  );
  for (const el of slices) {
    const n = Number(el.getAttribute("data-slice"));
    if (Number.isInteger(n) && n > index) {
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

/** 调度空闲回调：优先 requestIdleCallback（带 timeout 兜底），回退 setTimeout 让帧。 */
function scheduleIdle(callback: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(() => callback(), { timeout: 500 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(callback, SLICE_IDLE_YIELD_MS);
  return () => clearTimeout(handle);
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

export const __docxTestHooks = {
  clearCache: () => docxCache.clear(),
  getCacheEntry: (path: string): DocxCacheEntry | undefined =>
    docxCache.get(path),
};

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
  const sliceQueueRef = useRef<number[]>([]);
  const sliceMountingRef = useRef(false);
  /** 已失败片不再重试（否则每次激活都重挂同一片，无限失败循环）。 */
  const sliceFailedRef = useRef<Set<number>>(new Set());
  const idleCancelRef = useRef<(() => void) | null>(null);
  const interactionPauseRef = useRef(false);
  const mountedRef = useRef<Set<number>>(new Set());
  /** #3201：激活恢复的延迟定时器（隐藏 / 卸载 / 路径切换时清掉）。 */
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 滚动命中的视口片：插到队首并标优先，绕过交互暂停立即挂载（#3203；#3201 曾改为同受门禁）。 */
  const prioritySliceRef = useRef<number | null>(null);
  /** 结构单元（锚点/表格版面/大纲）晚到时就地补齐已挂载片；由 backfillStructure 同步。 */
  const backfillStructureRef = useRef<() => void>(() => {});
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
  const rebuildOutline = useCallback((container: HTMLElement) => {
    try {
      setOutline(buildDocxOutline(container, unitsRef.current));
    } catch (e: unknown) {
      log.warn("DocxViewer", "构建 docx 大纲失败", e);
      setOutline([]);
    }
  }, []);

  // #3201：每挂一片都同步 rebuildOutline 会全量重扫容器（19 万节点下数千个
  // <p> textContent 读取），片挂载后主线程卡顿累积。改为合并延迟调度：同一时刻
  // 只留一个待处理重建，排到空闲窗口执行；路径切换 / 卸载时取消。
  const outlineRebuildPendingRef = useRef(false);
  const outlineRebuildCancelRef = useRef<(() => void) | null>(null);
  const scheduleOutlineRebuild = useCallback(() => {
    if (outlineRebuildPendingRef.current) return;
    outlineRebuildPendingRef.current = true;
    outlineRebuildCancelRef.current = scheduleIdle(() => {
      outlineRebuildCancelRef.current = null;
      outlineRebuildPendingRef.current = false;
      const container = containerRef.current;
      if (!container) return;
      rebuildOutline(container);
    });
  }, [rebuildOutline]);
  const cancelOutlineRebuild = useCallback(() => {
    outlineRebuildCancelRef.current?.();
    outlineRebuildCancelRef.current = null;
    outlineRebuildPendingRef.current = false;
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
    },
    [],
  );

  // 结构单元可能晚于首帧到达：给已挂载的各片补锚点 / 表格版面 / 大纲。
  // 幂等：先到先补、后到再补都不重复出错；仅当片 0 已挂载后生效。
  const backfillStructure = useCallback(() => {
    const container = containerRef.current;
    const manifest = manifestRef.current;
    const units = unitsRef.current;
    if (!container || !manifest || units.length === 0) return;
    if (!mountedRef.current.has(0)) return;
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
    }
    scheduleOutlineRebuild();
  }, [applyUnitsToSliceElement, scheduleOutlineRebuild]);

  useEffect(() => {
    backfillStructureRef.current = backfillStructure;
  }, [backfillStructure]);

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
      let bytes: Uint8Array | null = null;
      let host: HTMLElement | null = null;
      try {
        const buffer = await invoke<ArrayBuffer>("docx_stream_slice", {
          path: filePath,
          index,
          blockIndexStart: slice.blockIndexStart,
          blockCount: slice.blockCount,
        });
        if (token !== renderToken.current) return;
        bytes = new Uint8Array(buffer);
        host = document.createElement("div");
        host.className = "docx-slice";
        insertSliceHost(container, host, index);
        const sliceUnits = unitsForSlice(unitsRef.current, slice);
        const renderedWithUnits = sliceUnits.length > 0;
        if (!sliceStyleHostRef.current) {
          sliceStyleHostRef.current = document.createElement("div");
        }
        const sliceStyleHost =
          index === 0 ? styleContainer : sliceStyleHostRef.current;
        await renderDocxSlice(bytes, host, sliceStyleHost, sliceUnits, index);
        if (token !== renderToken.current) {
          host.remove();
          return;
        }
        mountedRef.current.add(index);
        // 仅当渲染时结构单元尚未就绪、渲染完成时已到达，才补锚点/表格版面。
        if (!renderedWithUnits && host) applyUnitsToSliceElement(host, index);
        scheduleOutlineRebuild();
      } catch (e: unknown) {
        // 渲染到一半失败：移除半成品片容器，避免空白 / 残缺区块残留。
        host?.remove();
        if (token !== renderToken.current) return;
        sliceFailedRef.current.add(index);
        log.warn("DocxViewer", `渲染 docx 分片 ${index} 失败，跳过该片`, e);
      } finally {
        bytes = null;
        // 旧文件的迟到片不得把新文件的挂载状态清掉。
        if (token === renderToken.current) sliceMountingRef.current = false;
      }
    },
    [applyUnitsToSliceElement, filePath, scheduleOutlineRebuild],
  );

  const pumpSliceQueueRef = useRef<() => void>(() => {});

  const pumpSliceQueue = useCallback(() => {
    // 页签不可见（keep-alive 隐藏）时整体暂停：不在后台抢主线程（#3156）。
    if (!activeRef.current) return;
    // 交互暂停只挡「队列后续推进」；视口优先片（滚动近底插入）立即挂载，
    // 绕过暂停——#3203：512KB 片阻塞约 0.2s，可接受；若也等 250ms 停手，
    // 用户滚到边缘会看到空白。非优先片仍受门禁（停手后由 resume 定时器挂）。
    const hasPriority = prioritySliceRef.current !== null;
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
      // #3203：视口驱动——挂载成功后不再后台续排下一片（否则打开后仍会逐片
      // 把全部剩余片挂满：33/64 片 × ~0.2–0.4s 占用主线程，点击与切回仍被
      // 阻塞）。下一片只在滚动近底（onScroll 标优先）或重新激活时预取。
      // 例外：本次片失败时跳过失败片、再预取下一未挂载片，避免坏片卡住后续补齐。
      if (
        sliceQueueRef.current.length === 0 &&
        sliceFailedRef.current.has(next)
      ) {
        const manifest = manifestRef.current;
        if (manifest) {
          const nextUnmounted = manifest.slices.find(
            (s) =>
              s.index !== 0 &&
              !mountedRef.current.has(s.index) &&
              !sliceFailedRef.current.has(s.index),
          );
          if (nextUnmounted) sliceQueueRef.current.push(nextUnmounted.index);
        }
      }
      if (sliceQueueRef.current.length > 0) {
        idleCancelRef.current = scheduleIdle(() => pumpSliceQueueRef.current());
      }
    });
  }, [mountSlice]);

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
    idleCancelRef.current?.();
    idleCancelRef.current = scheduleIdle(() => pumpSliceQueueRef.current());
  }, []);

  const cancelSliceProgression = useCallback(() => {
    idleCancelRef.current?.();
    idleCancelRef.current = null;
    sliceQueueRef.current = [];
    sliceMountingRef.current = false;
    interactionPauseRef.current = false;
    prioritySliceRef.current = null;
    if (activationTimerRef.current) {
      clearTimeout(activationTimerRef.current);
      activationTimerRef.current = null;
    }
    cancelOutlineRebuild();
  }, [cancelOutlineRebuild]);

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
        idleCancelRef.current = scheduleIdle(() =>
          pumpSliceQueueRef.current(),
        );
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
          mountedRef.current.add(0);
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
      }
      rebuildOutline(container);
      if (isSlice) startSliceProgression();
    });
    renderChain.current = task;
  }, [applyUnitsToSliceElement, rebuildOutline, startSliceProgression]);

  // 第一阶段：取字节 + 结构（只读命令，无副作用）。容器此时可能尚未挂载
  // （error 态不渲染内容容器），故结果先入 ref，容器就位后由 renderTick 触发第二阶段。
  useEffect(() => {
    let cancelled = false;
    renderToken.current += 1;
    // 路径切换 / 卸载：清掉上一次渲染产物，避免旧文档残留或并发写入。
    pendingBytes.current = null;
    containerRef.current?.replaceChildren();
    styleRef.current?.replaceChildren();
    setOutline([]);
    setActiveOutlineKey(null);
    unitsRef.current = [];
    slice0UnitsRef.current = null;
    manifestRef.current = null;
    mountedRef.current = new Set();
    sliceFailedRef.current = new Set();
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
      cancelSliceProgression();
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
          backfillStructureRef.current();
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
  }, [filePath, cancelSliceProgression]);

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

    const pause = () => {
      interactionPauseRef.current = true;
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        interactionPauseRef.current = false;
        pumpSliceQueueRef.current();
      }, 250);
    };

    const onScroll = () => {
      // 任何滚动都先暂停批量推进（滚动期间不和主线程抢），停手后恢复。
      pause();
      const manifest = manifestRef.current;
      if (!manifest || manifest.slices.length <= 1) return;
      if (renderToken.current === 0) return;
      // 片 0 首帧尚未完成时只暂停，不抢首帧渲染；首帧完成后再按视口补片。
      if (!mountedRef.current.has(0)) return;
      // #3179：未挂载片没有高度，不能用「已挂载高度比例 × 全文档块数」估算目标
      //（滚一点就跳到尾部片、中间永远不挂 → 空白）。改为：距底部一定屏高内
      // 就优先挂下一个未挂载片（按文档顺序），持续滚动逐片补齐，避免跳号与空白。
      // #3203：边距回到 0.6 屏高（#3201 曾放大到 1.5 屏，配合当时的全量队列；
      // 现在只预取 1 片，过大边距会让用户还没到底就白挂一片）。
      const nearBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
        Math.max(200, Math.round(scroller.clientHeight * 0.6));
      if (!nearBottom) return;
      const next = manifest.slices.find(
        (s) =>
          !mountedRef.current.has(s.index) &&
          !sliceFailedRef.current.has(s.index),
      );
      if (!next) return;
      const target = next.index;
      const queue = sliceQueueRef.current;
      const at = queue.indexOf(target);
      if (at >= 0) queue.splice(at, 1);
      // 视口片插队首并标优先：绕过交互暂停立即挂载（见 pumpSliceQueue）。
      queue.unshift(target);
      prioritySliceRef.current = target;
      pumpSliceQueueRef.current();
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", pause, { passive: true });
    scroller.addEventListener("pointerdown", pause, { passive: true });
    scroller.addEventListener("keydown", pause, { passive: true });
    scroller.addEventListener("touchstart", pause, { passive: true });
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
      document.removeEventListener("pointerdown", pause, docOpts);
      document.removeEventListener("keydown", pause, docOpts);
      document.removeEventListener("wheel", pause, docOpts);
      document.removeEventListener("touchstart", pause, docOpts);
      if (resumeTimer) clearTimeout(resumeTimer);
    };
  }, [renderTick, filePath]);

  const jumpToOutline = useCallback((entry: DocxOutlineEntry) => {
    const container = containerRef.current;
    if (!container) return;
    const nodes = Array.from(
      container.querySelectorAll<HTMLElement>("[data-docx-outline-key]"),
    );
    const target = nodes.find(
      (node) => node.getAttribute("data-docx-outline-key") === entry.key,
    );
    if (!target) return;
    setActiveOutlineKey(entry.key);
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, []);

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
