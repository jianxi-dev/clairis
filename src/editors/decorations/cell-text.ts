/* GFM 管道表格单元格的文本工具（移植自 md-bundle
 * packages/editor/src/decorations/cell-text.ts，全量）。
 *
 * `sanitizeCellText` 压平文本，使其可安全放进单元格；`renderCellText`
 * 把单元格显示时用到的行内 markdown 子集渲染成 HTML，而原始 markdown
 * 始终是真相源。
 *
 * 工具条补全（change table-toolbar-complete）后，单元格文本里还允许三种
 * **精确形状**的原始 HTML / 语法：`<u>…</u>`、8 色 `mdb-color-*` span、
 * `$…$` 行内公式。它们与既有 `mdb-bg-*` 外层 span 同族：背景 span 在外，
 * 这三种在内。放行是整段白名单匹配（见 `ALLOWED_TAG_RE`），其余 HTML 一律
 * 转义。
 *
 * 为什么本文件自带 URL 策略而不调用 `renderMarkdown`
 * --------------------------------------------------------------------------
 * 单元格需要**仅行内**渲染：块级 `renderMarkdown` 会把输出包进 `<p>` /
 * 块级元素，破坏表格布局。下面的 scheme 白名单因此**镜像**渲染器 SSOT
 * （`packages/renderer/src/markdown.ts` 的 `DANGEROUS_URL_RE`），让两条路径
 * 对「哪些 URL 可以执行」达成一致。
 *
 * 依赖叶子：表格 widget（staging/render）与锚定插入菜单（commands）复用它，
 * 互不 import。
 */
import { isCapabilityEnabled } from "../../lib/capabilities";
import { renderMathHtml } from "../../lib/math";

/**
 * 压平文本，使其可安全放进 GFM 管道表格的单元格。
 *
 * 换行会开启新块、裸 `|` 会多出一列，两者都会让下次解析静默破坏表格结构，
 * 所以一律替换为空格：丢一个字符好过毁掉文档。
 */
export function sanitizeCellText(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, " ");
}

/**
 * 单元格背景约定（#328）。
 *
 * 单元格背景以「整个单元格文本被同一个原始 HTML span 包裹」的形式存在 markdown
 * 源码里，与文字色系统用的是同一族 span：
 *
 *   | <span class="mdb-bg-blue">hello</span> | ...
 *
 * 这样 markdown 仍是合法的 GFM 管道表格（不发明任何列/行语法），并复用已有的
 * `mdb-bg-*` 类，所以背景能跨重载存活、在预览里渲染。表格 widget 识别这个精确
 * 形状，把 `<td>`/`<th>` 本身上色，而不是把 span 标记显示出来。
 */
const BACKGROUND_SPAN_RE =
  /^<span class="(mdb-bg-(?:red|orange|yellow|green|cyan|blue|purple|gray|darkred|brown|olive|darkgreen|navy|indigo|slate))">([\s\S]*)<\/span>$/;

export interface ParsedCellBackground {
  /** `mdb-bg-*` span 类名。 */
  colorClass: string;
  /** 去掉 span 包裹后的可见文本。 */
  inner: string;
}

/** 解析「整个文本就是一个背景 span」的单元格；否则返回 null。 */
export function parseCellBackground(text: string): ParsedCellBackground | null {
  const match = BACKGROUND_SPAN_RE.exec(text);
  if (!match) return null;
  return { colorClass: match[1], inner: match[2] };
}

/** 剥掉背景 span 包裹，返回裸单元格文本。 */
export function stripCellBackground(text: string): string {
  return parseCellBackground(text)?.inner ?? text;
}

// ── 文字色 span（mdb-color-*）──────────────────────────────────────────────
// 与背景 span 同一族、同一精确形状：整段文本被**一个** `mdb-color-*` span
// 包裹。8 色与 `FONT_COLORS` 一致（红/橙/黄/绿/青/蓝/紫/灰）。

export const CELL_COLOR_CLASSES = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "gray",
] as const;

export type CellColor = (typeof CELL_COLOR_CLASSES)[number];

const COLOR_SPAN_RE = new RegExp(
  `^<span class="mdb-color-(${CELL_COLOR_CLASSES.join("|")})">([\\s\\S]*)</span>$`,
);

export interface ParsedCellColor {
  /** 色名（不含 `mdb-color-` 前缀）。 */
  color: CellColor;
  /** 去掉 span 包裹后的可见文本。 */
  inner: string;
}

/** 解析「整个文本就是一个文字色 span」的单元格；否则返回 null。 */
export function parseCellColor(text: string): ParsedCellColor | null {
  const match = COLOR_SPAN_RE.exec(text);
  if (!match) return null;
  return { color: match[1] as CellColor, inner: match[2] };
}

