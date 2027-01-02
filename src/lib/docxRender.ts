/**
 * docx 视觉层渲染辅助（format-fidelity-a 票 2.3 / #2794）。
 *
 * 职责：把 `read_file_base64` 取到的字节交给 `docx-preview` 渲染进独立容器，
 * 再对生成的 DOM 做安全净化与结构锚点对齐。纯 DOM 操作，零副作用外泄。
 *
 * 安全边界（只读、零执行）：
 * - 渲染选项关闭 altChunk（不渲染外部 HTML 块）、关闭远程字体（ignoreFonts），
 *   图片走 base64 data URL（useBase64URL），不产生远程对象；
 * - 渲染后 DOM 经 DOMPurify 白名单净化（IN_PLACE）：禁 script / iframe / link /
 *   object / embed / style 标签与 on* 事件属性；
 * - `img[src]` 只保留 `data:` / `blob:`，其余远程地址清除；
 * - `a[href]` 外链去 href（保留文本，不导航）。
 *
 * 锚点（A-3.1）：`<section class="docx">` 内 `<article>` 的直子节点按序与
 * Rust `DocxStructureUnit[]`（按 blockIndex 排序）对位，逐块写
 * `data-biaoyue-anchor="<blockKey>"`；块数不等时不打锚点并告警（降级不崩）。
 *
 * 版面增强（enhanceDocxLayout）：
 * - docx-preview 在文档缺 `w:pgMar` 时不写 padding（Word 实际按默认页边距排版），
 *   这里补回 72pt / 90pt 默认边距，避免 100% 宽表格撑到整页宽、与按 pt 定宽的
 *   表格宽度不一致；
 * - 正文左对齐/未声明对齐的段落改为两端对齐（中文排版右缘齐平），标题、居中、
 *   右对齐与目录 tab 行不动；
 * - 目录 tab 停靠由 docx-preview 的 experimental tab-stop 处理，这里不结构改写。
 */

import DOMPurify from "dompurify";
import { log } from "../utils/log";

/** 结构单元种类（与 Rust `DocxStructureKind` camelCase 对齐）。 */
export type DocxStructureKind = "paragraph" | "heading" | "table" | "list";

/**
 * 流式切片清单（与 Rust `DocxStreamManifest` / `DocxStreamSlice` camelCase 对齐，
 * viewer-stream-open #3087）。`blockIndexStart` 与结构层 `blockIndex` 同口径。
 */
export interface DocxStreamSliceInfo {
  index: number;
  blockCount: number;
  blockIndexStart: number;
  /**
   * 每片自动编号列表的起始计数偏移（D2 / P1-2），与 Rust
   * `DocxStreamSlice::counter_offsets` camelCase 对齐。key = numId，
   * value = 该片之前该 numId 的累计列表项数。无编号列表的片省略。
   */
  counterOffsets?: Record<string, number>;
}

export interface DocxStreamManifest {
  totalXmlBytes: number;
  slices: DocxStreamSliceInfo[];
}

/**
 * 取某片覆盖的结构单元区间 `[blockIndexStart, +blockCount)`（viewer-stream-open #3087）。
 *
 * 片 k 的 `<article>` 直子只含该片的顶层块，故锚点 / 表格版面只对位本区间单元；
 * 全局 `units` 仍由 `read_docx_structure_document` 一次取全量（大纲需要完整序列）。
 */
export function unitsForSlice(
  units: DocxStructureUnit[],
  slice: DocxStreamSliceInfo,
): DocxStructureUnit[] {
  const start = slice.blockIndexStart;
  const end = start + slice.blockCount;
  return units.filter((u) => u.blockIndex >= start && u.blockIndex < end);
}

/** 结构单元文本 run（与 Rust `DocRun` camelCase 对齐；只用 text）。 */
interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

/** 顶层结构单元（与 Rust `DocxStructureUnit` camelCase 对齐；body 字段此处不需要）。 */
export interface DocxStructureUnit {
  kind: DocxStructureKind;
  headingPath: string[];
  blockIndex: number;
  contentHash: string;
  blockKey: string;
  heading?: {
    level: number;
    runs: DocxRun[];
    /** 自动编号字面量（如 "1.1"），由 Rust 结构层补；无编号时省略。 */
    number?: string;
  };
  /** 段落文本 run（仅 `kind === "paragraph"` 时存在），供锚点文本对位。 */
  paragraph?: { align?: string | null; runs: DocxRun[] };
  /** 列表文本 run（仅 `kind === "list"` 时存在），供锚点文本对位。 */
  list?: { ordered?: boolean; runs: DocxRun[] };
  /** 表格版面信息（仅 `kind === "table"` 时存在，#3042 起由 Rust 结构层产出）。 */
  table?: DocxTableInfo;
}

/**
 * #3500：docx 图片走 Blob URL 而非 base64 data URL。
 *
 * 真机 24MB docx（单表格块引用 12 张大图）在 `useBase64URL:true` 下把每张图
 * 内联成 `data:base64`，单片 HTML 字符串达 20.5MB：docx-preview 渲染 + DOMPurify
 * 净化 + DOM 布局都被这一巨型字符串拖住（sanitize 176ms / mount 1.1s）。
 * `useBase64URL:false` 时 docx-preview 走 `URL.createObjectURL(blob)`，DOM 里只留
 * 极小的 `blob:` src，字节由浏览器按需解码。
 *
 * 环境守卫：jsdom / 非浏览器环境可能缺 `URL.createObjectURL` / `revokeObjectURL`，
 * 此时回退 `true`（base64 内联），保证测试与旧环境行为不变。
 */
export function canCreateObjectUrl(): boolean {
  return (
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof URL.revokeObjectURL === "function"
  );
}

/** docx-preview 渲染选项（与 spike #2791 一致，另加安全项）。 */
const RENDER_OPTIONS = {
  // 编号跨片连续依赖 inWrapper:false：docx-preview 的编号 reset 写在 `:root`（全文档共享
  // html 级 counter）；若改回 wrapper，reset 会落到每片容器 → 跨片编号重启（#3089 实验）。
  inWrapper: false,
  experimental: true,
  // #3500：浏览器环境用 Blob URL（见 canCreateObjectUrl 注释）；缺 API 时回退 base64。
  useBase64URL: !canCreateObjectUrl(),
  // 安全：不渲染 altChunk（外部 HTML 块）、不加载远程字体。
  renderAltChunks: false,
  ignoreFonts: true,
  // 页眉页脚可读（A-5.4）。
  renderHeaders: true,
  renderFooters: true,
} as const;

/**
 * #3500：收集容器内 `blob:` 图片地址（去重）。
 *
 * 缓存条目 / 片 0 清理据此释放 Blob URL；同一 URL 被多张图引用时只记一次。
 */
export function collectBlobUrls(root: ParentNode): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") ?? "";
    if (!src.startsWith("blob:")) continue;
    if (seen.has(src)) continue;
    seen.add(src);
    urls.push(src);
  }
  return urls;
}

/**
 * #3500：释放一组 Blob URL（守卫非浏览器环境；逐个 try/catch，避免一个失败
 * 影响其余释放）。调用方负责在释放后把 URL 从自己的跟踪集合里移除，避免重复
 * 释放。
 */
export function revokeBlobUrls(urls: readonly string[]): void {
  if (!canCreateObjectUrl()) return;
  for (const url of urls) {
    if (!url.startsWith("blob:")) continue;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 已释放 / 非法地址：忽略。
    }
  }
}

/**
 * 快照 styleContainer 内全部 `<style>` 的 CSS 文本（片 0 → 片 1+ 复用，#3393 T2）。
 *
 * docx-preview 每片都重跑 renderDefaultStyle / renderTheme / renderStyles /
 * renderNumbering / renderFontTable，重新生成 ~190KB CSS（含编号图片 data URL）。
 * 片 1+ 的样式写进 detached host，WebKit 从不解析，纯浪费；这里把片 0 已生成的
 * 纯 CSS 文本（各 `<style>` 的 textContent 拼接）快照下来，片 1+ 经
 * `cachedStylesHtml` 选项注入，跳过重生成（补丁见 scripts/docx-preview-patches.mjs）。
 *
 * 只取 `<style>` 文本而非 styleContainer.innerHTML：后者含嵌套 `<style>` 标签，
 * 注入到单个 `<style>` 的 textContent 会变成无效 CSS。
 */
export function captureDocxStyleSnapshot(styleContainer: HTMLElement): string {
  return Array.from(styleContainer.querySelectorAll("style"))
    .map((el) => el.textContent ?? "")
    .join("\n");
}

