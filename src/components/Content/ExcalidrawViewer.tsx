import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  useLayoutEffect,
  useId,
} from "react";
import rough from "roughjs";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { useEditorStore } from "../../stores/editorStore";
import { ViewerZoomBar, useViewerZoom } from "./ViewerZoom";
import { excalidrawErrorMessage } from "./excalidrawSaveBridge";

/**
 * excalidraw 只读查看（format-readonly-diagrams task3）。
 *
 * 后端 `read_excalidraw_document` 把 `.excalidraw` JSON 解析为受控静态场景
 * 节点（`elements[]`：类型 + 位置 / 尺寸 / 颜色 / 文本 / 点集），本组件直接
 * 渲染为只读 SVG：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口、不发起网络请求；
 * - 绑定文字（containerId）在容器内按对齐规则居中/换行，不再沿用保存时
 *   存储的 x/y（不同来源的文件里绑定文字坐标可能以容器中心存盘）；
 * - 按 viewBox 自适应，支持查看缩放（⌘+/-/0、捏合、Ctrl/⌘+滚轮与工具条）；
 * - 深色主题下按 Excalidraw 官方深色手段做画布颜色反转（html.dark 滤镜）；
 * - 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），不依赖
 *   Markdown 预览的 .preview-content 通用排版。
 */

export interface ExcalidrawElement {
  id?: string;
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
  containerId?: string | null;
  textAlign?: string | null;
  verticalAlign?: string | null;
  strokeWidth?: number | null;
  roughness?: number | null;
  seed?: number | null;
  opacity?: number | null;
  rounded?: boolean;
  strokeStyle?: string | null;
  arrowheadStart?: string | null;
  arrowheadEnd?: string | null;
  fillStyle?: string | null;
  fontFamily?: string | null;
  imageId?: string | null;
  pressures?: number[] | null;
  isDeleted?: boolean;
}

export interface ExcalidrawFile {
  id: string;
  mimeType: string;
  dataURL: string;
}

export interface ExcalidrawDiagnostic {
  kind: string;
  elementId?: string | null;
  detail: string;
}

export interface ExcalidrawScene {
  elements: ExcalidrawElement[];
  files?: ExcalidrawFile[];
  diagnostics?: ExcalidrawDiagnostic[];
}

/** 路径是否为图片容器（`.excalidraw.svg` / `.excalidraw.png`）。 */
function isExcalidrawImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".excalidraw.svg") || lower.endsWith(".excalidraw.png");
}

/** 错误是否为「图片容器无内嵌 scene」（降级为普通图片，而非错误态）。 */
function isNoSceneError(e: unknown): boolean {
  const message = excalidrawErrorMessage(e, "");
  return message.includes("没有内嵌");
}

/** 诊断 kind → 占位卡类型名（未知 token 原样显示）。 */
function diagnosticLabel(kind: string): string {
  switch (kind) {
    case "unsupported-fill":
      return "填充纹理";
    case "unsupported-font":
      return "字体";
    case "unsupported-pressures":
      return "压感笔迹";
    case "unsupported-frame":
      return "画框";
    case "unknown-element":
      return "未知元素";
    case "file-invalid":
      return "嵌入文件";
    case "file-too-large":
      return "嵌入文件";
    default:
      return kind;
  }
}

interface PlaceholderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 把诊断关联到元素原位：按 elementId 在 elements 里定位（用其 rect）。
 * 无法定位 rect 的诊断（无 id / files 类）不产占位卡，只进聚合告警。
 */
function placeholderRects(
  diagnostics: ExcalidrawDiagnostic[],
  elements: ExcalidrawElement[],
): { label: string; rect: PlaceholderRect }[] {
  if (diagnostics.length === 0) return [];
  const byId = new Map<string, ExcalidrawElement>();
  elements.forEach((el) => {
    if (el.id) byId.set(el.id, el);
  });
  const out: { label: string; rect: PlaceholderRect }[] = [];
  for (const diag of diagnostics) {
    const id = diag.elementId;
    if (!id) continue;
    const el = byId.get(id);
    if (!el) continue;
    out.push({
      label: diagnosticLabel(diag.kind),
      rect: { x: el.x, y: el.y, w: el.width, h: el.height },
    });
  }
  return out;
}

