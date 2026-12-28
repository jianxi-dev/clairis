import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { useStore } from "../../stores";
import { createWindowFullscreenGuard } from "../../lib/fullscreenReconcile";
import {
  ViewerZoomBar,
  clampViewerZoom,
  useViewerZoom,
  VIEWER_ZOOM_STEP,
} from "./ViewerZoom";
import {
  getViewerSorterZoomMemory,
  setViewerSorterZoomMemory,
} from "../../lib/viewerZoomMemory";
import {
  buildPptxRenderTree,
  type PptxRenderLine,
  type PptxRenderNode,
} from "../../lib/pptxRenderTree";
import { presetGeometrySvgPath } from "../../lib/pptxGeom";
import {
  groupSelection,
  marqueeHits,
  rangeSelection,
  singleSelection,
  toggleSelection,
} from "../../lib/pptxSelection";
import {
  selectionPageText,
  uncoveredSlideText,
} from "../../lib/pptxPageText";

/**
 * pptx 只读查看（format-readonly-xlsx-pptx task4）。
 *
 * 后端 `read_pptx_document` 把 `ppt/presentation.xml` +
 * `ppt/slides/slideN.xml`（含 layout / master / theme 继承）解析为受控幻灯片
 * 节点：每页标题 + 文本块（兼容旧夹具）+ 结构化版面（形状 / 文本 / 图片 /
 * 表格 / 连线，坐标均为幻灯片 EMU）。
 *
 * 渲染：
 * - 有 `shapes` 的页按幻灯片原始比例渲染绝对定位版面（白底画布、形状配色、
 *   文本段落与 run 样式、图片 data URL、表格含单元格边距/边框、视频点击入口）；
 * - 无 `shapes` 时退回旧的「标题 + 文本块」只读文本视图（兼容旧夹具 / mock）；
 * - 查看缩放走 ViewerZoom 通道（⌘+/-/0、捏合、工具条），只缩放幻灯片内容；
 * - 左侧缩略图导航（点击跳转）；格头菜单「演示」进入全屏放映覆盖层；
 * - 嵌入/外链视频经 Rust `resolve_pptx_media` 解析后交给本仓视频页签引擎；
 * - 不进 CM6、零执行、无 contenteditable / 编辑入口；样式走独立只读作用域
 *   （.viewer-scope，见 styles/viewers.css）。
 */

const MEDIA_EXT_RE =
  /\.(mp4|m4v|mov|webm|mkv|avi|wmv|mpe?g|mp3|m4a|wav|flac|ogg|aac)$/i;

export interface PptxRun {
  text: string;
  size?: number | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string | null;
  letterSpacing?: number | null;
}

export interface PptxParagraph {
  runs: PptxRun[];
  align?: string | null;
  bullet?: string | null;
  spaceBefore?: number | null;
  spaceAfter?: number | null;
  lineSpacing?: number | null;
  lineSpacingPt?: number | null;
  marginLeft?: number | null;
  indent?: number | null;
  tabs?: number[] | null;
  endSize?: number | null;
}

export interface PptxBorderEdge {
  width: number;
  color?: string | null;
  style?: string | null;
  none: boolean;
}

export interface PptxCellBorders {
  top?: PptxBorderEdge | null;
  right?: PptxBorderEdge | null;
  bottom?: PptxBorderEdge | null;
  left?: PptxBorderEdge | null;
}

export interface PptxTableCell {
  paragraphs: PptxParagraph[];
  fill?: string | null;
  gridSpan?: number;
  rowSpan?: number;
  hidden?: boolean;
  anchor?: string | null;
  padding?: [number, number, number, number] | null;
  borders?: PptxCellBorders | null;
}

export interface PptxTableRow {
  height?: number;
  cells: PptxTableCell[];
}

export interface PptxTable {
  colWidths: number[];
  rows: PptxTableRow[];
  headerFill?: string | null;
  firstRow?: boolean;
  headerTextColor?: string | null;
  headerBold?: boolean | null;
}

export interface PptxShadow {
  blur: number;
  dist: number;
  dir: number;
  color: string;
}

export interface PptxGradientStop {
  pos: number;
  color: string;
}

export type PptxFill =
  | { type: "solid"; color: string }
  | {
      type: "linearGradient";
      stops: PptxGradientStop[];
      angle?: number | null;
    };

/** 图表数据系列（`c:ser`）：名称 / 分类值 / 数值 / 单色。 */
export interface PptxChartSeries {
  name?: string | null;
  values: number[];
  color?: string | null;
  /** 逐数据点颜色（`c:dPt` 的 solidFill）；缺省用系列色。 */
  pointColors?: (string | null)[] | null;
}

/** 图表（`c:chart`）：kind 为 bar | line | pie。 */
export interface PptxChart {
  kind: "bar" | "line" | "pie";
  title?: string | null;
  categories: string[];
  series: PptxChartSeries[];
  stacked?: boolean | null;
  /** 柱状方向：bar（横）/ col（竖，缺省）。 */
  barDir?: string | null;
  /** 是否绘制图例（`<c:legend>` 存在与否）；缺省按旧行为显示。 */
  showLegend?: boolean | null;
  /** 图表区是否带白底卡片框；false 时透明无边框（chartSpace 无可见填充）。 */
  framed?: boolean | null;
}

/** SmartArt 节点（`dgm:pt`）的一段文本。 */
export interface PptxDiagramNode {
  text: string;
}

/** SmartArt 图表数据。 */
export interface PptxDiagram {
  nodes: PptxDiagramNode[];
}

/** OLE 嵌入对象（`p:oleObj`）：仅登记元数据与嵌入条目。 */
export interface PptxOle {
  name?: string | null;
  progId?: string | null;
  /** 嵌入条目（`ppt/embeddings/...`）；供 `resolve_pptx_embedding` 提取。 */
  embedEntry?: string | null;
}

export interface PptxShape {
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 形状 id（p:cNvPr/@id；用于匹配 p:timing 的 p:spTgt/@spid）。 */
  shapeId?: number | null;
  rotation?: number | null;
  geom?: string | null;
  fill?: PptxFill | null;
  stroke?: string | null;
  strokeWidth?: number | null;
  /** 虚线样式（OOXML `a:ln/a:prstDash/@val`，如 `sysDash`）；缺省 / solid = 实线。 */
  dash?: string | null;
  paragraphs?: PptxParagraph[];
  /** 图表数据（仅 kind=chart）。 */
  chart?: PptxChart | null;
  /** SmartArt 数据（仅 kind=diagram）。 */
  diagram?: PptxDiagram | null;
  /** OLE 元数据（仅 kind=ole）。 */
  ole?: PptxOle | null;
  /** 旧模型内联图片 data URL；新模型为空，改用 imageEntry 按需加载。 */
  image?: string | null;
  /**
   * 图片双色调（`a:duotone`）：[暗端颜色, 亮端颜色]，`#RRGGBB`。
   * 有值时图片经 SVG 滤镜去饱和后按两端色重映射，无值保持原图。
   */
  duotone?: [string, string] | null;
  /** 嵌入图片媒体条目（ppt/media/...）；前端调 resolve_pptx_image 换本地路径。 */
  imageEntry?: string | null;
  /**
   * 图片裁剪区（`a:srcRect`）：[l, t, r, b]，各为原图宽 / 高的分数，允许负值。
   * 可见区域 = 原图 [l, 1-r] × [t, 1-b]；null / 全 0 表示不裁剪。
   */
  crop?: [number, number, number, number] | null;
  anchor?: string | null;
  padding?: [number, number, number, number] | null;
  /** bodyPr wrap="none"：单行不换行。 */
  noWrap?: boolean | null;
  /** bodyPr vert：文本方向（eaVert / vert / vert270）。 */
  vert?: string | null;
  /** roundRect 圆角比例（相对短边；缺省 0.16667）。 */
  roundAdj?: number | null;
  /** prstGeom avLst 引导值（name → 原始 val，1/100000）；可调几何据此变形。 */
  adjust?: Record<string, number> | null;
  /** custGeom 自定义几何：SVG path（原始 path 坐标系）。 */
  customPath?: string | null;
  customPathW?: number | null;
  customPathH?: number | null;
  shadow?: PptxShadow | null;
  headEnd?: string | null;
  tailEnd?: string | null;
  table?: PptxTable | null;
  flipH?: boolean | null;
  flipV?: boolean | null;
  href?: string | null;
  linkAction?: string | null;
  mediaEntry?: string | null;
  mediaKind?: string | null;
  /** bodyPr 自动调整策略：norm（normAutofit 二分收缩）/ sp（按形状）/ none。 */
  autofit?: string | null;
  /** normAutofit fontScale（百分比，如 62.5）。 */
  fontScale?: number | null;
  /** normAutofit lnSpcReduction（百分比，如 10）。 */
  lnSpcReduction?: number | null;
}

export interface PptxAnimationStep {
  shapeId: number;
  effect: string;
  trigger: "onClick" | "withPrevious" | "afterPrevious";
  delayMs?: number | null;
}

export interface PptxDiagnostic {
  kind: string;
  shapeId?: string | null;
  /** 关联形状名（p:cNvPr/@name）。 */
  shapeName?: string | null;
  /** 触发诊断的原始 XML 标记（如 a:prstGeom / c:chart / p:oleObj）。 */
  tag?: string | null;
  detail: string;
}

export interface PptxSlide {
  title: string | null;
  blocks: string[];
  width?: number | null;
  height?: number | null;
  background?: string | null;
  backgroundFill?: PptxFill | null;
  backgroundImage?: string | null;
  shapes?: PptxShape[];
  animations?: PptxAnimationStep[] | null;
  diagnostics?: PptxDiagnostic[];
}

/** 分区（`p14:sectionLst`）：名称 + 0-based 页序号（Rust `read_pptx_sections`）。 */
export interface PptxSection {
  name: string;
  slideIndices: number[];
}

/** 诊断 kind → 占位卡类型名（未知 token 原样显示）。 */
function diagnosticLabel(kind: string): string {
  switch (kind) {
    case "chart":
      return "图表";
    case "smartart":
      return "SmartArt";
    case "ole":
      return "OLE";
    case "unknown-element":
      return "未知元素";
    case "unsupported-geometry":
      return "不支持的形状";
    case "unsupported-effect":
      return "不支持的效果";
    case "media":
    case "missing-media":
      return "媒体";
    case "alternate-content":
      return "兼容内容";
    case "table":
      return "表格";
    case "xml-error":
      return "XML 错误";
    case "slide-missing":
      return "缺少幻灯片";
    default:
      return kind;
  }
}

interface PlaceholderAnchor {
  label: string;
  /** 匹配形状：锚在形状左上角（夹紧在幻灯片内）；未匹配：堆叠在左下角。 */
  x: number;
  y: number;
  /** 未匹配诊断在左下角逐级上移堆叠的序号（仅未匹配时设置）。 */
  stack?: number;
}

/**
 * 把诊断关联到紧凑锚点：优先按 shapeId 在 shapes 里定位，锚在形状左上角
 * （夹紧在幻灯片内，避免溢出）；无匹配时退到左下角逐级堆叠，保证占位可见
 * 且不静默丢失（不再用大块占位覆盖版面）。
 */
function placeholderAnchors(slide: PptxSlide): PlaceholderAnchor[] {
  const diags = slide.diagnostics ?? [];
  if (diags.length === 0) return [];
  const shapes = slide.shapes ?? [];
  const width = slide.width && slide.width > 0 ? slide.width : FALLBACK_W;
  const height = slide.height && slide.height > 0 ? slide.height : FALLBACK_H;
  let stack = 0;
  return diags.flatMap((diag) => {
    const label = diagnosticLabel(diag.kind);
    const matched =
      diag.shapeId != null
        ? shapes.find(
            (s) => s.shapeId != null && String(s.shapeId) === diag.shapeId,
          )
        : undefined;
    // OLE 形状自渲染卡片，占位 chip 不再重复（仍计入徽标 / 列表）。
    if (diag.kind === "ole" && matched?.kind === "ole" && matched.ole != null) {
      return [];
    }
    if (matched) {
      return [
        {
          label,
          x: Math.min(Math.max(matched.x, 0), Math.max(0, width - 1)),
          y: Math.min(Math.max(matched.y, 0), Math.max(0, height - 1)),
        },
      ];
    }
    return [{ label, x: 0, y: height, stack: stack++ }];
  });
}

interface PptxViewerProps {
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}

const FALLBACK_W = 12_192_000;
const FALLBACK_H = 6_858_000;

/** PPTX 页面 100% 基准显示宽（960px；见 docs/design/system/decisions.md「pptx 页面基准宽与全幅（pptx-pages-view）」）。 */
const PPTX_SLIDE_BASE_WIDTH = 960;

// 会话级只读缓存（#2947）：同一文件二次打开直接命中，不再等 IPC。
// 只存已解析的幻灯片节点，按路径 FIFO 限 4 条，关页签 / 重启即失效。
const pptxSlideCache = new Map<string, PptxSlide[]>();
const PPTX_CACHE_LIMIT = 4;

/** 仅测试用：清空会话缓存，避免用例间串味。 */
export function __clearPptxSlideCacheForTests(): void {
  pptxSlideCache.clear();
}

function cachePptxSlides(path: string, slides: PptxSlide[]): void {
  pptxSlideCache.delete(path);
  pptxSlideCache.set(path, slides);
  while (pptxSlideCache.size > PPTX_CACHE_LIMIT) {
    const oldest = pptxSlideCache.keys().next().value;
    if (oldest === undefined) break;
    pptxSlideCache.delete(oldest);
  }
}

/** 把幻灯片 EMU 坐标换算为画布百分比。 */
function pctPos(
  shape: Pick<PptxShape, "x" | "y" | "w" | "h">,
  width: number,
  height: number,
): CSSProperties {
  return {
    position: "absolute",
    left: `${(shape.x / width) * 100}%`,
    top: `${(shape.y / height) * 100}%`,
    width: `${(shape.w / width) * 100}%`,
    height: `${(shape.h / height) * 100}%`,
  };
}

interface RenderCtx {
  width: number;
  height: number;
  widthPt: number;
}

/** 字号 pt → 容器宽度查询单位 cqw（幻灯片画布为 inline-size 容器）。 */
function ptToCqw(pt: number | null | undefined, ctx: RenderCtx): string {
  const size = pt && pt > 0 ? pt : 18;
  return `${((size / ctx.widthPt) * 100).toFixed(3)}cqw`;
}

function emuToCqw(emu: number, ctx: RenderCtx): string {
  return `${((emu / ctx.width) * 100).toFixed(3)}cqw`;
}

/** 估算一段文本在幻灯片上的宽度（EMU），用于计算下一个制表位位置。 */
function estimateTextEmu(text: string, sizePt: number): number {
  let em = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\t" || ch === "\n" || ch === "\r") continue;
    if (ch === " ") em += 0.3;
    else if (code >= 0x2e80) em += 1;
    else if (/[A-Z0-9]/.test(ch)) em += 0.62;
    else em += 0.52;
  }
  return em * sizePt * 12700;
}

