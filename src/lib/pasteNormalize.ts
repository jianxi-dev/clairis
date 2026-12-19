/**
 * 跨格式粘贴规范化（editor-feedback-1219 / 7.1，对账 #11）。
 *
 * 剪贴板来自 Word / 网页等富文本来源时，按目标文档面清洗与转换：
 * - markdown：text/html → 合法 Markdown 子集（粗/斜/删除线/下划线/行内代码/
 *   链接/列表/引用/标题/代码块），无 HTML 或解析失败回落纯文本；
 * - html：text/html → 安全 HTML 子集（剥 script/style/on* 属性/class/id/data-*）；
 * - plain：纯文本（去 BOM/零宽/NBSP/控制字符；缺 plain 时从 HTML 取文本）。
 *
 * 输入规模与遍历节点数有上限（1MB / 20000 节点），避免异常富文本导致卡死。
 */

export type PasteTarget = "markdown" | "html" | "plain";

export interface PastePayload {
  html?: string | null;
  plain?: string | null;
}

const MAX_INPUT_CHARS = 1_000_000;
const MAX_NODES = 20_000;

const DROP_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "object",
  "embed",
  "svg",
  "canvas",
  "link",
  "meta",
  "title",
  "head",
]);

const SAFE_HTML_TAGS = new Set([
  "p",
  "br",
  "div",
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "del",
  "code",
  "a",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "pre",
]);

function cleanPlain(input: string): string {
  return input
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200d\ufeff\u2060]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function cap(input: string): string {
  return input.length > MAX_INPUT_CHARS
    ? input.slice(0, MAX_INPUT_CHARS)
    : input;
}

function parseHtml(html: string): HTMLElement | null {
  if (typeof DOMParser === "undefined") return null;
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return doc.body;
  } catch {
    return null;
  }
}

function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href) return null;
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(href)) return href;
  if (/^[\w.-]+@[\w.-]+\.\w+$/.test(href)) return `mailto:${href}`;
  return null;
}

function isBlockTag(tag: string): boolean {
  return (
    tag === "p" ||
    tag === "div" ||
    tag === "section" ||
    tag === "article" ||
    tag === "header" ||
    tag === "footer" ||
    tag === "main" ||
    tag === "aside" ||
    tag === "blockquote" ||
    tag === "ul" ||
    tag === "ol" ||
    tag === "li" ||
    tag === "table" ||
    tag === "tr" ||
    tag === "td" ||
    tag === "th" ||
    /^h[1-6]$/.test(tag) ||
    tag === "pre"
  );
}