/** DOMPurify 白名单标签：docx-preview 会产出的安全子集。 */
const ALLOWED_TAGS = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "img",
  "a",
  "em",
  "strong",
  "del",
  "s",
  "u",
  "sub",
  "sup",
  "br",
  "hr",
  "span",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "figure",
  "figcaption",
  "blockquote",
  "pre",
  "code",
  "wbr",
];

/** DOMPurify 白名单属性。 */
const ALLOWED_ATTR = [
  "href",
  "src",
  "alt",
  "title",
  "class",
  "id",
  "width",
  "height",
  "colspan",
  "rowspan",
  "align",
  "style",
  "target",
  "rel",
  // #3425：img 异步解码属性（loading/decoding）需过白名单，否则被净化掉。
  "loading",
  "decoding",
];

/** 判断 URL 是否为本地受控通路（data: / blob:）。 */
function isLocalAssetUrl(url: string): boolean {
  return /^data:/i.test(url) || /^blob:/i.test(url);
}

/**
 * DOMPurify 默认 URI 正则不接受 `data:` / `blob:`（历史实现靠净化后写 src
 * 绕过）。#3500 起 docx-preview 直接产出 `blob:` src，必须在净化阶段放行本地
 * 通路，否则 src 被剥离、图片全丢。扩展默认白名单而非放宽到任意协议：
 * `javascript:` 等仍被拒。
 */
const ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|data|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/**
 * #3473 后处理分块让出：累计同步工作超过 ~12ms 就在块之间让出主线程
 * （`scheduler.yield()` 优先，回退 `setTimeout(0)`），与 #3464 的 docx-preview
 * 分块渲染同一模式。返回一个 `shouldYield()`：调用方在每个顶层块后调用，
 * 需要让出时返回 true 并重置计时。
 *
 * 真机 33MB docx 的 postMs（sanitize + 表格 + 版面 + 主题 + 锚点）是 30–103ms
 * 的同步长任务；分块后每段 ≤12ms，滚动 / 停手不再被一次后处理卡住。
 */
function createYieldGate(limitMs = 12): () => boolean {
  let last = performance.now();
  return () => {
    const now = performance.now();
    if (now - last <= limitMs) return false;
    last = now;
    return true;
  };
}