/** 剥掉文字色 span 包裹，返回裸单元格文本。 */
export function stripCellColor(text: string): string {
  return parseCellColor(text)?.inner ?? text;
}

/**
 * 行内公式（与预览 `mathInlineExtension` 同一条正则）：`$…$`，两侧非空白、
 * 不跨行、右侧不跟数字（规避 `$100` 货币写法）。不锚定首尾——与预览一样
 * 从任意位置起匹配。
 */
export const CELL_MATH_RE = /\$(?!\s)([^$\n]*?)(?<!\s)\$(?!\d)/;

/** 单元格文本是否整体是一个行内公式。 */
export function parseCellMath(text: string): string | null {
  const match = CELL_MATH_RE.exec(text);
  return match ? match[1] : null;
}

/** 下划线样式属性（正文 3.1 面板同款受控值域）：线型白名单、#hex 颜色，以及自绘线型取色用的 --u-color（#2461）。 */
export const U_STYLE_PART_RE =
  /^(?:text-decoration-style:(?:dashed|dotted|solid|double|wavy|hollow-dot|filled-dot|sketch-pencil|sketch-marker)|text-decoration-color:#[0-9a-fA-F]{3,8}|--u-color:#[0-9a-fA-F]{3,8})$/;

const UNDERLINE_NATIVE_STYLES = new Set([
  "solid",
  "dashed",
  "dotted",
  "double",
  "wavy",
]);

/** 自绘线型：无原生 text-decoration-style，靠 background/::after 画线（与正文同域）。 */
const UNDERLINE_CUSTOM_STYLES = new Set(
  ["hollow-dot", "filled-dot", "sketch-pencil", "sketch-marker"].filter(
    (value) => !UNDERLINE_NATIVE_STYLES.has(value),
  ),
);

/** 给 `<u style="…">` 开标签补 cm-underline-* 类（仅自绘线型）；原生线型原样。 */
function withUnderlineClass(openTag: string): string {
  const style = /text-decoration-style:\s*([\w-]+)/.exec(openTag)?.[1];
  if (!style || !UNDERLINE_CUSTOM_STYLES.has(style)) return openTag;
  // 已有同类 class（如从源码里读到的 `<u class="cm-underline-…">`）不重复添加。
  if (new RegExp(`\\bcm-underline-${style}\\b`).test(openTag)) return openTag;
  const existing = /\s+class="([^"]*)"/.exec(openTag);
  if (existing) {
    const merged = `${existing[1]} cm-underline-${style}`.trim();
    return openTag.replace(existing[0], ` class="${merged}"`);
  }
  return openTag.replace(/^<u\b/, `<u class="cm-underline-${style}"`);
}

/** 从 `<u ...>` 的属性串里取出受控 style 片段（忽略 class 等其它属性）。 */
function uStyleParts(attrs: string): string[] {
  const styleAttr = /\bstyle="([^"]*)"/.exec(attrs)?.[1] ?? "";
  return styleAttr
    .split(";")
    .map((part) => part.trim())
    .filter((part) => U_STYLE_PART_RE.test(part));
}

/** 单元格文本最外层 `<u>` 的精确形状（class 在前、仅受控 style，或全无属性）。 */
const CELL_U_RE =
  /^<u((?:\s+class="[^"]*")?(?:\s+style="[^"]*")?)>([\s\S]*)<\/u>$/;

/** 选区单元格下划线的当前态（面板选中态用）。 */
export interface CellUnderlineState {
  style?: string;
  color?: string;
}

/** 从任意 `<u …>` 开标签属性里抽线型 / 线色（嵌套与部分包裹都靠它）。 */
function underlineStyleFromAttrs(attrs: string): CellUnderlineState {
  return {
    style: /text-decoration-style:\s*([\w-]+)/.exec(attrs)?.[1] ?? "solid",
    color: /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(attrs)?.[1],
  };
}

/**
 * 读单元格**内层文本**的下划线线型 / 线色（面板选中态用）。
 *
 * 先看最外层 `<u>`（整格都是下划线的常见形状）；读不到再退回**任意深度**
 * 的第一个 `<u>`——用户文档里 `<u style="…"><br><br> 5 项内</u><br>容` 这类
 * 「部分文本 + `<br>`」的格子，外层不是 `<u>` 而是裸文本，只有内层 `<u>`，
 * 只认外层会读成「无下划线」，面板于是不显示任何选中态（第七轮反馈②）。
 */
