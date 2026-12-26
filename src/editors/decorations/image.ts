/* 图片 / 媒体装饰（移植自 md-bundle packages/editor/src/decorations/image.ts）。
 *
 * `![alt](path)` 按扩展名分三类渲染：
 * - image：解析出 URL 就出 `<img>`，解析不出就出显式占位节点。
 * - video：`<video controls>` 播放器；解析不出同样出占位，**不写原始相对路径**
 *   （相对路径必然 404，只会得到裂图/问号框，#903）。
 * - audio：`<audio controls>` 播放器，与视频同走 media://。
 * - file：附件卡（类型图标 + 文件名 + 大小，点击系统打开）。
 *
 * 点击选中图片（选中态与工具条见 imageToolbar.ts），拖拽改宽与工具条动作
 * 都走注入回调：装饰模块不依赖应用层资源。
 *
 * 围栏代码块与缩进代码块里的图片引用不出 widget。
 */
import type { Range } from "@codemirror/state";
import { Decoration, WidgetType, EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import {
  AUDIO_EXT,
  IMAGE_EXT,
  stripAngleWrappers,
  VIDEO_EXT,
} from "../../lib/mediaUrl";
import { MEDIA_FROM_ATTR, MEDIA_SLOT_ATTR, MEDIA_SRC_ATTR } from "./mediaSlot";
import { colorOfType, fileTypeOf, iconOfType } from "../../lib/fileType";
import { formatFileSize } from "../../lib/fileSize";
import { isTauriEnv } from "../../utils/tauri";
import { ICONS } from "../../ui/icons";
import { mediaPlayer } from "../../components/Content/mediaPlayerState";
import { openImageMaximize, type MaximizeImageItem } from "./imageLightbox";
import {
  getSelectedImageFrom,
  IMAGE_RESIZE_HANDLES,
  markImageWidgetSelected,
  scheduleImageToolbarReposition,
  selectImage,
  setImageView,
  type ImageHandleSpec,
  type ImageToolbarActions,
} from "./imageToolbar";
import {
  FileEmbedWidget,
  classifyFileEmbed,
  isEmbedSelected,
  scheduleEmbedPanelReposition,
  selectEmbed,
  type FileEmbedResolver,
} from "./fileEmbed";
import { isImageCropActiveHost } from "./imageCrop";
import { inlineCodeRanges } from "./code";

// --- 类型 --------------------------------------------------------------------

/**
 * 把图片路径解析成 URL / dataUrl 的函数；返回 null 表示解析不出（走文字回退）。
 */
export type ImageResolver = (path: string) => string | null;

/**
 * 图片 widget 的操作回调，全部可选——缺省时对应工具条按钮禁用。
 */
export type ImageCallbacks = ImageToolbarActions;

// --- 媒体分类 ----------------------------------------------------------------

/**
 * `![alt](path)` 的四种渲染形态。与预览渲染器（`src/renderers/markdown.ts`）
 * 的图片规则保持一致，保证编辑态与阅读态对同一扩展名的判断相同。
 */
export type MediaKind = "image" | "video" | "audio" | "file";

/** 去掉 query/hash 后的小写扩展名；没有扩展名时返回空串。 */
function extensionOf(path: string): string {
  let clean = path.split(/[?#]/)[0];
  // http(s) URL 的主机名含点（`cdn.feishu.cn`），直接 lastIndexOf 会把主机名
  // 当扩展名 → 无扩展名的远程图片被误判成 file（#2543）。只取路径段。
  const scheme = clean.match(/^[a-z][a-z0-9+.-]*:\/\//i);
  if (scheme) {
    const rest = clean.slice(scheme[0].length);
    const slash = rest.indexOf("/");
    clean = slash >= 0 ? rest.slice(slash + 1) : "";
  }
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

/**
 * 按扩展名分类，与预览渲染器（`src/renderers/markdown.ts`）/
 * 路径解析（`src/lib/mediaUrl.ts`）共用同一份扩展名表：两边判断不一致会让
 * 同一引用在编辑态退化成带边框的文件卡片、在阅读态却是图片/视频
 * （#823：`.heic/.heif` 图片、`.mkv/.avi` 视频）。无扩展名仍按图片处理。
 */
export function classifyMedia(path: string): MediaKind {
  const ext = extensionOf(path);
  if (ext !== "" && VIDEO_EXT.has(ext)) return "video";
  if (ext !== "" && AUDIO_EXT.has(ext)) return "audio";
  if (ext !== "" && !IMAGE_EXT.has(ext)) return "file";
  return "image";
}

// --- 解析失败占位（#903） -----------------------------------------------------

/**
 * 解析失败时挂出**显式占位**：带 testid 的样式化节点 + 原文路径。
 *
 * 取代旧做法（把原始相对路径直接写进 `src`/`href`）——那条路必然 404，
 * 用户只会看到裂图「问号框」，既看不出是哪个文件，也看不出是「读不到」。
 */
const MEDIA_KIND_LABEL: Record<"image" | "video" | "audio", string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
};

export function appendUnresolvedPlaceholder(
  container: HTMLElement,
  kind: "image" | "video" | "audio",
  path: string,
): void {
  const placeholder = document.createElement("span");
  placeholder.className = "cm-media-placeholder";
  placeholder.dataset.testid = "media-unresolved";
  placeholder.dataset.mediaKind = kind;
  // 视频块在非 Tauri / 解析失败下的「占位 poster」（#2254 A-1.5）：带标记，
  // 供 e2e 断言「poster 节点数 = 1」，与「读不到」的显式占位同形。
  if (kind === "video") placeholder.dataset.mediaPoster = "true";
  const label = document.createElement("span");
  label.textContent = `[${MEDIA_KIND_LABEL[kind]}: ${path}]`;
  placeholder.appendChild(label);
  container.appendChild(placeholder);
}

/**
 * 加载失败兜底：媒体元素 error → 换成可点开的占位卡（#2543）。
 * 与 `appendUnresolvedPlaceholder` 同族，但带「用系统应用打开」链接，
 * 避免裂图 / 黑屏后用户无路可走。
 */
export function appendMediaLoadFallback(
  container: HTMLElement,
  kind: "image" | "video" | "audio",
  src: string,
): void {
  const placeholder = document.createElement("span");
  placeholder.className = "cm-media-placeholder cm-media-fallback";
  placeholder.dataset.testid = "media-load-fallback";
  placeholder.dataset.mediaKind = kind;
  const label = document.createElement("span");
  label.textContent = `此格式 / 编码无法内嵌显示`;
  const open = document.createElement("a");
  open.className = "cm-media-fallback-open";
  open.href = src;
  open.target = "_blank";
  open.rel = "noopener";
  open.textContent = "用系统应用打开";
  placeholder.appendChild(label);
  placeholder.appendChild(open);
  container.replaceChildren(placeholder);
}

/** 给编辑态媒体元素挂 error 兜底（图片 / 音频；视频块由播放器引擎自理）。 */
function attachMediaLoadFallback(
  el: HTMLImageElement | HTMLAudioElement,
  container: HTMLElement,
  kind: "image" | "video" | "audio",
  src: string,
): void {
  el.addEventListener("error", () => {
    if (el.dataset.fallbackWired !== "1") return;
    appendMediaLoadFallback(container, kind, src);
  });
}

// --- 宽度持久化（#498） -------------------------------------------------------

/** 可接受的 `<!--w=N-->` 宽度范围（px）。 */
export const MIN_IMAGE_WIDTH = 40;
export const MAX_IMAGE_WIDTH = 2000;
/** 高度与宽度共用同一区间。 */
export const MIN_IMAGE_HEIGHT = MIN_IMAGE_WIDTH;
export const MAX_IMAGE_HEIGHT = MAX_IMAGE_WIDTH;
/** 裁剪矩形单边最小值（原图像素）。 */
export const MIN_CROP_SIZE = 8;

export function clampWidth(value: number): number {
  return Math.max(MIN_IMAGE_WIDTH, Math.min(value, MAX_IMAGE_WIDTH));
}
function clampHeight(value: number): number {
  return Math.max(MIN_IMAGE_HEIGHT, Math.min(value, MAX_IMAGE_HEIGHT));
}

// 结束符兼容旧数据里的全角破折号 `—>`；前导空白含换行，跨行注释才不泄漏成正文。
const WIDTH_COMMENT_RE = /^[ \t\r\n]*<!--\s*w=(\d+)\s*(?:-->|—>)/;

function cropEquals(
  a: [number, number, number, number] | null,
  b: [number, number, number, number] | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.every((v, i) => v === b[i]);
}

/** 宽度注释的结束位置（含注释本身），没有则 null。编辑态要把它藏起来。 */
export function imageWidthCommentEnd(
  text: string,
  after: number,
): number | null {
  const match = WIDTH_COMMENT_RE.exec(text.slice(after, after + 64));
  if (!match) return null;
  return after + match[0].length;
}

/** 图片 markdown 之后紧跟的宽度注释，没有则 null。 */
export function parseImageWidth(text: string, after: number): number | null {
  const match = WIDTH_COMMENT_RE.exec(text.slice(after, after + 64));
  if (!match) return null;
  const width = Number(match[1]);
  if (
    !Number.isFinite(width) ||
    width < MIN_IMAGE_WIDTH ||
    width > MAX_IMAGE_WIDTH
  )
    return null;
  return width;
}

/**
 * 图片属性块（Pandoc 风格）：`{width=920 height=600 align=left crop=10,20,300,400}`。
 * 只识别这四个键，未知键静默忽略。
 */
export interface ImageAttributes {
  width: number | null;
  height: number | null;
  align: "left" | "center" | "right" | null;
  crop: [number, number, number, number] | null;
}

/** 全部缺省的属性。 */
export const EMPTY_IMAGE_ATTRIBUTES: ImageAttributes = {
  width: null,
  height: null,
  align: null,
  crop: null,
};

function stripOptionalQuotes(value: string): string {
  if (
    value.length >= 2 &&
    (value[0] === '"' || value[0] === "'") &&
    value[value.length - 1] === value[0]
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/** 解析属性块内容（不含大括号）。 */
export function parseImageAttributes(text: string): ImageAttributes {
  const attrs: ImageAttributes = { ...EMPTY_IMAGE_ATTRIBUTES };
  for (const token of text.trim().split(/\s+/)) {
    if (!token) continue;
    const eq = token.indexOf("=");
    if (eq < 0) continue;
    const key = token.slice(0, eq).trim().toLowerCase();
    const value = stripOptionalQuotes(token.slice(eq + 1).trim());
    if (key === "width" || key === "height") {
      const num = Number(value);
      if (Number.isInteger(num) && num > 0) {
        if (key === "width") attrs.width = num;
        else attrs.height = num;
      }
    } else if (key === "align") {
      if (value === "left" || value === "center" || value === "right") {
        attrs.align = value;
      }
    } else if (key === "crop") {
      const parts = value.split(",").map((p) => Number(p.trim()));
      if (parts.length === 4 && parts.every((p) => Number.isInteger(p))) {
        attrs.crop = parts as [number, number, number, number];
      }
    }
  }
  return attrs;
}

/** 把属性序列化成 `{...}`；全缺省时返回空串。 */
export function serializeImageAttributes(attrs: ImageAttributes): string {
  const parts: string[] = [];
  if (attrs.width !== null) parts.push(`width=${attrs.width}`);
  if (attrs.height !== null) parts.push(`height=${attrs.height}`);
  if (attrs.align !== null) parts.push(`align=${attrs.align}`);
  if (attrs.crop !== null) parts.push(`crop=${attrs.crop.join(",")}`);
  return parts.length > 0 ? `{${parts.join(" ")}}` : "";
}

/** 扫描到的图片引用（含可选属性块）。 */
export interface ImageReference {
  /** `!` 的文档偏移。 */
  start: number;
  alt: string;
  /** 去掉尖括号壳的路径。 */
  path: string;
  /** 目标原文（含尖括号壳）。 */
  target: string;
  /**
   * 路径原文区间（不含尖括号壳；尖括号引用时为 `<...>` 内部）。
   * 供渲染层把无尖括号但含空格的 href 规范化成 `<...>`（Obsidian 容忍，
   * CommonMark 不认，见 #132 后续）。
   */
  pathStart: number;
  pathEnd: number;
  /** 原文是否已用 `<...>` 包住路径（渲染层据此判断要不要补尖括号）。 */
  angleWrapped: boolean;
  title: string | null;
  /** 标题原文的区间（含引号），没有标题时为 null。 */
  titleStart: number | null;
  titleEnd: number | null;
  /** `![]()` 结束偏移（不含属性块）。 */
  end: number;
  /** 属性块内容（不含大括号），没有则 null。 */
  attrText: string | null;
  attrStart: number | null;
  attrEnd: number | null;
}

function isSpaceChar(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

/**
 * 从 `start` 扫描一个图片引用。括号 / 尖括号感知：
 * - `![a](<path with spaces (1).png>)`
 * - `![a](assets/image%20(1).png)`
 * - `![a](src "title"){width=920}`
 * 目标在匹配的 `)` 处结束，属性块紧跟在 `)` 后。
 */
export function scanImageReference(
  text: string,
  start: number,
): ImageReference | null {
  const n = text.length;
  let i = start;
  if (text[i] !== "!" || text[i + 1] !== "[") return null;
  i += 2;

  // alt：允许嵌套方括号与反斜杠转义。
  const altStart = i;
  let bracketDepth = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "]") {
      if (bracketDepth === 0) break;
      bracketDepth -= 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  if (i >= n) return null;
  const alt = text.slice(altStart, i);
  i += 1;
  if (text[i] !== "(") return null;
  i += 1;
  while (i < n && isSpaceChar(text[i])) i += 1;

  let target = "";
  let pathStart = i;
  let pathEnd = i;
  let angleWrapped = false;
  let greedyTitle: string | null = null;
  let greedyTitleStart: number | null = null;
  let greedyTitleEnd: number | null = null;
  let greedyClose = -1;
  if (text[i] === "<") {
    const close = text.indexOf(">", i + 1);
    if (close < 0) return null;
    target = text.slice(i + 1, close);
    pathStart = i + 1;
    pathEnd = close;
    angleWrapped = true;
    i = close + 1;
  } else {
    const targetStart = i;
    let parenDepth = 0;
    let close = -1;
    while (i < n) {
      const ch = text[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (parenDepth === 0 && ch === "\n") break;
      if (ch === "(") {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ")") {
        if (parenDepth === 0) {
          close = i;
          break;
        }
        parenDepth -= 1;
        i += 1;
        continue;
      }
      i += 1;
    }
    if (close < 0) return null;
    const inner = text.slice(targetStart, close);
    const quoted = /\s+("([^"]*)"|'([^']*)')$/.exec(inner);
    const parenTitle = quoted ? null : /\s+\(([^()]*)\)$/.exec(inner);
    if (quoted) {
      target = inner.slice(0, quoted.index);
      greedyTitle = quoted[2] ?? quoted[3] ?? "";
      greedyTitleStart =
        targetStart + quoted.index + (quoted[0].length - quoted[1].length);
      greedyTitleEnd = greedyTitleStart + quoted[1].length;
    } else if (parenTitle) {
      target = inner.slice(0, parenTitle.index);
      greedyTitle = parenTitle[1];
      greedyTitleStart = targetStart + parenTitle.index + 1;
      greedyTitleEnd = greedyTitleStart + parenTitle[0].length;
    } else {
      target = inner;
    }
    pathStart = targetStart;
    pathEnd = targetStart + target.length;
    greedyClose = close;
    i = close + 1;
  }
  if (target === "") return null;

  // 可选标题：`"..."` / `'...'` / `(...)`。
  let title: string | null = greedyTitle;
  let titleStart: number | null = greedyTitleStart;
  let titleEnd: number | null = greedyTitleEnd;
  if (greedyTitle === null) {
    let j = i;
    while (j < n && isSpaceChar(text[j])) j += 1;
    if (text[j] === '"' || text[j] === "'") {
      const quote = text[j];
      let k = j + 1;
      let t = "";
      while (k < n && text[k] !== quote) {
        if (text[k] === "\\") {
          t += text[k + 1] ?? "";
          k += 2;
          continue;
        }
        t += text[k];
        k += 1;
      }
      if (k >= n) return null;
      title = t;
      titleStart = j;
      titleEnd = k + 1;
      i = k + 1;
    } else if (text[j] === "(") {
      let k = j + 1;
      let depth = 1;
      let t = "";
      while (k < n) {
        const ch = text[k];
        if (ch === "\\") {
          t += text[k + 1] ?? "";
          k += 2;
          continue;
        }
        if (ch === "(") {
          depth += 1;
          t += ch;
          k += 1;
          continue;
        }
        if (ch === ")") {
          depth -= 1;
          k += 1;
          if (depth === 0) break;
          t += ch;
          continue;
        }
        t += ch;
        k += 1;
      }
      if (depth !== 0) return null;
      title = t;
      titleStart = j;
      titleEnd = k;
      i = k;
    }
  }
  if (greedyClose >= 0) {
    i = greedyClose + 1;
  } else {
    while (i < n && isSpaceChar(text[i])) i += 1;
    if (text[i] !== ")") return null;
    i += 1;
  }
  const end = i;

  let attrText: string | null = null;
  let attrStart: number | null = null;
  let attrEnd: number | null = null;
  if (text[i] === "{") {
    let depth = 0;
    let k = i;
    let closed = false;
    while (k < n) {
      const ch = text[k];
      if (ch === "\\") {
        k += 2;
        continue;
      }
      if (ch === "{") {
        depth += 1;
        k += 1;
        continue;
      }
      if (ch === "}") {
        depth -= 1;
        k += 1;
        if (depth === 0) {
          closed = true;
          break;
        }
        continue;
      }
      k += 1;
    }
    if (closed) {
      attrText = text.slice(i + 1, k - 1);
      attrStart = i;
      attrEnd = k;
      i = k;
    }
  }

  return {
    start,
    alt,
    path: stripAngleWrappers(target),
    target,
    pathStart,
    pathEnd,
    angleWrapped,
    title,
    titleStart,
    titleEnd,
    end,
    attrText,
    attrStart,
    attrEnd,
  };
}

/**
 * 写入（或改写）起点在 `from` 的图片的属性块。已存在的旧 `<!--w=N-->`
 * 注释会被移除（惰性迁移），绝不把内容插进路径里。
 */
export function writeImageAttributes(
  view: EditorView,
  from: number,
  attrs: ImageAttributes,
): boolean {
  const text = view.state.doc.toString();
  const changes = buildImageAttributeEdit(text, from, attrs);
  if (changes === null) return false;
  if (changes.length > 0) {
    pinViewScrollers(view, () =>
      view.dispatch({ changes, scrollIntoView: false }),
    );
  }
  return true;
}

/**
 * 求「把 `from` 处引用的属性块改成 `attrs`」的变更集。
 *
 * `writeImageAttributes`（CM6 视图路径）与 `applyMediaWidthToText`（纯文本
 * 路径，预览态无视图）共用：旧 `<!--w=N-->` 注释惰性迁移、属性块定位逐字
 * 同构，抽出一处避免控制流复制。返回 null 表示 `from` 不是可写引用。
 */
function buildImageAttributeEdit(
  text: string,
  from: number,
  attrs: ImageAttributes,
): Array<{ from: number; to: number; insert: string }> | null {
  const ref = scanImageReference(text, from);
  if (!ref) return null;
  const serialized = serializeImageAttributes(attrs);
  const afterAttrs = ref.attrEnd ?? ref.end;
  const commentEnd = imageWidthCommentEnd(text, afterAttrs);
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  if (ref.attrStart !== null && ref.attrEnd !== null) {
    changes.push({ from: ref.attrStart, to: ref.attrEnd, insert: serialized });
    if (commentEnd !== null) {
      changes.push({ from: ref.attrEnd, to: commentEnd, insert: "" });
    }
  } else {
    const to = commentEnd ?? ref.end;
    if (serialized !== "" || to > ref.end) {
      changes.push({ from: ref.end, to, insert: serialized });
    }
  }
  return changes;
}

/**
 * 写入（或改写）起点在 `from` 的图片的宽高；null 表示该维不变。
 * 保留已有的 align / crop / title；writeImageAttributes 内部只 dispatch 一次。
 */
export function applyImageSize(
  view: EditorView,
  from: number,
  width: number | null,
  height: number | null,
): boolean {
  const text = view.state.doc.toString();
  const attrs = imageAttributesForWidth(text, from, width);
  if (attrs === null) return false;
  if (height !== null) attrs.height = Math.round(clampHeight(height));
  return writeImageAttributes(view, from, attrs);
}

/**
 * 读 `from` 处引用的现有属性，把宽度设为 `width`（null 表示不变）。
 *
 * `applyImageSize`（视图路径）与 `applyMediaWidthToText`（纯文本路径）共用：
 * 旧 `<!--w=N-->` 注释惰性读取、align / crop / title 保留逐字同构。
 */
function imageAttributesForWidth(
  text: string,
  from: number,
  width: number | null,
): ImageAttributes | null {
  const ref = scanImageReference(text, from);
  if (!ref) return null;
  const attrs: ImageAttributes =
    ref.attrText !== null
      ? parseImageAttributes(ref.attrText)
      : { ...EMPTY_IMAGE_ATTRIBUTES };
  if (attrs.width === null) {
    const legacy = parseImageWidth(text, ref.end);
    if (legacy !== null) attrs.width = legacy;
  }
  if (width !== null) attrs.width = Math.round(clampWidth(width));
  return attrs;
}

/** 只改宽度的便捷包装（保留旧导出）。 */
export function applyImageWidth(
  view: EditorView,
  from: number,
  width: number,
): boolean {
  return applyImageSize(view, from, width, null);
}

/**
 * 把 `width` 写进 `text` 中起点为 `from` 的媒体引用，返回新全文。
 *
 * 与 `applyImageSize` 同一套解析 / 序列化（`scanImageReference` +
 * `parseImageAttributes` + `serializeImageAttributes`），不另起一套 `{width}`
 * 解析。供**拿不到 EditorView** 的调用方使用：预览态（PreviewView）在格内是
 * 只读渲染，没有 CM6 视图，拖拽写回经 store 落文档时用本函数求目标全文，
 * 再由调用方写回（`updateTabContent`）。
 *
 * 返回 null 表示 `from` 处不是可写的媒体引用（无引用 / 无路径）。
 */
export function applyMediaWidthToText(
  text: string,
  from: number,
  width: number,
): string | null {
  const attrs = imageAttributesForWidth(text, from, width);
  if (attrs === null) return null;
  const changes = buildImageAttributeEdit(text, from, attrs);
  if (changes === null) return null;
  let out = text;
  // 变更按 from 降序应用，避免前面的插入让后面的偏移失效。
  for (const change of [...changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, change.from) + change.insert + out.slice(change.to);
  }
  return out;
}

/** 引号壳里的转义：只处理反斜杠与双引号（写入恒用双引号壳）。 */
function escapeImageTitle(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * 写回起点在 `from` 的图片的标题（`![alt](path "title")` 的引号部分）。
 * 空串移除标题；已有标题原样替换引号段；无标题时插在 `)` 前。
 * 宽高等属性块不动。
 */
/**
 * 写回期间的滚动钉住（#1603 十四轮）：描述写回会让 widget 重建、段落重排，
 * CM6 的滚动锚定/光标揭示会把视口带偏——用户看到「保存描述后画面跳一下」。
 * 与 imageCrop 的 pinScroll 同一策略：短窗口内把 scrollTop 拉回原位，
 * 用户滚轮/触摸立即让位。
 */
/** 在 action（派发写回）前后锁住视图及其**所有祖先** scroller。标注/分栏内编辑时
 * `view.scrollDOM` 是嵌套 scroller，用户看到的却是主 scroller——只 pin 嵌套会让主
 * 文档因 widget 重建高度变化而上下跳。逐个 pin 到各自写前位置。 */
export function pinViewScrollers(view: EditorView, action: () => void): void {
  const scrollers: HTMLElement[] = [];
  for (
    let node: Element | null = view.scrollDOM;
    node;
    node = node.parentElement
  ) {
    if (node.classList.contains("cm-scroller")) {
      scrollers.push(node as HTMLElement);
    }
  }
  const tops = scrollers.map((s) => s.scrollTop);
  action();
  // 派发会同步重建 widget DOM，可能同帧把滚动位置带偏；先同步拉回一次（同帧，用户
  // 看不到「上跳一下再回位」的波浪），再交给 rAF 链覆盖后续布局补偿。
  scrollers.forEach((s, i) => {
    const want = tops[i]!;
    if (Math.abs(s.scrollTop - want) >= 0.5) s.scrollTop = want;
  });
  scrollers.forEach((s, i) => pinScrollDuringWrite(s, tops[i]!));
}

function pinScrollDuringWrite(scroller: HTMLElement, before: number): void {
  let stopped = false;
  const stop = (): void => {
    stopped = true;
  };
  // 同步 scroll 监听：写回后 CM6/焦点揭示会把 scrollTop 推到别处（真机日志：对齐后
  // 997→3447→997）。在 scroll 事件里**同步**拉回（早于下一帧绘制），用户看不到那一帧
  // 的闪跳；rAF 链只兜后续布局补偿。
  const onScroll = (): void => {
    if (stopped || !scroller.isConnected) return;
    if (Math.abs(scroller.scrollTop - before) >= 0.5)
      scroller.scrollTop = before;
  };
  const detach = (): void => {
    scroller.removeEventListener("wheel", stop);
    scroller.removeEventListener("touchstart", stop);
    scroller.removeEventListener("scroll", onScroll);
    document.removeEventListener("pointerdown", stop, true);
  };
  scroller.addEventListener("wheel", stop, { passive: true });
  scroller.addEventListener("touchstart", stop, { passive: true });
  scroller.addEventListener("scroll", onScroll, { passive: true });
  // 指针按下即让位（#1678）：见 imageCrop.pinScroll 的同款说明。
  document.addEventListener("pointerdown", stop, {
    passive: true,
    capture: true,
  });
  const startedAt = performance.now();
  const pin = (): void => {
    if (stopped || !scroller.isConnected) {
      detach();
      return;
    }
    if (Math.abs(scroller.scrollTop - before) >= 0.5) {
      scroller.scrollTop = before;
    }
    if (performance.now() - startedAt < 1200) requestAnimationFrame(pin);
    else detach();
  };
  requestAnimationFrame(pin);
}

export function writeImageTitle(
  view: EditorView,
  from: number,
  title: string,
): boolean {
  const text = view.state.doc.toString();
  const ref = scanImageReference(text, from);
  if (!ref) return false;
  const value = title.trim();
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  if (ref.titleStart !== null && ref.titleEnd !== null) {
    if (value === ref.title) return true;
    if (value === "") {
      let start = ref.titleStart;
      while (
        start > ref.start &&
        (text[start - 1] === " " || text[start - 1] === "\t")
      ) {
        start -= 1;
      }
      changes.push({ from: start, to: ref.titleEnd, insert: "" });
    } else {
      changes.push({
        from: ref.titleStart,
        to: ref.titleEnd,
        insert: `"${escapeImageTitle(value)}"`,
      });
    }
  } else {
    if (value === "") return true;
    changes.push({
      from: ref.end - 1,
      to: ref.end - 1,
      insert: ` "${escapeImageTitle(value)}"`,
    });
  }
  if (changes.length > 0) {
    // 裁剪/尺寸写回同样触发 widget 重建与重排，WKWebView 下视口会被带偏
    // （#1678 首裁微跳、多图确认下跳）。与描述写回共用同一钉住策略。
    pinViewScrollers(view, () =>
      view.dispatch({ changes, scrollIntoView: false }),
    );
  }
  return true;
}

/**
 * 按把手语义算目标尺寸（纯函数，供单测与 widget 拖拽共用）。
 *
 * `ratio` 必须是**可见内容**的宽高比：无裁剪图取原图 naturalW/naturalH；
 * 裁剪图取裁剪矩形 `w/h`（可见区），否则拖角按原图比例推高度 → 「扩到原图高」
 * （#2546）。
 *
 * 角把手以两轴中位移比例较大的一轴定缩放，另一轴按 ratio 推导；高度触界时
 * 从高度反推宽度。宽度为主控：先按宽度算高度，仅当高度触 [MIN,MAX] 才反推
 * 宽度——避免「起点高度已触界 → 反推宽度塌缩」导致拖大拖不动（#2546）。
 */
export function computeResize(
  spec: ImageHandleSpec,
  startW: number,
  startH: number,
  ratio: number,
  dx: number,
  dy: number,
): { width: number; height: number } {
  if (!(ratio > 0)) ratio = startW > 0 && startH > 0 ? startW / startH : 1;
  if (spec.width && spec.height) {
    const scaleX = (startW + spec.signX * dx) / startW;
    const scaleY = (startH + spec.signY * dy) / startH;
    const scale = Math.max(scaleX, scaleY);
    let width = clampWidth(startW * scale);
    const height = clampHeight(width / ratio);
    if (height === MIN_IMAGE_HEIGHT || height === MAX_IMAGE_HEIGHT) {
      width = clampWidth(height * ratio);
    }
    return { width, height };
  }
  if (spec.width) {
    return { width: clampWidth(startW + spec.signX * dx), height: startH };
  }
  return { width: startW, height: clampHeight(startH + spec.signY * dy) };
}

// --- 图片 widget -------------------------------------------------------------

/**
 * 裁剪显示尺寸缓存：键 = src|crop。无 width 锚点的裁剪图在 toDOM 时拿不到
 * naturalWidth（img 尚未解码），没有缓存就只能先渲染无尺寸窗口等 rAF 测量——
 * 那个过渡帧会让 CM6 的 scroll anchoring 把高度差补偿进 scrollTop（#1437）。
 * 首次测量 / 进入裁剪后写入缓存，重建时同步套用，布局零过渡。
 */
export const cropDisplayCache = new Map<
  string,
  { width: number; height: number }
>();

export function cropDisplayKey(
  src: string | null,
  crop: readonly [number, number, number, number],
): string {
  return `${src ?? ""}|${crop.join(",")}`;
}

/**
 * 点图片 / 进出裁剪时的视口护栏：把滚动位置钉回交互前的值。
 * 图片是就地编辑对象，点它不该改变视口；CM6 的选区同步与全局滚动补偿都会
 * 在这一帧把文档整体滚一下。
 */
function pinWidgetScroll(el: HTMLElement): void {
  const scroller = el.closest(".cm-scroller") as HTMLElement | null;
  if (!scroller) return;
  const top = scroller.scrollTop;
  const pin = (): void => {
    if (!scroller.isConnected) return;
    if (Math.abs(scroller.scrollTop - top) < 0.5) return;
    scroller.scrollTop = top;
  };
  requestAnimationFrame(() => {
    pin();
    requestAnimationFrame(pin);
  });
}

/**
 * 把图片引用渲染成 `<img>`（解析出 URL 时）或 `[图片: path]` 文字回退。
 * 点击选中（工具条见 imageToolbar.ts），双击放大。
 */
class ImageWidget extends WidgetType {
  private readonly _alt: string;
  private readonly _path: string;
  private readonly _src: string | null;
  private readonly _callbacks: ImageCallbacks;
  private readonly _width: number | null;
  private readonly _height: number | null;
  private readonly _title: string | null;
  private readonly _crop: [number, number, number, number] | null;
  private readonly _align: "left" | "center" | "right" | null;
  /** `!` 的文档偏移——选中态、工具条动作、拖拽改宽都以它为准。 */
  private readonly _from: number;
  /** 路径解析器：双击放大收集多图列表时把相对路径换成可加载 URL。 */
  private readonly _resolve: ImageResolver;

  constructor(
    alt: string,
    path: string,
    src: string | null,
    callbacks: ImageCallbacks,
    width: number | null = null,
    from = 0,
    height: number | null = null,
    title: string | null = null,
    crop: [number, number, number, number] | null = null,
    align: "left" | "center" | "right" | null = null,
    resolve: ImageResolver = () => null,
  ) {
    super();
    this._alt = alt;
    this._path = path;
    this._src = src;
    this._callbacks = callbacks;
    this._width = width;
    this._from = from;
    this._height = height;
    this._title = title;
    this._crop = crop;
    this._align = align;
    this._resolve = resolve;
  }

  /**
   * 比较内容 + 文档偏移。
   *
   * CM6 的复用是两段式：`compare()`（= `eq`）为真时**整块复用、不调
   * `updateDOM`**；只有 `eq` 为假才走 `updateDOM`。偏移若被排除在 `eq`
   * 之外，上方编辑导致漂移后 DOM 会被直接复用、`data-image-from` 永远停在
   * 旧值——点击选中/裁剪会指到别的行（#1456 复测）。纳入 `_from` 后，漂移
   * 命中 `updateDOM` 分支：只刷新 dataset，不重建 DOM（#1320 的抖动由
   * `updateDOM` 的实现保证不重建，而不是靠 `eq` 放过偏移）。
   */
  eq(other: ImageWidget): boolean {
    return (
      other._from === this._from &&
      other._alt === this._alt &&
      other._path === this._path &&
      other._src === this._src &&
      other._width === this._width &&
      other._height === this._height &&
      other._title === this._title &&
      other._align === this._align &&
      cropEquals(other._crop, this._crop)
    );
  }

  /**
   * 偏移漂移（在上方编辑）时复用同一 DOM，只刷新锚点数据集与选中态。
   *
   * CM6 的 `findWidget` 二论：`eq` 为真且旧 DOM 仍挂在本装饰范围时走这里。
   * 内容真变了（`eq` 假）才返回 false 让 CM6 重建。
   */
  updateDOM(dom: HTMLElement, _view: EditorView, from: ImageWidget): boolean {
    if (
      from._alt !== this._alt ||
      from._path !== this._path ||
      from._src !== this._src ||
      from._width !== this._width ||
      from._height !== this._height ||
      from._title !== this._title ||
      from._align !== this._align ||
      !cropEquals(from._crop, this._crop)
    ) {
      return false;
    }
    dom.dataset.imageFrom = String(this._from);
    dom.dataset.imageTitle = this._title ?? "";
    // 复用路径不清场：裁剪会话的框 / 蒙层 / 裁剪态类挂在这个 DOM 上，偏移漂移
    // 命中复用时旧裁剪标识会留在节点上，成了「裁剪后仍隐约存留」的残留。
    // 但活着的裁剪会话就挂在这个 DOM 上——清场会把正在裁剪的框抹掉，会话却
    // 还在（工具条裁剪按钮仍按下），再点裁剪会确认一个不可见框。
    if (!isImageCropActiveHost(dom)) {
      dom
        .querySelectorAll(".cm-image-crop-frame, .cm-image-crop-shade")
        .forEach((el) => el.remove());
      dom.classList.remove("cm-image-crop-active");
    }
    // 选中态按新偏移重套：把手 / 角点 / 描述行都要跟上新位置。
    markImageWidgetSelected(dom, getSelectedImageFrom() === this._from);
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    setImageView(view);
    const container = document.createElement("span");
    container.className = "cm-image-widget";
    container.dataset.imageFrom = String(this._from);
    container.dataset.imageTitle = this._title ?? "";
    // 对齐：容器保持 inline-block（block 化会让其后置的 CM6 widgetBuffer
    // 自成一条 28.9px 行盒，图下多出空行），左/中/右由行级 text-align 落位
    // （editor.css 的 :has 规则）。属性缺省按居中渲染，不写回 markdown。
    const align = this._align ?? "center";
    container.dataset.align = align;
    container.style.display = "inline-block";
    container.style.position = "relative";
    // 显式 {width} 仍可超出正文列；但不得超出当前格行宽（超宽时随格等比缩放）。
    // 容器宽度必须是「定宽」根（width + max-width:100%）：若宽度 auto 而容器/图片
    // 都写百分比 max-width，WebKit 要在 inline-block shrink-to-fit 里循环求解，
    // 拖动分隔条时会出现宽度来回抖动（#2812）。
    container.style.maxWidth = "100%";
    if (this._width !== null) {
      container.style.width = `${this._width}px`;
    }
    container.style.verticalAlign = "middle";
    // 圆角裁在 <img> 自己的像素上（clip-path），容器不设圆角：容器
    // overflow:hidden + border-radius 会把子元素裁在深色画布上，产生深色
    // 角晕。容器只铺一层主题底色，让透明 PNG 的圆角透出纸面而不是画布。
    container.style.backgroundColor = "var(--app-surface)";

    if (this._src) {
      // 按原始尺寸渲染，容器 maxWidth 兜住超宽；不设 max-height，
      // 否则粘贴/拖入的图片会缩得很小。
      const img = document.createElement("img");
      img.src = this._src;
      img.alt = this._alt;
      img.style.maxWidth = "100%";
      img.style.display = "block";
      let mounted: HTMLElement = img;
      // 圆角承载元素：默认 img；无 width 裁剪路径下 img 被 transform: scale
      // 缩放，圆角得放在显示域的窗口上，否则有效半径 = token × scale。
      let roundHost: HTMLElement = img;
      if (this._crop) {
        // 裁剪显示（#1349 / E-44）：外盒 = 可见裁剪显示尺寸，内图取裁剪矩形
        // 自然尺寸再用 transform 整图缩放。width 属性是「可见裁剪宽」，直接
        // 给出 scale；缺失时量整图当前显示宽度再换算（旧文档兼容）。
        const [l, t, w, h] = this._crop;
        const win = document.createElement("span");
        win.className = "image-crop-window";
        win.style.overflow = "hidden";
        win.style.display = "block";
        win.style.position = "relative";
        win.style.maxWidth = "100%";
        img.style.position = "absolute";
        img.style.left = "0px";
        img.style.top = "0px";
        img.style.maxWidth = "none";
        img.style.objectFit = "none";
        img.style.objectPosition = `${-l}px ${-t}px`;
        img.style.width = `${w}px`;
        img.style.height = `${h}px`;
        img.style.transformOrigin = "0 0";
        win.appendChild(img);

        const applyCropScale = (sx: number, sy: number): void => {
          if (!(sx > 0) || !(sy > 0)) return;
          img.style.transform = `scale(${sx}, ${sy})`;
          img.style.visibility = "visible";
        };

        const key = cropDisplayKey(this._src, this._crop);
        const recordCropDisplay = (width: number, height: number): void => {
          cropDisplayCache.set(key, { width, height });
        };

        let declaredW = 0;
        let declaredH = 0;
        let baseSx = 1;
        let baseSy = 1;
        let responsive = false;
        let cropRo: ResizeObserver | null = null;
        const syncCropResponsive = (): void => {
          if (!responsive || !(declaredW > 0) || !(declaredH > 0)) return;
          if (win.dataset.cropDragging === "1") return;
          const actualW = win.getBoundingClientRect().width;
          if (!(actualW > 0)) return;
          const k = actualW / declaredW;
          applyCropScale(baseSx * k, baseSy * k);
        };
        const enableResponsiveCrop = (
          boxW: number,
          boxH: number,
          sx: number,
          sy: number,
        ): void => {
          declaredW = boxW;
          declaredH = boxH;
          baseSx = sx;
          baseSy = sy;
          responsive = true;
          // 与普通显式宽度图同一根因（#2812）：容器给确定宽度，百分比 max-width
          // 才有确定的解析基准，WKWebView 不再在拖窄时来回抖。
          container.style.width = `${boxW}px`;
          win.style.width = `${boxW}px`;
          win.style.maxWidth = "100%";
          win.style.height = "auto";
          win.style.aspectRatio = `${boxW} / ${boxH}`;
          if (typeof ResizeObserver === "function") {
            if (!cropRo) {
              cropRo = new ResizeObserver(syncCropResponsive);
              cropRo.observe(win);
            }
            syncCropResponsive();
          }
          applyCropScale(sx, sy);
        };
        (
          container as HTMLElement & { __imageCropCleanup?: () => void }
        ).__imageCropCleanup = () => {
          cropRo?.disconnect();
          cropRo = null;
        };

        if (this._width !== null && this._width > 0) {
          // width/height 是可见裁剪显示尺寸（声明值可能非等比拉伸）：
          // 外盒按声明比例随行宽缩放，内图按实际外盒宽重算缩放。
          const boxW = this._width;
          const boxH = this._height !== null ? this._height : (boxW * h) / w;
          enableResponsiveCrop(boxW, boxH, boxW / w, boxH / h);
        } else {
          const cached = cropDisplayCache.get(key);
          if (cached) {
            // 重建（确认 / 装饰重建）：同步套用上次显示尺寸，无过渡帧。
            enableResponsiveCrop(
              cached.width,
              cached.height,
              cached.width / w,
              cached.height / h,
            );
          } else {
            // 首次渲染且图片未解码：先隐藏内容，等 rAF 用整图显示宽求 scale，
            // 量完即写缓存；此后同一 crop 的重建都走上面的同步分支。
            img.style.visibility = "hidden";
            const measureCropScale = (): void => {
              if (!img.isConnected || img.naturalWidth <= 0) return;
              const prevDisplay = win.style.display;
              const prev = {
                width: img.style.width,
                height: img.style.height,
                transform: img.style.transform,
                maxWidth: img.style.maxWidth,
                position: img.style.position,
                objectFit: img.style.objectFit,
                objectPosition: img.style.objectPosition,
                visibility: img.style.visibility,
              };
              win.style.display = "contents";
              img.style.width = "";
              img.style.height = "";
              img.style.transform = "";
              img.style.maxWidth = "100%";
              img.style.position = "";
              img.style.objectFit = "";
              img.style.objectPosition = "";
              const fullW = img.getBoundingClientRect().width;
              win.style.display = prevDisplay;
              img.style.width = prev.width;
              img.style.height = prev.height;
              img.style.transform = prev.transform;
              img.style.maxWidth = prev.maxWidth;
              img.style.position = prev.position;
              img.style.objectFit = prev.objectFit;
              img.style.objectPosition = prev.objectPosition;
              img.style.visibility = prev.visibility;
              const uniform = fullW / img.naturalWidth;
              if (!(uniform > 0)) return;
              const winWidth = w * uniform;
              const winHeight = h * uniform;
              enableResponsiveCrop(winWidth, winHeight, uniform, uniform);
              recordCropDisplay(winWidth, winHeight);
            };
            requestAnimationFrame(measureCropScale);
            img.addEventListener("load", measureCropScale);
          }
        }
        mounted = win;
        roundHost = win;
      } else {
        if (this._width !== null) {
          img.style.width = `${this._width}px`;
          img.setAttribute("data-width", String(this._width));
        }
        if (this._width !== null && this._height !== null) {
          // 宽高同给：锁死比例，max-width 夹住宽度时高度跟随缩放（#823）。
          img.style.aspectRatio = `${this._width} / ${this._height}`;
          img.style.height = "auto";
          img.setAttribute("data-height", String(this._height));
        } else if (this._height !== null) {
          img.style.height = `${this._height}px`;
          img.setAttribute("data-height", String(this._height));
        }
      }
      // 圆角取 --media-radius：与视频块（editor.css / reader.css）同一 token，
      // 预览态与编辑态不会对各自为政（#906 B8）。无 width 裁剪路径下 img 被
      // scale 缩放，圆角必须落在显示域承载（wrapper）上，否则被同倍缩小。
      const CLIP_ROUNDED = "inset(0 round var(--media-radius))";
      if (roundHost === img) {
        img.style.clipPath = CLIP_ROUNDED;
      } else {
        img.style.clipPath = "none";
        roundHost.style.clipPath = CLIP_ROUNDED;
      }
      container.appendChild(mounted);
      if (this._src) {
        img.dataset.fallbackWired = "1";
        attachMediaLoadFallback(img, container, "image", this._src);
      }
    } else {
      appendUnresolvedPlaceholder(container, "image", this._path);
    }

    // 选中态按文档偏移套用：装饰重建后新 widget 也会拿到同一偏移。
    markImageWidgetSelected(container, getSelectedImageFrom() === this._from);

    // 图片 widget 上的 mousedown 不再下传编辑器：否则浏览器会设置文本光标，
    // CM6 再把光标滚进视口——真机表现为点击/拖动图片时整篇跳动
    // （日志：1686 → 1168，docHeight 不变，光标 788 → 901）。
    // 输入类元素（题注输入框）例外，它们需要正常的聚焦与光标。
    container.addEventListener("mousedown", (event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, [contenteditable='true']")
      ) {
        return;
      }
      event.preventDefault();
    });

    container.addEventListener("click", () => {
      const view = EditorView.findFromDOM(container);
      if (view) setImageView(view);
      // 偏移必须从 DOM 现读：widget 内容未变时 CM6 会复用同一份 DOM
      // （updateDOM 只刷新 dataset），闭包里的 this._from 会随上方编辑漂移，
      // 选中/裁剪会指到别的行（#1456 复测「第二张图点裁剪没反应」）。
      const liveFrom = Number(container.dataset.imageFrom);
      selectImage(
        Number.isFinite(liveFrom) ? liveFrom : this._from,
        this._path,
        this._alt,
      );
      // 点图片不移动视口：选中图片会让编辑器的光标落到该行行首，CM6 顺手
      // 把光标滚进视口，整篇文档跳一屏（#1453 复测「第一次裁剪跳到顶部」）。
      pinWidgetScroll(container);
    });
    // 双击放大（E-24）：裁剪会话期间让位给裁剪确认；解析不出 URL 时不介入。
    if (this._src) {
      container.addEventListener("dblclick", (event) => {
        if (isImageCropActiveHost(container)) return;
        event.preventDefault();
        event.stopPropagation();
        // 多图列表（#1564）：按文档偏移收集全部图片引用，让放大层能前后翻看。
        // 偏移从 DOM 现读，避免复用 DOM 时 this._from 漂移指错行。
        const liveFrom = Number(container.dataset.imageFrom);
        const anchorFrom = Number.isFinite(liveFrom) ? liveFrom : this._from;
        const view = EditorView.findFromDOM(container);
        const docText = view?.state.doc.toString() ?? "";
        const items = collectMaximizeImages(docText, this._resolve, anchorFrom);
        const index = items.findIndex((item) => item.from === anchorFrom);
        openImageMaximize(this._src, this._alt, this._crop, this._from, {
          images: items,
          index: index >= 0 ? index : 0,
        });
      });
    }

    // 8 个缩放把手由 markImageWidgetSelected 按选中态增删；容器级委托让
    // 选中态变化重建把手后监听仍有效。
    if (this._src) {
      container.addEventListener("mousedown", (event) => {
        const target = event.target;
        const handle =
          target instanceof Element
            ? (target.closest("[data-handle]") as HTMLElement | null)
            : null;
        if (!handle) return;
        event.preventDefault();
        event.stopPropagation();
        this.beginResize(event, handle, container);
      });
    }

    // 新 widget 挂载后工具条要按新 DOM 重新定位。
    scheduleImageToolbarReposition();

    return container;
  }

  destroy(dom: HTMLElement): void {
    (
      dom as HTMLElement & { __imageCropCleanup?: () => void }
    ).__imageCropCleanup?.();
  }

  private beginResize(
    event: MouseEvent,
    handleEl: HTMLElement,
    container: HTMLElement,
  ): void {
    const img = container.querySelector("img");
    if (!img) return;
    const spec = IMAGE_RESIZE_HANDLES.find(
      (candidate) => candidate.handle === handleEl.dataset.handle,
    );
    if (!spec) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startW = img.getBoundingClientRect().width;
    const startH = img.getBoundingClientRect().height;
    if ((spec.width && startW <= 0) || (spec.height && startH <= 0)) return;
    const naturalW = img.naturalWidth;
    const naturalH = img.naturalHeight;
    // 可见内容比例：裁剪图取裁剪矩形 w/h（可见区），无裁剪图取原图自然比。
    // 远程图未解码时 natural 为 0，退回可见盒比例（无裁剪图即自然比）。
    const cropForRatio = this._crop;
    const ratio =
      cropForRatio && cropForRatio[2] > 0 && cropForRatio[3] > 0
        ? cropForRatio[2] / cropForRatio[3]
        : naturalW > 0 && naturalH > 0
          ? naturalW / naturalH
          : startW > 0 && startH > 0
            ? startW / startH
            : 1;
    // 预览偏移加在 container 外边距上：margin box 尺寸不变，右/下边缘钉住，
    // 文档流不位移；松手即弃，绝不写进属性块。
    const startMarginLeft =
      parseFloat(window.getComputedStyle(container).marginLeft) || 0;
    const startMarginTop =
      parseFloat(window.getComputedStyle(container).marginTop) || 0;
    const originalWidth = img.style.width;
    const originalHeight = img.style.height;
    const originalImgMaxWidth = img.style.maxWidth;
    const originalContainerMaxWidth = container.style.maxWidth;
    const originalContainerWidth = container.style.width;
    const originalMarginLeft = container.style.marginLeft;
    const originalMarginTop = container.style.marginTop;
    // 裁剪显示的图片：layout 尺寸是「裁剪矩形自然像素」，可见尺寸由外盒 +
    // transform 决定。预览必须改外盒与 transform，绝不能把可见像素写进 layout
    // 尺寸（否则叠加缩小变换 → 只看到左上角一小块，松手才恢复）。
    const cropWin = img.closest<HTMLElement>(".image-crop-window");
    const cropNatW = cropWin
      ? parseFloat(img.style.width) || img.naturalWidth
      : 0;
    const cropNatH = cropWin
      ? parseFloat(img.style.height) || img.naturalHeight
      : 0;
    const originalWinW = cropWin?.style.width ?? "";
    const originalWinH = cropWin?.style.height ?? "";
    const originalWinAspect = cropWin?.style.aspectRatio ?? "";
    const originalTransform = img.style.transform;

    // 拖大超过正文列时，img / 容器的 max-width:100% 会把预览夹住 → 视觉「调不动」
    // （#2546）。预览期间放开到 MAX，松手由 resetPreview 还原。
    const releaseMaxWidth = (): void => {
      img.style.maxWidth = `${MAX_IMAGE_WIDTH}px`;
      container.style.maxWidth = `${MAX_IMAGE_WIDTH}px`;
    };

    const resetPreview = (): void => {
      img.style.width = originalWidth;
      img.style.height = originalHeight;
      img.style.maxWidth = originalImgMaxWidth;
      img.style.transform = originalTransform;
      if (cropWin) {
        cropWin.style.width = originalWinW;
        cropWin.style.height = originalWinH;
        cropWin.style.aspectRatio = originalWinAspect;
        delete cropWin.dataset.cropDragging;
      }
      container.style.maxWidth = originalContainerMaxWidth;
      container.style.width = originalContainerWidth;
      container.style.marginLeft = originalMarginLeft;
      container.style.marginTop = originalMarginTop;
    };

    const onMove = (move: MouseEvent): void => {
      const { width, height } = computeResize(
        spec,
        startW,
        startH,
        ratio,
        move.clientX - startX,
        move.clientY - startY,
      );
      if (cropWin) {
        // 裁剪显示：外盒随行宽等比缩放，内图按实际外盒尺寸重算缩放。
        const nextW = spec.width ? Math.round(width) : startW;
        const nextH = spec.height ? Math.round(height) : startH;
        cropWin.dataset.cropDragging = "1";
        if (spec.width) {
          cropWin.style.width = `${nextW}px`;
          container.style.width = `${nextW}px`;
        }
        cropWin.style.height = "auto";
        cropWin.style.aspectRatio = `${nextW} / ${nextH}`;
        const rect = cropWin.getBoundingClientRect();
        const actualW = rect.width > 0 ? rect.width : nextW;
        const actualH = rect.height > 0 ? rect.height : nextH;
        const sx = cropNatW > 0 ? actualW / cropNatW : 1;
        const sy = cropNatH > 0 ? actualH / cropNatH : 1;
        img.style.transform = `scale(${sx}, ${sy})`;
        if (spec.width && spec.offsetX) {
          container.style.marginLeft = `${startMarginLeft + startW - nextW}px`;
        }
        if (spec.height && spec.offsetY) {
          container.style.marginTop = `${startMarginTop + startH - nextH}px`;
        }
        return;
      }
      releaseMaxWidth();
      if (spec.width) {
        const nextW = Math.round(width);
        img.style.width = `${nextW}px`;
        if (this._width !== null) {
          container.style.width = `${nextW}px`;
        }
        if (spec.offsetX) {
          container.style.marginLeft = `${startMarginLeft + startW - width}px`;
        }
      }
      if (spec.height) {
        img.style.height = `${Math.round(height)}px`;
        if (spec.offsetY) {
          container.style.marginTop = `${startMarginTop + startH - height}px`;
        }
      }
    };

    const onUp = (up: MouseEvent): void => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      const dx = up.clientX - startX;
      const dy = up.clientY - startY;
      resetPreview();
      // 小于 3px 视为点击而非拖拽，不写文档。
      if (Math.hypot(dx, dy) < 3) return;
      const { width, height } = computeResize(
        spec,
        startW,
        startH,
        ratio,
        dx,
        dy,
      );
      const view = EditorView.findFromDOM(container);
      if (!view) return;
      // 同点击选中：写回位置用 DOM 上的实时偏移，避免复用 DOM 时写到旧位置。
      const liveFrom = Number(container.dataset.imageFrom);
      applyImageSize(
        view,
        Number.isFinite(liveFrom) ? liveFrom : this._from,
        spec.width ? Math.round(width) : null,
        spec.height ? Math.round(height) : null,
      );
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }
}

/**
 * 从当前编辑器文档收集全部图片引用，供放大层多图切换（#1564）。
 *
 * 复用装饰层同一套解析器（scanImageReference / parseImageAttributes /
 * findFencedRanges），保证「放大层列表」与「编辑态渲染出的图片」完全一致：
 * 围栏代码块内的引用不进列表，视频/音频/附件（`.cm-media-widget`）也不进。
 * `resolve` 由宿主注入（与 createImageDecorations 同一个），把相对路径换成
 * 可加载的 URL；解析不出即 src=null，放大层出文字回退。
 */
export function collectMaximizeImages(
  docText: string,
  resolve: (path: string) => string | null,
  anchorFrom: number,
): MaximizeImageItem[] {
  const items: MaximizeImageItem[] = [];
  const fencedRanges = findFencedRanges(docText, true);
  const inlineRanges = inlineCodeRanges(docText);
  let pos = 0;
  while (pos < docText.length) {
    const idx = docText.indexOf("![", pos);
    if (idx < 0) break;
    const ref = scanImageReference(docText, idx);
    if (!ref) {
      pos = idx + 2;
      continue;
    }
    pos = ref.attrEnd ?? ref.end;
    if (isInsideRange(idx, fencedRanges)) continue;
    if (isInsideRange(idx, inlineRanges)) continue;
    if (classifyFileEmbed(ref.path)) continue;
    if (classifyMedia(ref.path) !== "image") continue;
    const attrs =
      ref.attrText !== null
        ? parseImageAttributes(ref.attrText)
        : { ...EMPTY_IMAGE_ATTRIBUTES };
    items.push({
      from: ref.start,
      src: resolve(ref.path),
      alt: ref.alt,
      crop: attrs.crop,
    });
  }
  if (items.length === 0) {
    return [{ from: anchorFrom, src: null, alt: "", crop: null }];
  }
  return items;
}

// --- 媒体 widget（视频 / 文件） -----------------------------------------------

/** 当前选中的媒体 widget 文档偏移；null 表示未选中。 */
let selectedMediaFrom: number | null = null;

/**
 * 媒体 widget 的选中态：只画描边。
 *
 * 缩放把手不画在这里——播放器覆盖层（`[data-media-pane]`，z-index 40）盖在
 * 正文流之上，把手留在 widget 里会被画面压住（#2456 真机不可见）。改画进
 * 覆盖层：`mediaPlayer.setHandleVisible` 通知 `MediaPlayerHost` 在覆盖层内
 * 渲染把手层（几何见 `resizeHandles.ts`）。
 */
function markMediaWidgetSelected(el: HTMLElement, isSelected: boolean): void {
  el.dataset.selected = isSelected ? "true" : "false";
  const elFrom =
    el.dataset.mediaFrom !== undefined ? Number(el.dataset.mediaFrom) : null;
  const pane = el.getAttribute(MEDIA_SLOT_ATTR);
  if (elFrom === null || !pane) return;
  mediaPlayer.setHandleVisible(`${pane}@${elFrom}`, isSelected);
}

/** 视频容器（文件卡片不可缩放，不参与选中）。 */
const SELECTABLE_MEDIA = '.cm-media-widget[data-media-kind="video"]';

function selectMedia(from: number): void {
  selectedMediaFrom = from;
  document.querySelectorAll<HTMLElement>(SELECTABLE_MEDIA).forEach((el) => {
    const elFrom =
      el.dataset.mediaFrom !== undefined ? Number(el.dataset.mediaFrom) : null;
    markMediaWidgetSelected(
      el,
      elFrom !== null && elFrom === selectedMediaFrom,
    );
  });
}

function clearMediaSelection(): void {
  selectedMediaFrom = null;
  document.querySelectorAll<HTMLElement>(SELECTABLE_MEDIA).forEach((el) => {
    markMediaWidgetSelected(el, false);
  });
}

if (typeof document !== "undefined") {
  // 视频块上的 mousedown 在 document capture 阶段拦截（round-10）。
  // CM6 的 mousedown handler 挂在 contentDOM 的 capture 阶段，target 上的
  // preventDefault 晚于它，MouseSelection 仍会建立；双击时 mouseup 走
  // groupAt 选中 `![` 记号并弹正文胶囊工具条。document capture 最早，
  // 在此 preventDefault 后 CM6 的 `eventBelongsToEditor` 直接返回 false。
  document.addEventListener(
    "mousedown",
    (event) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const widget = target.closest<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      if (!widget) return;
      if (
        target.closest("input, textarea") !== null ||
        (target as HTMLElement).isContentEditable === true
      ) {
        return;
      }
      const r = widget.getBoundingClientRect();
      // 命中盒 ::before 向左右各伸 50vw：只在真实矩形内拦截，带外让点击
      // 落到 document click 处理器清除选中。
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      ) {
        return;
      }
      event.preventDefault();
    },
    true,
  );

  // 选中态生命周期（#2745 终版）：点击选中后**保持**，直到点击块外才取消。
  // 早先的 document pointermove 自动清除（#2724）与 #2745 验收冲突——真机
  // 「点击选中后鼠标滑出画面，8 个把手就消失」。悬停从不选中（只有 click
  // 处理器选中），故无需 pointermove 兜底；残留由「点外部清除」负责。
  document.addEventListener("click", (event) => {
    const target = event.target as Node | null;
    if (!(target instanceof Element)) return;
    const widget = target.closest(".cm-media-widget");
    if (widget) {
      // 命中盒 `::before` 向左右各伸 50vw（editor.css），点击会落在 widget
      // 上却远在真实画面之外。视频块只认真实容器矩形内的点击：带外视为
      // 「点外面」清掉选中（round-10 真机「点画面外把手不消失」）。
      if (
        widget instanceof HTMLElement &&
        widget.dataset.mediaKind === "video"
      ) {
        const r = widget.getBoundingClientRect();
        const inside =
          event.clientX >= r.left &&
          event.clientX <= r.right &&
          event.clientY >= r.top &&
          event.clientY <= r.bottom;
        const onInput =
          target instanceof Element &&
          (target.closest("input, textarea") !== null ||
            (target as HTMLElement).isContentEditable === true);
        if (inside || onInput) return;
      } else {
        return;
      }
    }
    // 把手画在覆盖层（`[data-media-pane]`）里，不在 widget 内；点把手若落到
    // 这里会被当成「点外面」清掉选中，表现为「点一下视频就取消选中」。
    if (target.closest("[data-media-pane]")) return;
    clearMediaSelection();
  });
}

// --- 附件卡 -------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";

/** 用 `ui/icons` 的类型图标渲染 SVG，颜色走 `--type-*`（与 `Icon` 组件同源）。 */
export function appendFileTypeIcon(host: HTMLElement, path: string): void {
  const kind = fileTypeOf(path);
  const def = ICONS[iconOfType(kind)];
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("data-icon", kind);
  svg.setAttribute("aria-hidden", "true");
  svg.style.width = "18px";
  svg.style.height = "18px";
  svg.style.flexShrink = "0";
  svg.style.display = "block";
  svg.style.color = colorOfType(kind);
  const parts = def.parts ?? [{ d: def.d, s: def.s, dash: def.dash }];
  for (const part of parts) {
    if (part.s) {
      const stroke = document.createElementNS(SVG_NS, "path");
      stroke.setAttribute("d", part.s);
      stroke.setAttribute("fill", "none");
      stroke.setAttribute("stroke", "currentColor");
      stroke.setAttribute("stroke-width", "1.7");
      stroke.setAttribute("stroke-linecap", "round");
      stroke.setAttribute("stroke-linejoin", "round");
      if (part.dash) stroke.setAttribute("stroke-dasharray", part.dash);
      svg.appendChild(stroke);
    }
    if (part.d) {
      const fill = document.createElementNS(SVG_NS, "path");
      fill.setAttribute("d", part.d);
      svg.appendChild(fill);
    }
  }
  host.appendChild(svg);
}

/**
 * 非图片媒体的 widget：视频渲染成**占位容器**（`data-media-slot` / `data-media-src`），
 * 由常驻播放器宿主 `MediaPlayerHost` 的 embedded 分支覆盖（video-embed-artplayer / #2254）；
 * 音频仍渲染原生 `<audio controls>`（无 ArtPlayer 音频引擎需求）；其余渲染成附件卡。
 * `kind` 参与 `eq()`，路径改动让引用在几种形态间切换时 CM6 会重建 widget。
 *
 * 视频容器读 `align` / `width`（与图片同一属性语法）：默认 2/3 宽、居中，
 * 选中后出 8 个把手，拖拽只改宽度（高度按视频比例）。
 */
class MediaWidget extends WidgetType {
  constructor(
    private readonly _kind: "video" | "audio" | "file",
    private readonly _alt: string,
    private readonly _path: string,
    private readonly _src: string | null,
    private readonly _from: number = 0,
    private readonly _align: "left" | "center" | "right" | null = null,
    private readonly _width: number | null = null,
    private readonly _filePath: string | null = null,
    private readonly _paneId: string = "",
  ) {
    super();
  }

  /**
   * 比较业务内容 + 文档偏移（与 ImageWidget 同口径，#1456）。
   *
   * CM6 的复用是两段式：`eq` 为真时整块复用、**不调 `updateDOM`**；只有 `eq`
   * 为假才走 `updateDOM`。偏移若被排除在 `eq` 外，上方键入导致漂移后 DOM 被
   * 直接复用、`data-media-from` 永远停在旧值（注册会指到别的块）。纳入 `_from`
   * 后漂移命中 `updateDOM`：只刷新 dataset，DOM 不重建（#1320 的抖动由
   * `updateDOM` 的实现保证，而非靠 `eq` 放过偏移）。`_paneId` 由宿主在装配时
   * 固定（同一视图恒属一格），不参与等价判定。
   */
  eq(other: MediaWidget): boolean {
    return (
      other._from === this._from &&
      other._kind === this._kind &&
      other._alt === this._alt &&
      other._path === this._path &&
      other._src === this._src &&
      other._align === this._align &&
      other._width === this._width
    );
  }

  updateDOM(dom: HTMLElement, _view: EditorView, from: MediaWidget): boolean {
    if (
      from._kind !== this._kind ||
      from._alt !== this._alt ||
      from._path !== this._path ||
      from._src !== this._src ||
      from._align !== this._align ||
      from._width !== this._width
    ) {
      return false;
    }
    // 复用同一占位 DOM：只刷 dataset，不重建（#1320）。data-media-slot / src
    // 在 toDOM 已写入且业务内容不变，无需重写。
    dom.dataset.mediaFrom = String(this._from);
    if (this._kind === "video") {
      dom.dataset.align = this._align ?? "center";
      markMediaWidgetSelected(dom, selectedMediaFrom === this._from);
    } else if (this._kind === "file") {
      dom.dataset.align = this._align ?? "left";
      dom.dataset.selected = isEmbedSelected(this._from) ? "true" : "false";
    }
    return true;
  }

  toDOM(): HTMLElement {
    const container = document.createElement("span");
    container.className = "cm-media-widget";
    container.classList.add(`cm-media-${this._kind}`);
    container.dataset.mediaKind = this._kind;
    container.style.maxWidth = "100%";
    container.style.verticalAlign = "middle";
    container.style.backgroundColor = "var(--app-surface)";
    const isVideo = this._kind === "video";
    const isAudio = this._kind === "audio";
    // 附件卡的盒模型交给 `.cm-media-file`（inline-flex），行内联块会盖掉它。
    if (this._kind !== "file") container.style.display = "inline-block";
    if (isVideo) {
      // 与图片一致：容器保持 inline-block，左/中/右由行级 text-align 落位。
      container.dataset.mediaFrom = String(this._from);
      container.dataset.align = this._align ?? "center";
      container.style.position = "relative";
      if (this._width !== null) {
        container.style.width = `${this._width}px`;
        container.dataset.width = String(this._width);
      }
    } else if (this._kind === "file") {
      // docx 等附件卡：默认左对齐，位置 / 宽度走样式面板（见 fileEmbed）。
      container.dataset.mediaFrom = String(this._from);
      container.dataset.align = this._align ?? "left";
      if (this._width !== null) {
        container.style.width = `${this._width}px`;
        container.dataset.width = String(this._width);
      }
    }

    if (isVideo) {
      // video-embed-artplayer（#2254）：编辑态视频块改挂 ArtPlayer（与预览态
      // 内嵌同一引擎）。widget 只出占位容器，播放器由 MediaPlayerHost 的
      // embedded 分支覆盖（readSlotRect 按 data-media-slot 定位）。注册由
      // decorations/index.ts 的伴生 ViewPlugin 统一做（见 mediaSlot.ts）。
      if (this._src !== null) {
        container.setAttribute(MEDIA_SLOT_ATTR, this._paneId);
        container.setAttribute(MEDIA_SRC_ATTR, this._src);
        container.setAttribute(MEDIA_FROM_ATTR, String(this._from));
      } else {
        appendUnresolvedPlaceholder(container, this._kind, this._path);
      }
    } else if (isAudio) {
      if (this._src === null) {
        appendUnresolvedPlaceholder(container, this._kind, this._path);
        return container;
      }
      const media = document.createElement("audio");
      media.controls = true;
      media.preload = "metadata";
      // 用 setAttribute（不是 .src）：属性 getter 会按文档 base URL 解析，
      // 让渲染出的属性与源码路径不一致。
      media.setAttribute("src", this._src);
      media.style.width = "100%";
      media.style.display = "block";
      media.dataset.fallbackWired = "1";
      attachMediaLoadFallback(media, container, "audio", this._src);
      container.appendChild(media);
      container.style.width = "100%";
    } else {
      this.renderAttachmentCard(container);
    }

    if (this._kind === "file") {
      container.dataset.selected = isEmbedSelected(this._from)
        ? "true"
        : "false";
      container.addEventListener("click", () => {
        selectEmbed(this._from);
      });
      scheduleEmbedPanelReposition();
      return container;
    }

    if (!isVideo) return container;

    markMediaWidgetSelected(container, selectedMediaFrom === this._from);

    // 点击画面左右空白（命中盒 `::before` 向左右各伸半行）不得选中视频：
    // 只认真实容器矩形内的点击（#2745 真机「点左右侧也选中视频」）。
    container.addEventListener("click", (event) => {
      const r = container.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      ) {
        return;
      }
      selectMedia(this._from);
    });

    // 视频占位上的 mousedown 拦截在 document capture 阶段统一做（见文件下方
    // 的 document 监听）：target 上的 preventDefault 晚于 CM6 的 contentDOM
    // capture handler，MouseSelection 仍会建立，双击会选中 `![` 记号。
    container.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest("input, textarea") !== null ||
          (target as HTMLElement).isContentEditable === true)
      ) {
        return;
      }
      event.preventDefault();
    });

    // 双击不得落到编辑器：否则 CM6 会选中 markdown 记号（`![`）并弹正文胶囊
    // 工具条，画面却仍显示选中态（round-10 真机「双击出工具条、选中没把手」）。
    // 视频块的双击归选中态：拦截默认行为与冒泡，并确保本块选中。
    container.addEventListener("dblclick", (event) => {
      const target = event.target;
      const editable =
        target instanceof Element &&
        (target.closest("input, textarea") !== null ||
          (target as HTMLElement).isContentEditable === true);
      if (editable) return;
      // 双击画面左右空白（命中盒 `::before` 向左右各伸半行）不得选中视频：
      // 只认真实容器矩形内的双击（#2745 真机「双击画面外两边还是会选中视频」）。
      // 矩形外不 preventDefault / stopPropagation / selectMedia——交给 document
      // 的点击外部行为清除选中。
      const r = container.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      selectMedia(this._from);
    });

    return container;
  }

  private displayName(): string {
    const clean = this._path.split(/[?#]/)[0];
    const slash = clean.lastIndexOf("/");
    return (slash >= 0 ? clean.slice(slash + 1) : clean) || this._alt;
  }

  private renderAttachmentCard(container: HTMLElement): void {
    container.dataset.testid = "media-attachment";
    container.title = this._alt !== "" ? this._alt : this._path;
    container.style.cursor = "pointer";
    container.style.gap = "0.5em";

    const icon = document.createElement("span");
    icon.style.display = "inline-flex";
    icon.style.flexShrink = "0";
    appendFileTypeIcon(icon, this._path);

    const meta = document.createElement("span");
    meta.style.display = "flex";
    meta.style.flexDirection = "column";
    meta.style.minWidth = "0";
    meta.style.gap = "1px";
    const name = document.createElement("span");
    name.dataset.testid = "media-attachment-name";
    name.style.overflow = "hidden";
    name.style.textOverflow = "ellipsis";
    name.style.whiteSpace = "nowrap";
    name.style.maxWidth = "100%";
    name.textContent = this.displayName();
    const size = document.createElement("span");
    size.dataset.testid = "media-attachment-size";
    size.style.color = "var(--app-text-3)";
    size.style.fontSize = "12px";
    meta.appendChild(name);
    meta.appendChild(size);

    container.appendChild(icon);
    container.appendChild(meta);

    container.addEventListener("click", () => {
      if (!this._filePath) return;
      void invoke("open_file_external", { path: this._filePath }).catch(
        () => {},
      );
    });

    if (!this._filePath || !isTauriEnv()) return;
    invoke<{ size?: number }>("get_file_info", { path: this._filePath })
      .then((info) => {
        if (!size.isConnected) return;
        size.textContent =
          typeof info?.size === "number" ? formatFileSize(info.size) : "";
      })
      .catch(() => {
        if (size.isConnected) size.textContent = "";
      });
  }

  /**
   * 播放器保留原生行为（点击必须落到控件上）；点卡片空白处交回 CM6 放光标。
   * CM6 只在 `ignoreEvent` 返回 false 时把事件当编辑器自己的。
   */
  ignoreEvent(event: Event): boolean {
    const target = event.target as Node | null;
    return (
      target instanceof Element && target.closest("video, audio, a") !== null
    );
  }
}

// --- 装饰构建 ----------------------------------------------------------------

/**
 * 找出围栏代码块（``` 或 ~~~ 界定）与缩进代码块的行区间。
 * 返回 `[start, end)` 偏移数组。
 *
 * `exemptIndentedMedia`：编辑态传 true——整行以媒体引用开头时不当缩进代码，
 * 否则附件引用行首加空格会整块退化成源码（E-50）。预览态不传，保持既有语义。
 */
export function findFencedRanges(
  text: string,
  exemptIndentedMedia = false,
): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const lines = text.split("\n");
  let inFence = false;
  let fenceStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = i === 0 ? 0 : lines.slice(0, i).join("\n").length + 1;

    if (/^\s*```/.test(line)) {
      if (!inFence) {
        inFence = true;
        fenceStart = lineStart;
      } else {
        ranges.push([fenceStart, lineStart + line.length]);
        inFence = false;
        fenceStart = -1;
      }
    }
  }

  if (inFence) {
    ranges.push([fenceStart, text.length]);
  }

  let indentedStart = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = i === 0 ? 0 : lines.slice(0, i).join("\n").length + 1;
    const isIndented =
      /^\s{4}|\t/.test(line) &&
      !(exemptIndentedMedia && /^[ \t]*!\[/.test(line));

    if (isIndented && indentedStart === -1) {
      indentedStart = lineStart;
    } else if (!isIndented && indentedStart !== -1) {
      ranges.push([indentedStart, lineStart]);
      indentedStart = -1;
    }
  }
  if (indentedStart !== -1) {
    ranges.push([indentedStart, text.length]);
  }

  return ranges;
}

/** 位置是否落在任一区间内。 */
export function isInsideRange(
  pos: number,
  ranges: Array<[number, number]>,
): boolean {
  for (const [start, end] of ranges) {
    if (pos >= start && pos < end) return true;
  }
  return false;
}

/**
 * 为全文所有图片引用生成装饰。
 *
 * @param docText 全文。
 * @param resolve 图片路径解析器（缺省恒返回 null → 文字回退）。
 * @param callbacks 悬停操作回调（可选）。
 * @param paneId 视频占位注册到的格 id（video-embed-artplayer / #2254）。
 */
export function createImageDecorations(
  docText: string,
  resolve?: ImageResolver,
  callbacks?: ImageCallbacks,
  resolveEmbed?: FileEmbedResolver,
  paneId: string = "",
): Range<Decoration>[] {
  const decorations: Range<Decoration>[] = [];
  const resolveFn = resolve ?? (() => null);
  const callbacksFn = callbacks ?? {};

  const fencedRanges = findFencedRanges(docText, true);
  // 行内代码 span 同样不是媒体引用：`![alt](x.excalidraw)` 出现在反引号里时
  // 编辑态应渲染成代码文本，不生成内嵌 widget（#3255）。与 `createCodeDecorations`
  // 共用同一条正则与围栏排除，判定一致。
  const inlineRanges = inlineCodeRanges(docText);

  let pos = 0;
  while (pos < docText.length) {
    const idx = docText.indexOf("![", pos);
    if (idx < 0) break;
    const ref = scanImageReference(docText, idx);
    if (!ref) {
      pos = idx + 2;
      continue;
    }
    pos = ref.attrEnd ?? ref.end;
    if (isInsideRange(idx, fencedRanges)) continue;
    if (isInsideRange(idx, inlineRanges)) continue;

    const alt = ref.alt;
    const path = ref.path;
    const embedKind = classifyFileEmbed(path);
    const kind = classifyMedia(path);
    const from = ref.start;
    const to = ref.end;
    const attrs =
      ref.attrText !== null
        ? parseImageAttributes(ref.attrText)
        : { ...EMPTY_IMAGE_ATTRIBUTES };

    if (embedKind) {
      // 插入文件内嵌（D10 / B5a）：pdf / md / html / 网页渲染真实内容。
      decorations.push(
        Decoration.replace({
          widget: new FileEmbedWidget(
            embedKind,
            alt,
            path,
            resolveEmbed?.(path) ?? null,
            from,
            attrs.align,
            attrs.width,
            attrs.height,
            ref.title,
          ),
          inclusive: false,
        }).range(from, to),
      );
    } else if (kind === "image") {
      // 图片路径解析（行为不变：null → 文字回退）。
      const src = resolveFn(path);
      const width = attrs.width ?? parseImageWidth(docText, to);
      decorations.push(
        Decoration.replace({
          widget: new ImageWidget(
            alt,
            path,
            src,
            callbacksFn,
            width,
            from,
            attrs.height,
            ref.title,
            attrs.crop,
            attrs.align,
            resolveFn,
          ),
          inclusive: false,
        }).range(from, to),
      );
    } else {
      // 视频/音频复用图片解析器；解析不出就是 null，由 MediaWidget 出显式占位。
      // 附件卡要拿绝对路径做系统打开与文件大小，复用内嵌解析器的 filePath。
      const src = kind === "video" || kind === "audio" ? resolveFn(path) : null;
      const filePath =
        kind === "file" ? (resolveEmbed?.(path)?.filePath ?? null) : null;
      decorations.push(
        Decoration.replace({
          widget: new MediaWidget(
            kind,
            alt,
            path,
            src,
            from,
            attrs.align,
            attrs.width,
            filePath,
            paneId,
          ),
          inclusive: false,
        }).range(from, to),
      );
    }

    // 属性块与旧宽度注释都是持久化用的，不该在正文里露出来。
    if (ref.attrStart !== null && ref.attrEnd !== null) {
      decorations.push(
        Decoration.replace({ inclusive: false }).range(
          ref.attrStart,
          ref.attrEnd,
        ),
      );
    }
    const afterAttrs = ref.attrEnd ?? to;
    const commentEnd = imageWidthCommentEnd(docText, afterAttrs);
    if (commentEnd !== null) {
      decorations.push(
        Decoration.replace({ inclusive: false }).range(afterAttrs, commentEnd),
      );
    }
  }

  // 裸媒体语法 `!path.ext`（本仓自定义）：此前装饰只认 `![alt](path)`，裸语法
  // 在编辑态退化成源码（显示态 renderBlockDom 已认）。逐行补一遍，让裸视频/图片
  // 在编辑态也渲染成 widget（居中、视频可播）。仅行首、跳过围栏、排除 `![`，
  // 且只认已知媒体扩展名（避免误伤正文里的感叹号）。
  let bareOffset = 0;
  for (const line of docText.split("\n")) {
    const lineStart = bareOffset;
    bareOffset += line.length + 1;
    const m = /^( {0,3})!(.+?)(?:\{([^}]*)\})?\s*$/.exec(line);
    if (!m) continue;
    const bangPos = lineStart + m[1].length;
    if (isInsideRange(bangPos, fencedRanges)) continue;
    const path = m[2].trim();
    if (!path || path.startsWith("[")) continue;
    const kind = classifyMedia(path);
    if (kind === "file" && !/\.[A-Za-z0-9]+$/.test(path)) continue;
    const attrs =
      m[3] !== undefined
        ? parseImageAttributes(m[3])
        : { ...EMPTY_IMAGE_ATTRIBUTES };
    const to = lineStart + line.length;
    if (kind === "image") {
      decorations.push(
        Decoration.replace({
          widget: new ImageWidget(
            "",
            path,
            resolveFn(path),
            callbacksFn,
            attrs.width,
            bangPos,
            attrs.height,
            null,
            attrs.crop,
            attrs.align,
            resolveFn,
          ),
          inclusive: false,
        }).range(bangPos, to),
      );
    } else {
      const src = kind === "video" || kind === "audio" ? resolveFn(path) : null;
      const filePath =
        kind === "file" ? (resolveEmbed?.(path)?.filePath ?? null) : null;
      decorations.push(
        Decoration.replace({
          widget: new MediaWidget(
            kind,
            "",
            path,
            src,
            bangPos,
            attrs.align,
            attrs.width,
            filePath,
            paneId,
          ),
          inclusive: false,
        }).range(bangPos, to),
      );
    }
  }

  return decorations;
}