/** 让出主线程：优先 `scheduler.yield()`，回退 `setTimeout(0)`。 */
async function yieldToMain(): Promise<void> {
  const scheduler = (
    globalThis as unknown as {
      scheduler?: { yield?: () => Promise<void> };
    }
  ).scheduler;
  if (scheduler && typeof scheduler.yield === "function") {
    await scheduler.yield();
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** 取本地受控通路的图片 / 链接清理（#3473 分块后仍走同一函数，语义不变）。 */
function sanitizeLocalAssets(container: HTMLElement): void {
  // 图片：只留 data: / blob: 本地通路，其余（http/https/asset/file 等）清 src。
  container.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (src && !isLocalAssetUrl(src)) {
      img.removeAttribute("src");
    }
    // #3425：docx-preview 产出的 data-URI <img> 默认同步解码，插入即阻塞主线程
    // （33MB 样本 507 张媒体）。改懒加载 + 异步解码，把解码移出挂载关键路径；
    // 属性在净化时写入并随缓存 HTML 序列化，重放仍生效。
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
  });

  // 链接：外链去 href（保留文本，不导航、不外发）。
  container.querySelectorAll("a").forEach((a) => {
    const href = a.getAttribute("href") ?? "";
    if (href && !/^(#|mailto:|tel:)/i.test(href)) {
      a.removeAttribute("href");
      a.removeAttribute("target");
    }
  });
}

/**
 * 净化 docx-preview 生成的 DOM（原地修改 container）。
 *
 * - 先用 DOMPurify 白名单原地过一遍（禁 script / iframe / link / object /
 *   embed / style 标签与 on* 事件属性）；
 * - 再清 `img[src]` 非本地地址、`a[href]` 外链去 href。
 *
 * DOMPurify 调用本身是单次同步块（无法安全拆分：白名单净化必须看到完整
 * 子树，逐片净化会漏掉跨片危险标签且顺序敏感）。#3473 的拆分点在 DOMPurify
 * 之后的图片 / 链接清理——它们是可分块的独立遍历，让出后继续。
 */
export function sanitizeDocxDom(container: HTMLElement): void {
  DOMPurify.sanitize(container, {
    IN_PLACE: true,
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP,
  });
  sanitizeLocalAssets(container);
}

/**
 * #3473 分块净化：DOMPurify 单次同步过一遍（安全语义不变），其后图片 / 链接
 * 清理按元素分块让出。与 `sanitizeDocxDom` 的差别只在清理阶段可让出主线程。
 */
export async function sanitizeDocxDomChunked(
  container: HTMLElement,
): Promise<void> {
  DOMPurify.sanitize(container, {
    IN_PLACE: true,
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP,
  });
  const gate = createYieldGate();
  const imgs = Array.from(container.querySelectorAll("img"));
  for (const img of imgs) {
    const src = img.getAttribute("src") ?? "";
    if (src && !isLocalAssetUrl(src)) {
      img.removeAttribute("src");
    }
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
    if (gate()) await yieldToMain();
  }
  const links = Array.from(container.querySelectorAll("a"));
  for (const a of links) {
    const href = a.getAttribute("href") ?? "";
    if (href && !/^(#|mailto:|tel:)/i.test(href)) {
      a.removeAttribute("href");
      a.removeAttribute("target");
    }
    if (gate()) await yieldToMain();
  }
}

/**
 * 取全部 `<section class="docx">` 内 `<article>` 的直子节点（按文档顺序）。
 *
 * docx-preview 在分页 / 分节处把正文拆成多个 `<section class="docx">`，每节各有一个
 * `<article>`；只读第一节会漏掉后续节的全部顶层块（#3419：slice 98/99/100 因此
 * 锚点对位失败，大纲 25.2 之后无法跳转）。
 *
 * #3442：只取「属于本容器」的 section——section 最近的 `.docx-slice` 宿主存在且
 * 不是本容器时排除（片 0 宿主是 `.docx-body` 本体，片 1+ 是后 append 的子 div，
 * 不过滤会把片 1+ 的 section 混进片 0 的锚点对位）。
 */
export function docxArticleChildren(container: HTMLElement): HTMLElement[] {
  const sections = Array.from(
    container.querySelectorAll("section.docx"),
  ).filter((section) => {
    const host = section.closest(".docx-slice");
    return !host || host === container;
  });
  const children: HTMLElement[] = [];
  for (const section of sections) {
    if (!(section instanceof HTMLElement)) continue;
    const articles = Array.from(section.querySelectorAll(":scope > article"));
    for (const article of articles) {
      if (!(article instanceof HTMLElement)) continue;
      for (const el of article.children) {
        if (el instanceof HTMLElement) children.push(el);
      }
    }
  }
  if (children.length > 0) return children;
  // 无 section.docx（异常 / 旧夹具）：回退整容器直子，保持既有行为。
  // #3442：直子里的 .docx-slice 子容器是片 1+ 宿主，同样不属于本容器。
  return Array.from(container.children).filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && !el.classList.contains("docx-slice"),
  );
}

function normalizeDocxText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** 结构单元的可见文本（heading / paragraph / list 的 runs 拼接；表格为空）。 */
function docxUnitText(unit: DocxStructureUnit): string {
  const runs =
    unit.kind === "heading"
      ? unit.heading?.runs
      : unit.kind === "paragraph"
        ? unit.paragraph?.runs
        : unit.kind === "list"
          ? unit.list?.runs
          : undefined;
  return normalizeDocxText((runs ?? []).map((r) => r.text ?? "").join(""));
}

/**
 * 按顶层序号对位打锚点。
 *
 * 块数相等时按位置对位（既有行为）。块数不等时尝试按文本对位：docx-preview 在
 * 分页处会插入额外的空 `<p>`（#3419：slice 99 有 4 个），此时跳过空 `<p>` 后按
 * 单元文本与 DOM 文本逐块对齐；表格按 tagName 对位。对位无法证明时返回 0
 * （不打锚点并告警）。
 *
 * 返回写入的锚点数。
 */
export function applyDocxAnchors(
  container: HTMLElement,
  units: DocxStructureUnit[],
): number {
  const sorted = [...units].sort((a, b) => a.blockIndex - b.blockIndex);
  const children = docxArticleChildren(container);
  if (sorted.length === children.length) {
    children.forEach((el, i) => {
      el.setAttribute("data-biaoyue-anchor", sorted[i].blockKey);
    });
    return children.length;
  }

  const aligned = alignDocxUnitsToChildren(sorted, children);
  if (aligned === null) {
    log.warn("DocxViewer", "docx 锚点跳过：DOM 顶层块数与结构单元数不等", {
      dom: children.length,
      units: sorted.length,
    });
    return 0;
  }
  for (const { el, unit } of aligned) {
    el.setAttribute("data-biaoyue-anchor", unit.blockKey);
  }
  return aligned.length;
}

/**
 * #3473 分块版：与 `applyDocxAnchors` 同一对位逻辑，写入锚点时按块让出主线程
 * （33MB 文档的锚点写入也是 postMs 的一部分）。
 */
export async function applyDocxAnchorsChunked(
  container: HTMLElement,
  units: DocxStructureUnit[],
): Promise<number> {
  const sorted = [...units].sort((a, b) => a.blockIndex - b.blockIndex);
  const children = docxArticleChildren(container);
  const gate = createYieldGate();
  if (sorted.length === children.length) {
    for (let i = 0; i < children.length; i += 1) {
      children[i].setAttribute("data-biaoyue-anchor", sorted[i].blockKey);
      if (gate()) await yieldToMain();
    }
    return children.length;
  }
  // 对位是纯文本有序扫描（O(n)），开始前先让出一次，避免接在主题标记的
  // 最后一段之后连续占用主线程。
  if (gate()) await yieldToMain();
  const aligned = alignDocxUnitsToChildren(sorted, children);
  if (aligned === null) {
    log.warn("DocxViewer", "docx 锚点跳过：DOM 顶层块数与结构单元数不等", {
      dom: children.length,
      units: sorted.length,
    });
    return 0;
  }
  for (const { el, unit } of aligned) {
    el.setAttribute("data-biaoyue-anchor", unit.blockKey);
    if (gate()) await yieldToMain();
  }
  return aligned.length;
}

/**
 * 文本对位：把每个单元按序对到一个 DOM 子节点，容忍真机多出的顶层块（#3462）。
 *
 * 真机 WKWebView 渲染同一片会多出若干顶层块（空段落 / 分页残留 / 段落被拆成
 * 多个 DOM 节点），使 `dom !== units` 而旧实现只跳单个空 `<p>`，导致整片锚点
 * 归零、大纲点击全部回退到片顶。这里改为有序两指针扫描：
 *
 * - 每个单元从当前游标起向后找**最近**的匹配（可跳过任意数量额外块，额外块
 *   允许为空或非空；表格按 tagName 对位，文本走 `docxUnitMatchesDom`）；
 * - 一个单元段落被拆进连续多个 DOM 子节点时，尝试把 2–4 个连续子节点的文本
 *   拼接与单元紧凑文本比对，命中则锚到该组**第一个**子节点并整组前移；
 * - 全部单元匹配后，尾部多余 DOM 子节点忽略（仅 debug 记数）；
 * - 任一单元在剩余子节点里找不到匹配即返回 null（对位不可证明，保留告警降级）。
 *
 * 复杂度 O(n)：游标只前进不回退，窗口上限为常数（`MAX_SPLIT_SPAN`）。
 */
const MAX_SPLIT_SPAN = 4;

function alignDocxUnitsToChildren(
  units: DocxStructureUnit[],
  children: HTMLElement[],
): Array<{ el: HTMLElement; unit: DocxStructureUnit }> | null {
  const pairs: Array<{ el: HTMLElement; unit: DocxStructureUnit }> = [];
  let ci = 0;
  let skipped = 0;
  for (const unit of units) {
    // 最近匹配优先：从当前游标起扫描剩余子节点，命中即停。
    let matchedAt = -1;
    let span = 1;
    for (let k = ci; k < children.length; k += 1) {
      if (docxUnitMatchesDom(unit, children[k])) {
        matchedAt = k;
        span = 1;
        break;
      }
      // 非表格单元：段落被拆进连续子节点时按递增跨度拼接文本对位（#3462）。
      if (unit.kind !== "table") {
        const groupSpan = matchSplitSpan(children, k, unit);
        if (groupSpan > 0) {
          matchedAt = k;
          span = groupSpan;
          break;
        }
      }
    }
    if (matchedAt < 0) return null;
    skipped += matchedAt - ci;
    pairs.push({ el: children[matchedAt], unit });
    ci = matchedAt + span;
  }
  if (skipped > 0) {
    log.debug("DocxRender", "docx 锚点对位跳过额外顶层块", {
      skipped,
      dom: children.length,
      units: units.length,
    });
  }
  return pairs;
}

/** 单元文本的紧凑形式（去全部空白），用于拆分节点拼接比对。 */
function compactUnitText(unit: DocxStructureUnit): string {
  return docxUnitText(unit).replace(/\s+/g, "");
}

/**
 * 从 `start` 起按递增跨度拼接连续子节点文本，命中单元紧凑文本即返回跨度
 * （2..MAX_SPLIT_SPAN）；未命中返回 0。
 */
function matchSplitSpan(
  children: HTMLElement[],
  start: number,
  unit: DocxStructureUnit,
): number {
  const target = compactUnitText(unit);
  const end = Math.min(children.length, start + MAX_SPLIT_SPAN);
  let text = "";
  for (let k = start; k < end; k += 1) {
    text += children[k].textContent ?? "";
    if (k > start && text.replace(/\s+/g, "") === target) {
      return k - start + 1;
    }
  }
  return 0;
}

function docxUnitMatchesDom(unit: DocxStructureUnit, el: HTMLElement): boolean {
  if (unit.kind === "table") return el.tagName === "TABLE";
  const domText = normalizeDocxText(el.textContent ?? "");
  const unitText = docxUnitText(unit);
  if (domText === unitText) return true;
  // #3442：结构层 runs 直接拼接（"1 引言1"），DOM 里编号与正文分属不同 span
  // （"1 引言 1"）——空白差异不得让整片对位失败。
  return domText.replace(/\s+/g, "") === unitText.replace(/\s+/g, "");
}

/** Word 缺省页边距（上下 1in / 左右 1.25in；与仓内真实 docx 的 pgMar 一致）。 */
const DEFAULT_DOCX_PAGE_PADDING = "72pt 90pt";

/**
 * 渲染后的版面增强（原地修改 container，幂等）：
 * 1. 缺省页边距补回（docx-preview 缺 `w:pgMar` 时按 0 处理）；
 * 2. 正文左对齐段落做中文两端对齐（右缘齐平），标题 / 居中 / 目录不动。
 */
function applyDocxSectionPadding(section: HTMLElement): void {
  const sectionStyle = section.getAttribute("style") ?? "";
  if (!/(?:^|;)\s*padding(?:-[a-z]+)?\s*:/i.test(sectionStyle)) {
    section.style.padding = DEFAULT_DOCX_PAGE_PADDING;
  }
}

/**
 * #3519：段落仅含图片（无可见文字）时视为图片块，用于居中标记。
 * 含图 + 文字的段落不标记，仍按正文排版。
 */
function isDocxImageOnlyParagraph(node: HTMLElement): boolean {
  if (node.querySelector("img") === null) return false;
  return (node.textContent ?? "").trim() === "";
}

function justifyDocxParagraph(node: HTMLElement): void {
  // #3519：目录行由 docx-preview 的 tab-stop 机制排版，不参与两端对齐；
  // 打标后由 alignDocxTocLines + CSS 把页码推到行右缘。
  if (node.querySelector(".docx-tab-stop")) {
    node.setAttribute("data-docx-toc-line", "true");
    return;
  }
  // #3519：纯图片段落打标居中（含图 + 文字的段落不标记，仍按正文排版）。
  // 放在 table 守卫之前：表格单元格里的纯图片段落同样居中。
  // #3528：同时写内联 text-align: center 兜底——CSS 规则只作用于 .docx-body
  // 作用域，缓存重放 / 内联优先场景（WKWebView）需要内联值才能稳定居中。
  if (isDocxImageOnlyParagraph(node)) {
    node.setAttribute("data-docx-image-block", "true");
    node.style.textAlign = "center";
    return;
  }
  if (node.closest("table")) return;
  if (/(?:heading|title)/i.test(node.className)) return;
  // #3473：不再读 getComputedStyle（每个段落一次强制样式解析，33MB 文档
  // 数千段 → postMs 的主要来源）。docx-preview 把段落对齐写进内联
  // `style.text-align`；未声明时默认即左对齐，直接改两端对齐，语义与
  // 旧「computed 为 left/start/空」一致。
  const inlineAlign = node.style.textAlign;
  if (inlineAlign === "" || inlineAlign === "left" || inlineAlign === "start") {
    node.style.textAlign = "justify";
  }
}

/**
 * #3519：把目录行（含 `.docx-tab-stop` 的段落）的页码推到行右缘。
 *
 * docx-preview 的 tab-stop 由 `refreshTabStops` 的 500ms 定时器写内联
 * `wordSpacing`；本仓 `cacheSliceHtml` 在此之前用 `host.innerHTML =
 * host.innerHTML` 重建过 DOM，定时器随后更新的是已脱离文档的旧 span →
 * 活跃 DOM 的页码停在标题后。这里改为渲染后同步测量一次：先把 tab 宽度归零，
 * 量出「行右缘 − 页码右缘」的缺口，写进自定义属性 `--docx-toc-space`，
 * CSS 用 `!important` 的 `word-spacing: var(--docx-toc-space, 0px)` 盖过
 * 定时器后续写入的内联值。属性随 innerHTML 序列化进缓存，重放无需重测。
 *
 * 归零与 NBSP 归一化保证幂等：无论定时器是否已跑过（片 0 不被
 * `host.innerHTML` 重建，定时器会直接改活跃 tab 的内容与内联 wordSpacing），
 * 测得的缺口都是「页码紧跟标题」到行右缘的完整距离，不会把已生效的 tab 宽度
 * 重复计算，也不会因定时器把内容从 `\u2003` 换成 `&nbsp;` 产生宽度偏差。
 *
 * #3528：SS26 的目录行是 `<w:r><w:tab/><w:t>3</w:t></w:r>`——tab 与页码在
 * 同一个 run（同一个 span）内，`lastElementChild` 就是含 tab 的那个 span，
 * 旧实现按 `last.contains(tab)` 跳过整行。现在改为用 Range 从 tab 之后一直
 * 取到行尾，tail 文本非空才测量（同 run / 跨 run 一视同仁）：Range 的
 * `getBoundingClientRect().right` 即 tab 之后最后一个字的右缘；tab 后确实无
 * 内容（或 jsdom 无范围几何）才跳过。
 */
export function alignDocxTocLines(container: HTMLElement): void {
  const lines = Array.from(
    container.querySelectorAll<HTMLElement>("[data-docx-toc-line]"),
  );
  if (lines.length === 0) return;
  const rows: Array<{ line: HTMLElement; tab: HTMLElement }> = [];
  for (const line of lines) {
    const tab = line.querySelector<HTMLElement>(".docx-tab-stop");
    if (!tab) continue;
    // tab 之后没有页码时不做右推（否则 word-spacing 会撑出空白尾部）。
    if (!docxTocTailRange(line, tab)) continue;
    rows.push({ line, tab });
  }
  if (rows.length === 0) return;
  // 写：宽度归零 + tab 内容归一为 NBSP（与 docx-preview 定时器最终形态一致）。
  for (const { tab } of rows) {
    tab.style.setProperty("--docx-toc-space", "0px");
    if (tab.textContent !== "\u00a0") tab.textContent = "\u00a0";
  }
  // 批量读（一次布局）：行右缘 − 页码右缘 = 需要补的 tab 宽度。
  const measures = rows.map(({ line, tab }) => {
    const range = docxTocTailRange(line, tab);
    return {
      tab,
      lineRight: line.getBoundingClientRect().right,
      lastRight:
        range && typeof range.getBoundingClientRect === "function"
          ? range.getBoundingClientRect().right
          : 0,
    };
  });
  // 批量写：无布局几何（jsdom / 隐藏）时移除属性回到无操作状态。
  for (const m of measures) {
    if (m.lineRight <= 0 || m.lastRight <= 0) {
      m.tab.style.removeProperty("--docx-toc-space");
      continue;
    }
    // 向下取整：向上取整会让「标题 + tab + 页码」超出纸宽零点几像素而触发
    // 行尾换行，整行 tab 被挤到下一行后反而离右缘差一个标题宽度。
    const gap = Math.floor(m.lineRight - m.lastRight);
    m.tab.style.setProperty("--docx-toc-space", `${Math.max(0, gap)}px`);
  }
}

/**
 * tab 之后到行尾的 DOM 范围；tail 无可见文本时返回 null（无页码，不右推）。
 * 同 run（`<span><tab/>3</span>`）与跨 run（tab 后另有页码 run）都覆盖。
 */
function docxTocTailRange(line: HTMLElement, tab: HTMLElement): Range | null {
  if (typeof document.createRange !== "function") return null;
  const range = document.createRange();
  try {
    range.setStartAfter(tab);
    range.setEnd(line, line.childNodes.length);
  } catch {
    return null;
  }
  return range.toString().trim() === "" ? null : range;
}

export function enhanceDocxLayout(container: HTMLElement): void {
  // docx-preview 按分页把正文拆成多个 <section class="docx">，逐节应用，
  // 避免只处理第一页导致后续页缺省边距 / 段落对齐不一致。
  const sections = Array.from(container.querySelectorAll("section.docx"));
  for (const section of sections) {
    if (!(section instanceof HTMLElement)) continue;
    applyDocxSectionPadding(section);
    const paragraphs = section.querySelectorAll("article p, article li");
    paragraphs.forEach((node) => {
      if (node instanceof HTMLElement) justifyDocxParagraph(node);
    });
  }
}

/**
 * #3473 分块版：与 `enhanceDocxLayout` 同一版面逻辑，按段落分块让出主线程
 * （段落数多的 33MB 文档不能在 postMs 里一次做完）。
 */
export async function enhanceDocxLayoutChunked(
  container: HTMLElement,
): Promise<void> {
  const sections = Array.from(container.querySelectorAll("section.docx"));
  const gate = createYieldGate();
  for (const section of sections) {
    if (!(section instanceof HTMLElement)) continue;
    applyDocxSectionPadding(section);
    const paragraphs = Array.from(
      section.querySelectorAll("article p, article li"),
    );
    for (const node of paragraphs) {
      if (node instanceof HTMLElement) justifyDocxParagraph(node);
      if (gate()) await yieldToMain();
    }
  }
}

// ── 表格样式 / 网格线（docx-preview 不解析 table style 的 tblBorders）──
//
// 版面信息（自动宽度 / 固定布局 / 边框）由 Rust 结构层从 `w:tblPr` + `styles.xml`
// 表样式解析后经 `units[].table` 下发（#3042），前端只做 DOM 写回，不再二次解压。

interface DocxBorderSpec {
  none: boolean;
  css: string;
  color: string;
}

type TableBorderSide =
  "top" | "left" | "bottom" | "right" | "insideH" | "insideV";
type TableBorderMap = Partial<Record<TableBorderSide, DocxBorderSpec>>;

/** 与 Rust `DocxTableInfo` camelCase 对齐。 */
export interface DocxTableInfo {
  autoWidth: boolean;
  layout: "fixed" | "auto" | null;
  borders: TableBorderMap;
}

function applyBorderToCell(
  cell: HTMLElement,
  prop: "borderTop" | "borderRight" | "borderBottom" | "borderLeft",
  spec: DocxBorderSpec | undefined,
) {
  if (!spec) return;
  // 单元格自己的 tcBorders=none 显式取消了网格线，保留取消语义。
  const current = (cell.style as unknown as Record<string, string>)[prop];
  if (current && /^none/i.test(current)) return;
  (cell.style as unknown as Record<string, string>)[prop] = spec.css;
}

/**
 * 把 Rust 结构层下发的表格版面信息写回 docx-preview 生成的表格 DOM。
 *
 * `units` 按 `blockIndex` 排序后，其中 `kind === "table"` 的单元与 DOM 中的
 * `table` 元素按出现顺序对位（#3042：信息来自 `read_docx_structure_document`，
 * 不再前端二次解压 `document.xml`）。
 */
export function applyDocxTableInfo(
  container: HTMLElement,
  units: DocxStructureUnit[],
): void {
  const infos = units
    .filter((u) => u.kind === "table" && u.table)
    .map((u) => u.table!);
  if (infos.length === 0) return;
  const domTables = Array.from(container.querySelectorAll("table"));
  domTables.forEach((table, ti) => {
    applyDocxTableInfoToTable(table, infos[ti]);
  });
}

/**
 * #3473 分块版：与 `applyDocxTableInfo` 同一写回逻辑，按表格分块让出主线程
 * （大文档表格单元格可达数万 → postMs 的一部分）。
 */
export async function applyDocxTableInfoChunked(
  container: HTMLElement,
  units: DocxStructureUnit[],
): Promise<void> {
  const infos = units
    .filter((u) => u.kind === "table" && u.table)
    .map((u) => u.table!);
  if (infos.length === 0) return;
  const domTables = Array.from(container.querySelectorAll("table"));
  const gate = createYieldGate();
  for (let ti = 0; ti < domTables.length; ti += 1) {
    applyDocxTableInfoToTable(domTables[ti], infos[ti]);
    if (gate()) await yieldToMain();
  }
}

function applyDocxTableInfoToTable(
  table: HTMLTableElement,
  info?: DocxTableInfo,
): void {
  if (!info) return;
  if (info.autoWidth) table.setAttribute("data-docx-table-autowidth", "true");
  // auto 宽度的表会被拉伸到页面宽度；此时继续用源文件 tblLayout=fixed 会让
  // WebKit 按原 tcW 算文字行盒、单元格右边留出大片空白（文字被窄列强折行）。
  // 拉伸态改用 auto 布局，列宽提示保留、单元格内容用满实际宽度。
  if (info.autoWidth) table.style.tableLayout = "auto";
  else if (info.layout) table.style.tableLayout = info.layout;
  const b = info.borders;
  const outer = (
    prop: "borderTop" | "borderRight" | "borderBottom" | "borderLeft",
    spec: DocxBorderSpec | undefined,
  ) => {
    if (!spec) return;
    const current = (table.style as unknown as Record<string, string>)[prop];
    if (current && /^none/i.test(current)) return;
    (table.style as unknown as Record<string, string>)[prop] = spec.css;
  };
  outer("borderTop", b.top);
  outer("borderRight", b.right);
  outer("borderBottom", b.bottom);
  outer("borderLeft", b.left);

  const rows = Array.from(table.rows).filter(
    (row) => row.closest("table") === table,
  );
  let totalCols = 0;
  for (const row of rows) {
    let cols = 0;
    for (const cell of Array.from(row.cells)) cols += cell.colSpan || 1;
    totalCols = Math.max(totalCols, cols);
  }
  rows.forEach((row, ri) => {
    const cells = Array.from(row.cells);
    let col = 0;
    cells.forEach((cell) => {
      const span = cell.colSpan || 1;
      const firstCol = col === 0;
      const lastCol = col + span >= totalCols;
      const firstRow = ri === 0;
      const lastRow = ri === rows.length - 1;
      applyBorderToCell(cell, "borderTop", firstRow ? b.top : b.insideH);
      if (!lastRow && (cell.rowSpan || 1) <= 1) {
        applyBorderToCell(cell, "borderBottom", b.insideH);
      } else if (lastRow) {
        applyBorderToCell(cell, "borderBottom", b.bottom);
      }
      applyBorderToCell(cell, "borderLeft", firstCol ? b.left : b.insideV);
      if (!lastCol && span <= 1) {
        applyBorderToCell(cell, "borderRight", b.insideV);
      } else if (lastCol) {
        applyBorderToCell(cell, "borderRight", b.right);
      }
      col += span;
    });
  });
}

// ── 深色主题颜色适配（显式浅底 / 深字 / 深边框）──────────────────

interface RgbColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * CSS 命名色 → RGB（#3473）。
 *
 * 真机 33MB docx 的 4.1.1 正文 span 写的是 `style="color: black"`（CSS 命名色
 * 关键字），而其它段落是 `color: rgb(0, 0, 0)`。旧 `parseCssColor` 只认 rgb() /
 * hex，命名色返回 null → `markDocxThemeColors` 不打 `data-docx-dark-fg` →
 * `.dark` 的 CSS 覆盖不到，深色主题下该段仍是黑字。
 *
 * 覆盖 CSS Color Level 3/4 的命名色（含 `gray` / `grey` 双拼与
 * `rebeccapurple`）。用完整色表而非仅黑白：源文档里 `maroon` / `navy` / `teal`
 * 等同样常见，漏一个就多一处深色主题黑块。
 */
const CSS_NAMED_COLORS: Record<string, string> = {
  aliceblue: "#f0f8ff",
  antiquewhite: "#faebd7",
  aqua: "#00ffff",
  aquamarine: "#7fffd4",
  azure: "#f0ffff",
  beige: "#f5f5dc",
  bisque: "#ffe4c4",
  black: "#000000",
  blanchedalmond: "#ffebcd",
  blue: "#0000ff",
  blueviolet: "#8a2be2",
  brown: "#a52a2a",
  burlywood: "#deb887",
  cadetblue: "#5f9ea0",
  chartreuse: "#7fff00",
  chocolate: "#d2691e",
  coral: "#ff7f50",
  cornflowerblue: "#6495ed",
  cornsilk: "#fff8dc",
  crimson: "#dc143c",
  cyan: "#00ffff",
  darkblue: "#00008b",
  darkcyan: "#008b8b",
  darkgoldenrod: "#b8860b",
  darkgray: "#a9a9a9",
  darkgreen: "#006400",
  darkgrey: "#a9a9a9",
  darkkhaki: "#bdb76b",
  darkmagenta: "#8b008b",
  darkolivegreen: "#556b2f",
  darkorange: "#ff8c00",
  darkorchid: "#9932cc",
  darkred: "#8b0000",
  darksalmon: "#e9967a",
  darkseagreen: "#8fbc8f",
  darkslateblue: "#483d8b",
  darkslategray: "#2f4f4f",
  darkslategrey: "#2f4f4f",
  darkturquoise: "#00ced1",
  darkviolet: "#9400d3",
  deeppink: "#ff1493",
  deepskyblue: "#00bfff",
  dimgray: "#696969",
  dimgrey: "#696969",
  dodgerblue: "#1e90ff",
  firebrick: "#b22222",
  floralwhite: "#fffaf0",
  forestgreen: "#228b22",
  fuchsia: "#ff00ff",
  gainsboro: "#dcdcdc",
  ghostwhite: "#f8f8ff",
  gold: "#ffd700",
  goldenrod: "#daa520",
  gray: "#808080",
  green: "#008000",
  greenyellow: "#adff2f",
  grey: "#808080",
  honeydew: "#f0fff0",
  hotpink: "#ff69b4",
  indianred: "#cd5c5c",
  indigo: "#4b0082",
  ivory: "#fffff0",
  khaki: "#f0e68c",
  lavender: "#e6e6fa",
  lavenderblush: "#fff0f5",
  lawngreen: "#7cfc00",
  lemonchiffon: "#fffacd",
  lightblue: "#add8e6",
  lightcoral: "#f08080",
  lightcyan: "#e0ffff",
  lightgoldenrodyellow: "#fafad2",
  lightgray: "#d3d3d3",
  lightgreen: "#90ee90",
  lightgrey: "#d3d3d3",
  lightpink: "#ffb6c1",
  lightsalmon: "#ffa07a",
  lightseagreen: "#20b2aa",
  lightskyblue: "#87cefa",
  lightslategray: "#778899",
  lightslategrey: "#778899",
  lightsteelblue: "#b0c4de",
  lightyellow: "#ffffe0",
  lime: "#00ff00",
  limegreen: "#32cd32",
  linen: "#faf0e6",
  magenta: "#ff00ff",
  maroon: "#800000",
  mediumaquamarine: "#66cdaa",
  mediumblue: "#0000cd",
  mediumorchid: "#ba55d3",
  mediumpurple: "#9370db",
  mediumseagreen: "#3cb371",
  mediumslateblue: "#7b68ee",
  mediumspringgreen: "#00fa9a",
  mediumturquoise: "#48d1cc",
  mediumvioletred: "#c71585",
  midnightblue: "#191970",
  mintcream: "#f5fffa",
  mistyrose: "#ffe4e1",
  moccasin: "#ffe4b5",
  navajowhite: "#ffdead",
  navy: "#000080",
  oldlace: "#fdf5e6",
  olive: "#808000",
  olivedrab: "#6b8e23",
  orange: "#ffa500",
  orangered: "#ff4500",
  orchid: "#da70d6",
  palegoldenrod: "#eee8aa",
  palegreen: "#98fb98",
  paleturquoise: "#afeeee",
  palevioletred: "#db7093",
  papayawhip: "#ffefd5",
  peachpuff: "#ffdab9",
  peru: "#cd853f",
  pink: "#ffc0cb",
  plum: "#dda0dd",
  powderblue: "#b0e0e6",
  purple: "#800080",
  rebeccapurple: "#663399",
  red: "#ff0000",
  rosybrown: "#bc8f8f",
  royalblue: "#4169e1",
  saddlebrown: "#8b4513",
  salmon: "#fa8072",
  sandybrown: "#f4a460",
  seagreen: "#2e8b57",
  seashell: "#fff5ee",
  sienna: "#a0522d",
  silver: "#c0c0c0",
  skyblue: "#87ceeb",
  slateblue: "#6a5acd",
  slategray: "#708090",
  slategrey: "#708090",
  snow: "#fffafa",
  springgreen: "#00ff7f",
  steelblue: "#4682b4",
  tan: "#d2b48c",
  teal: "#008080",
  thistle: "#d8bfd8",
  tomato: "#ff6347",
  turquoise: "#40e0d0",
  violet: "#ee82ee",
  wheat: "#f5deb3",
  white: "#ffffff",
  whitesmoke: "#f5f5f5",
  yellow: "#ffff00",
  yellowgreen: "#9acd32",
};

function parseCssColor(raw: string): RgbColor | null {
  const value = raw.trim();
  if (!value || value === "transparent") return null;
  const rgb =
    /^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:[,\s/]+([0-9.]+))?\s*\)$/i.exec(
      value,
    );
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] === undefined ? 1 : Number(rgb[4]),
    };
  }
  // #3473：CSS 命名色关键字（`color: black`）走色表 → hex，与 rgb()/hex 同径。
  const named = CSS_NAMED_COLORS[value.toLowerCase()];
  if (named) {
    const hex = /^#([0-9a-f]{6})$/i.exec(named);
    if (hex) {
      return {
        r: parseInt(hex[1].slice(0, 2), 16),
        g: parseInt(hex[1].slice(2, 4), 16),
        b: parseInt(hex[1].slice(4, 6), 16),
        a: 1,
      };
    }
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const h =
      hex[1].length === 3
        ? hex[1]
            .split("")
            .map((c) => c + c)
            .join("")
        : hex[1];
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  return null;
}