export function readCellUnderlineStyle(inner: string): CellUnderlineState {
  const outer = CELL_U_RE.exec(inner);
  if (outer) return underlineStyleFromAttrs(outer[1] ?? "");
  const anyU = /<u\b([^>]*)>/.exec(inner);
  if (!anyU) return {};
  return underlineStyleFromAttrs(anyU[1] ?? "");
}

/**
 * 对单元格**内层文本**应用下划线线型 / 线色（选区胶囊写回用）。
 *
 * - `restore`：剥掉最外层 `<u>` 壳，保留内部文本（含内层标记）。
 * - 已有 `<u>`：按 `U_STYLE_PART_RE` 过滤既有属性后整体重写 style，线型 / 线色
 *   各自只留一条；`color` 同时写 `--u-color`（自绘线型取色，#2461）。
 * - 无 `<u>`：整段包一层 `<u>`（不制造嵌套），补 `cm-underline-*` 类。
 *
 * 返回的仍是**内层文本**——背景 span 由调用方（`parseCellBackground`）包回。
 */
export function applyCellUnderlineStyle(
  inner: string,
  patch: { style?: string; color?: string } | "restore",
): string {
  const match = CELL_U_RE.exec(inner);
  if (patch === "restore") {
    return match ? match[2] : inner;
  }
  if (match) {
    const parts = uStyleParts(match[1] ?? "");
    if (patch.style) {
      const kept = parts.filter(
        (part) => !part.startsWith("text-decoration-style:"),
      );
      kept.push(`text-decoration-style:${patch.style}`);
      parts.length = 0;
      parts.push(...kept);
    }
    if (patch.color) {
      const kept = parts.filter(
        (part) => !part.startsWith("text-decoration-color:"),
      );
      kept.push(`text-decoration-color:${patch.color}`);
      kept.push(`--u-color:${patch.color}`);
      parts.length = 0;
      parts.push(...kept);
    }
    const body = match[2];
    if (parts.length === 0) return body;
    const openTag = withUnderlineClass(`<u style="${parts.join(";")}">`);
    return `${openTag}${body}</u>`;
  }
  // 部分文本带 <u>（如 `<u style="…"><br><br> 5 项内</u><br>容`）：把 patch 合并到
  // **每一个** `<u>` 上，否则显示 / 序列化折叠嵌套时会以内层为准，刚设的线型 /
  // 线色被丢掉（第七轮反馈②）。合并后仍保留嵌套结构，由折叠逻辑统一成一条线。
  if (/<u\b/i.test(inner)) {
    return inner.replace(/<u\b([^>]*)>/gi, (openTag, attrs: string) => {
      const parts = uStyleParts(attrs ?? "");
      if (patch.style) {
        const kept = parts.filter(
          (part) => !part.startsWith("text-decoration-style:"),
        );
        kept.push(`text-decoration-style:${patch.style}`);
        parts.length = 0;
        parts.push(...kept);
      }
      if (patch.color) {
        const kept = parts.filter(
          (part) => !part.startsWith("text-decoration-color:"),
        );
        kept.push(`text-decoration-color:${patch.color}`);
        kept.push(`--u-color:${patch.color}`);
        parts.length = 0;
        parts.push(...kept);
      }
      if (parts.length === 0) return openTag;
      const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? "";
      const classAttr = cls ? ` class="${cls}"` : "";
      return withUnderlineClass(`<u${classAttr} style="${parts.join(";")}">`);
    });
  }
  const parts: string[] = [];
  if (patch.style) parts.push(`text-decoration-style:${patch.style}`);
  if (patch.color) {
    parts.push(`text-decoration-color:${patch.color}`);
    parts.push(`--u-color:${patch.color}`);
  }
  if (parts.length === 0) return inner;
  const openTag = withUnderlineClass(`<u style="${parts.join(";")}">`);
  return `${openTag}${inner}</u>`;
}

/**
 * 合并两层 `<u>` 的属性：外层优先（同名属性保留外层值），内层独有属性补入。
 * `class` 去重拼接，`style` 按 `属性名` 去重（外层胜出）。
 */
function mergeUnderlineAttrs(outer: string, inner: string): string {
  const parse = (raw: string): { cls: string[]; style: string[] } => {
    const cls = /class="([^"]*)"/.exec(raw)?.[1] ?? "";
    const style = /style="([^"]*)"/.exec(raw)?.[1] ?? "";
    return {
      cls: cls.split(/\s+/).filter(Boolean),
      style: style
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean),
    };
  };
  const a = parse(outer);
  const b = parse(inner);
  const style = [...a.style];
  for (const part of b.style) {
    const name = part.split(":")[0]!.trim().toLowerCase();
    if (!style.some((p) => p.split(":")[0]!.trim().toLowerCase() === name)) {
      style.push(part);
    }
  }
  const cls = [...a.cls];
  for (const c of b.cls) if (!cls.includes(c)) cls.push(c);
  let out = "";
  if (cls.length > 0) out += ` class="${cls.join(" ")}"`;
  if (style.length > 0) out += ` style="${style.join(";")}"`;
  return out;
}

