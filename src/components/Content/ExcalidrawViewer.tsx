import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * excalidraw 只读查看（format-readonly-diagrams task3）。
 *
 * 后端 `read_excalidraw_document` 把 `.excalidraw` JSON 解析为受控静态场景
 * 节点（`elements[]`：类型 + 位置 / 尺寸 / 颜色 / 文本 / 点集），本组件直接
 * 渲染为只读 SVG：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口、不发起网络请求；
 * - 按 viewBox 自适应，只读不交互编辑；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

/** 受控静态场景元素（与 Rust `ExcalidrawElement` camelCase 对齐）。 */
export interface ExcalidrawElement {
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  text: string | null;
  fontSize: number | null;
  points: [number, number][];
}

/** 受控静态场景（与 Rust `ExcalidrawScene` camelCase 对齐）。 */
export interface ExcalidrawScene {
  elements: ExcalidrawElement[];
}

interface ExcalidrawViewerProps {
  /** excalidraw 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

/** 把点集渲染为 SVG points 属性串（相对坐标）。 */
function pointsAttr(points: [number, number][]): string {
  return points.map(([x, y]) => `${x},${y}`).join(" ");
}

/** 单元素 → 只读 SVG 节点。坐标用元素绝对定位（x/y + 相对点）。 */
function ElementNode({ el }: { el: ExcalidrawElement }) {
  const stroke = el.strokeColor || "none";
  const fill = el.backgroundColor || "transparent";
  const common = {
    stroke,
    fill,
    "data-kind": el.kind,
  } as const;

  switch (el.kind) {
    case "rectangle":
      return (
        <rect
          x={el.x}
          y={el.y}
          width={el.width}
          height={el.height}
          {...common}
        />
      );
    case "ellipse":
      return (
        <ellipse
          cx={el.x + el.width / 2}
          cy={el.y + el.height / 2}
          rx={el.width / 2}
          ry={el.height / 2}
          {...common}
        />
      );
    case "diamond":
      // 菱形：以 (x,y,w,h) 包围盒四边中点连成多边形。
      return (
        <polygon
          points={pointsAttr([
            [el.x + el.width / 2, el.y],
            [el.x + el.width, el.y + el.height / 2],
            [el.x + el.width / 2, el.y + el.height],
            [el.x, el.y + el.height / 2],
          ])}
          {...common}
        />
      );
    case "text":
      return (
        <text
          x={el.x}
          y={el.y + (el.fontSize ?? 16)}
          fontSize={el.fontSize ?? 16}
          fill={el.strokeColor || "currentColor"}
          data-kind={el.kind}
        >
          {el.text ?? ""}
        </text>
      );
    case "arrow":
    case "line":
    case "freedraw":
      // 连线 / 自由笔：起点 (x,y) + 相对点集；单点退化为线段。
      return (
        <polyline
          points={pointsAttr([
            [el.x, el.y],
            ...el.points.map(
              ([dx, dy]) => [el.x + dx, el.y + dy] as [number, number],
            ),
          ])}
          stroke={stroke}
          fill="none"
          data-kind={el.kind}
        />
      );
    default:
      return null;
  }
}

export default function ExcalidrawViewer({ filePath }: ExcalidrawViewerProps) {
  const [scene, setScene] = useState<ExcalidrawScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setScene(null);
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
    invoke<ExcalidrawScene>("read_excalidraw_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setScene(result ?? { elements: [] });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawViewer", "读取 excalidraw 失败", e);
        setError(typeof e === "string" ? e : "无法预览：画布读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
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
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Excalidraw 画布…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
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

  const elements = scene?.elements ?? [];

  return (
    <div className="preview-shell" data-testid="excalidraw-viewer">
      <div
        className="viewer-scope excalidraw-readonly"
        data-testid="excalidraw-viewer-content"
      >
        {elements.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空白画布）</p>
        ) : (
          <svg
            className="excalidraw-svg"
            data-testid="excalidraw-svg"
            viewBox={`0 0 ${Math.max(
              1,
              ...elements.map(
                (el) =>
                  el.x + Math.max(el.width, ...el.points.map(([dx]) => dx), 0),
              ),
            )} ${Math.max(
              1,
              ...elements.map(
                (el) =>
                  el.y +
                  Math.max(el.height, ...el.points.map(([, dy]) => dy), 0),
              ),
            )}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Excalidraw 静态画布"
          >
            {elements.map((el, i) => (
              <ElementNode key={i} el={el} />
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