/** 缩略图用独立类名前缀，避免与主画布的 .pptx-* 查询 / 测试选择器冲突。 */
function pctClass(thumbnail: boolean | undefined, name: string): string {
  return thumbnail ? `pptx-thumb-${name}` : `pptx-${name}`;
}

/**
 * RenderTree 文本行渲染（format-fidelity-b / 2.4，#2988）：断行 / autofit 由纯函数
 * `layoutParagraphs` 决定，本组件做 run 级样式映射与段落级布局（制表位 / 缩进 /
 * 项目符号 / 段距 / 行距），与 `Paragraphs` 的既有视觉保持一致。
 */
function RenderTreeLines({
  lines,
  ctx,
  inheritColor,
  inheritBold,
  thumbnail,
}: {
  lines: PptxRenderLine[];
  ctx: RenderCtx;
  inheritColor?: string | null;
  inheritBold?: boolean;
  thumbnail?: boolean;
}) {
  return (
    <>
      {lines.map((line, li) => {
        const align =
          line.align === "center" ||
          line.align === "right" ||
          line.align === "justify"
            ? line.align
            : "left";
        const lineHeight = line.lineSpacingPt
          ? emuToCqw(line.lineSpacingPt * 12700, ctx)
          : line.lineSpacing && line.lineSpacing > 0
            ? line.lineSpacing
            : 1.2;
        const tabs = line.tabs ?? [];
        const indent = line.indent ?? 0;
        let marginLeft = line.marginLeft ?? 0;
        // 悬挂缩进：首行文本起点 = marL + indent（indent 常为负），项目符号
        // 占据 [marL+indent, marL) 这段宽度。用显式宽度单元格而非负 text-indent：
        // 负 text-indent 在 WebKit 下会把项目符号甩到形状内容区之外。
        const hangingStart = Math.max(0, marginLeft + indent);
        const hangingWidth = Math.max(0, marginLeft - hangingStart);
        let cursor = hangingStart;
        let stripLeadingTab = false;
        const firstRunText = line.runs[0]?.text ?? "";
        if (
          firstRunText.startsWith("\t") &&
          indent === 0 &&
          tabs.length > 0 &&
          tabs[0] >= cursor
        ) {
          marginLeft = tabs[0];
          cursor = tabs[0];
          stripLeadingTab = true;
        }
        const children: ReactNode[] = [];
        const hasVisibleText = line.runs.some((r) =>
          /[^\s]/.test(r.text ?? ""),
        );
        if (line.bullet && hasVisibleText) {
          const isWingdingsDot = line.bullet === "●";
          const bulletStyle: CSSProperties = isWingdingsDot
            ? {
                fontSize: "0.58em",
                lineHeight: 1,
                display: "inline-block",
                verticalAlign: "baseline",
              }
            : { display: "inline-block" };
          // 有悬挂宽度时项目符号是定宽单元格（文字从 marL 起排）；否则保持
          // 旧的行内圆点 + 固定间隙外观（marL=0 的零 margin 项目符号）。
          if (hangingWidth > 0) {
            children.push(
              <span
                key="bullet"
                className={pctClass(thumbnail, "bullet")}
                style={{
                  ...bulletStyle,
                  width: emuToCqw(hangingWidth, ctx),
                  textAlign: "center",
                  marginRight: 0,
                }}
              >
                {line.bullet}
              </span>,
            );
            cursor = marginLeft;
          } else {
            children.push(
              <span
                key="bullet"
                className={pctClass(thumbnail, "bullet")}
                style={
                  isWingdingsDot
                    ? {
                        ...bulletStyle,
                        marginRight: "0.55em",
                      }
                    : undefined
                }
              >
                {line.bullet}
                {isWingdingsDot ? "" : "\u00a0"}
              </span>,
            );
            cursor += estimateTextEmu(`${line.bullet} `, 18);
          }
        }
        let keySeq = 0;
        const pushTab = () => {
          const next = tabs.find((stop) => stop > cursor + 1);
          let target = next;
          if (target === undefined) {
            const defaultStep = 914400;
            target = (Math.floor(cursor / defaultStep) + 1) * defaultStep;
            while (tabs.some((stop) => Math.abs(stop - target!) <= 1)) {
              target = target! + defaultStep;
            }
          }
          const width = Math.max(0, target - cursor);
          children.push(
            <span
              key={`tab-${li}-${keySeq++}`}
              className={pctClass(thumbnail, "tab")}
              style={{ display: "inline-block", width: emuToCqw(width, ctx) }}
            />,
          );
          cursor = target;
        };
        line.runs.forEach((run, ri) => {
          const sizePt = run.sizePt && run.sizePt > 0 ? run.sizePt : 18;
          const rawRunText = run.text ?? "";
          const isUrlRun = /https?:\/\//i.test(rawRunText);
          // 斜体在 WKWebView 不生效（苹方无伪斜体合成），改用确定性 skewX 兜底：
          // transform 不参与布局，行盒宽度与折行位置不受影响。
          const style: CSSProperties = {
            fontSize: ptToCqw(sizePt, ctx),
            fontWeight: run.bold || inheritBold ? 700 : 400,
            fontStyle: run.italic ? "normal" : undefined,
            display: run.italic ? "inline-block" : undefined,
            transform: run.italic ? "skewX(-12deg)" : undefined,
            textDecoration: run.underline ? "underline" : undefined,
            color: run.color ?? inheritColor ?? undefined,
            fontFamily: isUrlRun
              ? 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif'
              : undefined,
          };
          let runText = rawRunText;
          if (ri === 0 && stripLeadingTab && runText.startsWith("\t")) {
            runText = runText.slice(1);
          }
          const parts = runText.split("\t");
          parts.forEach((part, idx) => {
            if (part.length > 0) {
              children.push(
                <span key={`r-${li}-${ri}-${idx}`} style={style}>
                  {part}
                </span>,
              );
              cursor += estimateTextEmu(part, sizePt);
            }
            if (idx < parts.length - 1) pushTab();
          });
        });
        const effectiveRunSizes = line.runs.map((r) =>
          r.sizePt && r.sizePt > 0 ? r.sizePt : 18,
        );
        const baseSizePt =
          effectiveRunSizes.length > 0 ? Math.max(...effectiveRunSizes) : 18;
        return (
          <p
            key={li}
            className={pctClass(thumbnail, "paragraph")}
            style={{
              textAlign: align,
              lineHeight,
              // 每行由 wrapRunsToLines 预计算（含避头尾悬挂）；white-space: pre
              // 保留空格但禁止浏览器二次折行，避免残留几 px 溢出（如悬挂标点）
              // 被折成孤行。空格语义与 pre-wrap 相同（渲染前已 strip）。
              whiteSpace: "pre",
              marginTop: line.spaceBefore
                ? emuToCqw(line.spaceBefore * 12700, ctx)
                : 0,
              marginBottom: line.spaceAfter
                ? emuToCqw(line.spaceAfter * 12700, ctx)
                : 0,
              marginLeft:
                hangingWidth > 0
                  ? emuToCqw(hangingStart, ctx)
                  : marginLeft
                    ? emuToCqw(marginLeft, ctx)
                    : undefined,
              // 悬挂缩进不再用负 text-indent（WebKit 会把首行项目符号甩出
              // 形状内容区）；首行文本起点由项目符号单元格宽度补足。
              textIndent:
                hangingWidth > 0 || !indent ? undefined : emuToCqw(indent, ctx),
              fontSize: ptToCqw(baseSizePt, ctx),
            }}
          >
            {children.length === 0 ? <span>{"\u200b"}</span> : children}
          </p>
        );
      })}
    </>
  );
}

function Paragraphs({
  paragraphs,
  ctx,
  inheritColor,
  inheritBold,
  alignOverride,
  trimText,
  thumbnail,
}: {
  paragraphs: PptxParagraph[] | undefined;
  ctx: RenderCtx;
  inheritColor?: string | null;
  inheritBold?: boolean;
  alignOverride?: string | null;
  trimText?: boolean;
  thumbnail?: boolean;
}) {
  if (!paragraphs || paragraphs.length === 0) return null;
  return (
    <>
      {paragraphs.map((para, pi) => {
        const alignValue = alignOverride ?? para.align;
        const align =
          alignValue === "center"
            ? "center"
            : alignValue === "right"
              ? "right"
              : alignValue === "justify"
                ? "justify"
                : "left";
        const lineHeight =
          para.lineSpacingPt && para.lineSpacingPt > 0
            ? emuToCqw(para.lineSpacingPt * 12700, ctx)
            : para.lineSpacing && para.lineSpacing > 0
              ? para.lineSpacing
              : 1.2;
        const tabs = para.tabs ?? [];
        const indent = para.indent ?? 0;
        let marginLeft = para.marginLeft ?? 0;
        // 与 RenderTreeLines 同构：首行文本起点 = marL + indent，项目符号占
        // [marL+indent, marL)。表格单元格用两列 grid 实现（折行留在第二列内，
        // 续行左缘对齐 marL），避免负 text-indent 在 WebKit 下甩出单元格。
        const hangingStart = Math.max(0, marginLeft + indent);
        const hangingWidth = Math.max(0, marginLeft - hangingStart);
        let cursor = hangingStart;
        // 首字符是制表符且没有负 hanging indent 时，把该制表位当作整段左缩进：
        // 首行文本位置不变，但折行后的续行与首行文字对齐（不会回到图标下面）。
        let stripLeadingTab = false;
        const firstRunText = para.runs?.[0]?.text ?? "";
        if (
          firstRunText.startsWith("\t") &&
          indent === 0 &&
          tabs.length > 0 &&
          tabs[0] >= cursor
        ) {
          marginLeft = tabs[0];
          cursor = tabs[0];
          stripLeadingTab = true;
        }
        const children: ReactNode[] = [];
        const hasVisibleText = (para.runs ?? []).some((r) =>
          /[^\s]/.test(r.text ?? ""),
        );
        if (para.bullet && hasVisibleText) {
          const isWingdingsDot = para.bullet === "●";
          const bulletStyle: CSSProperties = isWingdingsDot
            ? {
                fontSize: "0.58em",
                lineHeight: 1,
                display: "inline-block",
                verticalAlign: "baseline",
              }
            : { display: "inline-block" };
          if (hangingWidth > 0) {
            children.push(
              <span
                key="bullet"
                className={pctClass(thumbnail, "bullet")}
                style={{
                  ...bulletStyle,
                  width: emuToCqw(hangingWidth, ctx),
                  textAlign: "center",
                  marginRight: 0,
                }}
              >
                {para.bullet}
              </span>,
            );
            cursor = marginLeft;
          } else {
            children.push(
              <span
                key="bullet"
                className={pctClass(thumbnail, "bullet")}
                style={
                  isWingdingsDot
                    ? {
                        ...bulletStyle,
                        marginRight: "0.55em",
                      }
                    : undefined
                }
              >
                {para.bullet}
                {isWingdingsDot ? "" : "\u00a0"}
              </span>,
            );
            cursor += estimateTextEmu(`${para.bullet} `, 18);
          }
        }
        let keySeq = 0;
        const pushTab = () => {
          const next = tabs.find((stop) => stop > cursor + 1);
          // 没有自定义制表位时，PowerPoint 按默认 1 英寸（72pt）步进到下一个
          // 默认制表位；之前用 cursor + 2em 会把多 Tab 段落的文字拉得过左。
          let target = next;
          if (target === undefined) {
            const defaultStep = 914400;
            target = (Math.floor(cursor / defaultStep) + 1) * defaultStep;
            while (tabs.some((stop) => Math.abs(stop - target!) <= 1)) {
              target = target! + defaultStep;
            }
          }
          const width = Math.max(0, target - cursor);
          children.push(
            <span
              key={`tab-${pi}-${keySeq++}`}
              className={pctClass(thumbnail, "tab")}
              style={{ display: "inline-block", width: emuToCqw(width, ctx) }}
            />,
          );
          cursor = target;
        };
        // 末尾仅空白 / Tab 的 run 在 PowerPoint 里不参与可见排版；留在行内会
        // 生成多余的制表位/空行并把后续段落挤出固定高度单元格。
        const runs = (para.runs ?? []).slice();
        if (trimText) {
          while (runs.length > 0 && !/[^ \t\r\n]/.test(runs[0].text ?? "")) {
            runs.shift();
          }
          if (runs.length > 0) {
            const firstRun = runs[0];
            const trimmedStart = (firstRun.text ?? "").replace(/^[ \t]+/u, "");
            if (trimmedStart !== (firstRun.text ?? "")) {
              runs[0] = { ...firstRun, text: trimmedStart };
            }
          }
        }
        while (
          runs.length > 0 &&
          !/[^ \t\r\n]/.test(runs[runs.length - 1].text ?? "")
        ) {
          runs.pop();
        }
        if (runs.length > 0) {
          const lastRun = runs[runs.length - 1];
          const trimmedText = (lastRun.text ?? "").replace(/[ \t]+$/u, "");
          if (trimmedText !== (lastRun.text ?? "")) {
            runs[runs.length - 1] = { ...lastRun, text: trimmedText };
          }
        }
        runs.forEach((run, ri) => {
          const sizePt = run.size && run.size > 0 ? run.size : 18;
          const rawRunText = run.text ?? "";
          // 长链接按原字体排会略宽于 PPT 默认西文字体，把本应一行的链接挤成两行；
          // 对 URL run 做极轻微的负字距，贴近 PowerPoint 的字宽且不改变字号。
          const isUrlRun = /https?:\/\//i.test(rawRunText);
          // 斜体同 RenderTreeLines：WKWebView 不合成中文伪斜体，用 skewX 兜底。
          const style: CSSProperties = {
            fontSize: ptToCqw(sizePt, ctx),
            fontWeight: run.bold || inheritBold ? 700 : 400,
            fontStyle: run.italic ? "normal" : undefined,
            display: run.italic ? "inline-block" : undefined,
            transform: run.italic ? "skewX(-12deg)" : undefined,
            textDecoration: run.underline ? "underline" : undefined,
            color: run.color ?? inheritColor ?? undefined,
            letterSpacing:
              run.letterSpacing && Math.abs(run.letterSpacing) > 0.01
                ? emuToCqw(run.letterSpacing * 12700, ctx)
                : isUrlRun
                  ? "-0.04em"
                  : undefined,
            fontFamily: isUrlRun
              ? 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif'
              : undefined,
          };
          let runText = rawRunText;
          if (ri === 0 && stripLeadingTab && runText.startsWith("\t")) {
            runText = runText.slice(1);
          }
          const parts = runText.split("\t");
          parts.forEach((part, idx) => {
            if (part.length > 0) {
              // <a:br/> 编码为 run 内的 \n：回退路径按硬换行拆成多段。
              const segments = part.split("\n");
              segments.forEach((seg, si) => {
                if (si > 0) children.push(<br key={`br-${pi}-${ri}-${idx}-${si}`} />);
                if (seg.length > 0) {
                  children.push(
                    <span key={`r-${pi}-${ri}-${idx}-${si}`} style={style}>
                      {seg}
                    </span>,
                  );
                }
              });
              cursor += estimateTextEmu(part, sizePt);
            }
            if (idx < parts.length - 1) pushTab();
          });
        });
        const isBlank = children.length === 0;
        // <p> 必须自带字号：否则无单位 line-height 的 strut 与 .pptx-bullet 的
        // em 尺寸都落到 .viewer-scope 的 17px，缩略图里行盒被撑成固定高度、
        // 项目符号也不随段落字号缩放。取 run 最大字号（未标字号的 run 渲染为
        // 18pt），空段回退 endSize。
        const effectiveRunSizes = (para.runs ?? []).map((r) =>
          r.size && r.size > 0 ? r.size : 18,
        );
        const baseSizePt = isBlank
          ? para.endSize && para.endSize > 0
            ? para.endSize
            : 18
          : effectiveRunSizes.length > 0
            ? Math.max(...effectiveRunSizes)
            : para.endSize && para.endSize > 0
              ? para.endSize
              : 18;
        const runChildren = isBlank ? <span>{"\u200b"}</span> : children;
        // 有悬挂宽度时用两列 grid：项目符号占第一列（定宽），文字进第二列，
        // 折行留在第二列内 → 续行左缘与首行文字对齐（都在 marL）。
        const hangingGrid =
          !isBlank && para.bullet && hasVisibleText && hangingWidth > 0;
        // 项目符号是 children[0]，其余 run/tab 进第二列。
        const bulletChild = hangingGrid ? children[0] : null;
        const restChildren = hangingGrid ? children.slice(1) : runChildren;
        return (
          <p
            key={pi}
            className={`${pctClass(thumbnail, "paragraph")}${isBlank ? ` ${pctClass(thumbnail, "paragraph-blank")}` : ""}`}
            style={{
              textAlign: align,
              lineHeight,
              marginTop: para.spaceBefore
                ? emuToCqw(para.spaceBefore * 12700, ctx)
                : 0,
              marginBottom: para.spaceAfter
                ? emuToCqw(para.spaceAfter * 12700, ctx)
                : 0,
              marginLeft: hangingGrid
                ? emuToCqw(hangingStart, ctx)
                : marginLeft
                  ? emuToCqw(marginLeft, ctx)
                  : undefined,
              textIndent:
                hangingGrid || !indent ? undefined : emuToCqw(indent, ctx),
              fontSize: ptToCqw(baseSizePt, ctx),
              ...(hangingGrid
                ? {
                    display: "grid",
                    gridTemplateColumns: `${emuToCqw(hangingWidth, ctx)} minmax(0, 1fr)`,
                    alignItems: "baseline",
                  }
                : {}),
            }}
          >
            {hangingGrid ? (
              <>
                {bulletChild}
                <span>{restChildren}</span>
              </>
            ) : (
              runChildren
            )}
          </p>
        );
      })}
    </>
  );
}