/**
 * 折叠嵌套 `<u>`：内层 style 并入外层后剥掉内层壳，一种线型只画一条线。
 *
 * 用户文档里历史写入的 `<u style="A"><u style="B">…</u></u>` 会画两条线
 * （外层一条、内层一条）。显示态在此折叠成单条——不改写用户源码，只让
 * 渲染结果与「单层下划线」一致（序列化侧 `cellDomToMarkdown` 已有同样的
 * 折叠，两条路径同口径）。
 *
 * 任意深度：栈匹配开闭标签，弹出内层时把它的属性并入当前外层；被折叠的
 * 内层开 / 闭标签标记删除。折叠后按合并样式重算 `cm-underline-*` 类。
 */
function collapseNestedUnderlines(html: string): string {
  type Tok =
    | { kind: "text"; value: string; deleted: boolean }
    | { kind: "open"; attrs: string; deleted: boolean }
    | { kind: "close"; deleted: boolean };
  const toks: Tok[] = [];
  const re = /<u\b[^>]*>|<\/u>/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m.index > last) {
      toks.push({
        kind: "text",
        value: html.slice(last, m.index),
        deleted: false,
      });
    }
    if (m[0]![1] === "/") {
      toks.push({ kind: "close", deleted: false });
    } else {
      toks.push({
        kind: "open",
        attrs: m[0]!.slice(2, -1).trim(),
        deleted: false,
      });
    }
    last = m.index + m[0]!.length;
  }
  if (last < html.length) {
    toks.push({ kind: "text", value: html.slice(last), deleted: false });
  }

  const stack: number[] = [];
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i]!;
    if (t.kind === "open") {
      stack.push(i);
    } else if (t.kind === "close") {
      const top = stack.pop();
      if (top === undefined) continue;
      if (stack.length === 0) continue;
      const outerIdx = stack[stack.length - 1]!;
      const outer = toks[outerIdx] as {
        kind: "open";
        attrs: string;
        deleted: boolean;
      };
      const inner = toks[top] as {
        kind: "open";
        attrs: string;
        deleted: boolean;
      };
      outer.attrs = mergeUnderlineAttrs(outer.attrs, inner.attrs);
      inner.deleted = true;
      t.deleted = true;
    }
  }

  const folded = toks
    .filter((t) => !t.deleted)
    .map((t) => {
      if (t.kind === "text") return t.value;
      if (t.kind === "open") return `<u${t.attrs ? ` ${t.attrs}` : ""}>`;
      return "</u>";
    })
    .join("");

  // 折叠改变了外层样式，重算自绘线型类（内层可能带 class，外层样式可能变）。
  return folded.replace(/<u\b([^>]*)>/gi, (whole, attrs: string) => {
    const style = /text-decoration-style:\s*([\w-]+)/.exec(attrs)?.[1];
    const withoutClass = attrs.replace(/\s*class="[^"]*"/g, "").trim();
    if (!style || !UNDERLINE_CUSTOM_STYLES.has(style)) {
      return `<u${withoutClass ? ` ${withoutClass}` : ""}>`;
    }
    const rest = withoutClass ? ` ${withoutClass}` : "";
    return `<u class="cm-underline-${style}"${rest}>`;
  });
}

/**
 * 放行标签的开标签：`<u>`、带受控 style 的 `<u>`、带自绘线型 `cm-underline-*`
 * class 的 `<u>`（#2887：源码里存了 class 时必须放行，否则标签会被转义成可见
 * 文本、破坏列宽），以及 8 色 `mdb-color-*` span。
 */
const U_OPEN_CLASS = `\\s+class="cm-underline-(?:hollow-dot|filled-dot|sketch-pencil|sketch-marker)"`;
const U_OPEN_STYLE = `\\s+style="(?:${U_STYLE_PART_RE.source.slice(1, -1)})(?:;${U_STYLE_PART_RE.source.slice(1, -1)})*"`;
const ALLOWED_OPEN_RE = new RegExp(
  `^<(u(?:(?:${U_OPEN_CLASS})?(?:${U_OPEN_STYLE})?|(?:${U_OPEN_STYLE})?(?:${U_OPEN_CLASS})?)|span class="mdb-color-(?:red|orange|yellow|green|cyan|blue|purple|gray)")>`,
);