/**
 * 测试用：暴露命名色解析（#3473 单测直接断言 `black` / `white` / `gray` 等）。
 * 生产路径用内部 `parseCssColor`，此导出只为可测性。
 */
export function __parseCssColorForTests(raw: string): RgbColor | null {
  return parseCssColor(raw);
}

function luminance(c: RgbColor): number {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
}

/** 非表格节点「纸张中性底」近白阈值（源 Word pPr/rPr 纯白底纹）。 */
const PAPER_WHITE_THRESHOLD = 242;
/** 表格单元格更严的纯白阈值：浅色斑马纹（F7F7F7 等）是作者设计，不得当纸色。 */
const TABLE_PAPER_WHITE_THRESHOLD = 253;

/**
 * 给内联颜色打标记（只改 data-* + 自定义属性，不直接改亮色主题的值）：
 * CSS 侧在 `.dark .docx-body` 下自动把浅色填充压暗、深色文字/边框提亮。
 */
export function markDocxThemeColors(container: HTMLElement): void {
  const all: Element[] = [
    container,
    ...Array.from(container.querySelectorAll("*")),
  ];
  for (const node of all) {
    markDocxThemeNode(node);
  }
}

/**
 * #3473 分块版：与 `markDocxThemeColors` 同一标记逻辑，按节点分块让出主线程
 * （33MB 文档数千节点 → postMs 的一部分）。导出供 `renderDocxToContainer` 使用。
 */