function edgeBorderStyle(
  edge: PptxBorderEdge | null | undefined,
  ctx: RenderCtx,
): string | undefined {
  if (!edge) return undefined;
  if (edge.none) return "none";
  const width = Math.max(edge.width, 6350);
  const style = edge.style ?? "solid";
  const color = edge.color ?? "var(--pptx-fixed-ink)";
  return `${emuToCqw(width, ctx)} ${style} ${color}`;
}

function trimCellParagraphSpacing(
  paragraphs: PptxParagraph[] | undefined,
): PptxParagraph[] | undefined {
  if (!paragraphs || paragraphs.length === 0) return paragraphs;
  const out = paragraphs.map((p) => ({ ...p }));
  delete out[0].spaceBefore;
  delete out[out.length - 1].spaceAfter;
  return out;
}

function TableShape({
  shape,
  ctx,
  style,
  thumbnail,
  anim,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  style: CSSProperties;
  thumbnail?: boolean;
  anim?: PptxShapeAnim | null;
}) {
  const table = shape.table;
  if (!table) return null;
  const colSum = table.colWidths.reduce((a, b) => a + b, 0) || 1;
  const rowHeights = table.rows.map((r) => r.height ?? 0);
  const rowSum = rowHeights.reduce((a, b) => a + b, 0);
  // shape.h 是表格框的 ext cy，真实行高另计（rows[].height）。用行高合计覆盖
  // 框高，否则 <table height:100%> + tr 百分比会把行拉伸到框高（WPS 按行高渲染）。
  const frameStyle =
    rowSum > 0 ? { ...style, height: emuToCqw(rowSum, ctx) } : style;
  return (
    <div
      className={`${pctClass(thumbnail, "table-frame")}${animClassOf(anim)}`}
      style={frameStyle}
      data-testid={thumbnail ? undefined : "pptx-table"}
      data-pptx-shape-id={shape.shapeId ?? undefined}
    >
      <table className={pctClass(thumbnail, "table")}>
        <colgroup>
          {table.colWidths.map((w, i) => (
            <col key={i} style={{ width: `${(w / colSum) * 100}%` }} />
          ))}
        </colgroup>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr
              key={ri}
              style={
                rowSum > 0 && row.height
                  ? { height: `${(row.height / rowSum) * 100}%` }
                  : undefined
              }
            >
              {row.cells.map((cell, ci) => {
                if (cell.hidden) return null;
                const isHeader =
                  ri === 0 && (table.firstRow || !!table.headerFill);
                const bg =
                  cell.fill ?? (isHeader ? table.headerFill : undefined);
                const headerInk =
                  table.headerTextColor ?? "var(--pptx-fixed-paper)";
                const cellInk = isHeader ? headerInk : "var(--pptx-fixed-ink)";
                const b = cell.borders;
                const pad = cell.padding ?? null;
                return (
                  <td
                    key={ci}
                    colSpan={
                      cell.gridSpan && cell.gridSpan > 1
                        ? cell.gridSpan
                        : undefined
                    }
                    rowSpan={
                      cell.rowSpan && cell.rowSpan > 1
                        ? cell.rowSpan
                        : undefined
                    }
                    style={{
                      background: bg ?? undefined,
                      color: cellInk,
                      verticalAlign:
                        cell.anchor === "middle"
                          ? "middle"
                          : cell.anchor === "bottom"
                            ? "bottom"
                            : "top",
                      padding: pad
                        ? `${emuToCqw(pad[0], ctx)} ${emuToCqw(pad[1], ctx)} ${emuToCqw(pad[2], ctx)} ${emuToCqw(pad[3], ctx)}`
                        : undefined,
                      borderTop: edgeBorderStyle(b?.top, ctx),
                      borderRight: edgeBorderStyle(b?.right, ctx),
                      borderBottom: edgeBorderStyle(b?.bottom, ctx),
                      borderLeft: edgeBorderStyle(b?.left, ctx),
                    }}
                  >
                    <Paragraphs
                      paragraphs={trimCellParagraphSpacing(cell.paragraphs)}
                      ctx={ctx}
                      thumbnail={thumbnail}
                      inheritColor={cellInk}
                      inheritBold={isHeader && !!table.headerBold}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function shapeIsClickableMedia(shape: PptxShape): boolean {
  if (shape.mediaEntry) return true;
  if (!shape.href || /^https?:\/\//i.test(shape.href)) return false;
  if (shape.linkAction && /media/i.test(shape.linkAction)) return true;
  return MEDIA_EXT_RE.test(shape.href.split(/[?#]/)[0] ?? "");
}

/** 入场动画状态 → 类名后缀（前置隐藏 / 进入过渡；无动画为空串）。 */
function animClassOf(anim: PptxShapeAnim | null | undefined): string {
  if (!anim) return "";
  if (anim.hidden) return " pptx-anim-pre";
  return anim.effect ? ` pptx-anim-enter pptx-anim-${anim.effect}` : "";
}

/**
 * 颜色是否带 alpha（半透明）：8 位 hex `#RRGGBBAA`、4 位 hex `#RGBA` 或 `rgba(...)`。
 * Rust 模型在 alpha==1 时产出 `#RRGGBB`，alpha<1 时产出 `#RRGGBBAA`。
 */
function colorHasAlpha(color: string): boolean {
  const c = color.trim().replace(/^#/, "");
  return c.length === 8 || c.length === 4 || /^rgba\(/i.test(color.trim());
}

/** 填充 → CSS background 值；渐变产 `linear-gradient(<angle>deg, c p%, ...)`。 */
function fillToCss(fill: PptxFill | null | undefined): string | undefined {
  if (!fill) return undefined;
  if (fill.type === "solid") return fill.color;
  const angle = fill.angle != null ? fill.angle : 90;
  const stops = fill.stops
    .map((s) => `${s.color} ${(s.pos * 100).toFixed(2)}%`)
    .join(", ");
  return `linear-gradient(${angle}deg, ${stops})`;
}

/** 填充是否含实色（用于文字反白判断）。 */
function fillSolidColor(fill: PptxFill | null | undefined): string | undefined {
  if (!fill) return undefined;
  return fill.type === "solid" ? fill.color : fill.stops[0]?.color;
}

const DASH_BORDER_STYLE: Record<string, "dotted" | "dashed"> = {
  dot: "dotted",
  sysDot: "dotted",
  dash: "dashed",
  sysDash: "dashed",
  lgDash: "dashed",
  dashDot: "dashed",
  sysDashDot: "dashed",
  sysDashDotDot: "dashed",
  lgDashDot: "dashed",
  lgDashDotDot: "dashed",
};

/** 各 prstDash 的线段节奏（相对线宽倍数，PowerPoint 默认比例）。 */
const DASH_PATTERN: Record<string, number[]> = {
  dot: [1, 1],
  sysDot: [1, 1],
  dash: [3, 1],
  sysDash: [3, 1],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
};

function dashToBorderStyle(
  dash: string | null | undefined,
): "dotted" | "dashed" | undefined {
  if (!dash) return undefined;
  return DASH_BORDER_STYLE[dash];
}

function dashToStrokeDasharray(
  dash: string | null | undefined,
  strokeWidth: number,
): string | undefined {
  if (!dash) return undefined;
  const pattern = DASH_PATTERN[dash];
  if (!pattern || !(strokeWidth > 0)) return undefined;
  return pattern.map((n) => (n * strokeWidth).toFixed(1)).join(" ");
}

const CHART_PALETTE = [1, 2, 3, 4, 5, 6] as const;

function ChartNode({
  shape,
  ctx,
  testid,
  thumbnail,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  testid?: string;
  thumbnail?: boolean;
}) {
  const chart = shape.chart;
  if (!chart) return null;
  const pos = pctPos(shape, ctx.width, ctx.height);
  const transform = shape.rotation ? `rotate(${shape.rotation}deg)` : undefined;
  const shapeIdAttr =
    shape.shapeId != null ? { "data-pptx-shape-id": shape.shapeId } : {};
  const hasData =
    chart.series.length > 0 &&
    chart.series.some((s) => s.values.length > 0) &&
    chart.categories.length > 0;
  const colorOf = (i: number, ser?: PptxChartSeries): string =>
    ser?.color ??
    `var(--pptx-chart-${CHART_PALETTE[i % CHART_PALETTE.length]})`;

  let svg: ReactNode = null;
  if (hasData) {
    const W = 100;
    const H = 60;
    const padL = 6;
    const padB = 6;
    const padT = 4;
    const plotW = W - padL - 2;
    const plotH = H - padT - padB;
    const cats = chart.categories;
    const series = chart.series;
    const maxV = Math.max(
      1,
      ...series.flatMap((s) => s.values.map((v) => Math.abs(v))),
    );
    if (chart.kind === "pie") {
      const ser = series[0];
      const total = ser.values.reduce((a, b) => a + Math.abs(b), 0) || 1;
      // 饼图占满整个图表框（方形 viewBox）：旧的 100x60 让饼过小，被后画的
      // 白色圆形自定义几何整块盖住，真机 slide6 的圆环完全不可见。
      const cx = 50;
      const cy = 50;
      const r = 48;
      const sectors = ser.values.reduce<{ nodes: ReactNode[]; acc: number }>(
        (state, v, i) => {
          const frac = Math.abs(v) / total;
          const a0 = state.acc;
          const a1 = state.acc + frac * Math.PI * 2;
          const x0 = cx + r * Math.cos(a0);
          const y0 = cy + r * Math.sin(a0);
          const x1 = cx + r * Math.cos(a1);
          const y1 = cy + r * Math.sin(a1);
          const large = frac > 0.5 ? 1 : 0;
          state.nodes.push(
            <path
              key={i}
              d={`M ${cx} ${cy} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`}
              fill={ser.pointColors?.[i] ?? colorOf(i, ser)}
            />,
          );
          state.acc = a1;
          return state;
        },
        { nodes: [], acc: -Math.PI / 2 },
      ).nodes;
      svg = (
        <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet">
          {sectors}
        </svg>
      );
    } else if (chart.kind === "line") {
      const xAt = (i: number) =>
        padL + (cats.length <= 1 ? plotW / 2 : (i / (cats.length - 1)) * plotW);
      const yAt = (v: number) => padT + plotH - (Math.abs(v) / maxV) * plotH;
      const polylines = series.map((s, si) => (
        <polyline
          key={si}
          points={s.values
            .map((v, i) => `${xAt(i).toFixed(2)},${yAt(v).toFixed(2)}`)
            .join(" ")}
          fill="none"
          stroke={colorOf(si, s)}
          strokeWidth={1.5}
        />
      ));
      const dots = series.flatMap((s, si) =>
        s.values.map((v, i) => (
          <circle
            key={`${si}-${i}`}
            cx={xAt(i)}
            cy={yAt(v)}
            r={1.2}
            fill={colorOf(si, s)}
          />
        )),
      );
      svg = (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
          <line
            x1={padL}
            y1={padT + plotH}
            x2={W - 2}
            y2={padT + plotH}
            stroke="var(--pptx-fixed-ink)"
            strokeWidth={0.5}
          />
          {polylines}
          {dots}
        </svg>
      );
    } else {
      const horizontal = chart.barDir === "bar";
      const groupW = plotW / Math.max(1, cats.length);
      const barW = Math.max(1.5, groupW / (series.length + 1));
      const bars: ReactNode[] = [];
      cats.forEach((_, ci) => {
        series.forEach((s, si) => {
          const v = s.values[ci] ?? 0;
          const frac = Math.abs(v) / maxV;
          if (horizontal) {
            const y =
              padT +
              ci * (plotH / cats.length) +
              (plotH / cats.length - barW) / 2 +
              si * barW;
            bars.push(
              <rect
                key={`${ci}-${si}`}
                x={padL}
                y={y.toFixed(2)}
                width={(frac * plotW).toFixed(2)}
                height={barW.toFixed(2)}
                fill={colorOf(si, s)}
              />,
            );
          } else {
            const x =
              padL +
              ci * groupW +
              (groupW - series.length * barW) / 2 +
              si * barW;
            bars.push(
              <rect
                key={`${ci}-${si}`}
                x={x.toFixed(2)}
                y={(padT + plotH - frac * plotH).toFixed(2)}
                width={barW.toFixed(2)}
                height={(frac * plotH).toFixed(2)}
                fill={colorOf(si, s)}
              />,
            );
          }
        });
      });
      svg = (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
          <line
            x1={padL}
            y1={padT + plotH}
            x2={W - 2}
            y2={padT + plotH}
            stroke="var(--pptx-fixed-ink)"
            strokeWidth={0.5}
          />
          {bars}
        </svg>
      );
    }
  }

  return (
    <div
      className={pctClass(thumbnail, "chart")}
      data-testid={testid}
      data-kind={shape.kind}
      {...shapeIdAttr}
      style={{
        ...pos,
        transform,
        ...(chart.framed === false
          ? {
              padding: 0,
              border: "none",
              background: "transparent",
              borderRadius: 0,
            }
          : {}),
      }}
    >
      {chart.title ? (
        <div className={pctClass(thumbnail, "chart-title")}>{chart.title}</div>
      ) : null}
      {hasData ? (
        svg
      ) : (
        <div className={pctClass(thumbnail, "chart-empty")}>图表无数据</div>
      )}
      {chart.showLegend === false ? null : (
        <div className={pctClass(thumbnail, "chart-legend")}>
          {chart.series.map((s, i) => (
            <span
              key={i}
              className={pctClass(thumbnail, "chart-series")}
              style={{ color: colorOf(i, s) }}
            >
              {s.name || "系列"}
            </span>
          ))}
          {chart.categories.map((c, i) => (
            <span key={i} className={pctClass(thumbnail, "chart-category")}>
              {c}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function DiagramNode({
  shape,
  ctx,
  testid,
  thumbnail,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  testid?: string;
  thumbnail?: boolean;
}) {
  const diagram = shape.diagram;
  if (!diagram) return null;
  const pos = pctPos(shape, ctx.width, ctx.height);
  const transform = shape.rotation ? `rotate(${shape.rotation}deg)` : undefined;
  const shapeIdAttr =
    shape.shapeId != null ? { "data-pptx-shape-id": shape.shapeId } : {};
  return (
    <div
      className={pctClass(thumbnail, "diagram")}
      data-testid={testid}
      data-kind={shape.kind}
      {...shapeIdAttr}
      style={{ ...pos, transform }}
    >
      <ol className={pctClass(thumbnail, "diagram-nodes")}>
        {diagram.nodes.map((n, i) => (
          <li key={i} className={pctClass(thumbnail, "diagram-node")}>
            {n.text}
          </li>
        ))}
      </ol>
    </div>
  );
}

function OleNode({
  shape,
  ctx,
  testid,
  thumbnail,
  onOpenOle,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  testid?: string;
  thumbnail?: boolean;
  onOpenOle?: (ole: PptxOle) => void;
}) {
  const ole = shape.ole;
  if (!ole) return null;
  const pos = pctPos(shape, ctx.width, ctx.height);
  const transform = shape.rotation ? `rotate(${shape.rotation}deg)` : undefined;
  const shapeIdAttr =
    shape.shapeId != null ? { "data-pptx-shape-id": shape.shapeId } : {};
  const label = ole.name || ole.progId || "未命名";
  const hint = ole.embedEntry ? "点击用外部应用打开" : "缺少内嵌对象";
  const interactive =
    !thumbnail && !!onOpenOle
      ? {
          role: "button" as const,
          tabIndex: 0,
          "aria-label": "用外部应用打开 OLE 对象",
          onClick: () => {
            onOpenOle?.(ole);
          },
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpenOle?.(ole);
            }
          },
        }
      : {};
  return (
    <div
      className={pctClass(thumbnail, "ole")}
      data-testid={testid}
      data-kind={shape.kind}
      {...shapeIdAttr}
      style={{ ...pos, transform }}
      {...interactive}
    >
      <div className={pctClass(thumbnail, "ole-title")}>OLE 对象</div>
      <div className={pctClass(thumbnail, "ole-name")}>{label}</div>
      <div className={pctClass(thumbnail, "ole-hint")}>{hint}</div>
    </div>
  );
}

function ShapeNode({
  shape,
  ctx,
  testid,
  thumbnail,
  onOpenMedia,
  anim,
  node,
  imageSrc,
  onOpenOle,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  testid?: string;
  thumbnail?: boolean;
  onOpenMedia?: (shape: PptxShape) => void;
  anim?: PptxShapeAnim | null;
  node?: PptxRenderNode;
  /** 按 imageEntry 解析出的本地图片路径（新模型按需加载）。 */
  imageSrc?: string | null;
  onOpenOle?: (ole: PptxOle) => void;
}) {
  // spAutoFit 形状按文本增高：渲染用 node.rect（含长高后的 BMW/H），否则文本
  // 仍按原形状高度溢出边框（真机 p42 客户需求框文字压红框）。仅影响形状外框，
  // 文本容器 inset:0 随之长高，内边距不变。
  const rect = node?.rect ?? shape;
  const pos = pctPos(rect, ctx.width, ctx.height);
  const transform = shape.rotation ? `rotate(${shape.rotation}deg)` : undefined;
  const markerId = useId().replace(/:/g, "");
  const clickable = !thumbnail && !!onOpenMedia && shapeIsClickableMedia(shape);
  const animClass = animClassOf(anim);
  const shapeIdAttr =
    shape.shapeId != null ? { "data-pptx-shape-id": shape.shapeId } : {};
  const fillCss = fillToCss(shape.fill);
  const hasFill = fillCss != null;
  const interaction = clickable
    ? {
        role: "button" as const,
        tabIndex: 0,
        title: shape.mediaKind === "audio" ? "点击播放音频" : "点击播放视频",
        "data-pptx-media": "true",
        onClick: () => {
          onOpenMedia?.(shape);
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpenMedia?.(shape);
          }
        },
      }
    : {};

  if (shape.kind === "image") {
    const src = shape.image ?? imageSrc ?? null;
    if (!src) return null;
    const duotone = shape.duotone ?? null;
    const imageClass = `${pctClass(thumbnail, "shape-image")}${clickable ? " pptx-shape-media" : ""}${animClass}`;
    // a:srcRect 裁剪：把原图 [l, 1-r] × [t, 1-b] 映射到形状盒。负值（outset）
    // 让可见区越过原图边界，越界部分自然透明；cw/ch <= 0 无可见区，不渲染。
    const [cl, ct, cr, cb] = shape.crop ?? [0, 0, 0, 0];
    const cw = 1 - cl - cr;
    const ch = 1 - ct - cb;
    const hasCrop = shape.crop != null && (cl !== 0 || ct !== 0 || cr !== 0 || cb !== 0);
    if (hasCrop && (cw <= 0 || ch <= 0)) return null;
    if (duotone || hasCrop) {
      // a:duotone：先去饱和为灰度，再按 [暗端, 亮端] 逐通道线性重映射。
      const toRgb = (hex: string): [number, number, number] => {
        const c = hex.trim().replace(/^#/, "");
        const v = c.length === 3
          ? c.split("").map((ch) => ch + ch).join("")
          : c.padEnd(6, "0").slice(0, 6);
        return [
          parseInt(v.slice(0, 2), 16) / 255,
          parseInt(v.slice(2, 4), 16) / 255,
          parseInt(v.slice(4, 6), 16) / 255,
        ];
      };
      const [r1, g1, b1] = duotone ? toRgb(duotone[0]) : [0, 0, 0];
      const [r2, g2, b2] = duotone ? toRgb(duotone[1]) : [1, 1, 1];
      const duoId = `${markerId}-duotone`;
      return (
        <svg
          className={imageClass}
          data-testid={testid}
          {...shapeIdAttr}
          {...interaction}
          style={{ ...pos, transform }}
          viewBox={hasCrop ? `${cl} ${ct} ${cw} ${ch}` : "0 0 1 1"}
          preserveAspectRatio="none"
        >
          {duotone && (
            <defs>
              <filter id={duoId} colorInterpolationFilters="sRGB">
                <feColorMatrix type="saturate" values="0" />
                <feComponentTransfer>
                  <feFuncR type="table" tableValues={`${r1} ${r2}`} />
                  <feFuncG type="table" tableValues={`${g1} ${g2}`} />
                  <feFuncB type="table" tableValues={`${b1} ${b2}`} />
                </feComponentTransfer>
              </filter>
            </defs>
          )}
          <image
            href={src}
            x="0"
            y="0"
            width="1"
            height="1"
            preserveAspectRatio="none"
            filter={duotone ? `url(#${duoId})` : undefined}
          />
        </svg>
      );
    }
    return (
      <img
        className={imageClass}
        data-testid={testid}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        style={{ ...pos, transform }}
        {...shapeIdAttr}
        {...interaction}
      />
    );
  }

  if (shape.kind === "table" && shape.table) {
    return (
      <TableShape
        shape={shape}
        ctx={ctx}
        style={{ ...pos, transform }}
        thumbnail={thumbnail}
        anim={anim}
      />
    );
  }

  if (shape.kind === "chart" && shape.chart) {
    return (
      <ChartNode
        shape={shape}
        ctx={ctx}
        testid={testid}
        thumbnail={thumbnail}
      />
    );
  }

  if (shape.kind === "diagram" && shape.diagram) {
    return (
      <DiagramNode
        shape={shape}
        ctx={ctx}
        testid={testid}
        thumbnail={thumbnail}
      />
    );
  }

  if (shape.kind === "ole" && shape.ole) {
    return (
      <OleNode
        shape={shape}
        ctx={ctx}
        testid={testid}
        thumbnail={thumbnail}
        onOpenOle={onOpenOle}
      />
    );
  }

  if (shape.kind === "line") {
    // 用形状真实 EMU 坐标绘制并给零宽/零高直线补描边厚度占位，避免竖线、
    // 横线因 SVG 宽/高为 0 而消失或溢出成斜线；支持肘形连接符与箭头。
    const sw = Math.max(shape.strokeWidth ?? 12700, 6350);
    const pad = sw / 2;
    const W = Math.max(shape.w, 0) + sw;
    const H = Math.max(shape.h, 0) + sw;
    const g = (shape.geom ?? "line").toLowerCase();
    const adj = shape.adjust ?? undefined;
    const av = (name: string, def: number): number => {
      const v = adj?.[name];
      return typeof v === "number" && Number.isFinite(v) ? v : def;
    };
    // 连接符 adj 是相对形状框的比例，但真实 deck 会出现远超 [0,1] 与负值
    // （如 adj1=1800000、adj1=-47940），夹紧会让折点塌到端点、箭头不可见。
    // 只挡非有限值，量级上限防溢出。
    const frac = (name: string, def: number): number => {
      const v = av(name, def) / 100000;
      if (!Number.isFinite(v)) return def / 100000;
      return Math.min(1_000_000, Math.max(-1_000_000, v));
    };
    const fx = (x: number) => (shape.flipH ? shape.w - x : x) + pad;
    const fy = (y: number) => (shape.flipV ? shape.h - y : y) + pad;
    let d: string;
    if (g === "line" || g === "straightconnector1") {
      d = `M ${fx(0)} ${fy(0)} L ${fx(shape.w)} ${fy(shape.h)}`;
    } else if (g === "bentconnector2") {
      d = `M ${fx(0)} ${fy(0)} L ${fx(shape.w)} ${fy(0)} L ${fx(shape.w)} ${fy(shape.h)}`;
    } else if (g === "bentconnector3") {
      const x1 = shape.w * frac("adj1", 50000);
      d = `M ${fx(0)} ${fy(0)} L ${fx(x1)} ${fy(0)} L ${fx(x1)} ${fy(shape.h)} L ${fx(shape.w)} ${fy(shape.h)}`;
    } else if (g === "bentconnector4") {
      const x1 = shape.w * frac("adj1", 50000);
      const y1 = shape.h * frac("adj2", 50000);
      d = `M ${fx(0)} ${fy(0)} L ${fx(x1)} ${fy(0)} L ${fx(x1)} ${fy(y1)} L ${fx(shape.w)} ${fy(y1)} L ${fx(shape.w)} ${fy(shape.h)}`;
    } else if (g === "bentconnector5") {
      const x1 = shape.w * frac("adj1", 50000);
      const y1 = shape.h * frac("adj2", 50000);
      const x2 = shape.w * frac("adj3", 50000);
      d = `M ${fx(0)} ${fy(0)} L ${fx(x1)} ${fy(0)} L ${fx(x1)} ${fy(y1)} L ${fx(x2)} ${fy(y1)} L ${fx(x2)} ${fy(shape.h)} L ${fx(shape.w)} ${fy(shape.h)}`;
    } else if (g.startsWith("curvedconnector")) {
      const xm = shape.w / 2;
      const ym = shape.h / 2;
      if (g === "curvedconnector2") {
        d = `M ${fx(0)} ${fy(0)} C ${fx(xm)} ${fy(0)} ${fx(xm)} ${fy(shape.h)} ${fx(shape.w)} ${fy(shape.h)}`;
      } else if (g === "curvedconnector3") {
        d = `M ${fx(0)} ${fy(0)} C ${fx(xm)} ${fy(0)} ${fx(xm)} ${fy(ym)} ${fx(shape.w)} ${fy(ym)} C ${fx(xm)} ${fy(ym)} ${fx(xm)} ${fy(shape.h)} ${fx(0)} ${fy(shape.h)}`;
      } else if (g === "curvedconnector4") {
        d = `M ${fx(0)} ${fy(0)} C ${fx(shape.w * 0.7)} ${fy(0)} ${fx(shape.w * 0.7)} ${fy(shape.h)} ${fx(0)} ${fy(shape.h)}`;
      } else {
        d = `M ${fx(0)} ${fy(0)} C ${fx(shape.w * 0.6)} ${fy(0)} ${fx(shape.w * 0.4)} ${fy(ym)} ${fx(shape.w * 0.8)} ${fy(ym)} C ${fx(shape.w * 0.4)} ${fy(ym)} ${fx(shape.w * 0.6)} ${fy(shape.h)} ${fx(0)} ${fy(shape.h)}`;
      }
    } else {
      d = `M ${fx(0)} ${fy(0)} L ${fx(shape.w)} ${fy(shape.h)}`;
    }
    const stroke = shape.stroke ?? "var(--pptx-fixed-ink)";
    const headId = `${markerId}-head`;
    const tailId = `${markerId}-tail`;
    // 细线（0.75pt）用 strokeWidth 单位只有 2.4pt 箭头，真机上不可见；
    // 改用用户单位并设 7.5pt 下限，粗线仍按线宽 3.2 倍（3pt → 9.6pt）。
    const markerSize = Math.max(sw * 3.2, 95250);
    const marker = (id: string) => (
      <marker
        id={id}
        viewBox="0 0 10 10"
        refX="9"
        refY="5"
        markerWidth={markerSize}
        markerHeight={markerSize}
        orient="auto-start-reverse"
        markerUnits="userSpaceOnUse"
      >
        <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: stroke }} />
      </marker>
    );
    return (
      <svg
        className={`${pctClass(thumbnail, "shape-line")}${animClass}`}
        data-testid={testid}
        {...shapeIdAttr}
        style={{
          position: "absolute",
          left: emuToCqw(shape.x - pad, ctx),
          top: emuToCqw(shape.y - pad, ctx),
          width: emuToCqw(W, ctx),
          height: emuToCqw(H, ctx),
          transform,
          overflow: "visible",
        }}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
      >
        {(shape.headEnd || shape.tailEnd) && (
          <defs>
            {shape.headEnd ? marker(headId) : null}
            {shape.tailEnd ? marker(tailId) : null}
          </defs>
        )}
        <path
          d={d}
          fill="none"
          strokeWidth={sw}
          style={{ stroke }}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={dashToStrokeDasharray(shape.dash, sw)}
          markerStart={shape.headEnd ? `url(#${headId})` : undefined}
          markerEnd={shape.tailEnd ? `url(#${tailId})` : undefined}
        />
      </svg>
    );
  }

  const geom = (shape.geom ?? "").toLowerCase();
  // 简单几何走 CSS（背景 / 圆角 / 边框）；其余受支持预设走 SVG path。
  const cssGeom =
    geom === "rect" ||
    geom === "roundrect" ||
    geom === "round2diagrect" ||
    geom === "round2samerect" ||
    geom === "flowchartalternateprocess" ||
    geom === "ellipse" ||
    geom === "oval";
  const roundedGeom =
    geom === "roundrect" ||
    geom === "round2diagrect" ||
    geom === "round2samerect" ||
    geom === "flowchartalternateprocess";
  const roundRatio =
    geom === "roundrect" ? (shape.roundAdj ?? 0.16667) : 0.16667;
  const radius = roundedGeom
    ? emuToCqw(Math.min(shape.w, shape.h) * roundRatio, ctx)
    : geom === "ellipse" || geom === "oval"
      ? "50%"
      : undefined;
  const hasCustom = !!shape.customPath;
  const presetPath =
    !cssGeom && !hasCustom
      ? presetGeometrySvgPath(shape.geom, shape.w, shape.h, shape.adjust ?? undefined)
      : null;
  const hasPresetGeom = !!presetPath;
  const shadowOf = shape.shadow
    ? (() => {
        const rad = (shape.shadow.dir * Math.PI) / 180;
        const dx = Math.cos(rad) * shape.shadow.dist;
        const dy = Math.sin(rad) * shape.shadow.dist;
        return { dx, dy, blur: shape.shadow.blur, color: shape.shadow.color };
      })()
    : null;
  const shadowFilter = shadowOf
    ? `drop-shadow(${emuToCqw(shadowOf.dx, ctx)} ${emuToCqw(shadowOf.dy, ctx)} ${emuToCqw(shadowOf.blur / 2, ctx)} ${shadowOf.color})`
    : undefined;
  const shadowBox = shadowOf
    ? `${emuToCqw(shadowOf.dx, ctx)} ${emuToCqw(shadowOf.dy, ctx)} ${emuToCqw(shadowOf.blur / 2, ctx)} ${shadowOf.color}`
    : undefined;
  const vert = (shape.vert ?? "").toLowerCase();
  const vertClass =
    vert === "eavert"
      ? " pptx-vert-ea"
      : vert === "vert" || vert === "vert270"
        ? " pptx-vert-rot"
        : "";
  const borderWidth = shape.stroke
    ? emuToCqw(Math.max(shape.strokeWidth ?? 12700, 6350), ctx)
    : undefined;
  const pad = shape.padding ?? [45720, 91440, 45720, 91440];
  // PowerPoint 的 chevron 文本框会避开左侧凹口；不补这段内边距时，左对齐的
  // 首字会落在凹口透明区上看不见。
  const leftInset = geom === "chevron" ? shape.w * 0.13 : 0;
  const isTriangle = geom === "triangle";
  const justify = isTriangle
    ? "flex-end"
    : shape.anchor === "middle"
      ? "center"
      : shape.anchor === "bottom"
        ? "flex-end"
        : "flex-start";
  return (
    <div
      className={`${pctClass(thumbnail, "shape")}${clickable ? " pptx-shape-media" : ""}${animClass}`}
      data-testid={testid}
      data-kind={shape.kind}
      {...shapeIdAttr}
      style={{
        ...pos,
        transform,
        background: hasCustom || hasPresetGeom ? "transparent" : fillCss,
        border:
          shape.stroke && !hasCustom && !hasPresetGeom
            ? `${borderWidth} ${dashToBorderStyle(shape.dash) ?? "solid"} ${shape.stroke}`
            : undefined,
        borderRadius: hasCustom || hasPresetGeom ? undefined : radius,
        boxShadow:
          !hasCustom && !hasPresetGeom && shadowBox ? shadowBox : undefined,
        clipPath: undefined,
      }}
      {...interaction}
    >
      {hasCustom ? (
        <svg
          className={pctClass(thumbnail, "custom-geom")}
          viewBox={`0 0 ${shape.customPathW ?? 1} ${shape.customPathH ?? 1}`}
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            overflow: "visible",
            filter: shadowFilter,
          }}
        >
          <path
            d={shape.customPath ?? ""}
            fill={fillSolidColor(shape.fill) ?? "none"}
            fillRule="evenodd"
            stroke={shape.stroke ?? "none"}
            strokeWidth={
              shape.stroke
                ? ((shape.strokeWidth ?? 12700) * (shape.customPathW ?? 1)) /
                  (shape.w || 1)
                : 0
            }
            strokeDasharray={dashToStrokeDasharray(
              shape.dash,
              shape.stroke
                ? ((shape.strokeWidth ?? 12700) * (shape.customPathW ?? 1)) /
                    (shape.w || 1)
                : 0,
            )}
            strokeLinejoin="round"
          />
        </svg>
      ) : hasPresetGeom ? (
        <svg
          className={pctClass(thumbnail, "shape-geom")}
          viewBox={`0 0 ${shape.w} ${shape.h}`}
          preserveAspectRatio="none"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            overflow: "visible",
            filter: shadowFilter,
          }}
        >
          {shape.fill?.type === "linearGradient" ? (
            <defs>
              <linearGradient
                id={`${markerId}-fill`}
                x1="0"
                y1="0"
                x2="1"
                y2="0"
                gradientTransform={`rotate(${(shape.fill.angle ?? 90) / 2} 0.5 0.5)`}
              >
                {shape.fill.stops.map((s, i) => (
                  <stop
                    key={i}
                    offset={`${(s.pos * 100).toFixed(2)}%`}
                    stopColor={s.color}
                  />
                ))}
              </linearGradient>
            </defs>
          ) : null}
          <path
            d={presetPath ?? ""}
            fill={
              shape.fill?.type === "linearGradient"
                ? `url(#${markerId}-fill)`
                : (fillSolidColor(shape.fill) ?? "none")
            }
            fillRule="evenodd"
            stroke={shape.stroke ?? "none"}
            strokeWidth={shape.strokeWidth ?? 12700}
            strokeDasharray={dashToStrokeDasharray(
              shape.dash,
              shape.strokeWidth ?? 12700,
            )}
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      {shape.paragraphs && shape.paragraphs.length > 0 ? (
        <div
          className={`${pctClass(thumbnail, "shape-text")}${shape.noWrap ? " pptx-nowrap" : ""}${vertClass}`}
          data-autofit-scale={
            node?.text && node.text.fontScalePct !== 100
              ? String(node.text.fontScalePct)
              : undefined
          }
          style={{
            paddingTop: emuToCqw(pad[0], ctx),
            paddingRight: emuToCqw(pad[1], ctx),
            paddingBottom: emuToCqw(pad[2], ctx),
            paddingLeft: emuToCqw(pad[3] + leftInset, ctx),
            justifyContent: justify,
          }}
        >
          {(() => {
            // RenderTree 输出驱动断行 / autofit；异常时回退旧 Paragraphs，形状仍渲染。
            try {
              if (node?.text && node.text.lines.length > 0) {
                return (
                  <RenderTreeLines
                    lines={node.text.lines}
                    ctx={ctx}
                    thumbnail={thumbnail}
                    inheritColor={hasFill ? "var(--pptx-fixed-ink)" : undefined}
                  />
                );
              }
            } catch (e) {
              log.warn("PptxViewer", "RenderTree 文本渲染失败，回退旧排版", e);
            }
            return (
              <Paragraphs
                paragraphs={shape.paragraphs}
                ctx={ctx}
                thumbnail={thumbnail}
                inheritColor={hasFill ? "var(--pptx-fixed-ink)" : undefined}
                alignOverride={isTriangle ? "center" : undefined}
                trimText={isTriangle}
              />
            );
          })()}
        </div>
      ) : null}
    </div>
  );
}

function slideDims(slide: PptxSlide): {
  width: number;
  height: number;
  ctx: RenderCtx;
} {
  const width = slide.width && slide.width > 0 ? slide.width : FALLBACK_W;
  const height = slide.height && slide.height > 0 ? slide.height : FALLBACK_H;
  return { width, height, ctx: { width, height, widthPt: width / 12700 } };
}

function hasStructuredSlide(slide: PptxSlide): boolean {
  return Array.isArray(slide.shapes) && slide.shapes.length > 0;
}

// ── 演示入场动画播放器（#2945）──────────────────────────────
//
// 只作用于演示覆盖层（编辑态 / 缩略图渲染最终状态）。分组规则：onClick 步骤
// 开新组；withPrevious / afterPrevious 挂到前一组；首组若全部为 with/after
// （页面进入即自动播放）标记 auto。自动播放：组内 afterPrevious 成员按
// delayMs 顺延成 setTimeout 链；翻页 / 卸载 / 手动推进时清理全部 timer，
// 手动推进先把未到的步骤补显（避免跳过后永久隐藏）。

const ANIM_STEP_MS = 400;

interface PptxAnimGroup {
  steps: PptxAnimationStep[];
  auto: boolean;
  /** 组内首步在原 steps 序列中的下标。 */
  start: number;
}

interface PptxShapeAnim {
  hidden: boolean;
  effect?: string;
}

function buildAnimGroups(steps: PptxAnimationStep[]): PptxAnimGroup[] {
  const groups: PptxAnimGroup[] = [];
  steps.forEach((step, i) => {
    const last = groups[groups.length - 1];
    if (step.trigger === "onClick" || !last || last.auto) {
      groups.push({ steps: [step], auto: false, start: i });
    } else {
      last.steps.push(step);
    }
  });
  if (groups[0] && groups[0].steps.every((s) => s.trigger !== "onClick")) {
    groups[0].auto = true;
  }
  return groups;
}

/** 效果 token → 受控 CSS 动画效果名（未知 / appear → 立即可见）。 */
function enterEffectFor(raw: string, shape: PptxShape): string | undefined {
  const token = (raw ?? "").toLowerCase().split("(")[0]?.trim() ?? "";
  const mapped =
    token === "fade" || token === "fly" || token === "wipe" || token === "zoom"
      ? token
      : undefined;
  // transform 类动画会覆盖形状自身的 rotate（受控样式不叠加），退化成淡入。
  if ((mapped === "fly" || mapped === "zoom") && shape.rotation) return "fade";
  return mapped;
}

/**
 * 按 (filePath, imageEntry) 把嵌入图片解析为本地缓存路径。
 * 同一 entry 只解析一次；解析失败的条目记为 null（前端按无图渲染，不崩溃）。
 */
function usePptxImageMap(
  filePath: string | null,
  slides: PptxSlide[],
): Map<string, string | null> {
  const [map, setMap] = useState<Map<string, string | null>>(new Map());
  useEffect(() => {
    if (!filePath) return;
    const entries = new Set<string>();
    for (const slide of slides) {
      for (const shape of slide.shapes ?? []) {
        if (shape.imageEntry) entries.add(shape.imageEntry);
      }
    }
    let cancelled = false;
    entries.forEach((entry) => {
      invoke<string>("resolve_pptx_image", {
        path: filePath,
        imageEntry: entry,
      })
        .then((resolved) => {
          if (cancelled) return;
          // 后端返回的是本地临时路径（/var/folders/...），WebView 不能直接当
          // URL 用；转成 asset:// 协议才能加载（真机破图根因）。
          setMap((prev) =>
            new Map(prev).set(
              entry,
              resolved ? convertFileSrc(resolved) : null,
            ),
          );
        })
        .catch(() => {
          if (cancelled) return;
          setMap((prev) => new Map(prev).set(entry, null));
        });
    });
    return () => {
      cancelled = true;
    };
  }, [filePath, slides]);
  return map;
}

/**
 * 空白拖拽圈选（pptx-pages-view 1.2 / 1.3 共用）：在 root 空白处按下起拖，
 * 位移 >3px 显示 .pptx-marquee 矩形；松手时把与矩形相交的项交给 onCommit
 * （无修饰键替换、Ctrl/⌘ 并入），anchor 取命中项最小序号。空白点击（未拖）
 * 走 onBlank 清除。suppressClick 抑制拖拽后的那次 click，避免误清/误选。
 * itemRects 由调用方按当前 surface 提供（sorter / 缩略图 rail 各自的几何）。
 */
function useMarqueeSelection({
  enabled,
  rootRef,
  itemRects,
  onCommit,
  onBlank,
}: {
  enabled: boolean;
  rootRef: React.RefObject<HTMLElement | null>;
  itemRects: () => {
    index: number;
    left: number;
    top: number;
    right: number;
    bottom: number;
  }[];
  onCommit: (hits: Set<number>, union: boolean) => void;
  onBlank: () => void;
}) {
  const [marquee, setMarquee] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const marqueeRef = useRef<{
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
    suppressClick: boolean;
  } | null>(null);
  // ref 存最新回调，监听器只绑一次，避免闭包捕获旧 state。
  const cbRef = useRef({ itemRects, onCommit, onBlank });

  useEffect(() => {
    cbRef.current = { itemRects, onCommit, onBlank };
  }, [itemRects, onCommit, onBlank]);

  useEffect(() => {
    if (!enabled) return;
    const root = rootRef.current;
    if (!root) return;

    const onMove = (e: PointerEvent) => {
      const m = marqueeRef.current;
      if (!m || !m.active) return;
      const x = e.clientX;
      const y = e.clientY;
      m.x = x;
      m.y = y;
      if (Math.hypot(x - m.startX, y - m.startY) <= 3) return;
      m.suppressClick = true;
      setMarquee({
        left: Math.min(m.startX, x),
        top: Math.min(m.startY, y),
        width: Math.abs(x - m.startX),
        height: Math.abs(y - m.startY),
      });
    };

    const onUp = (e: PointerEvent) => {
      const m = marqueeRef.current;
      if (!m || !m.active) return;
      m.active = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setMarquee(null);
      if (!m.suppressClick) return;
      const rect = {
        left: Math.min(m.startX, m.x),
        top: Math.min(m.startY, m.y),
        right: Math.max(m.startX, m.x),
        bottom: Math.max(m.startY, m.y),
      };
      const hits = marqueeHits(cbRef.current.itemRects(), rect);
      cbRef.current.onCommit(hits, Boolean(e.metaKey || e.ctrlKey));
    };

    const onCancel = () => {
      const m = marqueeRef.current;
      if (!m) return;
      m.active = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setMarquee(null);
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-marquee-item]")) return;
      marqueeRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: true,
        suppressClick: false,
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    };

    const onBlankClick = (e: MouseEvent) => {
      const m = marqueeRef.current;
      if (m?.suppressClick) {
        m.suppressClick = false;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-marquee-item]")) return;
      // 分组标题点击自处理（整组并入），不当空白清除。
      if (target?.closest('[data-testid="pptx-sorter-section-title"]')) return;
      cbRef.current.onBlank();
    };

    root.addEventListener("pointerdown", onDown);
    root.addEventListener("click", onBlankClick);
    return () => {
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("click", onBlankClick);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      marqueeRef.current = null;
      setMarquee(null);
    };
  }, [enabled, rootRef]);

  return marquee;
}

/** 选中集点击四态（sorter / 缩略图共用）：无修饰单选+anchor+onPlain；Ctrl/⌘ 跳选；Shift 连选。 */
function applySelectionClick(
  e: React.MouseEvent,
  index: number,
  selected: ReadonlySet<number>,
  selAnchor: number | null,
  activeIndex: number,
  onPlain: () => void,
): { selected: Set<number>; anchor: number | null } {
  if (e.metaKey || e.ctrlKey) {
    return { selected: toggleSelection(selected, index), anchor: selAnchor };
  }
  if (e.shiftKey) {
    return { selected: rangeSelection(selAnchor ?? activeIndex, index), anchor: selAnchor };
  }
  onPlain();
  return { selected: singleSelection(index), anchor: index };
}

function SlideCanvas({
  slide,
  thumbnail,
  onOpenMedia,
  onOpenOle,
  animFor,
  imageSrcMap,
}: {
  slide: PptxSlide;
  thumbnail?: boolean;
  onOpenMedia?: (shape: PptxShape) => void;
  onOpenOle?: (ole: PptxOle) => void;
  animFor?: (shape: PptxShape) => PptxShapeAnim | null;
  imageSrcMap?: Map<string, string | null>;
}) {
  const { width, height, ctx } = slideDims(slide);
  // RenderTree（断行 / autofit）一次构建，主画布 / 缩略图 / 演示覆盖层共用同一渲染路径。
  const tree = useMemo(() => {
    try {
      return buildPptxRenderTree(slide);
    } catch (e) {
      log.warn("PptxViewer", "构建 RenderTree 失败，回退旧排版", e);
      return null;
    }
  }, [slide]);
  // 画布底色取不透明白；源背景为不透明色时直接作为底色，
  // 半透明（带 alpha）背景在白底上以渐变层合成。
  const bgTranslucent =
    typeof slide.background === "string" && colorHasAlpha(slide.background);
  const backgroundImage = slide.backgroundImage
    ? `url("${slide.backgroundImage}")`
    : slide.backgroundFill
      ? (fillToCss(slide.backgroundFill) ?? undefined)
      : bgTranslucent
        ? `linear-gradient(${slide.background}, ${slide.background})`
        : undefined;
  return (
    <div
      className={thumbnail ? "pptx-thumb-slide" : "pptx-slide-canvas"}
      data-testid={thumbnail ? undefined : "pptx-slide-canvas"}
      style={{
        aspectRatio: `${width} / ${height}`,
        backgroundColor: bgTranslucent
          ? "var(--pptx-fixed-paper)"
          : (slide.background ?? "var(--pptx-fixed-paper)"),
        backgroundImage,
        backgroundSize: "cover",
        backgroundPosition: "center",
      }}
    >
      {(slide.shapes ?? []).map((shape, i) => (
        <ShapeNode
          key={i}
          shape={shape}
          ctx={ctx}
          thumbnail={thumbnail}
          onOpenMedia={onOpenMedia}
          onOpenOle={onOpenOle}
          anim={animFor ? animFor(shape) : undefined}
          node={tree?.nodes[i]}
          imageSrc={
            shape.imageEntry
              ? (imageSrcMap?.get(shape.imageEntry) ?? null)
              : null
          }
          testid={
            thumbnail
              ? undefined
              : shape.kind === "shape"
                ? undefined
                : `pptx-${shape.kind}`
          }
        />
      ))}
      {!thumbnail &&
        placeholderAnchors(slide).map((ph, i) => (
          <div
            key={`ph-${i}`}
            className="pptx-placeholder-card"
            data-testid="pptx-placeholder-card"
            style={{
              left: `${(ph.x / width) * 100}%`,
              top: `${(ph.y / height) * 100}%`,
              transform:
                ph.stack != null
                  ? `translateY(calc(-100% - ${ph.stack * 1.55}em))`
                  : undefined,
            }}
          >
            <span className="pptx-placeholder-text">{ph.label} · 暂不支持</span>
          </div>
        ))}
    </div>
  );
}

function TextSlideFallback({ slide }: { slide: PptxSlide }) {
  return (
    <>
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
    </>
  );
}

function StructuredSlide({
  slide,
  index,
  active,
  onSelect,
  onOpenMedia,
  onOpenOle,
  slideRef,
  imageSrcMap,
}: {
  slide: PptxSlide;
  index: number;
  active: boolean;
  onSelect?: (index: number) => void;
  onOpenMedia?: (shape: PptxShape) => void;
  onOpenOle?: (ole: PptxOle) => void;
  slideRef: (node: HTMLElement | null) => void;
  imageSrcMap?: Map<string, string | null>;
}) {
  const { title, blocks } = uncoveredSlideText(slide);
  return (
    <section
      className={`pptx-slide pptx-slide-structured${active ? " pptx-slide-active" : ""}`}
      data-testid="pptx-slide"
      ref={slideRef}
      data-slide-index={index}
      data-slide-active={active ? "true" : undefined}
      onClick={() => onSelect?.(index)}
    >
      <div className="pptx-slide-number" aria-hidden="true">
        {index + 1}
      </div>
      {title ? (
        <h2 className="pptx-title" data-testid="pptx-title">
          {title}
        </h2>
      ) : null}
      <SlideCanvas
        slide={slide}
        onOpenMedia={onOpenMedia}
        onOpenOle={onOpenOle}
        imageSrcMap={imageSrcMap}
      />
      {blocks.map((block, j) => (
        <p className="pptx-block" key={j} data-testid="pptx-block">
          {block}
        </p>
      ))}
    </section>
  );
}

function PresentationOverlay({
  slides,
  index,
  onIndexChange,
  onClose,
  onOpenMedia,
  imageSrcMap,
}: {
  slides: PptxSlide[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onOpenMedia?: (shape: PptxShape) => void;
  imageSrcMap?: Map<string, string | null>;
}) {
  const total = slides.length;
  const safeIndex = Math.max(0, Math.min(total - 1, index));
  const slide = total > 0 ? slides[safeIndex] : null;
  const dims = slide ? slideDims(slide) : null;
  const ratio = dims ? dims.width / dims.height : 16 / 9;

  const groups = useMemo(
    () => buildAnimGroups(slide?.animations ?? []),
    [slide],
  );
  const steps = useMemo(() => slide?.animations ?? [], [slide]);
  const stepGroup = useMemo(() => {
    const arr: number[] = [];
    groups.forEach((g, gi) => {
      for (let k = 0; k < g.steps.length; k += 1) arr.push(gi);
    });
    return arr;
  }, [groups]);
  const [revealedGroups, setRevealedGroups] = useState(0);
  const [waiting, setWaiting] = useState<ReadonlySet<number>>(new Set());
  const timersRef = useRef<number[]>([]);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];
  }, []);

  // 揭示第 idx 组：onClick / withPrevious 立即出现；afterPrevious 按
  // delayMs 顺延成 setTimeout 链自动出现。
  const revealGroup = useCallback((gs: PptxAnimGroup[], idx: number) => {
    const group = gs[idx];
    if (!group) return;
    const pending: { stepIdx: number; at: number }[] = [];
    let at = 0;
    group.steps.forEach((step, k) => {
      if (step.trigger !== "afterPrevious") return;
      at += step.delayMs && step.delayMs > 0 ? step.delayMs : ANIM_STEP_MS;
      pending.push({ stepIdx: group.start + k, at });
    });
    if (pending.length > 0) {
      setWaiting((prev) => {
        const next = new Set(prev);
        for (const p of pending) next.add(p.stepIdx);
        return next;
      });
      for (const p of pending) {
        const timer = window.setTimeout(() => {
          timersRef.current = timersRef.current.filter((t) => t !== timer);
          setWaiting((w) => {
            if (!w.has(p.stepIdx)) return w;
            const next = new Set(w);
            next.delete(p.stepIdx);
            return next;
          });
        }, p.at);
        timersRef.current.push(timer);
      }
    }
    setRevealedGroups((g) => Math.max(g, idx + 1));
  }, []);

  // 页切换 / 卸载即重置动画状态；进入自动组（with/after 开头）立即起播。
  useEffect(() => {
    clearTimers();
    setWaiting(new Set());
    setRevealedGroups(0);
    if (groups[0]?.auto) revealGroup(groups, 0);
  }, [safeIndex, groups, clearTimers, revealGroup]);

  useEffect(() => clearTimers, [clearTimers]);

  const advance = useCallback(() => {
    if (groups.length === 0) {
      onIndexChange((safeIndex + 1) % total);
      return;
    }
    // 手动推进先冲掉未到的 afterPrevious（清 timer 并补显），再开下一组。
    clearTimers();
    setWaiting(new Set());
    if (revealedGroups < groups.length) {
      revealGroup(groups, revealedGroups);
    } else {
      onIndexChange((safeIndex + 1) % total);
    }
  }, [
    clearTimers,
    groups,
    onIndexChange,
    revealGroup,
    revealedGroups,
    safeIndex,
    total,
  ]);

  const back = useCallback(() => {
    clearTimers();
    setWaiting(new Set());
    if (revealedGroups > 0) {
      setRevealedGroups(revealedGroups - 1);
    } else {
      onIndexChange((safeIndex - 1 + total) % total);
    }
  }, [clearTimers, onIndexChange, revealedGroups, safeIndex, total]);

  const animFor = useCallback(
    (shape: PptxShape): PptxShapeAnim | null => {
      if (steps.length === 0 || shape.shapeId == null) return null;
      const sid = shape.shapeId;
      // 最后一个已揭示的定向步骤决定进入效果；有定向步骤但全部未揭示 →
      // 入场前置隐藏；无定向步骤的形状不参与动画（始终可见）。
      let targeted = false;
      for (let i = steps.length - 1; i >= 0; i -= 1) {
        if (steps[i].shapeId !== sid) continue;
        targeted = true;
        if (stepGroup[i] < revealedGroups && !waiting.has(i)) {
          return {
            hidden: false,
            effect: enterEffectFor(steps[i].effect, shape),
          };
        }
      }
      return targeted ? { hidden: true } : null;
    },
    [revealedGroups, stepGroup, steps, waiting],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      let handled = true;
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
        case " ":
        case "Enter":
          advance();
          break;
        case "ArrowLeft":
        case "PageUp":
          back();
          break;
        case "Home":
          onIndexChange(0);
          break;
        case "End":
          onIndexChange(Math.max(0, total - 1));
          break;
        case "Escape":
          onClose();
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [advance, back, onClose, onIndexChange, total]);

  if (!slide || !dims) return null;

  return createPortal(
    <div
      className="pptx-presentation"
      data-testid="pptx-presentation"
      role="dialog"
      aria-modal="true"
      aria-label="PPT 演示"
    >
      <div
        className="pptx-presentation-stage"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("[data-pptx-media]")) return;
          advance();
        }}
      >
        <div
          className="pptx-presentation-canvas"
          style={{
            width: `min(100vw, calc(100vh * ${ratio}))`,
            aspectRatio: `${dims.width} / ${dims.height}`,
          }}
        >
          {hasStructuredSlide(slide) ? (
            <SlideCanvas
              slide={slide}
              onOpenMedia={onOpenMedia}
              animFor={animFor}
              imageSrcMap={imageSrcMap}
            />
          ) : (
            <div className="pptx-presentation-fallback">
              <TextSlideFallback slide={slide} />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function PptxViewer({ filePath, sessionKey }: PptxViewerProps) {
  const [slides, setSlides] = useState<PptxSlide[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showThumbs, setShowThumbs] = useState(true);
  const [presenting, setPresenting] = useState(false);
  const [presentIndex, setPresentIndex] = useState(0);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [hifiAvailable, setHifiAvailable] = useState<string | null>(null);
  const [hifiLoading, setHifiLoading] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [sorter, setSorter] = useState(false);
  const [sections, setSections] = useState<PptxSection[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [selAnchor, setSelAnchor] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<number | null>(null);
  const locateTimerRef = useRef<number | null>(null);
  const slideRefs = useRef<Map<number, HTMLElement>>(new Map());
  const thumbRailRef = useRef<HTMLElement | null>(null);
  const thumbRefs = useRef<Map<number, HTMLElement>>(new Map());
  const sorterRef = useRef<HTMLDivElement | null>(null);
  const fullscreenGuardRef = useRef<ReturnType<
    typeof createWindowFullscreenGuard
  > | null>(null);
  const enteredFullscreenRef = useRef(false);
  const {
    zoom: readingZoom,
    zoomIn: readingZoomIn,
    zoomOut: readingZoomOut,
    reset: readingReset,
    attachContainer,
  } = useViewerZoom(sessionKey);

  const [sorterZoom, setSorterZoomState] = useState(() =>
    clampViewerZoom(getViewerSorterZoomMemory(sessionKey) ?? 1),
  );
  const sorterZoomRef = useRef(sorterZoom);
  const gestureBaseRef = useRef(1);
  const sorterKeyRef = useRef(sessionKey);

  useEffect(() => {
    sorterZoomRef.current = sorterZoom;
  }, [sorterZoom]);

  useEffect(() => {
    if (sorterKeyRef.current === sessionKey) return;
    sorterKeyRef.current = sessionKey;
    const next = clampViewerZoom(
      getViewerSorterZoomMemory(sessionKey) ?? 1,
    );
    sorterZoomRef.current = next;
    setSorterZoomState(next);
  }, [sessionKey]);

  const setSorterZoom = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const prev = sorterZoomRef.current;
      const next = clampViewerZoom(
        typeof updater === "function" ? updater(prev) : updater,
      );
      sorterZoomRef.current = next;
      setSorterZoomState(next);
      setViewerSorterZoomMemory(sessionKey, next);
    },
    [sessionKey],
  );

  const sorterZoomIn = useCallback(
    () => setSorterZoom((prev) => prev * VIEWER_ZOOM_STEP),
    [setSorterZoom],
  );
  const sorterZoomOut = useCallback(
    () => setSorterZoom((prev) => prev / VIEWER_ZOOM_STEP),
    [setSorterZoom],
  );
  const sorterZoomReset = useCallback(() => setSorterZoom(1), [setSorterZoom]);

  const zoom = sorter ? sorterZoom : readingZoom;
  const zoomIn = sorter ? sorterZoomIn : readingZoomIn;
  const zoomOut = sorter ? sorterZoomOut : readingZoomOut;
  const resetZoom = sorter ? sorterZoomReset : readingReset;

  useEffect(() => {
    if (!sorter) return;
    const onScale = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail as
        | number
        | { delta?: number; paneId?: string };
      const delta = typeof detail === "number" ? detail : detail?.delta;
      const paneId = typeof detail === "number" ? undefined : detail?.paneId;
      if (paneId !== undefined) {
        const paneEl = sorterRef.current?.closest("[data-pane-id]");
        if (!paneEl || paneEl.getAttribute("data-pane-id") !== paneId) return;
      }
      if (delta === undefined || !Number.isFinite(delta)) return;
      setSorterZoom((prev) =>
        delta === 0
          ? 1
          : prev * (delta > 0 ? VIEWER_ZOOM_STEP : 1 / VIEWER_ZOOM_STEP),
      );
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [sorter, setSorterZoom]);

  const attachSorterContainer = useCallback(
    (node: HTMLElement | null) => {
      sorterRef.current = node as HTMLDivElement | null;
      if (!node) return () => {};
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        setSorterZoom((prev) =>
          prev * (event.deltaY < 0 ? VIEWER_ZOOM_STEP : 1 / VIEWER_ZOOM_STEP),
        );
      };
      node.addEventListener("wheel", onWheel, { passive: false });
      const onGestureStart = () => {
        gestureBaseRef.current = sorterZoomRef.current;
      };
      const onGestureChange = (event: Event) => {
        const scale = (event as unknown as { scale?: number }).scale;
        if (scale) {
          setSorterZoom(clampViewerZoom(gestureBaseRef.current * scale));
        }
      };
      node.addEventListener("gesturestart", onGestureStart);
      node.addEventListener("gesturechange", onGestureChange);
      return () => {
        node.removeEventListener("wheel", onWheel);
        node.removeEventListener("gesturestart", onGestureStart);
        node.removeEventListener("gesturechange", onGestureChange);
      };
    },
    [setSorterZoom],
  );

  const structuredCount = useMemo(
    () => slides.filter(hasStructuredSlide).length,
    [slides],
  );

  useEffect(() => {
    if (!filePath) {
      setSlides([]);
      setLoaded(false);
      setError(null);
      setPresenting(false);
      setSorter(false);
      setSections([]);
      setSelected(new Set());
      setSelAnchor(null);
      setCopied(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setError(null);
    setActiveIndex(0);
    setPresenting(false);
    setMediaNotice(null);
    setSorter(false);
    setSections([]);
    setSelected(new Set());
    setSelAnchor(null);
    setCopied(false);
    slideRefs.current.clear();
    const cached = pptxSlideCache.get(filePath);
    if (cached) {
      setSlides(cached);
      setLoaded(true);
      return;
    }
    setSlides([]);
    setLoaded(false);
    invoke<PptxSlide[]>("read_pptx_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        const next = result ?? [];
        cachePptxSlides(filePath, next);
        setSlides(next);
        setLoaded(true);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("PptxViewer", "读取 pptx 失败", e);
        setError(typeof e === "string" ? e : "无法预览：演示读取失败");
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  // 高保真预览（LibreOffice 可选包）：读取完成后探测 soffice 是否可用，
  // 决定工具条是否出现「高保真预览」次级入口（原生渲染仍是默认路径）。
  useEffect(() => {
    if (!filePath || slides.length === 0) return;
    let cancelled = false;
    invoke<string | null>("detect_libreoffice")
      .then((soffice) => {
        if (!cancelled) setHifiAvailable(soffice);
      })
      .catch(() => {
        if (!cancelled) setHifiAvailable(null);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, slides.length]);

  // 幻灯片浏览分区：读取完成后单独拉取（read_pptx_sections 失败 / 无分区降级为空）。
  useEffect(() => {
    if (!filePath || slides.length === 0) {
      setSections([]);
      return;
    }
    let cancelled = false;
    invoke<PptxSection[]>("read_pptx_sections", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        // 形状校验：mock / 旧后端可能把幻灯片数组回给任何命令，逐条过滤。
        const valid = (Array.isArray(result) ? result : []).filter(
          (s): s is PptxSection =>
            !!s &&
            typeof s.name === "string" &&
            Array.isArray(s.slideIndices),
        );
        setSections(valid);
      })
      .catch(() => {
        if (cancelled) return;
        setSections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, slides.length]);

  // 翻页滚动放到 activeIndex 提交后的 effect：在 click 同步阶段触发
  // scrollIntoView 会被紧随其后的 React 重渲染打断，最后一页经常滚不到顶。
  // 依赖含 sorter：退出浏览视图时正文页流重新挂载，需要再滚一次定位。
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (target == null) return;
    pendingScrollRef.current = null;
    const node = slideRefs.current.get(target);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, [activeIndex, sorter]);

  const goToSlide = useCallback(
    (next: number) => {
      const bounded = Math.max(0, Math.min(slides.length - 1, next));
      pendingScrollRef.current = bounded;
      setActiveIndex(bounded);
      setPresentIndex(bounded);
      setDiagnosticsOpen(false);
    },
    [slides.length],
  );

  // 正文页点击选中：只更新 activeIndex / presentIndex，不写 pendingScrollRef，
  // 因此既有的 activeIndex effect 不会触发 scrollIntoView（正文不滚动）。
  const selectSlide = useCallback(
    (next: number) => {
      const bounded = Math.max(0, Math.min(slides.length - 1, next));
      pendingScrollRef.current = null;
      setActiveIndex(bounded);
      setPresentIndex(bounded);
      setDiagnosticsOpen(false);
    },
    [slides.length],
  );

  // ── 幻灯片浏览（pptx-pages-view 1.2 / D2·D4）─────────────────
  // 选中集与当前页解耦：selected 只描述选中页；anchor 只服务 Shift 区间。
  // 页网格内点击不滚动阅读列表（设计 D4）；双击才回阅读视图并定位。

  const sorterGroups = useMemo(() => {
    const total = slides.length;
    if (total === 0) return [] as { name: string; indices: number[] }[];
    const seen = new Set<number>();
    const groups: { name: string; indices: number[] }[] = [];
    for (const section of sections) {
      const indices: number[] = [];
      for (const raw of section.slideIndices) {
        const i = Number(raw);
        if (!Number.isInteger(i) || i < 0 || i >= total) continue;
        if (seen.has(i)) continue;
        seen.add(i);
        indices.push(i);
      }
      if (indices.length > 0) groups.push({ name: section.name, indices });
    }
    const rest: number[] = [];
    for (let i = 0; i < total; i += 1) {
      if (!seen.has(i)) rest.push(i);
    }
    if (rest.length > 0) groups.push({ name: "", indices: rest });
    return groups;
  }, [sections, slides.length]);

  const onSorterItemClick = useCallback(
    (index: number, e: React.MouseEvent) => {
      const next = applySelectionClick(
        e,
        index,
        selected,
        selAnchor,
        activeIndex,
        () => selectSlide(index),
      );
      setSelected(next.selected);
      setSelAnchor(next.anchor);
    },
    [activeIndex, selAnchor, selected, selectSlide],
  );

  // 缩略图点击与 sorter 共用选中模型：无修饰键才切页 + 滚动（goToSlide），
  // Ctrl/Shift 只改选中集，当前页与滚动位置不变。
  const onThumbnailClick = useCallback(
    (index: number, e: React.MouseEvent) => {
      const next = applySelectionClick(e, index, selected, selAnchor, activeIndex, () =>
        goToSlide(index),
      );
      setSelected(next.selected);
      setSelAnchor(next.anchor);
    },
    [activeIndex, goToSlide, selAnchor, selected],
  );

  // 点击分组标题：该组全部页并入选中集（不清空其他已选、重复点击不取消、
  // 忽略修饰键），anchor 落到组首索引。空组（无标题渲染）不进此路径。
  const onSorterGroupClick = useCallback(
    (indices: readonly number[]) => {
      if (indices.length === 0) return;
      setSelected((prev) => groupSelection(prev, indices));
      setSelAnchor(Math.min(...indices));
    },
    [],
  );

  const onSorterItemDoubleClick = useCallback(
    (index: number) => {
      setSelected(new Set());
      setSelAnchor(null);
      setSorter(false);
      goToSlide(index);
    },
    [goToSlide],
  );

  // 圈选几何：按当前 surface 的项选择器取矩形（sorter 与缩略图 rail 各自一份）。
  const sorterItemRects = useCallback(
    () =>
      Array.from(
        sorterRef.current?.querySelectorAll<HTMLElement>(
          '[data-testid="pptx-sorter-item"]',
        ) ?? [],
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          index: Number(el.dataset.slideIndex),
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
        };
      }),
    [],
  );

  // rail 是 overflow:auto 容器，圈选矩形需裁到 rail 视口内，否则框选视口外的
  // 缩略图会命中不可见项。
  const thumbItemRects = useCallback(() => {
    const rail = thumbRailRef.current;
    if (!rail) return [];
    const railRect = rail.getBoundingClientRect();
    return Array.from(
      rail.querySelectorAll<HTMLElement>('[data-testid="pptx-thumbnail"]'),
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        index: Number(el.dataset.slideIndex),
        left: Math.max(r.left, railRect.left),
        top: Math.max(r.top, railRect.top),
        right: Math.min(r.right, railRect.right),
        bottom: Math.min(r.bottom, railRect.bottom),
      };
    });
  }, []);

  const commitMarquee = useCallback(
    (hits: Set<number>, union: boolean) => {
      setSelected((prev) => (union ? new Set([...prev, ...hits]) : hits));
      setSelAnchor(hits.size > 0 ? Math.min(...hits) : null);
    },
    [],
  );

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setSelAnchor(null);
  }, []);

  const sorterMarquee = useMarqueeSelection({
    enabled: sorter,
    rootRef: sorterRef,
    itemRects: sorterItemRects,
    onCommit: commitMarquee,
    onBlank: clearSelection,
  });

  const thumbMarquee = useMarqueeSelection({
    enabled: !sorter && showThumbs && structuredCount > 0,
    rootRef: thumbRailRef,
    itemRects: thumbItemRects,
    onCommit: commitMarquee,
    onBlank: clearSelection,
  });

  // 缩略图 rail 自动滚动：activeIndex / showThumbs 变化时，把当前选中的缩略图
  // 滚进 rail 可见区（nearest 语义，已可见则不动）。只改 rail 自身 scrollTop，
  // 不触外层 body / .pptx-slides 滚动。
  useEffect(() => {
    if (!showThumbs) return;
    const rail = thumbRailRef.current;
    const thumb = thumbRefs.current.get(activeIndex);
    if (!rail || !thumb) return;
    const railRect = rail.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    // 已完全可见（含容差）→ 不动，避免无谓跳动。
    const tolerance = 1;
    if (
      thumbRect.top >= railRect.top - tolerance &&
      thumbRect.bottom <= railRect.bottom + tolerance
    ) {
      return;
    }
    const delta =
      thumbRect.top < railRect.top
        ? thumbRect.top - railRect.top
        : thumbRect.bottom - railRect.bottom;
    const top = rail.scrollTop + delta;
    rail.scrollTo({ top, behavior: "smooth" });
  }, [activeIndex, showThumbs]);

  const syncWindowFullscreen = useCallback((on: boolean) => {
    if (!isTauriEnv()) return;
    if (!fullscreenGuardRef.current) {
      fullscreenGuardRef.current = createWindowFullscreenGuard((target) =>
        import("@tauri-apps/api/window")
          .then(({ getCurrentWindow }) => {
            const win = getCurrentWindow();
            // 与 VideoPlayer 同一套窗口全屏路径：先隐藏窗口装饰，再进入原生全屏。
            return target
              ? win.setDecorations(false).then(() => win.setFullscreen(true))
              : win.setFullscreen(false).then(() => win.setDecorations(true));
          })
          .catch((e: unknown) => {
            log.warn("PptxViewer", "窗口全屏切换失败", e);
          }),
      );
    }
    fullscreenGuardRef.current.run(on);
  }, []);

  useEffect(() => {
    if (presenting) {
      enteredFullscreenRef.current = true;
      syncWindowFullscreen(true);
    } else if (enteredFullscreenRef.current) {
      enteredFullscreenRef.current = false;
      syncWindowFullscreen(false);
    }
  }, [presenting, syncWindowFullscreen]);

  useEffect(
    () => () => {
      if (enteredFullscreenRef.current) {
        enteredFullscreenRef.current = false;
        syncWindowFullscreen(false);
      }
      if (locateTimerRef.current != null) {
        window.clearTimeout(locateTimerRef.current);
      }
    },
    [syncWindowFullscreen],
  );

  // 格头菜单「更多 → 演示」：仅当前活动页签是本 pptx 时进入全屏放映。
  useEffect(() => {
    const onEnter = () => {
      if (!filePath || slides.length === 0) return;
      const st = useStore.getState();
      const active = st.activeTabId ? st.tabs[st.activeTabId] : null;
      if (active?.path !== filePath) return;
      setPresentIndex(Math.min(activeIndex, slides.length - 1));
      setPresenting(true);
    };
    window.addEventListener("presentation-enter", onEnter);
    return () => window.removeEventListener("presentation-enter", onEnter);
  }, [filePath, slides.length, activeIndex]);

  useEffect(() => {
    if (!mediaNotice) return;
    const timer = window.setTimeout(() => setMediaNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [mediaNotice]);

  // 「已复制」反馈 timer：卸载时清理，避免 setState on unmounted。
  useEffect(
    () => () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const openMedia = useCallback(
    async (shape: PptxShape) => {
      if (!filePath) return;
      if (!shape.mediaEntry && !shape.href && !shape.linkAction) return;
      setMediaNotice(null);
      try {
        const resolved = await invoke<string>("resolve_pptx_media", {
          path: filePath,
          mediaEntry: shape.mediaEntry ?? null,
          href: shape.href ?? null,
        });
        setPresenting(false);
        window.dispatchEvent(
          new CustomEvent("open-document-path", { detail: resolved }),
        );
      } catch (e: unknown) {
        const message =
          typeof e === "string"
            ? e
            : e instanceof Error
              ? e.message
              : "无法打开媒体文件";
        setMediaNotice(message);
      }
    },
    [filePath],
  );

  const locateShape = useCallback(
    (shapeId: string) => {
      const slide = slideRefs.current.get(activeIndex);
      if (!slide) return;
      const el = slide.querySelector(
        `[data-pptx-shape-id="${CSS.escape(shapeId)}"]`,
      );
      if (!el) return;
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      el.classList.add("pptx-shape-locate");
      if (locateTimerRef.current != null) {
        window.clearTimeout(locateTimerRef.current);
      }
      locateTimerRef.current = window.setTimeout(() => {
        el.classList.remove("pptx-shape-locate");
        locateTimerRef.current = null;
      }, 1200);
    },
    [activeIndex],
  );

  const openOle = useCallback(
    async (ole: PptxOle) => {
      if (!filePath || !ole.embedEntry) {
        setMediaNotice("无法打开：缺少内嵌对象");
        return;
      }
      try {
        const resolved = await invoke<string>("resolve_pptx_embedding", {
          path: filePath,
          entry: ole.embedEntry,
        });
        await invoke("open_file_external", { path: resolved });
      } catch (e: unknown) {
        const message =
          typeof e === "string"
            ? e
            : e instanceof Error
              ? e.message
              : "无法打开 OLE 对象";
        setMediaNotice(message);
      }
    },
    [filePath],
  );

  const openHifi = useCallback(async () => {
    if (!filePath || hifiLoading) return;
    setMediaNotice(null);
    setHifiLoading(true);
    try {
      const pdfPath = await invoke<string>("convert_pptx_hifi", {
        path: filePath,
      });
      window.dispatchEvent(
        new CustomEvent("open-document-path", { detail: pdfPath }),
      );
    } catch (e: unknown) {
      const message =
        typeof e === "string"
          ? e
          : e instanceof Error
            ? e.message
            : "无法生成高保真预览";
      setMediaNotice(message);
    } finally {
      setHifiLoading(false);
    }
  }, [filePath, hifiLoading]);

  // 常驻入口：把当前 pptx 源文件交给系统默认应用打开（fire-and-forget，
  // 无 loading / disabled 态；失败走既有 mediaNotice 横幅）。
  const openExternal = useCallback(async () => {
    if (!filePath) return;
    setMediaNotice(null);
    try {
      await invoke("open_file_external", { path: filePath });
    } catch (e: unknown) {
      const message =
        typeof e === "string"
          ? e
          : e instanceof Error
            ? e.message
            : "无法用系统默认应用打开";
      setMediaNotice(message);
    }
  }, [filePath]);

  // 复制所选页内容（#3307）：把选中页全部可读文本写入剪贴板；空文本走
  // mediaNotice 提示且不写剪贴板；成功后按钮短暂显示「已复制」。
  const copySelected = useCallback(async () => {
    if (selected.size === 0) return;
    const text = selectionPageText(slides, [...selected]);
    if (!text.trim()) {
      setMediaNotice("所选页没有可复制的文本");
      return;
    }
    if (!navigator.clipboard?.writeText) {
      setMediaNotice("复制失败：剪贴板不可用");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setMediaNotice(null);
      setCopied(true);
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1500);
    } catch {
      setMediaNotice("复制失败：剪贴板不可用");
    }
  }, [selected, slides]);

  // ⌘C / Ctrl+C 复制所选页：无选中、有原生文本选区、输入控件聚焦、活动
  // 页签不是本文档时不劫持。capture 阶段先于应用内其他 ⌘C 处理。
  useEffect(() => {
    if (presenting || slides.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "c" || !(e.metaKey || e.ctrlKey)) return;
      if (selected.size === 0) return;
      if (window.getSelection()?.toString()) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === "function" &&
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, [role="textbox"]',
        )
      ) {
        return;
      }
      const st = useStore.getState();
      const active = st.activeTabId ? st.tabs[st.activeTabId] : null;
      if (active && active.path !== filePath) return;
      e.preventDefault();
      e.stopPropagation();
      void copySelected();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [presenting, slides.length, filePath, selected.size, copySelected]);

  // 非演示模式：方向键 / PageUp·PageDown / Home·End 翻页（夹紧不循环）。
  useEffect(() => {
    if (presenting || slides.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        typeof target.closest === "function" &&
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, [role="textbox"]',
        )
      ) {
        return;
      }
      const st = useStore.getState();
      const active = st.activeTabId ? st.tabs[st.activeTabId] : null;
      if (active && active.path !== filePath) return;
      let next: number;
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
          next = activeIndex + 1;
          break;
        case "ArrowLeft":
        case "PageUp":
          next = activeIndex - 1;
          break;
        case "Home":
          next = 0;
          break;
        case "End":
          next = slides.length - 1;
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
      goToSlide(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, slides.length, activeIndex, filePath, goToSlide]);

  const closePresentation = useCallback(() => {
    setPresenting(false);
    setActiveIndex((idx) =>
      Math.max(0, Math.min(slides.length - 1, presentIndex || idx)),
    );
  }, [presentIndex, slides.length]);

  // 浏览态 Esc 退回阅读视图（pptx-sorter-refine 1.2 / D2）：capture 阶段绑定，
  // 仅在浏览态且演示全屏未打开时注册——演示的 Escape → onClose 优先，不双处理；
  // 不清选中集（选中页保留），浮层/演示存在时浮层优先。
  useEffect(() => {
    if (!sorter || presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setSorter(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [sorter, presenting]);

  const activeDiagnostics = useMemo(
    () => slides[activeIndex]?.diagnostics ?? [],
    [slides, activeIndex],
  );

  // 图片按需加载：模型只带 imageEntry，按 (filePath, entry) 解析为本地缓存
  // 路径并缓存，避免重复解压。旧模型内联 data URL 的形状不受影响。
  const imageSrcMap = usePptxImageMap(filePath, slides);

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

  const total = slides.length;

  return (
    <div className="preview-shell" data-testid="pptx-viewer">
      <div
        className="viewer-scope pptx-readonly"
        data-testid="pptx-viewer-content"
      >
        {total > 0 ? (
          <ViewerZoomBar
            zoom={zoom}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onReset={resetZoom}
            leading={
              <>
                <button
                  type="button"
                  className="viewer-toolbar-button"
                  data-testid="pptx-prev"
                  disabled={activeIndex <= 0}
                  aria-label="上一页"
                  onClick={() => goToSlide(activeIndex - 1)}
                >
                  ‹ 上一页
                </button>
                <span data-testid="pptx-slide-index">
                  第 {activeIndex + 1} / {total} 页
                </span>
                {activeDiagnostics.length > 0 ? (
                  <span
                    className="pptx-diagnostics-badge"
                    data-testid="pptx-diagnostics"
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
                    {activeDiagnostics.length} 项不支持元素
                  </span>
                ) : null}
                {diagnosticsOpen && activeDiagnostics.length > 0 ? (
                  <ul
                    className="pptx-diagnostics-list"
                    data-testid="pptx-diagnostics-list"
                  >
                    {activeDiagnostics.map((d, i) => {
                      const meta = `第 ${activeIndex + 1} 页${
                        d.shapeId != null ? ` · 形状 #${d.shapeId}` : ""
                      }${d.shapeName ? ` 「${d.shapeName}」` : ""}${
                        d.tag ? ` <${d.tag}>` : ""
                      }`;
                      return (
                        <li key={i}>
                          <strong>{diagnosticLabel(d.kind)}</strong>
                          <span className="pptx-diagnostic-detail">
                            {d.detail}
                          </span>
                          <span className="pptx-diagnostic-loc">{meta}</span>
                          {d.shapeId != null ? (
                            <button
                              type="button"
                              className="pptx-diagnostic-locate"
                              aria-label={`定位形状 ${d.shapeId}`}
                              onClick={() => locateShape(String(d.shapeId))}
                            >
                              定位
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                <button
                  type="button"
                  className="viewer-toolbar-button"
                  data-testid="pptx-next"
                  disabled={activeIndex >= total - 1}
                  aria-label="下一页"
                  onClick={() => goToSlide(activeIndex + 1)}
                >
                  下一页 ›
                </button>
                <button
                  type="button"
                  className="viewer-toolbar-button"
                  data-testid="pptx-sorter-toggle"
                  aria-pressed={sorter}
                  aria-label={sorter ? "阅读视图" : "幻灯片浏览"}
                  onClick={() => setSorter((v) => !v)}
                >
                  {sorter ? "阅读视图" : "幻灯片浏览"}
                </button>
                {selected.size > 0 ? (
                  <span data-testid="pptx-selected-count">
                    已选 {selected.size} 页
                  </span>
                ) : null}
                <button
                  type="button"
                  className="viewer-toolbar-button"
                  data-testid="pptx-copy-selected"
                  disabled={selected.size === 0}
                  aria-label="复制所选页内容"
                  onClick={() => void copySelected()}
                >
                  {copied ? "已复制" : "复制"}
                </button>
                {structuredCount > 0 ? (
                  <>
                    <button
                      type="button"
                      className="viewer-toolbar-button"
                      data-testid="pptx-thumbnail-toggle"
                      aria-pressed={showThumbs}
                      onClick={() => setShowThumbs((v) => !v)}
                    >
                      {showThumbs ? "隐藏缩略图" : "缩略图"}
                    </button>
                    <button
                      type="button"
                      className="viewer-toolbar-button"
                      data-testid="pptx-present"
                      onClick={() => {
                        setPresentIndex(activeIndex);
                        setPresenting(true);
                      }}
                    >
                      ▶ 演示
                    </button>
                  </>
                ) : null}
                {hifiAvailable != null ? (
                  <button
                    type="button"
                    className="viewer-toolbar-button"
                    data-testid="pptx-hifi"
                    disabled={hifiLoading}
                    onClick={openHifi}
                  >
                    {hifiLoading ? "转换中…" : "高保真预览"}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="viewer-toolbar-button"
                  data-testid="pptx-open-external"
                  aria-label="用系统默认应用打开当前演示"
                  onClick={openExternal}
                >
                  用系统应用打开
                </button>
              </>
            }
          />
        ) : null}
        {mediaNotice ? (
          <div className="pptx-media-notice" role="alert">
            {mediaNotice}
          </div>
        ) : null}
        {total === 0 ? (
          loaded ? (
            <p style={{ color: "var(--viewer-ink-3)" }}>（空演示）</p>
          ) : null
        ) : sorter ? (
          <div
            className="pptx-sorter"
            data-testid="pptx-sorter"
            ref={(node) => {
              sorterRef.current = node as HTMLDivElement | null;
              attachSorterContainer(node);
            }}
            data-marquee-root
            style={{ "--pptx-sorter-zoom": sorterZoom } as CSSProperties}
          >
            {sorterGroups.map((group, gi) => (
              <section className="pptx-sorter-group" key={gi}>
                {group.name ? (
                  <button
                    type="button"
                    className="pptx-sorter-section-title"
                    data-testid="pptx-sorter-section-title"
                    aria-label={`选中分组 ${group.name} 全部页`}
                    onClick={() => onSorterGroupClick(group.indices)}
                  >
                    {group.name}
                  </button>
                ) : null}
                <div className="pptx-sorter-grid">
                  {group.indices.map((i) => {
                    const s = slides[i];
                    return (
                      <button
                        key={i}
                        type="button"
                        className={`pptx-sorter-item${i === activeIndex ? " is-active" : ""}${selected.has(i) ? " is-selected" : ""}`}
                        data-testid="pptx-sorter-item"
                        data-marquee-item
                        data-slide-index={i}
                        aria-label={`第 ${i + 1} 页`}
                        aria-pressed={selected.has(i)}
                        onClick={(e) => onSorterItemClick(i, e)}
                        onDoubleClick={() => onSorterItemDoubleClick(i)}
                      >
                        <span className="pptx-sorter-index">{i + 1}</span>
                        <span className="pptx-sorter-canvas">
                          {hasStructuredSlide(s) ? (
                            <SlideCanvas
                              slide={s}
                              thumbnail
                              imageSrcMap={imageSrcMap}
                            />
                          ) : (
                            <span className="pptx-thumbnail-text">
                              {s.title || s.blocks[0] || `${i + 1}`}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
            {sorterMarquee ? (
              <div
                className="pptx-marquee"
                data-testid="pptx-marquee"
                style={{
                  position: "fixed",
                  left: sorterMarquee.left,
                  top: sorterMarquee.top,
                  width: sorterMarquee.width,
                  height: sorterMarquee.height,
                }}
              />
            ) : null}
          </div>
        ) : (
          <div
            className={`pptx-workbench${showThumbs && structuredCount > 0 ? " has-thumbs" : ""}`}
          >
            {showThumbs && structuredCount > 0 ? (
              <aside
                className="pptx-thumbnails"
                data-testid="pptx-thumbnails"
                aria-label="幻灯片缩略图"
                ref={thumbRailRef}
                data-marquee-root
              >
                {slides.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`pptx-thumbnail${i === activeIndex ? " is-active" : ""}${selected.has(i) ? " is-selected" : ""}`}
                    data-testid="pptx-thumbnail"
                    data-marquee-item
                    data-slide-index={i}
                    aria-label={`第 ${i + 1} 页`}
                    aria-current={i === activeIndex ? "true" : undefined}
                    aria-pressed={selected.has(i)}
                    onClick={(e) => onThumbnailClick(i, e)}
                    ref={(node) => {
                      if (node) thumbRefs.current.set(i, node);
                      else thumbRefs.current.delete(i);
                    }}
                  >
                    <span className="pptx-thumbnail-index">{i + 1}</span>
                    <span className="pptx-thumbnail-canvas">
                      {hasStructuredSlide(s) ? (
                        <SlideCanvas
                          slide={s}
                          thumbnail
                          imageSrcMap={imageSrcMap}
                        />
                      ) : (
                        <span className="pptx-thumbnail-text">
                          {s.title || s.blocks[0] || `${i + 1}`}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
                {thumbMarquee ? (
                  <div
                    className="pptx-marquee"
                    data-testid="pptx-marquee"
                    style={{
                      position: "fixed",
                      left: thumbMarquee.left,
                      top: thumbMarquee.top,
                      width: thumbMarquee.width,
                      height: thumbMarquee.height,
                    }}
                  />
                ) : null}
              </aside>
            ) : null}
            <div className="pptx-slides" ref={attachContainer}>
              {/* 缩放走布局宽度（inner 宽度 = min(960px, 100%) × zoom），不用
               * CSS zoom：zoom 会等比放大画布内所有 px/rem（含标题、页码、
               * 工具条），而 inner 只改列宽，画布内形状 % 定位 + cqw 字号随
               * 宽度等比缩放，JS 预折行（EMU）不变 → 不二次折行、不溢出。
               * 100% 基准 960px；窗格 <960px 时 100% 缩到可用宽（无横向滚动），
               * ≥960px 保持 960 居中；zoom>1 可超出窗格并横向滚动。 */}
              <div
                className="pptx-slides-inner"
                data-testid="pptx-slides-inner"
                style={{
                  width: `calc(min(${PPTX_SLIDE_BASE_WIDTH}px, 100%) * ${zoom})`,
                }}
              >
                {slides.map((slide, i) =>
                  hasStructuredSlide(slide) ? (
                    <StructuredSlide
                      key={i}
                      slide={slide}
                      index={i}
                      active={i === activeIndex}
                      onSelect={selectSlide}
                      onOpenMedia={openMedia}
                      onOpenOle={openOle}
                      imageSrcMap={imageSrcMap}
                      slideRef={(node) => {
                        if (node) slideRefs.current.set(i, node);
                        else slideRefs.current.delete(i);
                      }}
                    />
                  ) : (
                    <section
                      className={`pptx-slide pptx-slide-text${i === activeIndex ? " pptx-slide-active" : ""}`}
                      key={i}
                      data-testid="pptx-slide"
                      data-slide-index={i}
                      data-slide-active={i === activeIndex ? "true" : undefined}
                      onClick={() => selectSlide(i)}
                      ref={(node) => {
                        if (node) slideRefs.current.set(i, node);
                        else slideRefs.current.delete(i);
                      }}
                    >
                      <TextSlideFallback slide={slide} />
                    </section>
                  ),
                )}
              </div>
            </div>
          </div>
        )}
        {presenting ? (
          <PresentationOverlay
            slides={slides}
            index={presentIndex}
            onIndexChange={(next) => {
              const bounded = Math.max(0, Math.min(total - 1, next));
              setPresentIndex(bounded);
              setActiveIndex(bounded);
            }}
            onClose={closePresentation}
            onOpenMedia={openMedia}
            imageSrcMap={imageSrcMap}
          />
        ) : null}
      </div>
    </div>
  );
}