/** 与 `ALLOWED_OPEN_RE` 配对的闭标签。 */
function allowedCloseFor(open: string): string {
  return open.startsWith("u") ? "</u>" : "</span>";
}

/**
 * 把文本里**已平衡**的放行标签对整段槽出来，返回槽位文本与原始片段。
 *
 * 只有开闭标签精确配对、且内部不再含未配对放行标签的片段被槽出；内部内容
 * 递归处理（`<u>**b**</u>` 的 `**b**` 仍走强调）。任何不配对的放行标签留在
 * 原文里，随后被转义——所以 `<u><u>x</u></u>` 只有最内层被放行，外层转义。
 */
function slotAllowedTags(text: string, slots: string[]): string {
  let out = "";
  let cursor = 0;
  while (cursor < text.length) {
    const rest = text.slice(cursor);
    const open = ALLOWED_OPEN_RE.exec(rest);
    if (!open) {
      out += text[cursor];
      cursor += 1;
      continue;
    }
    const openTag = open[0];
    const closeTag = allowedCloseFor(open[1]);
    // 从开标签之后找**最近**的配对闭标签；中间若出现同族开标签则跳过
    // （那是嵌套，交给递归在内部处理）。
    let depth = 0;
    let end = -1;
    const scan = new RegExp(
      `<(?:u(?:\\s+(?:class|style)="[^"]*")*)|<span class="mdb-color-(?:red|orange|yellow|green|cyan|blue|purple|gray)">|<\\/u>|<\\/span>`,
      "g",
    );
    scan.lastIndex = open.index + openTag.length;
    let m: RegExpExecArray | null;
    while ((m = scan.exec(rest)) !== null) {
      const token = m[0];
      if (token === "</u>" || token === "</span>") {
        if (depth === 0) {
          end = m.index;
          break;
        }
        depth -= 1;
      } else {
        depth += 1;
      }
    }
    if (end < 0) {
      out += text[cursor];
      cursor += 1;
      continue;
    }
    const raw = rest.slice(open.index, end + closeTag.length);
    slots.push(raw);
    out += `${TAG_SLOT}${slots.length - 1}${TAG_SLOT}`;
    cursor += end + closeTag.length;
  }
  return out;
}

/** 放行标签的私用区槽位码点（与 URL/HIT 槽互不冲突）。 */
const TAG_SLOT = "\uE002";
/** 行内公式的私用区槽位码点。 */
const MATH_SLOT = "\uE003";

// ── URL scheme 白名单（镜像渲染器 SSOT）────────────────────────────────────
// 渲染器 `DANGEROUS_URL_RE` 会剥掉 `javascript:` / `vbscript:`；这里是编辑端
// 更严的镜像：**只有**下列 scheme（或没有 scheme）能到达 `href`。
const SAFE_SCHEMES = new Set(["http", "https", "mailto"]);
const URL_SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;

/**
 * 在 scheme 检查前丢掉所有空格与 C0 控制字符（码点 ≤ 0x20）。
 *
 * 浏览器解析 URL 前会剥掉这些字符，所以检查必须看到同一个字符串——否则
 * `java\nscript:` 会被当成无 scheme 的「相对」URL 而仍然执行。用码点而不是
 * 正则，源码里就不含控制字符。
 */
function stripControlsForSchemeCheck(url: string): string {
  let normalized = "";
  for (const char of url) {
    if (char.charCodeAt(0) > 0x20) normalized += char;
  }
  return normalized;
}

/** `url` 能否成为 `href`（白名单，绝不是黑名单）。 */
function isSafeHref(url: string): boolean {
  const scheme = URL_SCHEME_RE.exec(stripControlsForSchemeCheck(url))?.[1];
  if (!scheme) return true; // 无 scheme → 相对路径或片段
  return SAFE_SCHEMES.has(scheme.toLowerCase());
}

/**
 * 穿过行内转换仍然存活的哨兵，把链接目标槽出来。用私用区码点，不会与普通
 * 单元格文本冲突，也不会被强调/代码转换改写。第 4 步总会解析每个槽位。
 */
const URL_SLOT = "\uE000";

/**
 * 命中占位符用另一个私用区码点，避免与 URL 槽位（`URL_SLOT`）冲突：命中子串
 * 可能正好落在链接标签文字里，两种占位符同码点会让第 4 步的正则误吞。
 */
const HIT_SLOT = "\uE001";

/**
 * 把命中子串换成 `HIT_SLOT<index>HIT_SLOT` 占位符，原文存进 `slots`。
 *
 * 区间按 `from` 升序处理，重叠 / 越界 / 零宽区间直接丢弃（与正文
 * `searchHighlight` 字段的过滤同语义）。命中区间是 `text` 的局部坐标。
 */
