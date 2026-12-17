import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * xlsx 只读查看（format-readonly-xlsx-pptx task2）。
 *
 * 后端 `read_xlsx_document` 把 `xl/workbook.xml` + `sharedStrings.xml` +
 * `worksheets/sheetN.xml` 解析为受控表格节点（sheet → 行 → 单元格），本组件
 * 直接渲染为只读表格视图：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 多 sheet 顶部切换；样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），
 *   不依赖 Markdown 预览的 .preview-content 通用排版。
 */

/** 单元格类型标记（与 Rust `XlsxCellKind` 的 `serde(rename_all = "camelCase")` 序列化对齐：变体名转小写）。 */
export type XlsxCellKind = "text" | "number" | "bool" | "empty";

/** 受控单元格：格值文本 + 类型标记（与 Rust `XlsxCell` camelCase 对齐）。 */
export interface XlsxCell {
  /** 单元格引用（如 `A1`），缺失时为空串。 */
  reference: string;
  /** 格值文本（共享串 / 内联 / 数值原文；不重算公式）。 */
  value: string;
  kind: XlsxCellKind;
}

/** 受控行：单元格序列（与 Rust `XlsxRow` camelCase 对齐）。 */
export interface XlsxRow {
  cells: XlsxCell[];
}

/** 受控工作表：sheet 名 + 行（与 Rust `XlsxSheet` camelCase 对齐）。 */
export interface XlsxSheet {
  name: string;
  rows: XlsxRow[];
}

interface XlsxViewerProps {
  /** xlsx 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

/** 单元格文本：空串按全角空格占位，避免空单元格在表格里塌成一条线。 */
function cellText(cell: XlsxCell): string {
  return cell.value === "" ? "　" : cell.value;
}

export default function XlsxViewer({ filePath }: XlsxViewerProps) {
  const [sheets, setSheets] = useState<XlsxSheet[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setSheets([]);
      setActiveIndex(0);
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
    invoke<XlsxSheet[]>("read_xlsx_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setSheets(result ?? []);
        setActiveIndex(0);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("XlsxViewer", "读取 xlsx 失败", e);
        setError(typeof e === "string" ? e : "无法预览：表格读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly"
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
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Excel 表格…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly"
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

  const sheet = sheets[activeIndex];

  return (
    <div className="preview-shell" data-testid="xlsx-viewer">
      <div
        className="viewer-scope xlsx-readonly"
        data-testid="xlsx-viewer-content"
      >
        <div
          className="xlsx-sheet-tabs"
          role="tablist"
          aria-label="工作表"
          data-testid="xlsx-sheet-tabs"
        >
          {sheets.map((s, i) => (
            <button
              type="button"
              key={`${s.name}-${i}`}
              role="tab"
              aria-selected={i === activeIndex}
              className="xlsx-sheet-tab"
              data-active={i === activeIndex ? "true" : "false"}
              data-testid="xlsx-sheet-tab"
              onClick={() => setActiveIndex(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
        {!sheet || sheet.rows.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空表格）</p>
        ) : (
          <div className="table-wrap">
            <table data-testid="xlsx-table">
              <tbody>
                {sheet.rows.map((row, r) => (
                  <tr key={r}>
                    {row.cells.map((cell, c) => (
                      <td
                        key={c}
                        className="xlsx-cell"
                        data-kind={cell.kind}
                        data-testid="xlsx-cell"
                        title={cell.reference || undefined}
                      >
                        {cellText(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