export async function markDocxThemeColorsChunked(
  container: HTMLElement,
): Promise<void> {
  const all: Element[] = [
    container,
    ...Array.from(container.querySelectorAll("*")),
  ];
  const gate = createYieldGate();
  for (const node of all) {
    markDocxThemeNode(node);
    if (gate()) await yieldToMain();
  }
}

function markDocxThemeNode(node: Element): void {
  if (!(node instanceof HTMLElement)) return;
  const style = node.style;
  if (!style) return;
  const bg = parseCssColor(style.backgroundColor);
  // 源 Word 大量带 pPr/rPr 纯白底纹（w:shd fill="FFFFFF"）：暖纸/护眼皮肤下
  // 会露出白色矩形。近白底纹按纸张中性底处理（非表格透出底层，单元格铺纸色）；
  // 其余浅色填充才进入深色主题的压暗映射。
  //
  // #3528：表格单元格（td/th）的底纹是作者可见设计（SS26 用 F7F7F7/FAFAFA/
  // F8F8F6/F5F5F5 做斑马纹），只有纯白才当纸张中性底；若沿用非表格的 >=242
  // 阈值，这些浅色会被 paper-bg 的 !important 抹成纸色。非表格节点维持 >=242，
  // 避免其他文档的白底矩形回归。
  const isTableCell = node.tagName === "TD" || node.tagName === "TH";
  const paperThreshold = isTableCell
    ? TABLE_PAPER_WHITE_THRESHOLD
    : PAPER_WHITE_THRESHOLD;
  if (
    bg &&
    bg.a > 0.05 &&
    bg.r >= paperThreshold &&
    bg.g >= paperThreshold &&
    bg.b >= paperThreshold
  ) {
    node.setAttribute("data-docx-paper-bg", "true");
  } else if (bg && bg.a > 0.05 && luminance(bg) > 0.55) {
    node.setAttribute("data-docx-light-bg", "true");
    style.setProperty("--docx-orig-bg", `rgb(${bg.r}, ${bg.g}, ${bg.b})`);
  }
  const fg = parseCssColor(style.color);
  if (fg && fg.a > 0.05 && luminance(fg) < 0.45) {
    node.setAttribute("data-docx-dark-fg", "true");
    style.setProperty("--docx-orig-fg", `rgb(${fg.r}, ${fg.g}, ${fg.b})`);
  }
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const cap = side[0].toUpperCase() + side.slice(1);
    const borderStyle = (style as unknown as Record<string, string>)[
      `border${cap}Style`
    ];
    if (!borderStyle || borderStyle === "none") continue;
    const color = parseCssColor(
      (style as unknown as Record<string, string>)[`border${cap}Color`] ?? "",
    );
    if (!color || color.a <= 0.05 || luminance(color) >= 0.68) continue;
    node.setAttribute(`data-docx-border-${side}`, "true");
    style.setProperty(
      `--docx-orig-border-${side}`,
      `rgb(${color.r}, ${color.g}, ${color.b})`,
    );
  }
}