/** HTML → 纯文本（块级元素换行，br 换行）。 */
export function htmlToPlain(html: string): string {
  if (!html) return "";
  const body = parseHtml(html);
  if (!body) {
    return cleanPlain(
      html
        .replace(/<[^>]*>/g, " ")
        .replace(/[ \t]+/g, " ")
        .trim(),
    );
  }
  const out: string[] = [];
  let seen = 0;
  const visited = new Set<string>();
  const walk = (node: Node): void => {
    if (seen >= MAX_NODES) return;
    seen += 1;
    if (node.nodeType === 3) {
      out.push(node.nodeValue ?? "");
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tag)) return;
    if (tag === "br") {
      out.push("\n");
      return;
    }
    const id = (el as HTMLElement).getAttribute?.("data-cm-node-id");
    if (id) {
      if (visited.has(id)) return;
      visited.add(id);
    }
    const block = isBlockTag(tag);
    if (block) out.push("\n");
    const children = el.childNodes;
    let i = 0;
    while (i < children.length && seen < MAX_NODES) {
      walk(children[i]);
      i += 1;
    }
    if (block) out.push("\n");
  };
  walk(body);
  return cleanPlain(out.join(""))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToMarkdown(html: string): string {
  const body = parseHtml(html);
  if (!body) return "";
  const ctx = { seen: 0 };
  const walk = (node: Node, inPre = false): string => {
    if (ctx.seen >= MAX_NODES) return "";
    ctx.seen += 1;
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? "";
      if (inPre) return text;
      return text.replace(/\s+/g, " ");
    }
    if (node.nodeType !== 1) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tag)) return "";
    if (tag === "br") return "\n";
    if (tag === "img") {
      const alt = el.getAttribute("alt") ?? "";
      const src = el.getAttribute("src") ?? "";
      const href = safeHref(src);
      return href ? `![${alt}](${href})` : alt;
    }
    const kids = (inPreExtra = false): string => {
      const parts: string[] = [];
      const list = el.childNodes;
      for (let i = 0; i < list.length; i += 1) {
        if (ctx.seen >= MAX_NODES) break;
        parts.push(walk(list[i], inPre || inPreExtra));
      }
      return parts.join("");
    };
    if (tag === "strong" || tag === "b") {
      const inner = kids().trim();
      return inner ? `**${inner}**` : "";
    }
    if (tag === "em" || tag === "i") {
      const inner = kids().trim();
      return inner ? `*${inner}*` : "";
    }
    if (tag === "s" || tag === "del" || tag === "strike") {
      const inner = kids().trim();
      return inner ? `~~${inner}~~` : "";
    }
    if (tag === "u" || tag === "ins") {
      const inner = kids().trim();
      return inner ? `<u>${inner}</u>` : "";
    }
    if (tag === "code" && el.parentElement?.tagName.toLowerCase() !== "pre") {
      const inner = (el.textContent ?? "").replace(/`/g, "'");
      return inner ? `\`${inner}\`` : "";
    }
    if (tag === "pre") {
      const raw = cleanPlain(el.textContent ?? "").replace(/\n+$/, "");
      return raw ? `\n\n\`\`\`\n${raw}\n\`\`\`\n\n` : "";
    }
    if (tag === "a") {
      const inner = kids().trim();
      if (!inner) return "";
      const href = safeHref(el.getAttribute("href") ?? "");
      return href ? `[${inner}](${href})` : inner;
    }
    if (
      tag === "h1" ||
      tag === "h2" ||
      tag === "h3" ||
      tag === "h4" ||
      tag === "h5" ||
      tag === "h6"
    ) {
      const level = Number(tag[1]);
      const inner = kids().trim().replace(/\n+/g, " ");
      return inner ? `\n\n${"#".repeat(level)} ${inner}\n\n` : "";
    }
    if (tag === "blockquote") {
      const inner = kids().trim();
      if (!inner) return "";
      const lines = inner
        .split("\n")
        .map((l) => (l.trim() ? `> ${l.trim()}` : ">"))
        .join("\n");
      return `\n\n${lines}\n\n`;
    }
    if (tag === "ul" || tag === "ol") {
      const items: string[] = [];
      const liList = el.children;
      let n = 1;
      for (let i = 0; i < liList.length && ctx.seen < MAX_NODES; i += 1) {
        const li = liList[i];
        if (li.tagName.toLowerCase() !== "li") continue;
        const marker = tag === "ol" ? `${n}. ` : "- ";
        n += 1;
        const inner = walk(li, inPre).trim().replace(/\n+/g, "\n  ");
        items.push(`${marker}${inner}`);
      }
      return items.length ? `\n\n${items.join("\n")}\n\n` : "";
    }
    if (tag === "li") {
      const inner = kids().trim();
      return inner ? `- ${inner}\n` : "";
    }
    if (
      tag === "p" ||
      tag === "div" ||
      tag === "section" ||
      tag === "article" ||
      tag === "header" ||
      tag === "footer" ||
      tag === "main" ||
      tag === "aside"
    ) {
      const inner = kids().trim();
      return inner ? `\n\n${inner}\n\n` : "";
    }
    if (tag === "hr") return "\n\n---\n\n";
    if (tag === "td" || tag === "th") {
      const inner = kids().trim();
      return inner ? `${inner} ` : "";
    }
    if (tag === "tr") {
      const inner = kids().trim();
      return inner ? `${inner}\n` : "";
    }
    if (tag === "table") {
      const inner = kids().trim();
      return inner ? `\n\n${inner}\n\n` : "";
    }
    return kids();
  };
  return walk(body)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHtml(html: string): string {
  const body = parseHtml(html);
  if (!body) return escapeHtml(cleanPlain(html.replace(/<[^>]*>/g, "")));
  const out = document.createElement("div");
  let seen = 0;
  const clean = (node: Node, dest: Node): void => {
    if (seen >= MAX_NODES) return;
    seen += 1;
    if (node.nodeType === 3) {
      dest.appendChild(document.createTextNode(node.nodeValue ?? ""));
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (DROP_SUBTREE_TAGS.has(tag)) return;
    let target: Node = dest;
    if (SAFE_HTML_TAGS.has(tag)) {
      const clone = document.createElement(tag);
      if (tag === "a") {
        const href = safeHref(el.getAttribute("href") ?? "");
        if (href) clone.setAttribute("href", href);
      }
      dest.appendChild(clone);
      target = clone;
    }
    const list = el.childNodes;
    for (let i = 0; i < list.length && seen < MAX_NODES; i += 1) {
      clean(list[i], target);
    }
  };
  const list = body.childNodes;
  for (let i = 0; i < list.length && seen < MAX_NODES; i += 1) {
    clean(list[i], out);
  }
  return out.innerHTML;
}

export function normalizePastedText(
  payload: PastePayload,
  target: PasteTarget,
): string {
  const htmlRaw = cap(payload.html ?? "");
  const plainRaw = cap(payload.plain ?? "");

  if (target === "plain") {
    if (plainRaw) return cleanPlain(plainRaw);
    if (htmlRaw) return htmlToPlain(htmlRaw);
    return "";
  }
  if (target === "markdown") {
    if (htmlRaw.trim()) {
      const md = htmlToMarkdown(htmlRaw);
      if (md.trim()) return md;
    }
    if (plainRaw) return cleanPlain(plainRaw);
    if (htmlRaw) return htmlToPlain(htmlRaw);
    return "";
  }
  // html
  if (htmlRaw.trim()) {
    const safe = sanitizeHtml(htmlRaw);
    if (safe.trim()) return safe;
  }
  if (plainRaw) return escapeHtml(cleanPlain(plainRaw)).replace(/\n/g, "<br>");
  if (htmlRaw) return escapeHtml(htmlToPlain(htmlRaw));
  return "";
}