function injectHitSlots(
  text: string,
  hits: CellHitRange[],
  slots: string[],
): string {
  if (hits.length === 0) return text;
  const sorted = [...hits]
    .filter((h) => h.from < h.to && h.from >= 0 && h.to <= text.length)
    .sort((a, b) => a.from - b.from);

  let out = "";
  let cursor = 0;
  for (const hit of sorted) {
    if (hit.from < cursor) continue;
    out += text.slice(cursor, hit.from);
    slots.push(text.slice(hit.from, hit.to));
    out += `${HIT_SLOT}${slots.length - 1}${HIT_SLOT}`;
    cursor = hit.to;
  }
  out += text.slice(cursor);
  return out;
}

/** 命中区间（`text` 内的局部字符坐标，`from < to`）。 */
export interface CellHitRange {
  from: number;
  to: number;
}

/** HTML 实体转义：安全边界，用于所有进入 HTML 的原文（含公式关闭分支的 tex）。 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 把单元格文本里的行内 markdown 渲染成 HTML。
 *
 * 表格 widget 用它显示格式化文本，同时保持原始 markdown 为真相源。处理
 * **bold**、*italic*、`code`、~~strike~~、[link](url)，以及工具条写的三种
 * 精确形状：`<u>…</u>`、8 色 `mdb-color-*` span、`$…$` 行内公式。其余 HTML
 * 一律转义。
 *
 * 顺序（D3）：命中先换成私用区占位符（偏移与 `inner` 对齐，必须在槽出前）→
 * 放行标签与公式整段槽出 → 转义 → URL 槽 → 强调 → 锚点 → 放行标签换回 →
 * 公式换回 → **最后**把命中占位符换回 `<mark>`。公式必须最后换回：tex 里的
 * `&`、`<` 已在转义步变成实体，且 KaTeX HTML 绝不能过强调正则。
 *
 * `hits` 给定时，落在文本内的命中子串包裹为 `<mark class="cm-search-hit">`
 * （与正文同一 token 对，见 `searchHighlight.ts`）。命中区间是 `text` 的局部
 * 坐标——调用方负责把文档偏移换算进来（背景 span 包裹会改变起点）。
 */