// ── 文档大纲（标题来自 Rust 结构层的 outlineLvl / Heading 样式）──

export interface DocxOutlineEntry {
  key: string;
  level: number;
  text: string;
}

const DOCX_OUTLINE_COUNTERS = new Map<string, number>();

/** 测试用：清空 docx 大纲标题计数器。 */
export function __resetDocxOutlineCountersForTests(): void {
  DOCX_OUTLINE_COUNTERS.clear();
}

function decodeDocxCssContent(raw: string): string {
  return raw
    .replace(/\\9/g, "\t")
    .replace(/\\a0/gi, "\u00a0")
    .replace(/\\20/g, " ");
}

function outlineCounterLevel(name: string): number {
  const match = /(\d+)$/.exec(name);
  return match ? Number(match[1]) : 0;
}

function decodeDocxLiteralContent(content: string): string {
  let literal = "";
  let sawQuoted = false;
  const quoted = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g;
  for (const match of content.matchAll(quoted)) {
    sawQuoted = true;
    literal += decodeDocxCssContent(match[1] ?? match[2] ?? "");
  }
  return decodeDocxCssContent(sawQuoted ? literal : content).trim();
}

/**
 * 读取标题 `::before` 的 computed content 还原显示编号：
 * docx-preview 用 `counter(...)` 生成多级编号，浏览器已解析成字面量时去引号还原转义。
 */
export function headingNumber(node: HTMLElement): string {
  const content = window.getComputedStyle(node, "::before").content;
  if (!content || content === "none" || content === "normal") return "";
  if (!content.includes("counter(")) return decodeDocxLiteralContent(content);
  const tokens: Array<
    { type: "text"; value: string } | { type: "counter"; name: string }
  > = [];
  const tokenRe =
    /counter\(\s*([A-Za-z0-9_-]+)\s*(?:,\s*[a-z-]+)?\s*\)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g;
  for (const match of content.matchAll(tokenRe)) {
    if (match[1]) {
      tokens.push({ type: "counter", name: match[1] });
    } else {
      tokens.push({
        type: "text",
        value: decodeDocxCssContent(match[2] ?? match[3] ?? ""),
      });
    }
  }
  const names = tokens
    .filter(
      (token): token is { type: "counter"; name: string } =>
        token.type === "counter",
    )
    .map((token) => token.name);
  if (names.length === 0) return decodeDocxLiteralContent(content);
  const maxLevel = Math.max(...names.map(outlineCounterLevel));
  for (const name of new Set(names)) {
    if (outlineCounterLevel(name) === maxLevel) {
      DOCX_OUTLINE_COUNTERS.set(
        name,
        (DOCX_OUTLINE_COUNTERS.get(name) ?? 0) + 1,
      );
    } else if (!DOCX_OUTLINE_COUNTERS.has(name)) {
      DOCX_OUTLINE_COUNTERS.set(name, 1);
    }
  }
  for (const [name, value] of DOCX_OUTLINE_COUNTERS) {
    if (outlineCounterLevel(name) > maxLevel && value !== 0) {
      DOCX_OUTLINE_COUNTERS.set(name, 0);
    }
  }
  const text = tokens
    .map((token) =>
      token.type === "text"
        ? token.value
        : String(DOCX_OUTLINE_COUNTERS.get(token.name) ?? 0),
    )
    .join("");
  return text.trim();
}

