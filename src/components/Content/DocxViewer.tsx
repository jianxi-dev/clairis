import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAssetBytes, isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import {
  buildDocxOutline,
  renderDocxToContainer,
  unitsForSlice,
  type DocxOutlineEntry,
  type DocxStreamManifest,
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
}

interface DocxCacheEntry {
  bytes: Uint8Array;
  units: DocxStructureUnit[];
  manifest: DocxStreamManifest | null;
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

/** 仅测试用：清空会话缓存，避免用例间串味。 */
export function __clearDocxCacheForTests(): void {
  docxCache.clear();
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

export default function DocxViewer({ filePath, sessionKey }: DocxViewerProps) {
  const [error, setError] = useState<string | null>(null);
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
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);
  const setBodyNode = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      attachContainer(node);
    },
    [attachContainer],
  );

  // 第二阶段：容器就位后渲染。渲染任务串行排在 renderChain 上：路径切换时
  // 旧任务先收尾并清理自己的 DOM，新任务随后才落盘，避免并发渲染互相覆盖。
  const scheduleRender = useCallback(() => {
    const container = containerRef.current;
    const styleContainer = styleRef.current;
    const bytes = pendingBytes.current;
    if (!container || !styleContainer || !bytes) return;
    pendingBytes.current = null;
    const token = renderToken.current;
    const unitsForRender = slice0UnitsRef.current ?? unitsRef.current;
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
        if (isSlice) container.setAttribute("data-slice", "0");
      } catch (e: unknown) {
        if (token !== renderToken.current) return;
        log.warn("DocxViewer", "渲染 docx 失败", e);
        setError(errorMessage(e));
        return;
      }
      if (token !== renderToken.current) {
        // 已被新的路径 / 卸载取代：清掉本次迟到的渲染产物。
        container.replaceChildren();
        styleContainer.replaceChildren();
        return;
      }
      try {
        setOutline(buildDocxOutline(container, unitsRef.current));
      } catch (e: unknown) {
        log.warn("DocxViewer", "构建 docx 大纲失败", e);
        setOutline([]);
      }
    });
    renderChain.current = task;
  }, []);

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
    };

    const cached = docxCache.get(filePath);
    if (cached) {
      unitsRef.current = cached.units;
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
      const [bytes, structure] = await Promise.all([
        fetchAssetBytes(filePath),
        invoke<DocxStructureUnit[]>("read_docx_structure_document", {
          path: filePath,
        }),
      ]);
      if (cancelled) return;
      const nextUnits = structure ?? [];
      unitsRef.current = nextUnits;

      // 流式首帧（viewer-stream-open #3087）：先取轻量 manifest，成功则取片 0
      // 独立 zip 字节，片 0 走既有 renderDocxToContainer 管线即首帧（全保真）。
      // manifest 或片 0 任一失败 → 回退既有全量路径（bytes 已在手，行为与现状
      // 一致），不重试切片；损坏文件仍走既有错误态。
      let firstBytes = bytes;
      let manifest: DocxStreamManifest | null = null;
      let slice0Units: DocxStructureUnit[] | null = null;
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
        firstBytes = new Uint8Array(slice);
        slice0Units = unitsForSlice(nextUnits, slice0);
      } catch (e: unknown) {
        log.warn("DocxViewer", "docx 流式切片不可用，回退全量渲染", e);
        manifest = null;
        slice0Units = null;
      }
      if (cancelled) return;

      slice0UnitsRef.current = slice0Units;
      cacheDocx(filePath, { bytes: firstBytes, units: nextUnits, manifest });
      pendingBytes.current = firstBytes;
      setRenderTick((t) => t + 1);
    })().catch((e: unknown) => {
      if (cancelled) return;
      log.warn("DocxViewer", "渲染 docx 失败", e);
      setError(errorMessage(e));
    });

    return cleanup;
  }, [filePath]);

  // 第二阶段触发：renderTick 提交、容器就位后再调度渲染。
  useEffect(() => {
    if (pendingBytes.current) scheduleRender();
  }, [renderTick, scheduleRender]);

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
