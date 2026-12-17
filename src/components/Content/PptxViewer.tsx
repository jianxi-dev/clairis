import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * pptx 只读查看（format-readonly-xlsx-pptx task4）。
 *
 * 后端 `read_pptx_document` 把 `ppt/presentation.xml` + `ppt/slides/slideN.xml`
 * 解析为受控幻灯片节点（每页标题 + 文本块），本组件直接渲染为只读幻灯片视图：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

/** 受控幻灯片：每页标题 + 文本块（与 Rust `PptxSlide` camelCase 对齐）。 */
export interface PptxSlide {
  title: string | null;
  blocks: string[];
}

interface PptxViewerProps {
  /** pptx 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

export default function PptxViewer({ filePath }: PptxViewerProps) {
  const [slides, setSlides] = useState<PptxSlide[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setSlides([]);
      setError(null);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    invoke<PptxSlide[]>("read_pptx_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setSlides(result ?? []);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("PptxViewer", "读取 pptx 失败", e);
        setError(typeof e === "string" ? e : "无法预览：演示读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="pptx-viewer">
        <div
          className="viewer-scope pptx-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          无法预览：文件路径缺失
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="preview-shell" data-testid="pptx-viewer">
        <div
          className="viewer-scope pptx-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 PPT 演示…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="pptx-viewer">
        <div
          className="viewer-scope pptx-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--app-danger)",
          }}
        >
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="pptx-viewer">
      <div
        className="viewer-scope pptx-readonly"
        data-testid="pptx-viewer-content"
      >
        {slides.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空演示）</p>
        ) : (
          slides.map((slide, i) => (
            <section className="pptx-slide" key={i} data-testid="pptx-slide">
              {slide.title ? (
                <h2 className="pptx-title" data-testid="pptx-title">
                  {slide.title}
                </h2>
              ) : null}
              {slide.blocks.map((block, j) => (
                <p className="pptx-block" key={j} data-testid="pptx-block">
                  {block}
                </p>
              ))}
            </section>
          ))
        )}
      </div>
    </div>
  );
}