/**
 * 从 Rust 结构单元直接构建大纲（D3 / P1-3）。
 *
 * 视口虚拟化后 DOM 只挂载窗口内的 ~3 片，全量扫描会漏掉未挂载片的标题。
 * 结构层 `units` 是全文档的完整序列，这里纯数据派生大纲，不触碰 DOM：
 * - 只取 `kind === "heading"` 且 runs 文本非空的单元；
 * - `key` 用 `blockKey`（与 `data-biaoyue-anchor` 一致，供跳转定位）；
 * - `blockIndex` 供调用方判断标题落在哪一片。
 *
 * 编号优先取结构层 `heading.number`（Rust 下发的自动编号字面量，如 "1.1"），
 * 拼成 `${number} ${plainText}`；无 number 时保持纯文本。旧 `::before` counter
 * 方案需 DOM 才能读，视口虚拟化下不适用。
 */
export function buildOutlineFromUnits(
  units: DocxStructureUnit[],
): Array<{ key: string; level: number; text: string; blockIndex: number }> {
  return units
    .filter((u) => u.kind === "heading")
    .map((u) => {
      const plainText = (u.heading?.runs ?? [])
        .map((r) => r.text ?? "")
        .join("")
        .trim();
      const number = u.heading?.number?.trim() ?? "";
      return {
        key: u.blockKey,
        level: Math.max(1, Math.min(6, u.heading?.level ?? 1)),
        text: number ? `${number} ${plainText}` : plainText,
        blockIndex: u.blockIndex,
      };
    })
    .filter((e) => e.text.length > 0);
}

/**
 * 给已挂载的标题节点打定位 key + 标题色标记（D3 / P1-3）。
 *
 * `buildDocxOutline` 把 `data-docx-outline-key` / `data-docx-heading` 写在
 * DOM 扫描里；units 驱动的大纲不再扫描 DOM，但这两个属性仍被 CSS 使用
 * （scroll-margin / 标题色 token）与 e2e 断言（#3006）。这里按锚点对齐补写：
 * 节点 `data-biaoyue-anchor` 的值即 `blockKey`，命中 heading 单元即标记。
 * 幂等，可重复调用（片挂载 / 结构晚到补锚点后各跑一次）。
 */
export function markDocxHeadingNodes(
  container: HTMLElement,
  units: DocxStructureUnit[],
): void {
  const headingsByBlockKey = new Map(
    units.filter((u) => u.kind === "heading").map((u) => [u.blockKey, u]),
  );
  if (headingsByBlockKey.size === 0) return;
  const nodes = Array.from(
    container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
  );
  for (const node of nodes) {
    const key = node.getAttribute("data-biaoyue-anchor");
    if (!key) continue;
    const unit = headingsByBlockKey.get(key);
    if (!unit) continue;
    node.setAttribute("data-docx-outline-key", key);
    node.setAttribute("data-docx-heading", "true");
    const number = unit.heading?.number?.trim();
    if (number) node.setAttribute("data-biaoyue-heading-num", number);
    for (const run of node.querySelectorAll("*")) {
      if (run instanceof HTMLElement && run.style.color) {
        run.setAttribute("data-docx-heading", "true");
      }
    }
  }
}

/**
 * #3473 分块版：与 `markDocxHeadingNodes` 同一标记逻辑，按节点分块让出主线程
 * （33MB 文档的标题后代遍历也是 postMs 的一部分）。
 */
export async function markDocxHeadingNodesChunked(
  container: HTMLElement,
  units: DocxStructureUnit[],
): Promise<void> {
  const headingsByBlockKey = new Map(
    units.filter((u) => u.kind === "heading").map((u) => [u.blockKey, u]),
  );
  if (headingsByBlockKey.size === 0) return;
  const nodes = Array.from(
    container.querySelectorAll<HTMLElement>("[data-biaoyue-anchor]"),
  );
  const gate = createYieldGate();
  for (const node of nodes) {
    const key = node.getAttribute("data-biaoyue-anchor");
    if (!key) continue;
    const unit = headingsByBlockKey.get(key);
    if (!unit) continue;
    node.setAttribute("data-docx-outline-key", key);
    node.setAttribute("data-docx-heading", "true");
    const number = unit.heading?.number?.trim();
    if (number) node.setAttribute("data-biaoyue-heading-num", number);
    for (const run of node.querySelectorAll("*")) {
      if (run instanceof HTMLElement && run.style.color) {
        run.setAttribute("data-docx-heading", "true");
      }
    }
    if (gate()) await yieldToMain();
  }
}

/**
 * #3476 分块组合：把「表格版面 + 锚点 + 标题标记」三段按块让出主线程。
 *
 * 用于缓存命中重挂 / 晚到 units 补齐的回退路径：缓存 HTML 若缺锚点（老条目 /
 * 首帧 units 未就绪时缓存），旧实现同步跑完三段（33MB 文档 ~300ms 长任务，
 * 卡住滚动 / 停手）。这里改为每段 ≤12ms 让出，且各段耗时由调用方计时上报。
 * 语义与三段同步版完全一致（幂等）。
 */
export async function applyUnitsToSliceElementChunked(
  container: HTMLElement,
  units: DocxStructureUnit[],
): Promise<void> {
  await applyDocxTableInfoChunked(container, units);
  await applyDocxAnchorsChunked(container, units);
  await markDocxHeadingNodesChunked(container, units);
}

/**
 * 从渲染后的 DOM + Rust 结构单元构建大纲，并给标题节点打定位 key。
 *
 * @deprecated 全量 DOM 扫描：视口虚拟化后只挂载窗口内 ~3 片，会漏未挂载片的
 * 标题，且每片挂载都全量重扫。新代码请用 `buildOutlineFromUnits`（纯数据）+
 * `markDocxHeadingNodes`（按锚点补标记）。仅回退全量渲染路径仍在使用。
 */
export function buildDocxOutline(
  container: HTMLElement,
  units: DocxStructureUnit[],
): DocxOutlineEntry[] {
  DOCX_OUTLINE_COUNTERS.clear();
  const entries: DocxOutlineEntry[] = [];
  const sorted = [...units].sort((a, b) => a.blockIndex - b.blockIndex);
  const headingUnits = sorted.filter((u) => {
    if (u.kind !== "heading") return false;
    const text = (u.heading?.runs ?? [])
      .map((r) => r.text ?? "")
      .join("")
      .trim();
    return text.length > 0;
  });
  const norm = (v: string) => v.replace(/\s+/g, " ").trim();

  // 候选：正文顶层段落 / 显式标题。docx-preview 对一部分 outlineLvl 段落写
  // `<span id="heading_N">` / `p.docx_headingN`，但并非所有段落都有标记（例如
  // 紧邻分页/书签丢失的章节标题）；因此对纯 p 也按「Rust 结构层非空标题文本
  // 顺序」匹配——匹配上才算大纲条目，TOC 的“文档控制 1”等带页码文本不会误入。
  const candidates = Array.from(
    container.querySelectorAll(
      "section.docx article h1, section.docx article h2, section.docx article h3, section.docx article h4, section.docx article h5, section.docx article h6, section.docx article p",
    ),
  ).filter((node): node is HTMLElement => {
    if (!(node instanceof HTMLElement)) return false;
    if (node.closest("table")) return false;
    // 只取 article 顶层块（嵌套列表项等不作为标题候选）。
    return node.parentElement?.tagName.toLowerCase() === "article";
  });

  let cursor = 0;
  candidates.forEach((node, idx) => {
    const text = norm(node.textContent ?? "");
    if (!text) return;
    let matched: DocxStructureUnit | undefined;
    const probeText = norm(
      (headingUnits[cursor]?.heading?.runs ?? [])
        .map((r) => r.text ?? "")
        .join(""),
    );
    if (cursor < headingUnits.length && probeText === text) {
      matched = headingUnits[cursor];
      cursor += 1;
    } else {
      // 向前找少量窗口，容忍偶发空标题 / 结构层与视觉层的小偏差。
      const limit = Math.min(headingUnits.length, cursor + 12);
      for (let i = cursor; i < limit; i += 1) {
        const uText = norm(
          (headingUnits[i].heading?.runs ?? [])
            .map((r) => r.text ?? "")
            .join(""),
        );
        if (uText === text) {
          matched = headingUnits[i];
          cursor = i + 1;
          break;
        }
      }
    }
    const tagMatch = /^h([1-6])$/.exec(node.tagName.toLowerCase());
    const classMatch = /heading([1-6])/i.exec(node.className || "");
    const explicitMarker =
      !!tagMatch ||
      !!classMatch ||
      !!node.querySelector('span[id^="heading_"]');
    if (!matched && !explicitMarker) return;
    let level = 1;
    if (matched) {
      level = matched.heading?.level ?? 1;
    } else if (tagMatch) {
      level = Number(tagMatch[1]);
    } else if (classMatch) {
      level = Number(classMatch[1]);
    }
    const key = matched ? matched.blockKey : `outline-${idx}`;
    node.setAttribute("data-docx-outline-key", key);
    // 标题色跟随主题（#3006）：源文档标题 run 常带内联 `color: black`（Word
    // 默认写入），深色主题下会被 markDocxThemeColors 提亮成灰，与正文无层级差。
    // 这里给标题节点与其带内联颜色的后代打标记，CSS 侧用 token 强制标题色。
    node.setAttribute("data-docx-heading", "true");
    for (const run of node.querySelectorAll("*")) {
      if (run instanceof HTMLElement && run.style.color) {
        run.setAttribute("data-docx-heading", "true");
      }
    }
    const number = headingNumber(node);
    entries.push({
      key,
      level: Math.max(1, Math.min(6, level)),
      text: number ? `${number} ${text}` : text,
    });
  });
  return entries;
}