export function renderCellText(
  text: string,
  hits?: CellHitRange[],
  options?: { skipHitReemit?: boolean },
): string {
  const skipHitReemit = options?.skipHitReemit ?? false;
  const background = parseCellBackground(text);
  const inner = background ? background.inner : text;

  // 行内公式是原子结构：先扫出 `inner` 上的公式区间，命中若与公式重叠就整段
  // 丢弃（公式照常渲染，内部命中不高亮），避免命中抢占 `$…$` 让它漏渲染。
  const mathRegions: { start: number; end: number }[] = [];
  const mathScan = new RegExp(CELL_MATH_RE.source, "g");
  let mathFound: RegExpExecArray | null;
  while ((mathFound = mathScan.exec(inner)) !== null) {
    mathRegions.push({
      start: mathFound.index,
      end: mathFound.index + mathFound[0].length,
    });
    if (mathFound.index === mathScan.lastIndex) mathScan.lastIndex += 1;
  }
  const effectiveHits = (hits ?? []).filter((hit) =>
    mathRegions.every(
      (region) => hit.to <= region.start || hit.from >= region.end,
    ),
  );

  // 命中子串先换成私用区占位符（在转义前，偏移与 `inner` 对齐）。必须在槽出
  // 标签/公式**之前**注入：`hits` 是 `inner` 的局部坐标，若先槽出，短私用区
  // 槽位会让标签/公式之后的命中整体错位。
  const hitSlots: string[] = [];
  const marked = injectHitSlots(inner, effectiveHits, hitSlots);

  // 第 0 步：放行的原始标签与行内公式整段槽出（在转义前）。槽位是私用区码点，
  // 转义与强调都不碰；标签片段在换回时递归渲染其内部内容。
  const tagSlots: string[] = [];
  const mathSlots: string[] = [];
  const reserved = slotAllowedTags(marked, tagSlots).replace(
    new RegExp(CELL_MATH_RE.source, "g"),
    (match, tex: string) => {
      mathSlots.push(tex);
      return `${MATH_SLOT}${mathSlots.length - 1}${MATH_SLOT}`;
    },
  );

  // 第 1 步：转义 HTML 实体——安全边界。占位符是私用区码点，不受影响。
  // 单元格手动换行（3.1/#2215）：源码里的 `<br>` 是 GFM 单元格合法的行内换行，
  // 转义后再还原成真 `<br>`（否则显示成字面 `&lt;br&gt;`）。`<br>` 不可能出现在
  // 已槽出的标签/公式片段里（那些走私用区槽位，不经此替换）。
  const escaped = escapeHtml(reserved).replace(/&lt;br\s*\/?&gt;/gi, "<br>");

  // 第 2 步：在任何行内转换之前把链接目标槽出来。强调（`_…_`、`*…*`）不能
  // 改写 URL：`[x](https://a_b_c.com)` 保留字面下划线，路径里的 `*` 不会变成
  // `<em>`。
  const targets: string[] = [];
  const stashed = escaped.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    (_match, label: string, url: string) => {
      targets.push(url);
      return `[${label}](${URL_SLOT}${targets.length - 1}${URL_SLOT})`;
    },
  );

  // 第 3 步：对转义后、无 URL 的文本做 markdown 转换。替换串里的 HTML 标签
  // 是我们有意输出的。
  const rendered = stashed
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<em>$1</em>")
    .replace(/_([^_]+?)_/g, "<em>$1</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>");

  // 第 4 步：重新输出锚点，每个目标都过一遍 scheme 白名单。不安全的 scheme
  // （javascript:、vbscript:、data:、file: …）永远到不了 `href`：锚点被丢弃，
  // 标签文字保留。
  const anchored = rendered.replace(
    new RegExp(`\\[([^\\]]+)\\]\\(${URL_SLOT}(\\d+)${URL_SLOT}\\)`, "g"),
    (_match, label: string, index: string) => {
      const url = targets[Number(index)] ?? "";
      if (!isSafeHref(url)) return label;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    },
  );

  // 第 5 步：放行标签换回。内部内容递归走同一条渲染（`*…*` 等仍被强调），
  // 标签本身原样进 DOM——`<u>` / `mdb-color-*` 的精确形状不重组。递归必须
  // `skipHitReemit`：命中占位符属于外层坐标，不能在子串里被提前消费。
  const withTags = anchored.replace(
    new RegExp(`${TAG_SLOT}(\\d+)${TAG_SLOT}`, "g"),
    (_match, index: string) => {
      const raw = tagSlots[Number(index)] ?? "";
      const open = ALLOWED_OPEN_RE.exec(raw);
      if (!open) return raw;
      const close = allowedCloseFor(open[1]);
      const bodyStart = open[0].length;
      const bodyEnd = raw.length - close.length;
      const body = raw.slice(bodyStart, bodyEnd);
      // 自绘线型要补 cm-underline-* 类：单元格内没有正文 boldItalic 装饰，
      // 类必须在这里加，否则浏览器按 <u> 默认实线再画一条（额外白线）。
      const openTag = open[1].startsWith("u")
        ? withUnderlineClass(open[0])
        : open[0];
      return `${openTag}${renderCellText(body, undefined, {
        skipHitReemit: true,
      })}${close}`;
    },
  );

  // 第 6 步：行内公式换回。capability 关闭时输出原文 `$…$`；开启时用
  // `renderMathHtml` 生成 KaTeX HTML，绝不再过任何 markdown 正则。公式是原子：
  // 若命中落在公式内，tex 里会残留 HIT_SLOT 占位符，先剥掉再渲染，避免污染
  // tex 或泄漏私用区码点。
  //
  // KaTeX 外包 `<span class="mdb-math" data-tex>`：编辑态把公式当原子，
  // `data-tex` 是序列化回 `$…$` 的唯一真相源（见 `cellDomToMarkdown`）。
  const withMath = withTags.replace(
    new RegExp(`${MATH_SLOT}(\\d+)${MATH_SLOT}`, "g"),
    (_match, index: string) => {
      const tex = (mathSlots[Number(index)] ?? "").replace(
        /\uE001\d+\uE001/g,
        "",
      );
      if (!isCapabilityEnabled("math")) return `$${escapeHtml(tex)}$`;
      return `<span class="mdb-math" data-tex="${escapeHtml(tex)}">${renderMathHtml(tex, false)}</span>`;
    },
  );

  // 第 7 步：命中占位符**最后**换回标记（与正文 `cm-search-hit` 同一类、同一
  // token 对）。此时标签与公式都已就位，命中区间不会因槽位长短而错位。
  const collapsed = collapseNestedUnderlines(withMath);
  if (skipHitReemit) return collapsed;
  return collapsed.replace(
    new RegExp(`${HIT_SLOT}(\\d+)${HIT_SLOT}`, "g"),
    (_match, index: string) => {
      const raw = hitSlots[Number(index)] ?? "";
      return `<mark class="cm-search-hit">${escapeHtml(raw)}</mark>`;
    },
  );
}

// ── contenteditable → markdown 序列化（WYSIWYG 单元格编辑）────────────────────

