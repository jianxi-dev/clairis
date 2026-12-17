import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * drawio 只读查看（format-readonly-diagrams task4）。
 *
 * 后端 `read_drawio_document` 把 `.drawio` XML 解析为受控图节点
 * （`nodes[]`：id + label + 位置 / 尺寸；`edges[]`：id + source / target +
 * label），本组件直接渲染为只读 SVG：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口、不发起网络请求；
 * - 节点 → rect + label 文本，连线 → 连接两端节点中心的箭头线段；
 * - 按 viewBox 自适应，只读不交互编辑；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

/** 受控图节点（与 Rust `DrawioNode` camelCase 对齐）。 */
export interface DrawioNode {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 受控图连线（与 Rust `DrawioEdge` camelCase 对齐）。 */
export interface DrawioEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

/** 受控图（与 Rust `DrawioDiagram` camelCase 对齐）。 */
export interface DrawioDiagram {
  nodes: DrawioNode[];
  edges: DrawioEdge[];
}

interface DrawioViewerProps {
  /** drawio 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

/** 节点中心点。 */
function center(node: DrawioNode): { cx: number; cy: number } {
  return { cx: node.x + node.width / 2, cy: node.y + node.height / 2 };
}

/** 画布范围：节点并集外扩一圈；空图退化为 1×1。 */
function viewBox(nodes: DrawioNode[]): string {
  if (nodes.length === 0) return "0 0 1 1";
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxX = Math.max(...nodes.map((n) => n.x + n.width));
  const maxY = Math.max(...nodes.map((n) => n.y + n.height));
  const pad = 24;
  return `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
}

export default function DrawioViewer({ filePath }: DrawioViewerProps) {
  const [diagram, setDiagram] = useState<DrawioDiagram | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setDiagram(null);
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
    invoke<DrawioDiagram>("read_drawio_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setDiagram(result ?? { nodes: [], edges: [] });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("DrawioViewer", "读取 drawio 失败", e);
        setError(typeof e === "string" ? e : "无法预览：图读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div
          className="viewer-scope drawio-readonly"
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
      <div className="preview-shell" data-testid="drawio-viewer">
        <div
          className="viewer-scope drawio-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Draw.io 图…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div
          className="viewer-scope drawio-readonly"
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

  const nodes = diagram?.nodes ?? [];
  const edges = diagram?.edges ?? [];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className="preview-shell" data-testid="drawio-viewer">
      <div
        className="viewer-scope drawio-readonly"
        data-testid="drawio-viewer-content"
      >
        {nodes.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空白图）</p>
        ) : (
          <svg
            className="drawio-svg"
            data-testid="drawio-svg"
            viewBox={viewBox(nodes)}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Draw.io 静态图"
          >
            <defs>
              <marker
                id="drawio-arrow"
                markerWidth="8"
                markerHeight="8"
                refX="7"
                refY="4"
                orient="auto"
              >
                <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const source = byId.get(edge.source);
              const target = byId.get(edge.target);
              if (!source || !target) return null;
              const { cx: x1, cy: y1 } = center(source);
              const { cx: x2, cy: y2 } = center(target);
              return (
                <g key={edge.id} data-testid="drawio-edge">
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="currentColor"
                    strokeWidth={1.5}
                    markerEnd="url(#drawio-arrow)"
                  />
                  {edge.label ? (
                    <text
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2 - 4}
                      fontSize={12}
                      textAnchor="middle"
                      fill="currentColor"
                    >
                      {edge.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
            {nodes.map((node) => (
              <g key={node.id} data-testid="drawio-node">
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={6}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                />
                {node.label ? (
                  <text
                    x={node.x + node.width / 2}
                    y={node.y + node.height / 2}
                    fontSize={13}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="currentColor"
                  >
                    {node.label}
                  </text>
                ) : null}
              </g>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