/**
 * 渲染 docx 字节到容器（含净化 + 锚点）。
 *
 * @param bytes docx 原始字节（asset 直取）。
 * @param container 正文容器（docx-preview 会把 `<section>` 写进去）。
 * @param styleContainer 样式容器（docx-preview 把 `<style>` 写进去）。
 * @param units 结构单元（打锚点 + 表格版面用）；为空则跳过锚点。
 * @returns 写入的锚点数（0 = 未打）。
 */
export async function renderDocxToContainer(
  bytes: Uint8Array,
  container: HTMLElement,
  styleContainer: HTMLElement,
  units: DocxStructureUnit[],
  cachedStylesHtml?: string,
): Promise<number> {
  const docxPreview = await import("docx-preview");
  // #3464 真机取证探针：把 renderAsync（含分块让出）与 sanitize/enhance/anchors
  // 拆成两段，便于下次真机日志区分「残留同步渲染」与「后处理」。仅 DEV 输出。
  const renderStart = performance.now();
  await docxPreview.renderAsync(
    bytes as unknown as Blob,
    container,
    styleContainer,
    { ...RENDER_OPTIONS, ...(cachedStylesHtml ? { cachedStylesHtml } : {}) },
  );
  const renderMs = performance.now() - renderStart;
  // #3473：后处理改分块让出（sanitize 的图片/链接清理、表格版面、版面增强、
  // 主题色、锚点），每段 ≤12ms，避免 postMs 再形成 30–103ms 同步长任务。
  const postStart = performance.now();
  const sanitizeStart = performance.now();
  await sanitizeDocxDomChunked(container);
  const sanitizeMs = performance.now() - sanitizeStart;
  const tableStart = performance.now();
  await applyDocxTableInfoChunked(container, units);
  const tableMs = performance.now() - tableStart;
  const enhanceStart = performance.now();
  await enhanceDocxLayoutChunked(container);
  const enhanceMs = performance.now() - enhanceStart;
  const themeStart = performance.now();
  await markDocxThemeColorsChunked(container);
  const themeMs = performance.now() - themeStart;
  const anchorStart = performance.now();
  const anchors =
    units.length === 0 ? 0 : await applyDocxAnchorsChunked(container, units);
  const anchorMs = performance.now() - anchorStart;
  // #3519：目录行右对齐必须在 cacheSliceHtml 抓 HTML 之前跑，缺口才会随
  // innerHTML 序列化进缓存（命中重放无需重测）。
  alignDocxTocLines(container);
  const postMs = performance.now() - postStart;
  if (import.meta.env.DEV) {
    // #3500 真机取证：本片 blob: 图数量（Blob URL 通路生效的直接证据）。
    const blobImgs = collectBlobUrls(container).length;
    log.info("DocxRender", "[docx-perf] RENDER", {
      renderMs: Math.round(renderMs),
      sanitizeMs: Math.round(sanitizeMs),
      tableMs: Math.round(tableMs),
      enhanceMs: Math.round(enhanceMs),
      themeMs: Math.round(themeMs),
      anchorMs: Math.round(anchorMs),
      anchors,
      blobImgs,
      postMs: Math.round(postMs),
    });
  }
  return anchors;
}

/**
 * 渲染一个分片容器（viewer-stream-open #3088，1.2）。
 *
 * 与 `renderDocxToContainer` 同一管线（renderAsync → sanitize → 表格版面 →
 * 版面增强 → 主题色 → 锚点），差别只在：
 * - `sliceUnits` 必须是该片 `blockIndexStart / blockCount` 区间的结构单元，
 *   与片内 `<article>` 直子严格对位（复用 `unitsForSlice`）；
 * - 净化后补回 `data-slice`（DOMPurify `ALLOW_DATA_ATTR:false` 会清掉）。
 *
 * 调用方负责：容器已挂在 docx-body 内、片字节用后即释放。
 */
export async function renderDocxSlice(
  bytes: Uint8Array,
  container: HTMLElement,
  styleContainer: HTMLElement,
  sliceUnits: DocxStructureUnit[],
  sliceIndex: number,
  counterOffsets?: Record<string, number>,
  cachedStylesHtml?: string,
): Promise<number> {
  const anchors = await renderDocxToContainer(
    bytes,
    container,
    styleContainer,
    sliceUnits,
    cachedStylesHtml,
  );
  container.setAttribute("data-slice", String(sliceIndex));
  applySliceCounterOffsets(container, counterOffsets);
  // 渲染时结构单元已就绪：锚点已在 renderDocxToContainer 内写好，这里补标题
  // 定位 key + 标题色标记（D3 / P1-3，供 CSS scroll-margin / 标题 token）。
  markDocxHeadingNodes(container, sliceUnits);
  return anchors;
}

/**
 * #3500：图片懒加载 / 异步解码完成时通知宿主重排该片测量。
 *
 * docx-preview 对多数图会写 width/height 样式（几何稳定），但缺省尺寸的图在
 * 解码前高度为 0、解码后撑开 → 首帧延迟测量（mountSlice 的 scheduleSliceMeasure）
 * 拿到的几何偏小。这里给未解码的 `<img>` 挂一次性 load/error 监听，触发时派发
 * `docx-slice-img-load` 自定义事件；DocxViewer 在挂载后订阅一次即重排测量。
 * 监听器随 DOM 移除，无需清理；每图一次、有界。
 */
export function armDocxSliceImageLoad(container: HTMLElement): void {
  for (const img of Array.from(container.querySelectorAll("img"))) {
    if (img.complete) continue;
    const onLoad = (): void => {
      container.dispatchEvent(new CustomEvent("docx-slice-img-load"));
    };
    img.addEventListener("load", onLoad, { once: true });
    img.addEventListener("error", onLoad, { once: true });
  }
}

/**
 * 写每片编号起始偏移（D2 / P1-2）。
 *
 * docx-preview（`inWrapper:false`）把 `counter-reset` 写在 `:root`，跨片编号靠
 * DOM 顺序串联；视口虚拟化卸载远片后链断裂，编号从 1 重启。这里改为按片作用域：
 * 给片容器写 `.docx-slice[data-slice="${slice}"] { counter-reset: ... }`，在该容器
 * 子树内创建同名 counter 并遮蔽根级 counter，使每片独立恢复正确起始计数。
 * counter 名与 docx-preview 一致：`docx-num-{numId}-{lvl}`；key 为 `"{numId}-{lvl}"`。
 */
export function applySliceCounterOffsets(
  container: HTMLElement,
  counterOffsets?: Record<string, number>,
): void {
  if (!counterOffsets) return;
  const entries = Object.entries(counterOffsets);
  if (entries.length === 0) return;
  const slice = container.getAttribute("data-slice") ?? "0";
  const styleId = `docx-slice-counter-${slice}`;
  if (container.querySelector(`style[data-docx-counter="${styleId}"]`)) return;
  const style = document.createElement("style");
  style.setAttribute("data-docx-counter", styleId);
  const resets = entries
    .map(([key, offset]) => `docx-num-${key} ${Math.trunc(offset)}`)
    .join(" ");
  style.textContent = `.docx-slice[data-slice="${slice}"] { counter-reset: ${resets}; }`;
  container.appendChild(style);
}
