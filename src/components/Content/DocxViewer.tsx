import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * docx 只读查看（format-readonly-docx task3）。
 *
 * 后端 `read_docx_document` 把 `word/document.xml` 解析为受控节点闭集
 * （段落 / 标题 / 表格 / 列表），本组件直接渲染为只读文档视图：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

/** 文本 run：一段带格式标记的纯文本（与 Rust `DocRun` camelCase 对齐）。 */
export interface DocRun {
  text: string;
  bold: boolean;
  italic: boolean;
}

/** 受控文档块闭集（与 Rust `DocBlock` 的 serde 形状对齐：externally-tagged 变体键 + camelCase 字段）。 */
export type DocBlock =
  | { paragraph: { align?: string | null; runs: DocRun[] } }
  | { heading: { level: number; runs: DocRun[] } }
  | { table: { rows: DocBlock[][][] } }
  | { list: { ordered: boolean; items: DocBlock[][] } };

interface DocxViewerProps {
  /** docx 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

/** 把 run 数组渲染为行内节点：粗体 strong、斜体 em，空白保留。 */
function renderRuns(runs: DocRun[], keyPrefix: string): React.ReactNode[] {
  return runs.map((run, i) => {
    const key = `${keyPrefix}-${i}`;
    let node: React.ReactNode = run.text;
    if (run.bold) node = <strong>{node}</strong>;
    if (run.italic) node = <em>{node}</em>;
    return <span key={key}>{node}</span>;
  });
}

function renderBlocks(
  blocks: DocBlock[],
  keyPrefix: string,
): React.ReactNode[] {
  return blocks.map((block, i) => {
    const key = `${keyPrefix}-${i}`;
    if ("heading" in block) {
      const { level, runs } = block.heading;
      const Tag = `h${Math.min(6, Math.max(1, level))}` as
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return <Tag key={key}>{renderRuns(runs, key)}</Tag>;
    }
    if ("paragraph" in block) {
      const { align, runs } = block.paragraph;
      return (
        <p
          key={key}
          style={
            align
              ? { textAlign: align as React.CSSProperties["textAlign"] }
              : undefined
          }
        >
          {renderRuns(runs, key)}
        </p>
      );
    }
    if ("list" in block) {
      const { ordered, items } = block.list;
      const Tag = ordered ? "ol" : "ul";
      return (
        <Tag key={key}>
          {items.map((item, j) => (
            <li key={`${key}-${j}`}>{renderBlocks(item, `${key}-${j}`)}</li>
          ))}
        </Tag>
      );
    }
    if ("table" in block) {
      const { rows } = block.table;
      return (
        <div className="table-wrap" key={key}>
          <table>
            <tbody>
              {rows.map((row, r) => (
                <tr key={`${key}-${r}`}>
                  {row.map((cell, c) => (
                    <td key={`${key}-${r}-${c}`}>
                      {renderBlocks(cell, `${key}-${r}-${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    return null;
  });
}

export default function DocxViewer({ filePath }: DocxViewerProps) {
  const [blocks, setBlocks] = useState<DocBlock[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setBlocks([]);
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
    invoke<DocBlock[]>("read_docx_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setBlocks(result ?? []);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("DocxViewer", "读取 docx 失败", e);
        setError(typeof e === "string" ? e : "无法预览：文档读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="docx-viewer">
        <div
          className="viewer-scope docx-readonly"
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
      <div className="preview-shell" data-testid="docx-viewer">
        <div
          className="viewer-scope docx-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Word 文档…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="docx-viewer">
        <div
          className="viewer-scope docx-readonly"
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
    <div className="preview-shell" data-testid="docx-viewer">
      <div
        className="viewer-scope docx-readonly"
        data-testid="docx-viewer-content"
      >
        {blocks.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空文档）</p>
        ) : (
          renderBlocks(blocks, "docx")
        )}
      </div>
    </div>
  );
}