/** 反解 HTML 实体（序列化时把渲染输出的实体还原成原文）。 */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** 序列化时是否保留该属性（只放行受控子集，其余一律丢弃）。 */
function isSafeAttr(value: string): string | null {
  return isSafeHref(value) ? value : null;
}

/**
 * `execCommand` 在 `styleWithCSS` 开启时给加粗 / 斜体 / 删除线产出
 * `<span style="font-weight:bold|700">` / `font-style:italic` /
 * `text-decoration:line-through`。返回对应 markdown 标记（`%` 是内容占位），
 * 无匹配返回 null。
 */
function styledSpanMark(el: HTMLElement): string | null {
  const style = el.getAttribute("style") ?? "";
  if (/font-weight:\s*(bold|700|600|800|900)\b/i.test(style)) return "**%**";
  if (/font-style:\s*italic\b/i.test(style)) return "*%*";
  if (/text-decoration(?:-line)?:\s*line-through\b/i.test(style))
    return "~~%~~";
  return null;
}

/**
 * 把 `renderCellText` 渲染出的单元格 DOM 序列化回受控 markdown 子集。
 *
 * 只产出白名单标记：`strong→**`、`em→*`、`del→~~`、`u→<u>`、`code→```、
 * `a→[text](href)`（仅安全 scheme）、`mdb-color-*`/`mdb-bg-*`→原 span、
 * `mdb-math`→`$data-tex$`（原子）。未知行内节点降级为纯文本；`<br>` 与块级
 * 边界降级为空格（单元格 markdown 不能含真换行）。`<script>`/`<img>` 等
 * 非白名单元素只取文本，标签永不存活。
 */
export function cellDomToMarkdown(root: HTMLElement): string {
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      // 剥掉换行占位用的零宽空格（`<br>\u200b`，仅为把光标放到 br 之后）。
      return decodeHtmlEntities(node.textContent ?? "").replace(/\u200b/g, "");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner = () => [...el.childNodes].map(walk).join("");

    if (tag === "br") return "<br>";
    if (tag === "strong" || tag === "b") return `**${inner()}**`;
    if (tag === "em" || tag === "i") return `*${inner()}*`;
    if (tag === "del" || tag === "s") return `~~${inner()}~~`;
    if (tag === "u") {
      // 下划线样式面板写出的 style / 自绘线型 class 透传（受控值域，其余丢弃）。
      const parts = (el.getAttribute("style") ?? "")
        .split(";")
        .map((part) => part.trim())
        .filter((part) => U_STYLE_PART_RE.test(part));
      const attrs = parts.length > 0 ? ` style="${parts.join(";")}"` : "";
      // 嵌套 `<u>` 折叠成单层：每层各画一条自绘线，序列化再渲染就多一条线。
      const body = inner().replace(/<\/?u\b[^>]*>/g, "");
      return `<u${attrs}>${body}</u>`;
    }
    if (tag === "code") {
      const math = el.querySelector<HTMLElement>(".mdb-math");
      if (math) {
        const tex = math.getAttribute("data-tex") ?? "";
        return `\`$${tex}$\``;
      }
      return `\`${el.textContent ?? ""}\``;
    }
    if (tag === "a") {
      const href = el.getAttribute("href") ?? "";
      const safe = isSafeAttr(href);
      const text = inner();
      return safe === null ? text : `[${text}](${safe})`;
    }
    if (tag === "span") {
      const cls = el.getAttribute("class") ?? "";
      if (cls.includes("mdb-math")) {
        const tex = el.getAttribute("data-tex") ?? "";
        return `$${tex}$`;
      }
      const color = CELL_COLOR_CLASSES.find((name) =>
        cls.split(/\s+/).includes(`mdb-color-${name}`),
      );
      if (color) return `<span class="mdb-color-${color}">${inner()}</span>`;
      const bg = cls.match(/\bmdb-bg-([a-z]+)\b/);
      if (bg) return `<span class="mdb-bg-${bg[1]}">${inner()}</span>`;
      // execCommand("bold"/"italic"/"strikeThrough") 在 styleWithCSS 开启时
      // 产出 `<span style="font-weight:bold|700">` 等（#21）。把它们映射回
      // markdown 标记，否则 WYSIWYG 单元格里的加粗会在序列化时丢失。
      const styled = styledSpanMark(el);
      if (styled) return styled.replace("%", inner());
      return inner();
    }
    if (tag === "mark") return inner();
    // 块级 / 未知元素：降级为文本，块边界用空格压平。
    return ` ${inner()} `;
  };

  const raw = [...root.childNodes].map(walk).join("");
  return sanitizeCellText(raw).replace(/ {2,}/g, " ").trim();
}
