import { invoke } from "@tauri-apps/api/core";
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
import { ViewerZoomBar, useViewerZoom } from "./ViewerZoom";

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

export interface PptxShape {
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number | null;
  geom?: string | null;
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number | null;
  paragraphs?: PptxParagraph[];
  image?: string | null;
  anchor?: string | null;
  padding?: [number, number, number, number] | null;
  /** bodyPr wrap="none"：单行不换行。 */
  noWrap?: boolean | null;
  /** bodyPr vert：文本方向（eaVert / vert / vert270）。 */
  vert?: string | null;
  /** roundRect 圆角比例（相对短边；缺省 0.16667）。 */
  roundAdj?: number | null;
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
}

export interface PptxSlide {
  title: string | null;
  blocks: string[];
  width?: number | null;
  height?: number | null;
  background?: string | null;
  backgroundImage?: string | null;
  shapes?: PptxShape[];
}

interface PptxViewerProps {
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}

const FALLBACK_W = 12_192_000;
const FALLBACK_H = 6_858_000;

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

function geomClipPath(geom: string | null | undefined): string | undefined {
  switch ((geom ?? "").toLowerCase()) {
    case "diamond":
      return "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)";
    case "rightarrow":
      return "polygon(0% 25%, 70% 25%, 70% 0%, 100% 50%, 70% 100%, 70% 75%, 0% 75%)";
    case "leftarrow":
      return "polygon(30% 25%, 100% 25%, 100% 75%, 30% 75%, 30% 100%, 0% 50%, 30% 0%)";
    case "downarrow":
      return "polygon(25% 0%, 75% 0%, 75% 65%, 100% 65%, 50% 100%, 0% 65%, 25% 65%)";
    case "uparrow":
      return "polygon(50% 0%, 100% 35%, 75% 35%, 75% 100%, 25% 100%, 25% 35%, 0% 35%)";
    case "chevron":
      return "polygon(0% 0%, 87% 0%, 100% 50%, 87% 100%, 0% 100%, 13% 50%)";
    case "pentagon":
    case "homeplate":
      return "polygon(0% 0%, 85% 0%, 100% 50%, 85% 100%, 0% 100%)";
    case "hexagon":
      return "polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)";
    case "triangle":
      return "polygon(50% 0%, 100% 100%, 0% 100%)";
    default:
      return undefined;
  }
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
        let cursor = Math.max(0, marginLeft + indent);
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
          children.push(
            <span
              key="bullet"
              className={pctClass(thumbnail, "bullet")}
              style={
                isWingdingsDot
                  ? {
                      fontSize: "0.58em",
                      lineHeight: 1,
                      display: "inline-block",
                      marginRight: "0.55em",
                      verticalAlign: "baseline",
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
          const style: CSSProperties = {
            fontSize: ptToCqw(sizePt, ctx),
            fontWeight: run.bold || inheritBold ? 700 : 400,
            fontStyle: run.italic ? "italic" : undefined,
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
              children.push(
                <span key={`r-${pi}-${ri}-${idx}`} style={style}>
                  {part}
                </span>,
              );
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
              marginLeft: marginLeft ? emuToCqw(marginLeft, ctx) : undefined,
              textIndent: indent ? emuToCqw(indent, ctx) : undefined,
              fontSize: ptToCqw(baseSizePt, ctx),
            }}
          >
            {isBlank ? <span>{"\u200b"}</span> : children}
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

function TableShape({
  shape,
  ctx,
  style,
  thumbnail,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  style: CSSProperties;
  thumbnail?: boolean;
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
      className={pctClass(thumbnail, "table-frame")}
      style={frameStyle}
      data-testid={thumbnail ? undefined : "pptx-table"}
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
                      paragraphs={cell.paragraphs}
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

function ShapeNode({
  shape,
  ctx,
  testid,
  thumbnail,
  onOpenMedia,
}: {
  shape: PptxShape;
  ctx: RenderCtx;
  testid?: string;
  thumbnail?: boolean;
  onOpenMedia?: (shape: PptxShape) => void;
}) {
  const pos = pctPos(shape, ctx.width, ctx.height);
  const transform = shape.rotation ? `rotate(${shape.rotation}deg)` : undefined;
  const markerId = useId().replace(/:/g, "");
  const clickable = !thumbnail && !!onOpenMedia && shapeIsClickableMedia(shape);
  const interaction = clickable
    ? {
        role: "button" as const,
        tabIndex: 0,
        title: shape.mediaKind === "audio" ? "点击播放音频" : "点击播放视频",
        "data-pptx-media": "true",
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          onOpenMedia?.(shape);
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            onOpenMedia?.(shape);
          }
        },
      }
    : {};

  if (shape.kind === "image" && shape.image) {
    return (
      <img
        className={`${pctClass(thumbnail, "shape-image")}${clickable ? " pptx-shape-media" : ""}`}
        data-testid={testid}
        src={shape.image}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        style={{ ...pos, transform }}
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
    const elbow = g.includes("connector") && g !== "line";
    const fx = (x: number) => (shape.flipH ? shape.w - x : x) + pad;
    const fy = (y: number) => (shape.flipV ? shape.h - y : y) + pad;
    let d: string;
    if (elbow) {
      const xm = shape.w / 2;
      if (g.includes("bentconnector2")) {
        d = `M ${fx(0)} ${fy(0)} L ${fx(xm)} ${fy(0)} L ${fx(xm)} ${fy(shape.h)}`;
      } else {
        d = `M ${fx(0)} ${fy(0)} L ${fx(xm)} ${fy(0)} L ${fx(xm)} ${fy(shape.h)} L ${fx(shape.w)} ${fy(shape.h)}`;
      }
    } else {
      d = `M ${fx(0)} ${fy(0)} L ${fx(shape.w)} ${fy(shape.h)}`;
    }
    const stroke = shape.stroke ?? "var(--pptx-fixed-ink)";
    const headId = `${markerId}-head`;
    const tailId = `${markerId}-tail`;
    const marker = (id: string) => (
      <marker
        id={id}
        viewBox="0 0 10 10"
        refX="8"
        refY="5"
        markerWidth="5"
        markerHeight="5"
        orient="auto-start-reverse"
        markerUnits="strokeWidth"
      >
        <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: stroke }} />
      </marker>
    );
    return (
      <svg
        className={pctClass(thumbnail, "shape-line")}
        data-testid={testid}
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
          markerStart={shape.headEnd ? `url(#${headId})` : undefined}
          markerEnd={shape.tailEnd ? `url(#${tailId})` : undefined}
        />
      </svg>
    );
  }

  const geom = (shape.geom ?? "").toLowerCase();
  const roundedGeom =
    geom === "roundrect" ||
    geom === "round2diagrect" ||
    geom === "round2samerect" ||
    geom === "flowchartalternateprocess";
  const roundRatio =
    geom === "roundrect" ? (shape.roundAdj ?? 0.16667) : 0.16667;
  const radius = roundedGeom
    ? emuToCqw(Math.min(shape.w, shape.h) * roundRatio, ctx)
    : geom === "ellipse"
      ? "50%"
      : undefined;
  const clip = geomClipPath(geom);
  const hasClip = !!clip;
  const hasCustom = !!shape.customPath;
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
      className={`${pctClass(thumbnail, "shape")}${clickable ? " pptx-shape-media" : ""}`}
      data-testid={testid}
      data-kind={shape.kind}
      style={{
        ...pos,
        transform,
        background:
          hasClip || hasCustom ? "transparent" : (shape.fill ?? undefined),
        border:
          shape.stroke && !hasCustom
            ? `${borderWidth} solid ${shape.stroke}`
            : undefined,
        borderRadius: hasClip || hasCustom ? undefined : radius,
        boxShadow: !hasClip && !hasCustom && shadowBox ? shadowBox : undefined,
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
            fill={shape.fill ?? "none"}
            fillRule="evenodd"
            stroke={shape.stroke ?? "none"}
            strokeWidth={
              shape.stroke
                ? ((shape.strokeWidth ?? 12700) * (shape.customPathW ?? 1)) /
                  (shape.w || 1)
                : 0
            }
            strokeLinejoin="round"
          />
        </svg>
      ) : hasClip && shape.fill ? (
        <div
          className={pctClass(thumbnail, "shape-fill")}
          style={{
            background: shape.fill,
            clipPath: clip,
            filter: shadowFilter,
          }}
        />
      ) : null}
      {shape.paragraphs && shape.paragraphs.length > 0 ? (
        <div
          className={`${pctClass(thumbnail, "shape-text")}${shape.noWrap ? " pptx-nowrap" : ""}${vertClass}`}
          style={{
            paddingTop: emuToCqw(pad[0], ctx),
            paddingRight: emuToCqw(pad[1], ctx),
            paddingBottom: emuToCqw(pad[2], ctx),
            paddingLeft: emuToCqw(pad[3] + leftInset, ctx),
            justifyContent: justify,
          }}
        >
          <Paragraphs
            paragraphs={shape.paragraphs}
            ctx={ctx}
            thumbnail={thumbnail}
            inheritColor={shape.fill ? "var(--pptx-fixed-ink)" : undefined}
            alignOverride={isTriangle ? "center" : undefined}
            trimText={isTriangle}
          />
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

function SlideCanvas({
  slide,
  thumbnail,
  onOpenMedia,
}: {
  slide: PptxSlide;
  thumbnail?: boolean;
  onOpenMedia?: (shape: PptxShape) => void;
}) {
  const { width, height, ctx } = slideDims(slide);
  return (
    <div
      className={thumbnail ? "pptx-thumb-slide" : "pptx-slide-canvas"}
      data-testid={thumbnail ? undefined : "pptx-slide-canvas"}
      style={{
        aspectRatio: `${width} / ${height}`,
        background: slide.background ?? "var(--pptx-fixed-paper)",
        backgroundImage: slide.backgroundImage
          ? `url("${slide.backgroundImage}")`
          : undefined,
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
          testid={
            thumbnail
              ? undefined
              : shape.kind === "shape"
                ? undefined
                : `pptx-${shape.kind}`
          }
        />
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
  onOpenMedia,
  slideRef,
}: {
  slide: PptxSlide;
  index: number;
  onOpenMedia?: (shape: PptxShape) => void;
  slideRef: (node: HTMLElement | null) => void;
}) {
  return (
    <section
      className="pptx-slide pptx-slide-structured"
      data-testid="pptx-slide"
      ref={slideRef}
      data-slide-index={index}
    >
      <div className="pptx-slide-number" aria-hidden="true">
        {index + 1}
      </div>
      <SlideCanvas slide={slide} onOpenMedia={onOpenMedia} />
    </section>
  );
}

function PresentationOverlay({
  slides,
  index,
  onIndexChange,
  onClose,
  onOpenMedia,
}: {
  slides: PptxSlide[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onOpenMedia?: (shape: PptxShape) => void;
}) {
  const total = slides.length;
  const safeIndex = Math.max(0, Math.min(total - 1, index));
  const slide = total > 0 ? slides[safeIndex] : null;
  const dims = slide ? slideDims(slide) : null;
  const ratio = dims ? dims.width / dims.height : 16 / 9;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      let handled = true;
      switch (e.key) {
        case "ArrowRight":
        case "PageDown":
        case " ":
        case "Enter":
          onIndexChange(Math.min(total - 1, safeIndex + 1));
          break;
        case "ArrowLeft":
        case "PageUp":
          onIndexChange(Math.max(0, safeIndex - 1));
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
  }, [onClose, onIndexChange, safeIndex, total]);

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
          if (safeIndex < total - 1) onIndexChange(safeIndex + 1);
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
            <SlideCanvas slide={slide} onOpenMedia={onOpenMedia} />
          ) : (
            <div className="pptx-presentation-fallback">
              <TextSlideFallback slide={slide} />
            </div>
          )}
        </div>
      </div>
      <div
        className="pptx-presentation-controls"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="pptx-presentation-button"
          data-testid="pptx-present-prev"
          disabled={safeIndex <= 0}
          aria-label="上一页"
          onClick={() => onIndexChange(Math.max(0, safeIndex - 1))}
        >
          ‹
        </button>
        <span data-testid="pptx-present-index">
          {safeIndex + 1} / {total}
        </span>
        <button
          type="button"
          className="pptx-presentation-button"
          data-testid="pptx-present-next"
          disabled={safeIndex >= total - 1}
          aria-label="下一页"
          onClick={() => onIndexChange(Math.min(total - 1, safeIndex + 1))}
        >
          ›
        </button>
        <button
          type="button"
          className="pptx-presentation-button pptx-presentation-exit"
          data-testid="pptx-present-exit"
          onClick={onClose}
        >
          退出演示（Esc）
        </button>
      </div>
    </div>,
    document.body,
  );
}

export default function PptxViewer({ filePath, sessionKey }: PptxViewerProps) {
  const [slides, setSlides] = useState<PptxSlide[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showThumbs, setShowThumbs] = useState(true);
  const [presenting, setPresenting] = useState(false);
  const [presentIndex, setPresentIndex] = useState(0);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const pendingScrollRef = useRef<number | null>(null);
  const slideRefs = useRef<Map<number, HTMLElement>>(new Map());
  const fullscreenGuardRef = useRef<ReturnType<
    typeof createWindowFullscreenGuard
  > | null>(null);
  const enteredFullscreenRef = useRef(false);
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);

  useEffect(() => {
    if (!filePath) {
      setSlides([]);
      setError(null);
      setPresenting(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveIndex(0);
    setPresenting(false);
    setMediaNotice(null);
    slideRefs.current.clear();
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

  // 翻页滚动放到 activeIndex 提交后的 effect：在 click 同步阶段触发
  // scrollIntoView 会被紧随其后的 React 重渲染打断，最后一页经常滚不到顶。
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (target == null) return;
    pendingScrollRef.current = null;
    const node = slideRefs.current.get(target);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, [activeIndex]);

  const goToSlide = useCallback(
    (next: number) => {
      const bounded = Math.max(0, Math.min(slides.length - 1, next));
      pendingScrollRef.current = bounded;
      setActiveIndex(bounded);
      setPresentIndex(bounded);
    },
    [slides.length],
  );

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

  const closePresentation = useCallback(() => {
    setPresenting(false);
    setActiveIndex((idx) =>
      Math.max(0, Math.min(slides.length - 1, presentIndex || idx)),
    );
  }, [presentIndex, slides.length]);

  const structuredCount = useMemo(
    () => slides.filter(hasStructuredSlide).length,
    [slides],
  );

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
            onReset={reset}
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
          <p style={{ color: "var(--viewer-ink-3)" }}>（空演示）</p>
        ) : (
          <div
            className={`pptx-workbench${showThumbs && structuredCount > 0 ? " has-thumbs" : ""}`}
          >
            {showThumbs && structuredCount > 0 ? (
              <aside
                className="pptx-thumbnails"
                data-testid="pptx-thumbnails"
                aria-label="幻灯片缩略图"
              >
                {slides.map((s, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`pptx-thumbnail${i === activeIndex ? " is-active" : ""}`}
                    data-testid="pptx-thumbnail"
                    aria-label={`第 ${i + 1} 页`}
                    aria-current={i === activeIndex ? "true" : undefined}
                    onClick={() => goToSlide(i)}
                  >
                    <span className="pptx-thumbnail-canvas">
                      {hasStructuredSlide(s) ? (
                        <SlideCanvas slide={s} thumbnail />
                      ) : (
                        <span className="pptx-thumbnail-text">
                          {s.title || s.blocks[0] || `${i + 1}`}
                        </span>
                      )}
                    </span>
                    <span className="pptx-thumbnail-index">{i + 1}</span>
                  </button>
                ))}
              </aside>
            ) : null}
            <div
              className="pptx-slides"
              ref={attachContainer}
              style={{ zoom: zoom !== 1 ? zoom : undefined }}
            >
              {slides.map((slide, i) =>
                hasStructuredSlide(slide) ? (
                  <StructuredSlide
                    key={i}
                    slide={slide}
                    index={i}
                    onOpenMedia={openMedia}
                    slideRef={(node) => {
                      if (node) slideRefs.current.set(i, node);
                      else slideRefs.current.delete(i);
                    }}
                  />
                ) : (
                  <section
                    className="pptx-slide pptx-slide-text"
                    key={i}
                    data-testid="pptx-slide"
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
          />
        ) : null}
      </div>
    </div>
  );
}