interface ExcalidrawViewerProps {
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}

function strokeDasharray(
  strokeStyle: string | null | undefined,
): string | undefined {
  if (strokeStyle === "dashed") return "12 8";
  if (strokeStyle === "dotted") return "2 6";
  return undefined;
}

/** Excalidraw 官方 `adjustRoughness`：小尺寸 / 非圆角线性元素降低抖动幅度。 */
function adjustRoughness(el: ExcalidrawElement, roughness: number): number {
  const maxSize = Math.max(el.width, el.height);
  const minSize = Math.min(el.width, el.height);
  const linear = el.kind === "arrow" || el.kind === "line";
  if (
    (minSize >= 20 && maxSize >= 50) ||
    (minSize >= 15 && !!el.rounded && el.kind === "rectangle") ||
    (linear && maxSize >= 50)
  ) {
    return roughness;
  }
  return Math.min(roughness / (maxSize < 10 ? 3 : 2), 2.5);
}

/** 对应 Excalidraw `generateRoughOptions`（continuousPath 用于圆角矩形）。 */
function generateRoughOptions(
  el: ExcalidrawElement,
  strokeWidth: number,
  roughness: number,
  seed: number,
  continuousPath = false,
) {
  const dashed = el.strokeStyle === "dashed";
  const dotted = el.strokeStyle === "dotted";
  return {
    seed,
    strokeLineDash: dashed
      ? [8, 8 + strokeWidth]
      : dotted
        ? [1.5, 6 + strokeWidth]
        : undefined,
    disableMultiStroke: el.strokeStyle !== "solid",
    strokeWidth: el.strokeStyle !== "solid" ? strokeWidth + 0.5 : strokeWidth,
    fillWeight: strokeWidth / 2,
    hachureGap: strokeWidth * 4,
    roughness: adjustRoughness(el, roughness),
    stroke: el.strokeColor || "none",
    preserveVertices: continuousPath || roughness < 2,
  };
}

function isTransparentColor(color: string): boolean {
  const rgbTransparent = color.length === 5 && color.slice(4, 5) === "0";
  const rrggbbTransparent = color.length === 9 && color.slice(7, 9) === "00";
  return rgbTransparent || rrggbbTransparent || color === "transparent";
}

/** 圆角矩形路径（与 Excalidraw `getCornerRadius` 比例一致）。 */
function roundedRectPath(w: number, h: number, r: number): string {
  return `M ${r} 0 L ${w - r} 0 Q ${w} 0, ${w} ${r} L ${w} ${h - r} Q ${w} ${h}, ${w - r} ${h} L ${r} ${h} Q 0 ${h}, 0 ${h - r} L 0 ${r} Q 0 0, ${r} 0`;
}

const ROUGH_GENERATOR = rough.generator();

interface RoughPath {
  d: string;
  stroke: string;
  strokeWidth: number;
  fill?: string;
}

