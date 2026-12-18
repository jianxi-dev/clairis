import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { base64ToBytes } from "../../lib/export/base64";
import {
  renderDocxToContainer,
  type DocxStructureUnit,
} from "../../lib/docxRender";

/**
 * docx 只读查看（format-fidelity-a 票 2.3 / #2794）。
 *
 * 视觉层用 `docx-preview` 在独立容器渲染（L2 版面忠实）：
 * - 字节：`read_file_base64` → base64 → Uint8Array；
 * - 结构锚点：`read_docx_structure_document` → `DocxStructureUnit[]`，
 *   渲染后按 `<article>` 直子顺序对位打 `data-biaoyue-anchor`（A-3.1）；
 * - 安全：渲染选项禁 altChunk / 远程字体，图片走 base64 data URL；渲染后
 *   DOMPurify 净化 + 清远程 img/a 外链（零执行、零外发）；
 * - 只读：不进 CM6、无 contenteditable、无编辑 / 保存入口；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css）。
 *
 * 容器常驻（不随 loading / error 卸载），否则异步渲染完成时 ref 已不存在，
 * 渲染结果无处落地；状态用条件类名表达。
 */

interface DocxViewerProps {
  /** docx 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

export default function DocxViewer({ filePath }: DocxViewerProps) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [units, setUnits] = useState<DocxStructureUnit[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const pendingBytes = useRef<Uint8Array | null>(null);
  const renderChain = useRef<Promise<void>>(Promise.resolve());
  const [renderToken, setRenderToken] = useState(0);

  // 第一阶段：取字节 + 结构（只读命令，无副作用）。容器此时可能尚未挂载
  // （loading 态不渲染内容容器），故结果先入 state。
  useEffect(() => {
    // 路径切换 / 卸载：清掉上一次渲染产物，避免旧文档残留或并发写入。
    pendingBytes.current = null;
    containerRef.current?.replaceChildren();
    styleRef.current?.replaceChildren();

    if (!filePath) {
      setError(null);
      setReady(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setReady(false);

    void (async () => {
      const [base64, structure] = await Promise.all([
        invoke<string>("read_file_base64", { path: filePath }),
        invoke<DocxStructureUnit[]>("read_docx_structure_document", {
          path: filePath,
        }),
      ]);
      if (cancelled) return;
      setUnits(structure ?? []);
      pendingBytes.current = base64ToBytes(base64);
      // 触发第二阶段：容器此时已随 loading 态挂载，ref 必然存在。
      setRenderToken((t) => t + 1);
    })().catch((e: unknown) => {
      if (cancelled) return;
      log.warn("DocxViewer", "渲染 docx 失败", e);
      setError(typeof e === "string" ? e : "无法预览：文档渲染失败");
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [filePath]);

  // 第二阶段：容器挂载后渲染（此时 ref 必然存在）。
  // 渲染任务串行排在 renderChain 上：路径切换时旧任务先收尾并清理自己的 DOM，
  // 新任务随后才落盘，避免并发渲染互相覆盖。
  useEffect(() => {
    const container = containerRef.current;
    const styleContainer = styleRef.current;
    const bytes = pendingBytes.current;
    if (!container || !styleContainer || !bytes) return;
    let cancelled = false;
    pendingBytes.current = null;
    const task = renderChain.current.then(async () => {
      if (cancelled) return;
      try {
        await renderDocxToContainer(bytes, container, styleContainer, units);
      } catch (e: unknown) {
        if (cancelled) return;
        log.warn("DocxViewer", "渲染 docx 失败", e);
        setError(typeof e === "string" ? e : "无法预览：文档渲染失败");
        setLoading(false);
        return;
      }
      if (cancelled) {
        // 已被新的路径 / 卸载取代：清掉本次迟到的渲染产物。
        container.replaceChildren();
        styleContainer.replaceChildren();
        return;
      }
      setLoading(false);
      setReady(true);
    });
    renderChain.current = task;
    return () => {
      cancelled = true;
    };
  }, [filePath, units, renderToken]);

  const stateText = error
    ? error
    : !filePath
      ? "无法预览：文件路径缺失"
      : loading || !ready
        ? "正在读取 Word 文档…"
        : null;

  // 错误 / 占位态不渲染内容容器（既有 e2e 依赖「错误态无 docx-viewer-content」）。
  // loading 态仍渲染内容容器：否则异步渲染完成时 ref 不存在，结果无处落地。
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
        {loading || !ready ? (
          <div className="docx-state">正在读取 Word 文档…</div>
        ) : null}
        {/* docx-preview 把 <section class="docx"> 写进 bodyContainer、<style> 写进 styleContainer。 */}
        <div ref={containerRef} className="docx-body" />
        <div ref={styleRef} className="docx-styles" aria-hidden="true" />
      </div>
    </div>
  );
}
