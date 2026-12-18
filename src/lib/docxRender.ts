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
 */

import DOMPurify from "dompurify";
import { log } from "../utils/log";

/** 结构单元种类（与 Rust `DocxStructureKind` camelCase 对齐）。 */
export type DocxStructureKind = "paragraph" | "heading" | "table" | "list";

/** 顶层结构单元（与 Rust `DocxStructureUnit` camelCase 对齐；body 字段此处不需要）。 */
export interface DocxStructureUnit {
  kind: DocxStructureKind;
  headingPath: string[];
  blockIndex: number;
  contentHash: string;
  blockKey: string;
}

/** docx-preview 渲染选项（与 spike #2791 一致，另加安全项）。 */
const RENDER_OPTIONS = {
  inWrapper: false,
  experimental: true,
  useBase64URL: true,
  // 安全：不渲染 altChunk（外部 HTML 块）、不加载远程字体。
  renderAltChunks: false,
  ignoreFonts: true,
  // 页眉页脚可读（A-5.4）。
  renderHeaders: true,
  renderFooters: true,
} as const;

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
];

/** 判断 URL 是否为本地受控通路（data: / blob:）。 */
function isLocalAssetUrl(url: string): boolean {
  return /^data:/i.test(url) || /^blob:/i.test(url);
}

/**
 * 净化 docx-preview 生成的 DOM（原地修改 container）。
 *
 * - 先用 DOMPurify 白名单原地过一遍（禁 script / iframe / link / object /
 *   embed / style 标签与 on* 事件属性）；
 * - 再清 `img[src]` 非本地地址、`a[href]` 外链去 href。
 */
export function sanitizeDocxDom(container: HTMLElement): void {
  DOMPurify.sanitize(container, {
    IN_PLACE: true,
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
  });

  // 图片：只留 data: / blob: 本地通路，其余（http/https/asset/file 等）清 src。
  container.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (src && !isLocalAssetUrl(src)) {
      img.removeAttribute("src");
    }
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

/** 取 `<section class="docx">` 内 `<article>` 的直子节点（锚点对齐目标）。 */
export function docxArticleChildren(container: HTMLElement): HTMLElement[] {
  const section = container.querySelector("section.docx");
  const article = section?.querySelector("article") ?? container;
  return Array.from(article.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
}

/**
 * 按顶层序号对位打锚点。
 *
 * 返回写入的锚点数；块数不等时返回 0（不打锚点并告警）。
 */
export function applyDocxAnchors(
  container: HTMLElement,
  units: DocxStructureUnit[],
): number {
  const sorted = [...units].sort((a, b) => a.blockIndex - b.blockIndex);
  const children = docxArticleChildren(container);
  if (sorted.length !== children.length) {
    log.warn("DocxViewer", "docx 锚点跳过：DOM 顶层块数与结构单元数不等", {
      dom: children.length,
      units: sorted.length,
    });
    return 0;
  }
  children.forEach((el, i) => {
    el.setAttribute("data-biaoyue-anchor", sorted[i].blockKey);
  });
  return children.length;
}

/**
 * 渲染 docx 字节到容器（含净化 + 锚点）。
 *
 * @param bytes docx 原始字节（`read_file_base64` 解出）。
 * @param container 正文容器（docx-preview 会把 `<section>` 写进去）。
 * @param styleContainer 样式容器（docx-preview 把 `<style>` 写进去）。
 * @param units 结构单元（打锚点用）；为空则跳过锚点。
 * @returns 写入的锚点数（0 = 未打）。
 */
export async function renderDocxToContainer(
  bytes: Uint8Array,
  container: HTMLElement,
  styleContainer: HTMLElement,
  units: DocxStructureUnit[],
): Promise<number> {
  const docxPreview = await import("docx-preview");
  await docxPreview.renderAsync(
    bytes as unknown as Blob,
    container,
    styleContainer,
    { ...RENDER_OPTIONS },
  );
  sanitizeDocxDom(container);
  if (units.length === 0) return 0;
  return applyDocxAnchors(container, units);
}