/** 生成元素的手绘路径（局部坐标，调用方负责平移/旋转）。 */
function roughPaths(el: ExcalidrawElement): RoughPath[] {
  const strokeWidth = el.strokeWidth ?? 2;
  const roughness = el.roughness ?? 1;
  const seed = el.seed ?? 1;
  const fill = el.backgroundColor || "transparent";
  const hasFill = !isTransparentColor(fill);
  const base = generateRoughOptions(el, strokeWidth, roughness, seed);

  switch (el.kind) {
    case "rectangle": {
      if (el.rounded) {
        const r = Math.min(el.width, el.height) * 0.125;
        const drawable = ROUGH_GENERATOR.path(
          roundedRectPath(el.width, el.height, r),
          {
            ...base,
            fillStyle: "solid",
            fill: hasFill ? fill : undefined,
          },
        );
        return ROUGH_GENERATOR.toPaths(drawable);
      }
      const drawable = ROUGH_GENERATOR.rectangle(0, 0, el.width, el.height, {
        ...base,
        fillStyle: "solid",
        fill: hasFill ? fill : undefined,
      });
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "ellipse": {
      const drawable = ROUGH_GENERATOR.ellipse(
        el.width / 2,
        el.height / 2,
        el.width,
        el.height,
        {
          ...base,
          curveFitting: 1,
          fillStyle: "solid",
          fill: hasFill ? fill : undefined,
        },
      );
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "diamond": {
      const points: [number, number][] = [
        [el.width / 2, 0],
        [el.width, el.height / 2],
        [el.width / 2, el.height],
        [0, el.height / 2],
      ];
      const drawable = ROUGH_GENERATOR.polygon(points, {
        ...base,
        fillStyle: "solid",
        fill: hasFill ? fill : undefined,
      });
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "arrow":
    case "line":
    case "freedraw": {
      const pts: [number, number][] =
        el.points.length > 0 ? el.points : ([[0, 0]] as [number, number][]);
      const drawable =
        pts.length >= 3 && el.rounded
          ? ROUGH_GENERATOR.curve(pts, base)
          : ROUGH_GENERATOR.linearPath(pts, base);
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    default:
      return [];
  }
}

/** 箭头 marker 形状：arrow=实心三角、triangle=空心三角、dot=圆点、bar=短线。 */
function ArrowMarkers({
  idPrefix,
  start,
  end,
  color,
}: {
  idPrefix: string;
  start: string | null | undefined;
  end: string | null | undefined;
  color: string;
}) {
  const marker = (kind: string, id: string) => {
    const common = {
      id,
      markerWidth: 8,
      markerHeight: 8,
      refX: 6,
      refY: 4,
      orient: "auto" as const,
      markerUnits: "strokeWidth" as const,
    };
    switch (kind) {
      case "arrow":
        return (
          <marker {...common}>
            <path d="M0,0 L8,4 L0,8 z" fill={color} />
          </marker>
        );
      case "triangle":
        return (
          <marker {...common}>
            <path
              d="M0,0.5 L8,4 L0,7.5"
              fill="none"
              stroke={color}
              strokeWidth={1.2}
            />
          </marker>
        );
      case "dot":
        return (
          <marker {...common}>
            <circle cx={4} cy={4} r={2.6} fill={color} />
          </marker>
        );
      case "bar":
        return (
          <marker {...common}>
            <path d="M7,0.5 L7,7.5" stroke={color} strokeWidth={1.4} />
          </marker>
        );
      default:
        return null;
    }
  };
  return (
    <defs>
      {start ? marker(start, `${idPrefix}-start`) : null}
      {end ? marker(end, `${idPrefix}-end`) : null}
    </defs>
  );
}

/** 估算字符宽度（px）：CJK 全宽 1em、ASCII 半宽，用于绑定文字折行。 */
function charUnits(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1;
  if (ch === " ") return 0.32;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[a-z0-9]/.test(ch)) return 0.56;
  return 0.5;
}

function wrapLines(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    if (!Number.isFinite(maxWidth) || maxWidth <= 0) {
      lines.push(paragraph);
      continue;
    }
    let current = "";
    let width = 0;
    for (const ch of paragraph) {
      const chWidth = charUnits(ch) * fontSize;
      if (current && width + chWidth > maxWidth) {
        lines.push(current);
        current = "";
        width = 0;
      }
      current += ch;
      width += chWidth;
    }
    if (current || lines.length === 0) lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

interface TextLayout {
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  lines: string[];
  lineHeight: number;
  fontSize: number;
  boxWidth: number;
}

function layoutText(
  el: ExcalidrawElement,
  container: ExcalidrawElement | undefined,
): TextLayout {
  const raw = el.text ?? "";
  const fontSize = el.fontSize ?? 20;
  const lineHeight = fontSize * 1.25;
  const align = el.textAlign ?? (container ? "center" : "left");

  if (container) {
    const innerWidth = Math.max(8, container.width - 8);
    const lines = wrapLines(raw, innerWidth, fontSize);
    const blockHeight = lines.length * lineHeight;
    const vertical = el.verticalAlign ?? "middle";
    const top =
      vertical === "top"
        ? container.y + 4
        : vertical === "bottom"
          ? container.y + container.height - blockHeight - 4
          : container.y + (container.height - blockHeight) / 2;
    const x =
      align === "left"
        ? container.x + 4
        : align === "right"
          ? container.x + container.width - 4
          : container.x + container.width / 2;
    return {
      x,
      y: top + lineHeight / 2,
      anchor: align === "left" ? "start" : align === "right" ? "end" : "middle",
      lines,
      lineHeight,
      fontSize,
      boxWidth: container.width,
    };
  }

  const boxWidth = el.width > 0 ? el.width : Number.POSITIVE_INFINITY;
  const lines = wrapLines(raw, boxWidth, fontSize);
  const measured =
    Number.isFinite(boxWidth) && boxWidth > 0
      ? boxWidth
      : Math.max(
          1,
          ...lines.map((line) =>
            Array.from(line).reduce(
              (sum, ch) => sum + charUnits(ch) * fontSize,
              0,
            ),
          ),
        );
  const x =
    align === "center"
      ? el.x + measured / 2
      : align === "right"
        ? el.x + measured
        : el.x;
  return {
    x,
    y: el.y + lineHeight / 2,
    anchor: align === "center" ? "middle" : align === "right" ? "end" : "start",
    lines,
    lineHeight,
    fontSize,
    boxWidth: measured,
  };
}

function TextNode({
  el,
  container,
}: {
  el: ExcalidrawElement;
  container?: ExcalidrawElement;
}) {
  const layout = useMemo(() => layoutText(el, container), [el, container]);
  return (
    <text
      data-kind="text"
      x={layout.x}
      y={layout.y}
      fill={el.strokeColor || "currentColor"}
      fontSize={layout.fontSize}
      textAnchor={layout.anchor}
      dominantBaseline="central"
      opacity={el.opacity ?? undefined}
      style={{ whiteSpace: "pre" }}
    >
      {layout.lines.map((line, index) => (
        <tspan
          key={index}
          x={layout.x}
          dy={index === 0 ? 0 : layout.lineHeight}
        >
          {line}
        </tspan>
      ))}
    </text>
  );
}

function ElementNode({
  el,
  container,
  markerIdPrefix,
  fileById,
}: {
  el: ExcalidrawElement;
  container?: ExcalidrawElement;
  markerIdPrefix: string;
  fileById: Map<string, ExcalidrawFile>;
}) {
  const stroke = el.strokeColor || "none";
  const strokeWidth = el.strokeWidth ?? 2;
  const center = { cx: el.x + el.width / 2, cy: el.y + el.height / 2 };
  const rotate =
    el.angle !== 0
      ? `rotate(${el.angle} ${center.cx} ${center.cy})`
      : undefined;
  const groupProps = {
    "data-kind": el.kind,
    opacity: el.opacity ?? undefined,
    transform: rotate,
  } as const;
  // roughjs 路径为局部坐标（0..width / 0..height），需平移到元素原点；
  // 外层 group 的 rotate 绕绝对中心，故平移置于路径层。
  const localTransform = `translate(${el.x} ${el.y})`;

  switch (el.kind) {
    case "rectangle":
    case "ellipse":
    case "diamond": {
      const paths = roughPaths(el);
      return (
        <g {...groupProps}>
          {paths.map((p, i) => (
            <path
              key={i}
              d={p.d}
              stroke={p.stroke}
              strokeWidth={p.strokeWidth}
              fill={p.fill ?? "none"}
              transform={localTransform}
            />
          ))}
        </g>
      );
    }
    case "text":
      return <TextNode el={el} container={container} />;
    case "image": {
      const file = el.imageId ? fileById.get(el.imageId) : undefined;
      if (!file) {
        return (
          <rect
            x={el.x}
            y={el.y}
            width={el.width}
            height={el.height}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeDasharray="4 4"
            opacity={el.opacity ?? undefined}
            data-kind={el.kind}
            data-image-missing="true"
            transform={rotate}
          />
        );
      }
      return (
        <image
          href={file.dataURL}
          x={el.x}
          y={el.y}
          width={el.width}
          height={el.height}
          preserveAspectRatio="none"
          opacity={el.opacity ?? undefined}
          data-kind={el.kind}
          transform={rotate}
        />
      );
    }
    case "arrow":
    case "line":
    case "freedraw": {
      const dash = strokeDasharray(el.strokeStyle);
      const isFreedraw = el.kind === "freedraw";
      const startHead = isFreedraw ? undefined : el.arrowheadStart;
      // Excalidraw restore 默认：箭头缺 endArrowhead 键 → "arrow"；显式 null → 无。
      const endHead = isFreedraw
        ? undefined
        : el.arrowheadEnd === undefined
          ? "arrow"
          : el.arrowheadEnd;
      const markerStart = startHead
        ? `url(#${markerIdPrefix}-start)`
        : undefined;
      const markerEnd = endHead ? `url(#${markerIdPrefix}-end)` : undefined;
      const paths = roughPaths(el);
      return (
        <>
          {startHead || endHead ? (
            <ArrowMarkers
              idPrefix={markerIdPrefix}
              start={startHead}
              end={endHead}
              color={stroke}
            />
          ) : null}
          <g {...groupProps}>
            {paths.map((p, i) => (
              <path
                key={i}
                d={p.d}
                stroke={p.stroke}
                strokeWidth={p.strokeWidth}
                fill={p.fill ?? "none"}
                strokeDasharray={dash}
                markerStart={i === paths.length - 1 ? markerStart : undefined}
                markerEnd={i === paths.length - 1 ? markerEnd : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                transform={localTransform}
                data-pressures-unrendered={
                  el.kind === "freedraw" && el.pressures ? "true" : undefined
                }
              />
            ))}
          </g>
        </>
      );
    }
    default:
      return null;
  }
}

function sceneBounds(elements: ExcalidrawElement[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const el of elements) {
    const xs = [el.x, el.x + el.width];
    const ys = [el.y, el.y + el.height];
    for (const [dx, dy] of el.points) {
      xs.push(el.x + dx);
      ys.push(el.y + dy);
    }
    minX = Math.min(minX, ...xs);
    minY = Math.min(minY, ...ys);
    maxX = Math.max(maxX, ...xs);
    maxY = Math.max(maxY, ...ys);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 100, height: 100 };
  const pad = 16;
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(1, maxX - minX + pad * 2),
    height: Math.max(1, maxY - minY + pad * 2),
  };
}

export default function ExcalidrawViewer({
  filePath,
  sessionKey,
}: ExcalidrawViewerProps) {
  const [scene, setScene] = useState<ExcalidrawScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [baseSize, setBaseSize] = useState({ width: 0, height: 0 });
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  // 编辑态（excalidraw-editor 1.1）：默认只读；点「编辑」才动态加载官方引擎。
  // 1.2：进入编辑前读原始源码（read_excalidraw_source），保留 base_sha256 供保存冲突校验。
  const [editing, setEditing] = useState(false);
  const [editorModule, setEditorModule] = useState<
    typeof import("./ExcalidrawEditor") | null
  >(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorTheme, setEditorTheme] = useState<"light" | "dark">("light");
  const [editSource, setEditSource] = useState<{
    initialData: unknown;
    baseSha256: string;
    format: string;
  } | null>(null);
  // 锁定（excalidraw-plugin: locked）文档只读：无编辑入口，给可读提示。
  const [readonlyReason, setReadonlyReason] = useState<string | null>(null);
  // 图片容器（`.excalidraw.svg` / `.excalidraw.png`）无内嵌 scene：降级为普通
  // 图片查看 + 可读提示，无编辑入口（2.2 / D4）。
  const [plainImage, setPlainImage] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const dragRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);
  const markerScope = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const themePref = useEditorStore((s) => s.config.theme ?? "system");

  // 换文件 / 退出编辑时重置编辑态，避免把上一张图的编辑状态带到新画布。
  useEffect(() => {
    setPan({ x: 0, y: 0 });
    setDragging(false);
    setDiagnosticsOpen(false);
    setEditing(false);
    setEditorModule(null);
    setEditorError(null);
    setEditSource(null);
    setReadonlyReason(null);
    dragRef.current = null;
  }, [filePath]);

  // 解析应用主题 → 官方编辑器 "light" / "dark"（system 跟随系统深色外观）。
  useEffect(() => {
    if (!editing) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const resolve = (): "light" | "dark" => {
      const dark =
        themePref === "dark" ||
        (themePref !== "light" && themePref !== "warm" && mq.matches);
      return dark ? "dark" : "light";
    };
    setEditorTheme(resolve());
    const onChange = () => setEditorTheme(resolve());
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [editing, themePref]);

  useEffect(() => {
    if (!filePath) {
      setScene(null);
      setError(null);
      setPlainImage(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlainImage(false);
    invoke<ExcalidrawScene>("read_excalidraw_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setScene(result ?? { elements: [] });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawViewer", "读取 excalidraw 失败", e);
        // 图片容器无内嵌 scene：降级为普通图片查看（2.2 / D4），不是错误。
        if (isExcalidrawImagePath(filePath) && isNoSceneError(e)) {
          setPlainImage(true);
          setLoading(false);
          return;
        }
        setError(excalidrawErrorMessage(e, "无法预览：画布读取失败"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, reloadToken]);

  // `.excalidraw.md` 锁定态探测：locked 文档只读、无编辑入口（原生 `.excalidraw`
  // 无此状态）。失败静默——只读预览仍可用，编辑入口是否出现由这次探测决定。
  useEffect(() => {
    if (!filePath || !isTauriEnv()) return;
    if (!filePath.toLowerCase().endsWith(".excalidraw.md")) return;
    let cancelled = false;
    invoke<{ editable: boolean }>("read_excalidraw_source", { path: filePath })
      .then((src) => {
        if (cancelled) return;
        if (!src.editable) setReadonlyReason("该文档已锁定，不可编辑");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const elements = useMemo(
    () => (scene?.elements ?? []).filter((el) => !el.isDeleted),
    [scene],
  );
  const fileById = useMemo(() => {
    const map = new Map<string, ExcalidrawFile>();
    (scene?.files ?? []).forEach((f) => map.set(f.id, f));
    return map;
  }, [scene]);
  const containerById = useMemo(() => {
    const map = new Map<string, ExcalidrawElement>();
    elements.forEach((el) => {
      if (el.kind !== "text" && el.id) map.set(el.id, el);
    });
    return map;
  }, [elements]);
  const bounds = useMemo(() => sceneBounds(elements), [elements]);
  const diagnostics = useMemo(() => scene?.diagnostics ?? [], [scene]);
  const placeholders = useMemo(
    () => placeholderRects(diagnostics, elements),
    [diagnostics, elements],
  );

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const bindViewport = useCallback(
    (node: HTMLDivElement | null) => {
      viewportRef.current = node;
      attachContainer(node);
    },
    [attachContainer],
  );

  // 基准尺寸 = 100% 布局下 svg 撑开的宽高（宽随容器，高按 viewBox 比例并受
  // 70vh 上限约束）；缩放时按 base×zoom 显式撑开 sizer 的布局尺寸。
  useLayoutEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const measure = () => {
      const width = node.clientWidth;
      if (width <= 0) return;
      const height = Math.min(
        (width * bounds.height) / bounds.width,
        window.innerHeight * 0.7,
      );
      setBaseSize((prev) =>
        Math.abs(prev.width - width) > 0.5 ||
        Math.abs(prev.height - height) > 0.5
          ? { width, height }
          : prev,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [bounds]);

  const zoomed = zoom !== 1 && baseSize.width > 0 && baseSize.height > 0;

  // 点「编辑」：先读原始源码（拿 base_sha256），再动态 import 编辑宿主（独立
  // chunk，读路径不加载），加载完成后挂载。读失败给出可读错误，不进编辑态。
  const startEditing = useCallback(async () => {
    if (editing) return;
    setEditorError(null);
    let source: { content: string; baseSha256: string; format: string; editable: boolean };
    try {
      source = await invoke<{
        content: string;
        baseSha256: string;
        format: string;
        editable: boolean;
      }>("read_excalidraw_source", { path: filePath });
    } catch (e) {
      log.warn("ExcalidrawViewer", "读取 excalidraw 源码失败", e);
      setEditorError(
        excalidrawErrorMessage(e, "无法读取 Excalidraw 源码，请重试"),
      );
      return;
    }
    if (!source.editable) {
      setReadonlyReason("该文档已锁定，不可编辑");
      return;
    }
    try {
      const parsed = JSON.parse(source.content) as Record<string, unknown>;
      const mod = await import("./ExcalidrawEditor");
      setEditSource({
        initialData: parsed,
        baseSha256: source.baseSha256,
        format: source.format,
      });
      setEditorModule(() => mod);
      setEditing(true);
    } catch (e) {
      log.warn("ExcalidrawViewer", "进入 excalidraw 编辑失败", e);
      setEditorError(excalidrawErrorMessage(e, "无法加载编辑引擎，请重试"));
    }
  }, [editing, filePath]);

  const stopEditing = useCallback(() => {
    setEditing(false);
    setEditorModule(null);
    setEditSource(null);
    // 取消 / 退出后从磁盘刷新只读预览（保存成功时磁盘已是新内容）。
    setReloadToken((n) => n + 1);
  }, []);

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

  // 图片容器无内嵌 scene：按普通图片渲染（asset 协议直载），给可读提示、无编辑入口。
  if (plainImage) {
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        <div
          className="viewer-scope excalidraw-readonly"
          data-testid="excalidraw-plain-image"
          style={{ padding: "16px", overflow: "auto" }}
        >
          <div
            data-testid="excalidraw-plain-image-hint"
            style={{
              color: "var(--viewer-ink-3)",
              fontSize: "var(--fs-12)",
              marginBottom: "8px",
            }}
          >
            该图片没有内嵌 Excalidraw 场景（在 Excalidraw 中开启「Embed scene」后导出即可编辑）
          </div>
          <img
            src={convertFileSrc(filePath)}
            alt={filePath.split("/").pop() ?? ""}
            data-testid="excalidraw-plain-image-el"
            style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }}
          />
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

  if (editing) {
    const EditorHost = editorModule?.default ?? null;
    return (
      <div className="preview-shell" data-testid="excalidraw-viewer">
        {editorError ? (
          <div
            className="viewer-scope excalidraw-readonly"
            style={{
              padding: "24px",
              textAlign: "center",
              color: "var(--app-danger)",
            }}
            role="alert"
          >
            {editorError}
          </div>
        ) : EditorHost && editSource ? (
          <EditorHost
            tabId={sessionKey ?? ""}
            filePath={filePath}
            initialData={editSource.initialData}
            theme={editorTheme}
            baseSha256={editSource.baseSha256}
            onExit={stopEditing}
            onSaved={stopEditing}
          />
        ) : (
          <div
            className="viewer-scope excalidraw-readonly"
            style={{
              padding: "24px",
              textAlign: "center",
              color: "var(--viewer-ink-3)",
            }}
          >
            正在加载编辑引擎…
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="excalidraw-viewer">
      <div
        className="viewer-scope excalidraw-readonly"
        data-testid="excalidraw-viewer-content"
      >
        <ViewerZoomBar
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onReset={() => {
            reset();
            setPan({ x: 0, y: 0 });
            setDiagnosticsOpen(false);
          }}
          leading={
            <div className="excalidraw-readonly-leading">
              {readonlyReason ? (
                <span
                  data-testid="excalidraw-readonly-reason"
                  style={{ color: "var(--viewer-ink-3)", fontSize: "var(--fs-12)" }}
                >
                  {readonlyReason}
                </span>
              ) : (
                <button
                  type="button"
                  className="excalidraw-edit-entry"
                  data-testid="excalidraw-edit-entry"
                  onClick={startEditing}
                >
                  编辑
                </button>
              )}
              {editorError ? (
                <span
                  data-testid="excalidraw-edit-error"
                  role="alert"
                  style={{
                    color: "var(--app-danger)",
                    fontSize: "var(--fs-12)",
                  }}
                >
                  {editorError}
                </span>
              ) : null}
              {diagnostics.length > 0 ? (
                <>
                  <span
                    className="excalidraw-diagnostics-badge"
                    data-testid="excalidraw-diagnostics"
                    role="button"
                    tabIndex={0}
                    aria-expanded={diagnosticsOpen}
                    onClick={() => setDiagnosticsOpen((v) => !v)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setDiagnosticsOpen((v) => !v);
                      }
                    }}
                  >
                    {diagnostics.length} 项不支持元素
                  </span>
                  {diagnosticsOpen ? (
                    <ul
                      className="excalidraw-diagnostics-list"
                      data-testid="excalidraw-diagnostics-list"
                    >
                      {diagnostics.map((d, i) => (
                        <li key={i}>
                          <strong>{diagnosticLabel(d.kind)}</strong>
                          <span>{d.detail}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          }
        />
        {elements.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空白画布）</p>
        ) : (
          <div
            className="excalidraw-viewport"
            ref={bindViewport}
            data-testid="excalidraw-viewport"
            data-dragging={dragging ? "true" : "false"}
            data-zoomed={zoomed ? "true" : "false"}
            onPointerDown={(event) => {
              if (dragRef.current) return;
              if (event.pointerType === "mouse" && event.button !== 0) return;
              if (event.pointerType === "touch" && !event.isPrimary) return;
              dragRef.current = {
                id: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                originX: pan.x,
                originY: pan.y,
              };
              setDragging(true);
              try {
                event.currentTarget.setPointerCapture(event.pointerId);
              } catch {
                // jsdom / 不支持 pointer capture 的环境忽略
              }
              event.preventDefault();
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              setPan({
                x: drag.originX + (event.clientX - drag.startX),
                y: drag.originY + (event.clientY - drag.startY),
              });
            }}
            onPointerUp={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              dragRef.current = null;
              setDragging(false);
              try {
                event.currentTarget.releasePointerCapture(event.pointerId);
              } catch {
                // 忽略
              }
            }}
            onPointerCancel={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== event.pointerId) return;
              dragRef.current = null;
              setDragging(false);
            }}
          >
            <div
              className="excalidraw-sizer"
              style={
                zoomed
                  ? {
                      width: baseSize.width * zoom,
                      height: baseSize.height * zoom,
                    }
                  : undefined
              }
            >
              <div
                className="excalidraw-canvas"
                style={{
                  ...(zoomed
                    ? { width: baseSize.width, height: baseSize.height }
                    : {}),
                  transform:
                    zoom !== 1 || pan.x !== 0 || pan.y !== 0
                      ? `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`
                      : undefined,
                }}
              >
                <svg
                  className="excalidraw-svg"
                  data-testid="excalidraw-svg"
                  viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
                  preserveAspectRatio="xMidYMid meet"
                  role="img"
                  aria-label="Excalidraw 静态画布"
                >
                  {elements.map((el, i) => (
                    <ElementNode
                      key={i}
                      el={el}
                      container={
                        el.containerId
                          ? containerById.get(el.containerId)
                          : undefined
                      }
                      markerIdPrefix={`${markerScope}-${i}`}
                      fileById={fileById}
                    />
                  ))}
                  {placeholders.map((ph, i) => (
                    <foreignObject
                      key={`ph-${i}`}
                      x={ph.rect.x}
                      y={ph.rect.y}
                      width={Math.max(ph.rect.w, 1)}
                      height={Math.max(ph.rect.h, 1)}
                      data-testid="excalidraw-placeholder-card"
                      data-diagnostic-kind={ph.label}
                    >
                      <div className="excalidraw-placeholder-card">
                        <span className="excalidraw-placeholder-text">
                          {ph.label} · 暂不支持
                        </span>
                      </div>
                    </foreignObject>
                  ))}
                </svg>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
