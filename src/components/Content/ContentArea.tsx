import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import {
  EditorState,
  Compartment,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { history, isolateHistory } from "@codemirror/commands";
import { EditorView, gutters, lineNumbers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import { javascript } from "@codemirror/lang-javascript";
import { yaml } from "@codemirror/lang-yaml";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../../stores/index";
import { isReadonlyPreviewKind } from "../../stores/index";
import { leafOfTab } from "../../lib/paneTree";
import { normalizePastedText } from "../../lib/pasteNormalize";
import { useEditorStore } from "../../stores/editorStore";
import {
  baseEditorExtensions,
  decorCompartment,
  fenceCodeLanguage,
  historyCompartment,
} from "../../editors/setup";
import {
  editorDecorations,
  type EditorDecorationsOptions,
  type FrontmatterHideOptions,
} from "../../editors/decorations";
import {
  bodyStartAfterBlankLines,
  findFrontmatterBlock,
  frontmatterSelectionFix,
} from "../../editors/decorations/frontmatterHide";
import { DPB_EMBED_CLASS } from "../../editors/decorations/docPropertyEmbed";
import { syncDomSelection } from "../../editors/domSelection";
import {
  EMPTY_IMAGE_ATTRIBUTES,
  parseImageAttributes,
  scanImageReference,
  writeImageAttributes,
  writeImageTitle,
  applyMediaWidthToText,
} from "../../editors/decorations/image";
import {
  closeImageCrop,
  confirmImageCrop,
  isImageCropActive,
  isImageCropActiveFor,
  openImageCrop,
} from "../../editors/decorations/imageCrop";
import {
  deselectImage,
  editSelectedImageCaption,
  getImageView,
} from "../../editors/decorations/imageToolbar";
import {
  blockAt,
  deleteBlock,
} from "../../editors/orchestration/toolbar-shared";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import {
  slashKeymap,
  setUserSlashCommands,
  setSlashPluginCommands,
  registerPickMediaFile,
  markdownDestination,
} from "../../editors/slash";
import { isTauriEnv } from "../../utils/tauri";
import {
  loadUserExtensions,
  loadPluginSlashCommands,
} from "../../editors/user-extensions";
import HtmlVisualEditor from "./HtmlVisualEditor";
import { horizontalToolbar } from "../../editors/orchestration/horizontal-toolbar";
import { floatingToolbar } from "../../editors/orchestration/floating-toolbar";
import { smartInput } from "../../editors/smart-input";
import { blockHandle } from "../../editors/orchestration/block-handle";
import {
  setEditorView,
  setActivePanel,
  setPanelScrollEl,
  getActiveEditorView,
  getEditorView,
  getLastAppliedRevision,
  setLastAppliedRevision,
} from "../../editors/editorRef";
import { diffContent } from "../../lib/syncDiff";
import {
  cancelContentSync,
  cancelContentSyncForPanel,
  flushTabContent,
  scheduleContentSync,
} from "../../editors/contentSync";
import { resolveScrollTarget } from "../../utils/scrollPosition";
import { pickMediaForDocument } from "../../lib/mediaPicker";
import { resolveDocMediaHref, resolveRelativeToDoc } from "../../lib/mediaUrl";
import { releasePreviewMediaSlots } from "./mediaSlotHydrate";
import {
  releaseEditMediaSlotsForPane,
  syncEditMediaSlots,
  minimizeForeignPreviewSources,
} from "../../editors/decorations/mediaSlot";
import { HEADING_FONT_STACK, HEADING_LEVELS } from "../../lib/headingFonts";
import { buildAssetUrl } from "../../renderers";
import { renderAllStatic } from "../../renderers/diagram/engine";
import { createPortal } from "react-dom";
import PreviewView from "./PreviewView";
import DocxViewer from "./DocxViewer";
import XlsxViewer from "./XlsxViewer";
import PptxViewer from "./PptxViewer";
import XmindViewer from "./XmindViewer";
import ExcalidrawViewer from "./ExcalidrawViewer";
import DrawioViewer from "./DrawioViewer";
import DocPropertyBar from "./DocPropertyBar";
import SearchReplacePanel from "./SearchReplacePanel";
import OutlineMenu from "./OutlineMenu";
import ReadingProgressInk from "./ReadingProgressInk";
import { useSearchFloatStore } from "../../stores/searchFloat";
import { useDocPropertyPanelStore } from "../../stores/docPropertyPanel";
import type { EditorMode, FileKind, Tab } from "../../types";

const langCompartment = new Compartment();
const lineNumbersCompartment = new Compartment();

/** 编辑态 mermaid 水合：把装饰 widget 里的源码块渲染成 SVG。
 *  走适配层的静态 `render()` 路径（design D4，无 ResizeObserver）；主题由
 *  CSS 变量驱动（D5），theme 参数仅为水合器签名保留，不再写 dataset。 */
function hydrateMermaid(
  root: HTMLElement,
  _theme: "dark" | "light",
): Promise<void> {
  return renderAllStatic(root);
}

/** 剪贴板图片粘贴上限：超过就不读进内存，直接提示。 */
const PASTED_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

function baseNameOf(name: string): string {
  const parts = name.split(/[\\/]/);
  return parts[parts.length - 1] || name;
}

/** ArrayBuffer → base64：分块拼接，避免大文件一次性展开爆栈。 */
function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 粘贴上下文：全部经 ref / 回调读取。编辑器只创建一次，闭包不能停在创建
 * 那一刻的页签路径与模式上。
 */
interface PasteContext {
  getDocPath: () => string | null;
  isMarkdownEdit: () => boolean;
  isViewAlive: () => boolean;
  showNotice: (message: string) => void;
}

/**
 * 粘贴剪贴板图片：导入文档同级 `assets/` 并插入 `![name](assets/...)`。
 *
 * 返回 true 表示已处理（CM6 不再走默认粘贴）。文本剪贴板、非 Tauri、非
 * markdown 编辑态一律返回 false，交回默认行为。
 */
function handlePaste(
  view: EditorView,
  event: ClipboardEvent,
  ctx: PasteContext,
): boolean {
  if (!ctx.isMarkdownEdit()) return false;
  const data = event.clipboardData;
  if (!data) return false;
  const images: File[] = [];
  for (let i = 0; i < data.files.length; i++) {
    const file = data.files[i];
    if (file.type.startsWith("image/")) images.push(file);
  }
  if (images.length > 0) {
    if (!isTauriEnv()) return false;
    event.preventDefault();
    const file = images[0];
    if (file.size > PASTED_IMAGE_MAX_BYTES) {
      ctx.showNotice("图片超过 20MB，未插入。");
      return true;
    }
    const docPath = ctx.getDocPath();
    if (!docPath) {
      ctx.showNotice("文档尚未保存，无法插入图片。");
      return true;
    }
    const suggestedName = file.name.trim() || "pasted-image.png";
    void file
      .arrayBuffer()
      .then((buffer) => bufferToBase64(buffer))
      .then((base64) =>
        invoke<{ path: string; name: string }>("import_media_bytes", {
          docPath,
          base64,
          suggestedName,
        }),
      )
      .then((imported) => {
        if (!ctx.isViewAlive()) return;
        const alt = baseNameOf(suggestedName);
        const ref = `![${alt}](${markdownDestination(imported.name)})`;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: ref },
          selection: { anchor: from + ref.length },
        });
        if (images.length > 1) {
          ctx.showNotice(`已忽略其余 ${images.length - 1} 张图片。`);
        }
      })
      .catch((err: unknown) => {
        ctx.showNotice(`图片插入失败：${String(err)}`);
      });
    return true;
  }
  // 文本 / 富文本粘贴（#2882）：按目标文档 markdown 规范化，不外露原始 HTML 标签、
  // 不把源格式符号原样带入（脚本/样式丢弃，常见语义转成合法 Markdown）。
  const html = data.getData("text/html");
  const plain = data.getData("text/plain");
  if (!html && !plain) return false;
  event.preventDefault();
  const insert = normalizePastedText({ html, plain }, "markdown");
  if (!insert) return true;
  const { from, to } = view.state.selection.main;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
  });
  return true;
}

/**
 * 编辑态装饰选项（按 ContentArea 实例构造）。
 *
 * 分屏下两个 ContentArea 同时渲染，模块级单份选项会被最后渲染的那格覆盖：
 * 另一格的图片 / 视频相对引用按**对方的文档目录**解析，资产 404、视频报
 * 错编码（真机日志：`Desktop/assets` 与 `Downloads/assets` 交替注册）。
 * 故选项必须按实例绑定：`getDocPath` 读该格自己的 `tabPathRef`，
 * `showNotice` 是该格自己的提示出口，且一律在**调用时**取当前值（不烘闭包）。
 */
function makeEditorDecorationOptions(
  getDocPath: () => string | null,
  showNotice: (message: string) => void,
): EditorDecorationsOptions {
  return {
    hydrateMermaid,
    // 媒体选择器按视图注册：嵌套在分栏 / 高亮块里的子编辑器是独立 EditorView，
    // 容器打开它时用同一个回调注册（见 decorations/index.ts 的 pickMediaFile）。
    pickMediaFile: () => pickMediaForDocument(getDocPath()),
    resolveImage: (path) => resolveDocMediaHref(path, getDocPath()),
    resolveEmbed: (path) => {
      const docPath = getDocPath();
      const absolute = docPath ? resolveRelativeToDoc(path, docPath) : null;
      if (absolute) {
        return { url: buildAssetUrl(absolute), filePath: absolute, docPath };
      }
      const clean = path.trim();
      if (/^https?:\/\//i.test(clean)) {
        return { url: clean, filePath: null, docPath };
      }
      return null;
    },
    onImageAi: (path, alt) => {
      const ai = useAiEntryStore.getState();
      ai.setInput(`请处理图片：${path}${alt ? `（${alt}）` : ""}`);
      ai.openOverlay();
    },
    onImageAlign: (from, align) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      const ref = scanImageReference(view.state.doc.toString(), from);
      if (!ref) return;
      const attrs =
        ref.attrText !== null
          ? parseImageAttributes(ref.attrText)
          : { ...EMPTY_IMAGE_ATTRIBUTES };
      attrs.align = align === "center" ? null : align;
      writeImageAttributes(view, from, attrs);
    },
    onImageCopy: (from) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      const text = view.state.doc.toString();
      const ref = scanImageReference(text, from);
      if (!ref) {
        return;
      }
      void navigator.clipboard?.writeText(
        text.slice(from, ref.attrEnd ?? ref.end),
      );
    },
    onImageCut: (from) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      const text = view.state.doc.toString();
      const ref = scanImageReference(text, from);
      if (ref) {
        void navigator.clipboard?.writeText(
          text.slice(from, ref.attrEnd ?? ref.end),
        );
      }
      const block = blockAt(view, from);
      if (block) deleteBlock(view, block);
    },
    onImageDelete: (from) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      const block = blockAt(view, from);
      if (block) deleteBlock(view, block);
    },
    onImageComment: () => {
      editSelectedImageCaption();
    },
    onImageSetTitle: (from, title) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      writeImageTitle(view, from, title);
    },
    onImageReset: (from) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      const text = view.state.doc.toString();
      const ref = scanImageReference(text, from);
      if (!ref) return;
      const attrs =
        ref.attrText !== null
          ? parseImageAttributes(ref.attrText)
          : { ...EMPTY_IMAGE_ATTRIBUTES };
      if (!attrs.crop) return;
      const img = document.querySelector<HTMLImageElement>(
        `.cm-image-widget[data-image-from="${from}"] img`,
      );
      const natW = img?.naturalWidth ?? 0;
      const natH = img?.naturalHeight ?? 0;
      if (!natW || !natH) return;
      const [, , cw, ch] = attrs.crop;
      const scaleX = (attrs.width ?? cw) / cw;
      const scaleY = (attrs.height ?? ch) / ch;
      const next = {
        ...attrs,
        crop: null,
        width: Math.max(1, Math.round(natW * scaleX)),
        height: Math.max(1, Math.round(natH * scaleY)),
      };
      writeImageAttributes(view, from, next);
    },
    onImageCrop: (from) => {
      const view = getImageView() ?? getActiveEditorView();
      if (!view) return;
      // 同一张图再点裁剪 = 确认当前矩形并退出（未拖动视同取消）；
      // 别的图上还挂着裁剪框时先收掉（不写回），再给这张开——否则点击会落到
      // 「确认那张旧框」上，表现为第二张图点了没有任何反应。
      if (isImageCropActiveFor(from)) {
        confirmImageCrop();
        return;
      }
      if (isImageCropActive()) closeImageCrop();
      const text = view.state.doc.toString();
      const ref = scanImageReference(text, from);
      if (!ref) {
        return;
      }
      const attrs =
        ref.attrText !== null
          ? parseImageAttributes(ref.attrText)
          : { ...EMPTY_IMAGE_ATTRIBUTES };
      const src = resolveDocMediaHref(ref.path, getDocPath());
      if (!src) {
        showNotice("图片地址无法解析，暂不能裁剪");
        return;
      }
      openImageCrop({
        crop: attrs.crop,
        from,
        onConfirm: (rect, display) => {
          const current = getImageView() ?? getActiveEditorView();
          if (!current) return;
          const docText = current.state.doc.toString();
          const latest = scanImageReference(docText, from);
          if (!latest) return;
          const next =
            latest.attrText !== null
              ? parseImageAttributes(latest.attrText)
              : { ...EMPTY_IMAGE_ATTRIBUTES };
          // WebKit 在可编辑 DOM 变更后会「reveal 选区」：此刻选区还在图片行首
          //（行顶可能已滚出视口上方），整篇文档会跳向顶部。先把选区挪到属性块
          // 结尾（图片行底部、必然可见），reveal 落点可见 = 不滚。
          const anchor = Math.min(latest.end, docText.length);
          if (current.state.selection.main.anchor !== anchor) {
            current.dispatch({
              selection: { anchor },
              scrollIntoView: false,
            });
          }
          if (rect) {
            // width/height 一律写回可见裁剪显示尺寸：渲染走同步 width/w 路径，
            // 确认前后与二次裁剪使用同一缩放（不写回会按容器重新夹持，内容放大）。
            next.crop = rect;
            next.width = Math.max(1, Math.round(display.width));
            next.height = Math.max(1, Math.round(display.height));
          } else {
            // 拖回整图：恢复整图显示宽高（缩放不变），crop 移除。
            next.crop = null;
            next.width = Math.max(1, Math.round(display.fullWidth));
            next.height = Math.max(1, Math.round(display.fullHeight));
          }
          writeImageAttributes(current, from, next);
          // 裁剪是一次完成型操作：收工即退出选中态，收掉缩放把手/角点/描述行，
          // 避免被误认为「遗留的裁剪标识」。
          deselectImage();
          // WKWebView 会把刚移除的裁剪图层留成鬼影（真机截图：图片上下边中部
          // 黑色短横线）。重建后的 widget 是新节点，visibility 闪一帧与滚动回弹
          // 都不重绘内容瓦片；filter 变更才强制 GPU 重新栅格化整个子树。
          const fresh = document.querySelector<HTMLElement>(
            `.cm-image-widget[data-image-from="${from}"] .image-crop-window`,
          );
          if (fresh) {
            fresh.style.filter = "blur(0px)";
            requestAnimationFrame(() => {
              if (fresh.isConnected) fresh.style.filter = "";
            });
          }
        },
      });
    },
  };
}

/**
 * 当前模式下应装入的装饰。
 *
 * 编辑器容器可能在分栏/整屏/布局恢复时重建，而 `decorCompartment` 只有先
 * 出现在 EditorState 里，之后的 `reconfigure` 才有效。创建 state 与模式切换
 * 共用这一份定义，重建的 view 不会再退化成源码（#564）。
 */
function decorationsForMode(
  mode: EditorMode,
  kind: FileKind,
  frontmatterHide: FrontmatterHideOptions | null,
  panelId?: string,
  decorationOptions?: EditorDecorationsOptions,
): Extension[] {
  if (kind !== "markdown") return [];
  if (mode === "source") return [floatingToolbar()];
  if (mode === "edit") {
    return [
      editorDecorations({
        ...decorationOptions,
        frontmatterHide,
        paneId: panelId ?? "",
      }),
      floatingToolbar(true),
    ];
  }
  return [];
}

/** 纯文本 / 脚本（代码）文件集合，与 PreviewView 的 `PLAIN_TEXT_KINDS` 同源。 */
const LINE_NUMBER_KINDS: FileKind[] = [
  "text",
  "css",
  "python",
  "json",
  "javascript",
  "yaml",
  "csv",
];

/**
 * 行号隔层内容（#858 / design D15）。
 *
 * 仅纯文本 / 脚本（代码）文件的**编辑态**装行号；Markdown 编辑态遵守 E-8
 * 「无行号槽」，永远不装。一个面板只有一个 EditorView，切页签 / 切模式时
 * 由下方 effect `reconfigure`，不销毁重建。
 */
function lineNumbersForMode(mode: EditorMode, kind: FileKind): Extension[] {
  if (mode !== "edit" || !LINE_NUMBER_KINDS.includes(kind)) return [];
  // fixed:false 清掉 CM6 内联的 position:sticky，让行号槽按正文列左缘绝对定位（#920 / D8）。
  return [gutters({ fixed: false }), lineNumbers()];
}

function createLanguageExtension(kind: FileKind) {
  switch (kind) {
    case "markdown":
      // 装饰由 `decorationsForMode` 单独装入：语言包只负责语法与输入辅助，
      // 避免源码模式先被语言重配置塞进整套装饰再撤回。
      return [
        markdown({ base: markdownLanguage, codeLanguages: fenceCodeLanguage }),
        smartInput(),
        slashKeymap(),
        blockHandle(),
      ];
    case "html":
      return [html(), horizontalToolbar({ language: "html" })];
    case "css":
      return [css(), horizontalToolbar({ language: "css" })];
    case "python":
      return [python(), horizontalToolbar({ language: "python" })];
    case "json":
      return [json(), horizontalToolbar({ language: "json" })];
    case "javascript":
      return [
        javascript({ typescript: true }),
        horizontalToolbar({ language: "javascript" }),
      ];
    case "yaml":
      return [yaml(), horizontalToolbar({ language: "yaml" })];
    default:
      // 纯文本 / CSV：选区工具条只保留「复制」（#921）。
      return [horizontalToolbar({ copyOnly: true })];
  }
}

/** 模式切换的内容锚：取滚动容器顶部可见块的文本前 40 字。 */
const SCROLL_ANCHOR_BLOCK_SELECTOR =
  "h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,table,ul,ol";

/** 从 markdown 行里取纯文本片段；纯图片/空行返回空串。 */
function plainTextOfMarkdownLine(raw: string): string {
  const cleaned = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // 图片整段去掉
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // 链接保留文字
    .replace(/[#>*_`~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 4 ? cleaned : "";
}

/**
 * 读当前滚动容器内可见媒体占位的锚点（round-11）。
 *
 * 编辑态占位 `.cm-media-widget`、预览态 `.preview-media-slot` 都带
 * `data-media-slot`+`data-media-from`。取与滚动视口相交的第一个（或最靠近
 * 顶部的）占位，记 `{ from, screenY }`，供跨模式恢复时把同一视频块摆回
 * 原屏幕位置——避免「预览→编辑画面下漂」。
 */
function readMediaAnchor(
  el: HTMLElement,
): { from: string; screenY: number } | null {
  const viewport = el.getBoundingClientRect();
  const slots = el.querySelectorAll<HTMLElement>(
    "[data-media-slot][data-media-from]",
  );
  let best: { from: string; screenY: number } | null = null;
  for (const slot of slots) {
    const r = slot.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    // 只认与滚动视口相交的占位（滚出视口的不作为锚）。
    if (r.bottom <= viewport.top + 1 || r.top >= viewport.bottom - 1) continue;
    const from = slot.getAttribute("data-media-from") ?? "";
    if (!best || r.top < best.screenY) {
      best = { from, screenY: r.top };
    }
  }
  return best;
}

function readScrollTextAnchor(
  el: HTMLElement,
  view: EditorView | null,
): string | null {
  if (el.classList.contains("cm-scroller")) {
    if (!view) return null;
    const doc = view.state.doc;
    // 顶部常是空段落/空行：向下最多 6 行找第一段非空文本作为锚。
    let lineNo = doc.lineAt(
      view.lineBlockAtHeight(el.scrollTop + 2).from,
    ).number;
    for (let i = 0; i < 8 && lineNo <= doc.lines; i += 1, lineNo += 1) {
      // 纯图片/分隔线行在预览里没有对应文本，跳过继续找可匹配的段落。
      const text = plainTextOfMarkdownLine(doc.line(lineNo).text);
      if (text) return text.slice(0, 40);
    }
    return null;
  }
  const top = el.getBoundingClientRect().top;
  const blocks = el.querySelectorAll<HTMLElement>(SCROLL_ANCHOR_BLOCK_SELECTOR);
  for (const b of blocks) {
    const r = b.getBoundingClientRect();
    if (r.bottom <= top + 1) continue;
    const text = (b.textContent ?? "").trim();
    if (text) return text.slice(0, 40);
  }
  return null;
}

/**
 * 在布局就绪后恢复滚动位置（#1678）：WKWebView 从 display:none 切回时，
 * scrollHeight 在若干帧内仍是 0/旧值，此时设 scrollTop 会被夹成 0（真机
 * 「预览切编辑跳到文档顶部」）。每帧检查内容已测量后再落位，成功即停，
 * 最多等 1200ms；期间用户操作立即放弃。
 */
function restoreScrollWhenReady(
  scroller: HTMLElement,
  target: number,
  opts?: { untilPos?: () => number },
): void {
  const startedAt = performance.now();
  let cancelled = false;
  const cancel = (): void => {
    cancelled = true;
  };
  scroller.addEventListener("wheel", cancel, { passive: true, once: true });
  scroller.addEventListener("touchstart", cancel, {
    passive: true,
    once: true,
  });
  document.addEventListener("pointerdown", cancel, {
    passive: true,
    capture: true,
    once: true,
  });
  const tick = (): void => {
    if (cancelled || !scroller.isConnected) return;
    const want = Math.max(0, opts?.untilPos ? opts.untilPos() : target);
    // 容器必须「容得下」目标位置才落位：切换瞬间内容会短暂塌陷（真机日志
    // content-scroll 7487 → 767），此时设 scrollTop 会被夹成 0，造成「先跳到
    // 顶部再回位」。等高度恢复后立刻落位，成功即停。
    const capacity = scroller.scrollHeight - scroller.clientHeight;
    if (capacity >= want) {
      scroller.scrollTop = want;
      if (Math.abs(scroller.scrollTop - want) <= 2) return;
    }
    if (performance.now() - startedAt < 1200) requestAnimationFrame(tick);
    else scroller.scrollTop = Math.max(0, want);
  };
  requestAnimationFrame(tick);
}

/**
 * 查看器页签 keep-alive 上限（每面板最近访问的 N 个查看器页签，按 LRU 淘汰）。
 * #3203：4 → 6。docx / image 免淘汰后只剩 2 槽，pptx/md 互挤重挂（切回 ~10s）；
 * 6 = docx + image + 4 个 LRU 槽。
 */
const KEEP_ALIVE_VIEWER_MAX = 6;
/** 重型文档查看器（DOM 体量可达 19 万节点）另限最多保活 2 个，防内存叠加超预算。 */
const KEEP_ALIVE_HEAVY_MAX = 2;
const HEAVY_VIEWER_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([
  "docx",
  "xlsx",
  "pptx",
]);
/** 恒走只读查看器组件的页签类型（与预览/编辑模式无关）。 */
const ALWAYS_VIEWER_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([
  "docx",
  "xlsx",
  "pptx",
  "xmind",
  "excalidraw",
  "drawio",
  "vsdx",
]);
/** 不做 keep-alive 的页签类型：媒体播放器状态在全局 host，重建极轻；browser 由 BrowserView 承载。 */
const EPHEMERAL_VIEWER_KINDS: ReadonlySet<FileKind> = new Set<FileKind>([
  "video",
  "audio",
  "browser",
]);

/** 当前页签此刻是否正在渲染其查看器（决定它能否进入 keep-alive 列表 / 是否显示）。 */
function rendersViewerFor(tab: Tab, mode: EditorMode): boolean {
  if (EPHEMERAL_VIEWER_KINDS.has(tab.fileKind)) return false;
  if (ALWAYS_VIEWER_KINDS.has(tab.fileKind)) return true;
  return mode === "preview";
}

interface ContentAreaProps {
  panelId?: string;
  /** Override which tab to show (for split panels) */
  tabOverride?: Tab | null;
  /** Override editor mode (for split panels) */
  modeOverride?: EditorMode;
}

function ContentArea({
  panelId = "main",
  tabOverride,
  modeOverride,
}: ContentAreaProps) {
  const activeTabId = useStore((s) => s.activeTabId);
  const tabs = useStore((s) => s.tabs);
  const readingMode = useStore((s) => s.readingMode);
  const activeTab = activeTabId ? tabs[activeTabId] : null;

  // tabOverride for split panels, otherwise use activeTab
  const tab = tabOverride !== undefined ? tabOverride : activeTab;
  const editorMode = isReadonlyPreviewKind(tab?.fileKind ?? "text")
    ? "preview"
    : modeOverride || (activeTab?.editorMode ?? "preview");

  // ── 查看器页签 keep-alive（#3115）──────────────────────────────────
  // 预览树/重查看器按「已访问页签」常驻挂载：非活动 display:none（关页签 / 移出
  // 本面板 / 超出 LRU 才卸载），活动时 display:contents 保持原布局与 CSS
  // 选择器语义。切页签不再重新解码图片 / 重载 HTML iframe / 重算 markdown /
  // 重新解析 docx。与仓库「模式切换不 remount」同一思路。
  const paneRoot = useStore((s) => s.paneRoot);
  const splitDirection = useStore((s) => s.splitDirection);
  const splitTabIds = useStore((s) => s.splitTabIds);
  // 最近访问顺序存 ref（同步推导，不需 effect/setState 二次渲染）：每次渲染
  // 按「仍归本面板且有该页签 → 活跃查看器页签移到末尾 → 超上限淘汰最旧」重算。
  const keptViewerIdsRef = useRef<string[]>([]);
  const tabOwnedByPanel = (tabId: string): boolean => {
    if (!tabs[tabId]) return false;
    if (splitDirection) {
      if (panelId === "split") return splitTabIds.includes(tabId);
      if (panelId === "main") return !splitTabIds.includes(tabId);
    }
    const leaf = leafOfTab(paneRoot, tabId);
    return leaf ? leaf.id === panelId : false;
  };
  const activeViewerTabId =
    tab && rendersViewerFor(tab, editorMode) ? tab.id : null;
  // LRU 顺序（最新活跃在末尾）只用于淘汰决策；渲染顺序必须稳定（插入顺序）——
  // 否则切页签时 active 被挪到末尾，React 会移动含 iframe 的 keyed wrapper 节点，
  // iframe 重载丢失画布内容（drawio 编辑态切页签回来空白，drawio-editing-feedback 5.1）。
  const lruKeptIds = keptViewerIdsRef.current.filter((id) =>
    tabOwnedByPanel(id),
  );
  if (activeViewerTabId) {
    const at = lruKeptIds.indexOf(activeViewerTabId);
    if (at >= 0) lruKeptIds.splice(at, 1);
    lruKeptIds.push(activeViewerTabId);
  }
  // #3199/#3201：docx 重挂 = 19 万节点重建（回首页 + 重挂抖动），图片层重挂 =
  // 占位 + 预览/全图解码窗口——两者都免 LRU 淘汰。优先挤最旧的轻量查看器
  // （md 预览等），没有轻量可挤时才挤非 docx 的重型（xlsx/pptx 等）；docx 与
  // image 只受各自专用上限约束。
  while (lruKeptIds.length > KEEP_ALIVE_VIEWER_MAX) {
    let idx = lruKeptIds.findIndex((id) => {
      const kind = tabs[id]?.fileKind;
      return kind !== "docx" && kind !== "image";
    });
    if (idx < 0) {
      idx = lruKeptIds.findIndex((id) => tabs[id]?.fileKind !== "docx");
    }
    if (idx < 0) break;
    lruKeptIds.splice(idx, 1);
  }
  // 重型查看器二次限额：按最旧优先淘汰，活跃页签在末尾不会被淘汰。
  const heavyIds = lruKeptIds.filter((id) =>
    tabs[id] ? HEAVY_VIEWER_KINDS.has(tabs[id].fileKind) : false,
  );
  while (heavyIds.length > KEEP_ALIVE_HEAVY_MAX) {
    // 同 #3199：重型上限也跳过 docx，挤最旧的非 docx 重型。
    const idx = heavyIds.findIndex((id) => tabs[id]?.fileKind !== "docx");
    if (idx < 0) break;
    const evict = heavyIds.splice(idx, 1)[0];
    if (evict === activeViewerTabId) break;
    const at = lruKeptIds.indexOf(evict);
    if (at >= 0) lruKeptIds.splice(at, 1);
  }
  // docx 专用常驻滚动层（#3164）：19 万节点 DOM 量级下，WKWebView 对
  // display:none↔display:contents 的切换本身要 1–6s 全量布局；改为始终挂载、
  // 独立滚动容器的绝对层，切页签只改 opacity/z-index/pointer-events（不触发
  // 布局），scrollTop 天然保留。#3207：上限 1 → 2，两个 docx 页签轮番切换时
  // 不再互相淘汰重挂（各回首页）；与 KEEP_ALIVE_HEAVY_MAX=2 对齐，更多 docx
  // 仍按最旧优先淘汰。
  const lruDocxIds = lruKeptIds.filter((id) => tabs[id]?.fileKind === "docx");
  while (lruDocxIds.length > 2) {
    const evict = lruDocxIds.shift()!;
    if (evict === activeViewerTabId) continue;
    const at = lruKeptIds.indexOf(evict);
    if (at >= 0) lruKeptIds.splice(at, 1);
  }
  // 稳定渲染顺序：上次顺序里仍存活的 + 新进入的（保持 LRU 序追加），DOM 不移动。
  const liveKeptIds = keptViewerIdsRef.current.filter((id) =>
    lruKeptIds.includes(id),
  );
  for (const id of lruKeptIds) {
    if (!liveKeptIds.includes(id)) liveKeptIds.push(id);
  }
  keptViewerIdsRef.current = liveKeptIds;
  const docxKeptIds = liveKeptIds.filter((id) => tabs[id]?.fileKind === "docx");
  // #3207：docxKeptIds 每次渲染都是新数组（filter），不能直接作 effect 依赖——
  // 否则 store 任意变更重渲染都会跑 cleanup 清掉待发防抖定时器，保存被丢弃；
  // 用 join 出的字符串 key 作依赖（同 imageKeptKey 写法）。
  const docxKeptKey = docxKeptIds.join(",");
  // 每个常驻 docx 各有独立专用层；只有「活动 docx」那一层是激活态。
  const docxActive =
    !!activeViewerTabId &&
    tabs[activeViewerTabId]?.fileKind === "docx" &&
    docxKeptIds.includes(activeViewerTabId);
  // 图片页签同理走专用常驻层（#3179）：35MP 长图切 display 会触发 WKWebView
  // 重排/重栅格化（偶发 5s）；层只切 z-index，被不透明 .content-scroll 遮盖。
  const imageKeptIds = liveKeptIds.filter(
    (id) => tabs[id]?.fileKind === "image",
  );
  const activeImageKeptId =
    activeViewerTabId && tabs[activeViewerTabId]?.fileKind === "image"
      ? activeViewerTabId
      : null;
  const hasActiveDedicatedLayer = docxActive || activeImageKeptId !== null;
  // #3207：docx 专用层按页签 id 各持一份（上限 2），每层独立注册/注销。
  // 用稳定 ref 回调（按 id 缓存）：内联箭头每次渲染都是新函数，React 会先
  // 以 null 再以元素调用，触发 setDocxLayerEls 死循环。
  const [docxLayerEls, setDocxLayerEls] = useState<Map<string, HTMLDivElement>>(
    new Map(),
  );
  const docxLayerBindRef = useRef(
    new Map<string, (el: HTMLDivElement | null) => void>(),
  );
  const bindDocxLayer = useCallback((tabId: string) => {
    let fn = docxLayerBindRef.current.get(tabId);
    if (!fn) {
      fn = (el: HTMLDivElement | null) => {
        setDocxLayerEls((prev) => {
          const next = new Map(prev);
          if (el) {
            if (next.get(tabId) === el) return prev;
            next.set(tabId, el);
          } else {
            if (!next.has(tabId)) return prev;
            next.delete(tabId);
          }
          return next;
        });
      };
      docxLayerBindRef.current.set(tabId, fn);
    }
    return fn;
  }, []);

  // #3201：DEV-only 生命周期探针。真机「docx 仍偶发重载 / 滚动跳顶部」无探针
  // 日志（/tmp/biaoyue-blank.log 缺失），无法复现重挂路径。这里把 docx / image
  // 常驻层的挂载、激活翻转、滚动位置变化追加到 /tmp/biaoyue-viewer.log，下次
  // 真机复现即可定位。写法同 PreviewView 的空白探针（open_file_direct + save_file
  // 追加），全 try/catch 吞错，绝不影响主流程。
  const viewerLogRef = useRef((line: Record<string, unknown>): void => {
    if (!import.meta.env.DEV) return;
    const payload = JSON.stringify({ t: Date.now(), ...line });
    void (async () => {
      try {
        const existing = await invoke<{ content?: string }>(
          "open_file_direct",
          { path: "/tmp/biaoyue-viewer.log" },
        ).catch(() => null);
        const prev = existing?.content ?? "";
        await invoke("save_file", {
          path: "/tmp/biaoyue-viewer.log",
          content: `${prev}${payload}\n`,
        });
      } catch {
        /* 落盘失败静默 */
      }
    })();
  });
  useEffect(() => {
    viewerLogRef.current({
      ev: "docx-kept",
      ids: docxKeptKey,
      active: docxActive ? activeViewerTabId : null,
      scrollTop: activeViewerTabId
        ? (docxLayerEls.get(activeViewerTabId)?.scrollTop ?? null)
        : null,
    });
  }, [docxKeptKey, docxActive, activeViewerTabId, docxLayerEls]);
  useEffect(() => {
    const writeLog = viewerLogRef.current;
    return () => {
      writeLog({
        ev: "docx-kept",
        ids: "",
        active: null,
        scrollTop: null,
      });
    };
  }, []);
  useEffect(() => {
    if (!docxActive || !activeViewerTabId) return;
    const el = docxLayerEls.get(activeViewerTabId);
    viewerLogRef.current({
      ev: "docx-active",
      active: true,
      scrollTop: el?.scrollTop ?? null,
      scrollHeight: el?.scrollHeight ?? null,
    });
  }, [docxActive, activeViewerTabId, docxLayerEls]);
  const imageKeptKey = imageKeptIds.join(",");
  const prevImageKeptKeyRef = useRef(imageKeptKey);
  useEffect(() => {
    viewerLogRef.current({
      ev: "image-kept",
      ids: imageKeptKey,
      active: activeImageKeptId,
    });
    if (prevImageKeptKeyRef.current === imageKeptKey) return;
    const prevIds = prevImageKeptKeyRef.current
      ? prevImageKeptKeyRef.current.split(",")
      : [];
    for (const id of imageKeptIds) {
      if (!prevIds.includes(id))
        viewerLogRef.current({ ev: "image-mount", id });
    }
    for (const id of prevIds) {
      if (!imageKeptIds.includes(id)) {
        viewerLogRef.current({ ev: "image-unmount", id });
      }
    }
    prevImageKeptKeyRef.current = imageKeptKey;
  }, [imageKeptKey, imageKeptIds, activeImageKeptId]);
  // 预览态媒体拖宽回调按页签 id 稳定缓存（keep-alive 多实例下不能每次渲染换函数，
  // 否则 ZoomablePreview 的 hydrate effect 会被反复触发）。
  const mediaResizeHandlersRef = useRef(
    new Map<string, (from: number, width: number) => void>(),
  );
  const getMediaResizeHandler = useCallback((tabId: string) => {
    let handler = mediaResizeHandlersRef.current.get(tabId);
    if (!handler) {
      handler = (from: number, width: number) => {
        const st = useStore.getState();
        const current = st.tabs[tabId];
        if (!current) return;
        // 预览态编辑器视图是空的（未预热），写回走文本路径：先 flush 节流快照，
        // 再用与编辑态同一套解析 / 序列化求目标全文，经 store 落文档（切回编辑
        // 态时内容同步会把它灌进 CM6）。
        flushTabContent(tabId);
        const base =
          useStore.getState().tabs[tabId]?.content ?? current.content;
        const next = applyMediaWidthToText(base, from, Math.round(width));
        if (next === null || next === base) return;
        useStore.getState().updateTabContent(tabId, next, "external");
      };
      mediaResizeHandlersRef.current.set(tabId, handler);
    }
    return handler;
  }, []);

  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const viewDestroyedRef = useRef(false);
  const [editorViewState, setEditorViewState] = useState<EditorView | null>(
    null,
  );
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLDivElement | null>(
    null,
  );
  // docx 活动时面板滚动元素取该 docx 自己的专用层（#3207：多 docx 层）。
  const activeDocxLayerEl =
    docxActive && activeViewerTabId
      ? (docxLayerEls.get(activeViewerTabId) ?? null)
      : null;
  const activeScrollEl = activeDocxLayerEl ?? scrollContainer;
  const currentKindRef = useRef<FileKind | null>(null);
  const currentTabIdRef = useRef<string | null>(null);
  /** 当前页签的绝对路径：媒体导入要落在文档同级 assets/ 下。 */
  const tabPathRef = useRef<string | null>(null);
  /** 上次恢复过滚动位置的页签 id（#3205：按「每次激活」恢复，见 A-9 effect）。 */
  const lastRestoredTabRef = useRef<string | null>(null);
  const currentModeRef = useRef<EditorMode>("preview");
  /** 本面板最近一次写进 store 的修订号（回声判定用，见 updateListener）。 */
  const lastWrittenRevisionRef = useRef(0);
  /** 已聚焦过正文起点的新建页签 id：同一页签只聚焦一次，避免每次内容同步都抢光标。 */
  const newDocFocusedRef = useRef<string | null>(null);
  /** 上一个活动页签 id：区分「真切页签」与「同页签内 cmVisible 翻转」（#2254 连续性）。 */
  const prevTabIdRef = useRef<string | undefined>(undefined);

  // 非阻塞提示：与 PaneTreeView / ReadingRail 同构（时长可配置，缺省 3000ms）。
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    const seconds = useEditorStore.getState().config.noticeDuration;
    const duration = seconds == null ? 3000 : Math.round(seconds * 1000);
    noticeTimer.current = setTimeout(() => setNotice(null), duration);
  }, []);
  useEffect(() => {
    return () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  // Keep tab ID ref current so the updateListener closure can read it
  currentTabIdRef.current = tab?.id || null;
  tabPathRef.current = tab?.path || null;
  currentModeRef.current = editorMode;

  // 装饰选项按本格实例绑定：`getDocPath` 读 tabPathRef（每渲染刷新），
  // 分屏下两格各持一份，不再互相覆盖对方的文档目录。
  const decorationOptions = useMemo(
    () => makeEditorDecorationOptions(() => tabPathRef.current, showNotice),
    [showNotice],
  );

  // 与 PreviewView 的 `.preview-content` 注入同一组变量，两个模式才会同貌。
  const headingColors = useEditorStore((s) => s.headingColors);
  const headingFonts = useEditorStore((s) => s.config.headingFonts);
  const bodyFont = useEditorStore((s) => s.config.bodyFont);
  const readerFontSize = useEditorStore((s) => s.config.readerFontSize);
  const readerWidth = useEditorStore((s) => s.config.readerWidth);

  const editorThemeVars = useMemo(() => {
    const vars: Record<string, string> = {};
    if (headingColors) {
      for (const level of HEADING_LEVELS) {
        const color = headingColors[level];
        if (color) vars[`--heading-${level}`] = color;
      }
    }
    // 标题字体（#854）：仅显式配置注入；未配置的级别由 CSS 回退到 --type-font-sans。
    if (headingFonts) {
      for (const level of HEADING_LEVELS) {
        const font = headingFonts[level];
        if (font) vars[`--heading-${level}-font`] = font;
      }
    }
    // 大纲在 .cm-editor / .preview-content 之外，取不到那里定义的 --type-font-sans；
    // 补一份同源栈，大纲项的级别字体才有正确回落（#1847 / E-10）。
    vars["--type-font-sans"] = HEADING_FONT_STACK;
    if (bodyFont) vars["--type-font-body"] = bodyFont;
    if (readerFontSize) vars["--type-font-size"] = `${readerFontSize}px`;
    if (readerWidth) {
      vars["--type-measure"] = `${readerWidth}px`;
      vars["--type-measure-wide"] = `${readerWidth + 120}px`;
    }
    return vars as React.CSSProperties;
  }, [headingColors, headingFonts, bodyFont, readerFontSize, readerWidth]);

  // Register preview scroll container for scroll position capture
  useEffect(() => {
    setScrollContainer(scrollContainerRef.current);
  }, []);
  // 面板滚动元素随活动查看器切换（docx 用专用常驻层作滚动容器，#3164）。
  useEffect(() => {
    setPanelScrollEl(panelId, activeScrollEl);
    return () => setPanelScrollEl(panelId, null);
  }, [panelId, activeScrollEl]);

  // 原生滚动条拖动防误选（真机 WKWebView）：overlay 滚动条与 .cm-content
  // 重叠时，拖动滚动条可能把 mousedown / 带按键的 mousemove 漏给正文。
  // CM6 会把它当成从拖动前坐标开始的拖选，选区锚点留在旧位置；随后单击
  // 聚焦触发光标揭示，正文先跳回旧位置再被鼠标位置拉回，表现为先闪到
  // 拖动前再闪回新位置（且可能选中一段）。在捕获阶段截住滚动条命中带内的
  // mousedown，阻止 CM6 启动 MouseSelection；只 stopPropagation、不
  // preventDefault，原生滚动条拖动本身不受影响。
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root) return;
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      const scroller = target.closest<HTMLElement>(".cm-scroller");
      if (!scroller) return;
      if (scroller.scrollHeight <= scroller.clientHeight) return;
      // 正文行右侧始终留有 .cm-content 的 2rem 内边距；右缘命中带不应
      // 落在正文行上，避免拦截真正的正文点击。
      if (target.closest(".cm-line")) return;
      const rect = scroller.getBoundingClientRect();
      const trackWidth = Math.max(
        scroller.offsetWidth - scroller.clientWidth,
        24,
      );
      if (
        e.clientX < rect.right - trackWidth ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return;
      }
      e.stopPropagation();
      // 同时阻断正文的原生文本拖选（默认动作），否则浏览器仍会从
      // 旧锚点铺出一段原生选区。原生滚动条由 WebKit 自己跟踪，不受
      // 正文 DOM 默认动作取消影响。
      e.preventDefault();
    };
    root.addEventListener("mousedown", onMouseDown, true);
    return () => root.removeEventListener("mousedown", onMouseDown, true);
  }, [panelId]);

  // Persist scroll position: 200ms debounce after scrolling stops (A-9)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (timer) clearTimeout(timer);
      // #3207：在事件时快照页签与位置，而不是在定时器触发时读。切页签后旧
      // 页签的待发定时器会在新页签上触发，把「新页签 id + 旧容器位置」写进
      // store，覆盖新页签刚保存的真实位置 → 下次切回恢复到顶部。docx /
      // image 各有专用滚动层自管位置，共享容器被钳 0 的滚动不得写入。
      const tabId = currentTabIdRef.current;
      const kind = tabId ? useStore.getState().tabs[tabId]?.fileKind : null;
      if (!tabId || kind === "docx" || kind === "image") return;
      const pos = el.scrollTop;
      const height = el.scrollHeight;
      timer = setTimeout(() => {
        useStore.getState().updateScrollPos(tabId, pos, height);
      }, 200);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [panelId]);

  // docx 专用层滚动持久化（A-9）：滚动容器独立于 .content-scroll。
  // #3207：每个常驻 docx 层各挂监听，按自己的页签 id 保存。
  useEffect(() => {
    // 依赖 docxKeptKey（字符串）而非每渲染新建的 docxKeptIds 数组：否则每次
    // 重渲染都会清掉待发防抖定时器，滚动保存被丢弃（#3207）。
    const ids = docxKeptKey ? docxKeptKey.split(",") : [];
    if (ids.length === 0) return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const cleanups: Array<() => void> = [];
    for (const id of ids) {
      const el = docxLayerEls.get(id);
      if (!el) continue;
      const onScroll = () => {
        const prev = timers.get(id);
        if (prev) clearTimeout(prev);
        const pos = el.scrollTop;
        const height = el.scrollHeight;
        timers.set(
          id,
          setTimeout(() => {
            useStore.getState().updateScrollPos(id, pos, height);
          }, 200),
        );
      };
      el.addEventListener("scroll", onScroll, { passive: true });
      cleanups.push(() => el.removeEventListener("scroll", onScroll));
    }
    return () => {
      for (const id of timers.keys()) {
        const t = timers.get(id);
        if (t) clearTimeout(t);
      }
      timers.clear();
      for (const fn of cleanups) fn();
    };
  }, [docxKeptKey, docxLayerEls]);

  // #3201：docx 层偶发回到顶部（真机「滚动有时跳到顶部」，无探针日志）。
  // 常规恢复 effect 只在首次激活跑一次；这条守卫覆盖「层已激活但 scrollTop
  // 被重置为 0」：每次激活仅一次，store 有保存位置且内容高度足够时回填。
  // #3207：多 docx 层时按页签 id 各记一次激活守卫。
  const docxScrollGuardRef = useRef<Set<string>>(new Set());
  const guardedDocxIdRef = useRef<string | null>(null);
  useEffect(() => {
    // 活动 docx 层切换：离开的层清掉守卫，下次激活可再回填（#3207 多 docx 层）。
    const activeId = docxActive ? activeViewerTabId : null;
    const prevId = guardedDocxIdRef.current;
    if (prevId && prevId !== activeId) {
      docxScrollGuardRef.current.delete(prevId);
    }
    guardedDocxIdRef.current = activeId;
    if (!activeId) return;
    if (docxScrollGuardRef.current.has(activeId)) return;
    const el = docxLayerEls.get(activeId);
    if (!el || !tab?.path || tab.id !== activeId) return;
    if (el.scrollTop !== 0) {
      docxScrollGuardRef.current.add(activeId);
      return;
    }
    const record = useStore.getState().scrollPositions[tab.path];
    const target = resolveScrollTarget(
      record,
      el.scrollHeight,
      el.clientHeight,
    );
    if (target === null || target <= 0) {
      docxScrollGuardRef.current.add(activeId);
      return;
    }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      if (!el.isConnected) return;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      if (max >= target || tries >= 3) {
        if (max >= target) el.scrollTop = target;
        docxScrollGuardRef.current.add(activeId);
        return;
      }
      tries += 1;
      timer = setTimeout(apply, 300);
    };
    apply();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [docxActive, activeViewerTabId, docxLayerEls, tab?.id, tab?.path]);

  // docx 层首次激活时恢复上次滚动位置（内容高度未就绪时重试几次）。
  // #3207：按页签 id 各记一次已恢复。
  const restoredDocxTabRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (
      !docxActive ||
      !activeViewerTabId ||
      !tab?.path ||
      tab.id !== activeViewerTabId
    )
      return;
    const el = docxLayerEls.get(activeViewerTabId);
    if (!el) return;
    if (restoredDocxTabRef.current.has(tab.id)) return;
    const record = useStore.getState().scrollPositions[tab.path];
    const target = resolveScrollTarget(
      record,
      el.scrollHeight,
      el.clientHeight,
    );
    if (target === null) {
      restoredDocxTabRef.current.add(tab.id);
      return;
    }
    if (target === 0) {
      el.scrollTop = 0;
      restoredDocxTabRef.current.add(tab.id);
      return;
    }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const apply = () => {
      if (!el.isConnected) return;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      if (target <= max || tries >= 10) {
        el.scrollTop = Math.min(target, max);
        restoredDocxTabRef.current.add(tab.id);
        return;
      }
      tries += 1;
      timer = setTimeout(apply, 300);
    };
    apply();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [docxActive, activeViewerTabId, docxLayerEls, tab?.id, tab?.path]);

  // 恢复滚动位置（A-9，#3205 起按「每次激活」而非「每页签一次」）。
  // md/文本预览共用 .content-scroll；docx / image 走专用常驻层，激活期所有 md
  // 外壳 display:none → 容器 scrollHeight 塌陷 → scrollTop 被钳 0。旧实现用
  // restoredTabRef 保证每页签只恢复一次，于是第二次切回看到的是顶部。现在记
  // 「上次恢复的页签」：切到别的页签再切回（tab.id 与记录不同）就重新恢复。
  // #3209：记录必须反映每一次激活，含 docx/image——它们提前 return，但其激活
  // 同样让共享容器塌陷钳 0；若记录不更新，md→图片→md 时守卫会误判「同页签未
  // 被动过」而跳过恢复。用进入本 effect 前的值判断「同页签」。
  useEffect(() => {
    const prevRestoredTabId = lastRestoredTabRef.current;
    lastRestoredTabRef.current = tab?.id ?? null;
    // docx / image 各有专用滚动层，位置由层自己保留（#3164 / #3179）。
    if (tab?.fileKind === "docx" || tab?.fileKind === "image") return;
    if (editorMode !== "preview" || !tab?.path) return;
    if (prevRestoredTabId === tab.id) return;
    if (modeScrollTextAnchorRef.current) {
      // 模式切换（同页签内 editorMode 变化）有内容锚点恢复，让位；但切页签
      // （模式不变）时锚点不会被消费，会一直挂着挡死后续激活（#3205）——清空。
      // prevTabIdRef 由下方「页签真正变化」effect 维护，A-9 先跑时读到旧值，
      // 恰好等于「本次是否切了页签」。
      if (prevTabIdRef.current !== tab.id) {
        modeScrollTextAnchorRef.current = null;
      } else {
        return;
      }
    }
    const el = scrollContainerRef.current;
    if (!el) return;
    const record = useStore.getState().scrollPositions[tab.path];
    const target = resolveScrollTarget(
      record,
      el.scrollHeight,
      el.clientHeight,
    );
    if (target === null) return;
    // 激活瞬间容器可能刚从 display:none 恢复、高度未落定（钳 0）；等容得下再落位。
    restoreScrollWhenReady(el, target);
  }, [tab?.id, tab?.path, editorMode]);

  // 模式切换保位（#1515 / D2）：编辑/源码态滚在 CM6 的 `.cm-scroller`，预览态
  // 滚在共享容器 `.content-scroll`——两态滚动元素不同，锚点按比例跨元素传递。
  // scroll 不冒泡但可在捕获阶段收到；塌陷引发的 clamp 滚动事件发生在
  // useLayoutEffect 抓走锚点之后，不会污染本次恢复。
  const modeScrollAnchorRef = useRef<number | null>(null);
  const modeScrollTextAnchorRef = useRef<string | null>(null);
  /** 模式切换恢复期间：不让恢复引起的 scroll 事件覆盖锚点（否则逐轮漂移）。 */
  const modeRestoringRef = useRef(false);
  /** 编辑态的最后一次像素 scrollTop：同一渲染高度往返时最精确。 */
  const modeEditScrollTopRef = useRef<number | null>(null);
  /** 切换前容器 scrollHeight：切换瞬间内容会短暂塌陷，用它顶住高度防止滚动被夹 0。 */
  const modeScrollHeightRef = useRef<number | null>(null);
  const prevModeRef = useRef<typeof editorMode | null>(null);
  /** 最近一次捕获锚点所属的滚动模式（round-11：决定恢复时用哪份锚点）。 */
  const modeScrollSourceRef = useRef<"edit" | "preview" | null>(null);
  /** 锚点块的绝对屏幕 Y（round-11：跨模式保位按屏幕位置而非容器顶偏移）。 */
  const modeScrollAnchorScreenYRef = useRef<number | null>(null);
  /** 可见媒体占位的锚点（round-11：视频块跨模式保位，避免画面下漂）。 */
  const modeMediaAnchorRef = useRef<{
    from: string;
    screenY: number;
  } | null>(null);

  useEffect(() => {
    const capture = (event: Event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement)) return;
      if (
        !el.classList.contains("cm-scroller") &&
        !el.classList.contains("content-scroll")
      )
        return;
      // 恢复期内的 scroll 是程序造成的，不能当作新锚点（否则反复切换逐轮
      // 漂移：后 2 → 后 1 → …）。
      if (modeRestoringRef.current) return;
      const isEdit = el.classList.contains("cm-scroller");
      modeScrollSourceRef.current = isEdit ? "edit" : "preview";
      if (isEdit) {
        modeEditScrollTopRef.current = el.scrollTop;
      }
      modeScrollHeightRef.current = el.scrollHeight;
      const denom = Math.max(1, el.scrollHeight - el.clientHeight);
      modeScrollAnchorRef.current = Math.min(
        1,
        Math.max(0, el.scrollTop / denom),
      );
      // 内容锚：两态高度差异大时比例换算必然错位（#1678 真机：切换后不是
      // 同一段内容），优先用「顶部可见文本」定位。
      modeScrollTextAnchorRef.current = readScrollTextAnchor(
        el,
        viewRef.current,
      );
      // 屏幕 Y 锚（round-11）：记锚点块的绝对屏幕位置，恢复时按屏幕位置
      // 而非容器顶偏移落位，编辑态 64px 固定属性宿主才不会把内容往下推。
      const anchorEl = isEdit
        ? null
        : el.querySelector<HTMLElement>(SCROLL_ANCHOR_BLOCK_SELECTOR);
      modeScrollAnchorScreenYRef.current = anchorEl
        ? anchorEl.getBoundingClientRect().top
        : null;
      // 媒体锚（round-11）：可见视频块按屏幕位置跨模式保位。
      modeMediaAnchorRef.current = readMediaAnchor(el);
    };
    document.addEventListener("scroll", capture, {
      capture: true,
      passive: true,
    });
    return () =>
      document.removeEventListener("scroll", capture, { capture: true });
  }, []);

  // 切换发生：用切换前抓到的比例锚点，在新模式内容挂载并测高完成后恢复到
  // 该模式的滚动元素（预览→容器；编辑/源码→CM6 scrollDOM）。
  useLayoutEffect(() => {
    const prev = prevModeRef.current;
    prevModeRef.current = editorMode;
    if (prev === null || prev === editorMode) return;
    const ratio = modeScrollAnchorRef.current;
    const textAnchor = modeScrollTextAnchorRef.current;
    const mediaAnchor = modeMediaAnchorRef.current;
    const anchorScreenY = modeScrollAnchorScreenYRef.current;
    const source = modeScrollSourceRef.current;
    // 取走后清空：恢复期内不再有 scroll 捕获（modeRestoringRef），留着会被
    // 下一次无滚动的模式切换误用（round-11）。
    modeMediaAnchorRef.current = null;
    modeScrollAnchorScreenYRef.current = null;
    if ((ratio == null || ratio <= 0) && !textAnchor && !mediaAnchor) {
      return;
    }
    modeRestoringRef.current = true;
    window.setTimeout(() => {
      modeRestoringRef.current = false;
    }, 400);

    /**
     * 媒体锚恢复（round-11）：把同一视频块摆回切换前的屏幕 Y。
     *
     * 编辑态占位 `.cm-media-widget`、预览态 `.preview-media-slot` 都带
     * `data-media-from`。切换后占位可能晚若干帧才挂载（CM6 虚拟化 / 预览
     * hydration），故在 rAF 里重试若干帧，命中即停。
     */
    const restoreMediaAnchor = (
      findSlot: () => HTMLElement | null,
      adjust: (slot: HTMLElement) => void,
    ): void => {
      let tries = 0;
      const tick = (): void => {
        if (tries >= 20) return;
        tries += 1;
        const slot = findSlot();
        if (slot) {
          adjust(slot);
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };

    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        // 媒体锚优先：视频块跨模式保位（真机「预览→编辑画面下漂」）。
        if (mediaAnchor) {
          const targetY = mediaAnchor.screenY;
          if (editorMode === "preview") {
            const el = scrollContainerRef.current;
            if (el) {
              restoreMediaAnchor(
                () =>
                  el.querySelector<HTMLElement>(
                    `.preview-media-slot[data-media-from="${CSS.escape(mediaAnchor.from)}"]`,
                  ),
                (slot) => {
                  const delta = slot.getBoundingClientRect().top - targetY;
                  el.scrollTop = Math.max(0, el.scrollTop + delta);
                },
              );
              return;
            }
          } else {
            const view = viewRef.current;
            if (view) {
              const findSlot = () =>
                view.dom.querySelector<HTMLElement>(
                  `.cm-media-widget[data-media-from="${CSS.escape(mediaAnchor.from)}"]`,
                );
              const adjust = (slot: HTMLElement): void => {
                const sc = view.scrollDOM;
                const delta = slot.getBoundingClientRect().top - targetY;
                sc.scrollTop = Math.max(0, sc.scrollTop + delta);
                restoreScrollWhenReady(sc, sc.scrollTop);
              };
              const pos = Number(mediaAnchor.from);
              if (Number.isFinite(pos)) {
                // 占位可能被 CM6 虚拟化（滚在视口外）不在 DOM，先按行块粗定位
                // 让占位进 DOM，再交给 restoreMediaAnchor 用实测 rect 精调。
                view.requestMeasure({
                  read: () => ({
                    pos,
                    targetY,
                    scTop: view.scrollDOM.getBoundingClientRect().top,
                  }),
                  write: (data) => {
                    if (!data) return;
                    const sc = view.scrollDOM;
                    const block = view.lineBlockAt(data.pos);
                    sc.scrollTop = Math.max(
                      0,
                      block.top - (data.targetY - data.scTop),
                    );
                    restoreScrollWhenReady(sc, sc.scrollTop);
                    restoreMediaAnchor(findSlot, adjust);
                  },
                });
              } else {
                restoreMediaAnchor(findSlot, adjust);
              }
              return;
            }
          }
        }
        // 优先按文本锚恢复到同一段内容
        if (textAnchor) {
          if (editorMode === "preview") {
            const el = scrollContainerRef.current;
            if (el) {
              const blocks = el.querySelectorAll<HTMLElement>(
                SCROLL_ANCHOR_BLOCK_SELECTOR,
              );
              for (const b of blocks) {
                if (!(b.textContent ?? "").includes(textAnchor)) continue;
                // 按屏幕 Y 保位（round-11）：目标 = 锚点块回到切换前的屏幕
                // 位置，而非容器顶 + 固定偏移（编辑态 64px 属性宿主会把内容
                // 往下推）。
                const elTop = el.getBoundingClientRect().top;
                const targetOffset =
                  anchorScreenY !== null ? anchorScreenY - elTop : 8;
                const delta = b.getBoundingClientRect().top - elTop;
                el.scrollTop = Math.max(0, el.scrollTop + delta - targetOffset);
                return;
              }
            }
          } else {
            const view = viewRef.current;
            // 只在「切换前就是编辑态」时用像素 scrollTop：用户若在预览态
            // 滚过，modeEditScrollTopRef 是上一次编辑的旧值，直接恢复会跳回
            // 旧位置（round-11）。
            const savedTop =
              source === "edit" ? modeEditScrollTopRef.current : null;
            if (view && savedTop !== null) {
              // 编辑↔预览往返：编辑态行高不变，直接恢复像素位置最精确
              // （文本锚会因两态段落间距差异错开一段，真机表现「后 2 → 后 1」）。
              view.requestMeasure({
                read: () => savedTop,
                write: (top) => {
                  if (typeof top !== "number") return;
                  const sc = view.scrollDOM;
                  sc.scrollTop = Math.max(0, top);
                  restoreScrollWhenReady(sc, top);
                },
              });
              return;
            }
            if (view) {
              const pos = view.state.doc.toString().indexOf(textAnchor);
              if (pos >= 0) {
                // 预览→编辑时 CM6 刚从 display:none 恢复，行高/视口还是旧测量
                // 值，直接 dispatch scrollIntoView 会被下一次 measure 重置
                // （真机表现为「切回编辑跳到文档顶部」）。放到 write 阶段执行，
                // 此时布局已按可见状态重新测量完成。
                view.requestMeasure({
                  read: () => pos,
                  write: (target) => {
                    if (typeof target !== "number" || target < 0) return;
                    // 直接按行块的像素位置落位（比 scrollIntoView effect 更
                    // 抗 measure 竞争：effect 会被下一次测量重置，真机表现为
                    // 「预览切回编辑跳到文档顶部」）。
                    const sc = view.scrollDOM;
                    const scTop = sc.getBoundingClientRect().top;
                    const targetOffset =
                      anchorScreenY !== null ? anchorScreenY - scTop : 0;
                    const place = (): void => {
                      const block = view.lineBlockAt(target);
                      sc.scrollTop = Math.max(0, block.top - targetOffset);
                    };
                    place();
                    // 布局就绪后再复核（真机从隐藏恢复时行高/视口会晚若干帧才
                    // 正确，单帧复核不够）。
                    restoreScrollWhenReady(
                      sc,
                      Math.max(0, view.lineBlockAt(target).top - targetOffset),
                      {
                        untilPos: () =>
                          Math.max(
                            0,
                            view.lineBlockAt(target).top - targetOffset,
                          ),
                      },
                    );
                  },
                });
                return;
              }
            }
          }
        }
        // 回退：比例锚
        if (ratio == null || ratio <= 0) return;
        if (editorMode === "preview") {
          const el = scrollContainerRef.current;
          if (!el) return;
          const denom = Math.max(1, el.scrollHeight - el.clientHeight);
          el.scrollTop = ratio * denom;
          return;
        }
        const view = viewRef.current;
        const sc = view?.scrollDOM;
        if (!sc) return;
        view?.requestMeasure();
        const denom = Math.max(1, sc.scrollHeight - sc.clientHeight);
        sc.scrollTop = ratio * denom;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [editorMode]);

  // 首次打开文件时先写一条 0% 记录：阅读空间卡片据此显示「已读 0%」
  // 并在滚动后增长；没有记录时卡片不会渲染进度条（#252）。
  useEffect(() => {
    if (!tab?.path) return;
    const store = useStore.getState();
    if (store.scrollPositions[tab.path]) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      useStore
        .getState()
        .updateScrollPos(
          tab.id,
          el.scrollTop,
          el.scrollHeight || el.clientHeight,
        );
    });
    return () => cancelAnimationFrame(frame);
  }, [tab?.id, tab?.path]);

  // 打开即落一条 0% 的阅读记录：否则卡片在用户第一次滚动前没有数据，
  // 进度条永远不出现（#252）。
  useEffect(() => {
    if (!tab?.path) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const path = tab.path;
    const tabId = tab.id;
    const raf = requestAnimationFrame(() => {
      const store = useStore.getState();
      if (!store.scrollPositions[path]) {
        store.updateScrollPos(tabId, el.scrollTop, el.scrollHeight);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [tab?.id, tab?.path, editorMode]);

  // Create EditorView once per panelId
  useEffect(() => {
    if (viewRef.current || !editorRef.current) return;
    viewDestroyedRef.current = false;

    const initialKind = tab?.fileKind ?? "text";
    currentKindRef.current = initialKind;
    // 面板显隐档在创建时读一次快照：模式切换 effect 随后会按响应式状态重配。
    // 编辑态始终隐藏 frontmatter 源码；面板隐藏时只去掉 widget 宿主（D5）。
    const panelSnapshot = useDocPropertyPanelStore.getState();
    const initialFrontmatterHide: FrontmatterHideOptions | null =
      editorMode === "edit"
        ? {
            hide: true,
            embedPanel: !panelSnapshot.docState(tab?.id ?? "").hidden,
          }
        : null;
    const state = EditorState.create({
      doc: "",
      extensions: [
        ...baseEditorExtensions(),
        historyCompartment.of(history()),
        langCompartment.of(createLanguageExtension(initialKind)),
        lineNumbersCompartment.of(lineNumbersForMode(editorMode, initialKind)),
        decorCompartment.of(
          decorationsForMode(
            editorMode,
            initialKind,
            initialFrontmatterHide,
            panelId,
            decorationOptions,
          ),
        ),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const tabId = currentTabIdRef.current;
          const view = viewRef.current;
          if (!tabId || !view) return;
          // 1.1 的镜像回灌带 `addToHistory === false`：那是 store → 本视图的程序
          // 事务，不是用户输入。若把它当输入，镜像面板会标脏并回声，互相覆盖。
          const programmatic = update.transactions.some(
            (tr) => tr.annotation(Transaction.addToHistory) === false,
          );
          if (programmatic) return;
          // 首键立即标脏（自动保存 / 状态栏读它），内容快照交给节流调度。
          useStore.getState().markTabDirty(tabId);
          scheduleContentSync(view, tabId, panelId, (revision) => {
            // 本面板刚写出去的修订号：同步 effect 见到它要当成回声跳过，否则
            // 同一份内容被自己再灌一遍（分屏同页签时会互相覆盖）。
            lastWrittenRevisionRef.current = revision;
          });
          // 只有逐字键入（CM6 标 `input.type` / `input.paste` / `input.drop`）
          // 走 300ms 防抖；块转换 / 图片属性 / frontmatter 提交 / 大纲重排 /
          // 回车与缩进这类**离散**编辑立即落 store，否则属性面板、预览、大纲
          // 会在节流窗口里显示旧内容。
          const typing = update.transactions.some((tr) => {
            const event = tr.annotation(Transaction.userEvent);
            return (
              typeof event === "string" &&
              /^input\.(type|paste|drop)/.test(event)
            );
          });
          if (!typing) flushTabContent(tabId);
        }),
        EditorView.domEventHandlers({
          // CM 聚焦即「活动格」：除模块级 lastActivePanel（editorRef 消费者）外，
          // 必须同步 store.focusedPaneId——⌘F 与 ⌘⇧↵ 都读它（#1836 B4/D8）。
          // 走 focusPane 而非只写 focusedPaneId：它同时把 activeTabId /
          // lastTabsPaneId 对齐到本格，与鼠标 onMouseDownCapture 的既有语义一致
          // （否则 CM 聚焦的格与「新建页签落点」会分裂）。focusPane 只改 store
          // 不触碰 DOM 焦点，不会回头再触发本 handler，无环。
          focus: () => {
            setActivePanel(panelId);
            useStore.getState().focusPane(panelId);
          },
          paste: (event, view) =>
            handlePaste(view, event, {
              getDocPath: () => tabPathRef.current,
              isMarkdownEdit: () =>
                currentKindRef.current === "markdown" &&
                currentModeRef.current === "edit",
              isViewAlive: () => !viewDestroyedRef.current,
              showNotice,
            }),
        }),
      ],
    });

    viewRef.current = new EditorView({ state, parent: editorRef.current });
    setEditorView(panelId, viewRef.current);
    setEditorViewState(viewRef.current);
    // 媒体选择走宿主：编辑器只发「请给我一个文件」，落点在哪儿由这里决定。
    // 挂载只跑一次，所以用 ref 读当前页签路径，避免闭包停在打开第一天的文档上。
    registerPickMediaFile(viewRef.current, () =>
      pickMediaForDocument(tabPathRef.current),
    );

    // 用户片段：编辑器创建后加载一次并注册进斜杠菜单。加载失败静默——菜单退回
    // 纯内置命令（`list_extensions` 在纯浏览器/老版本里不存在）。
    void loadUserExtensions(invoke).then((commands) => {
      setUserSlashCommands(commands);
    });
    // 插件斜杠条目（票 2.1）：同样从 `list_extensions` 的 `slash` 投影加载。
    void loadPluginSlashCommands(invoke).then((commands) => {
      setSlashPluginCommands(commands);
    });

    return () => {
      viewDestroyedRef.current = true;
      // 卸载前把本面板当前页签的 live 全文落 store，再按 panelId 注销全部登记
      //（视图即将销毁，且条目指向的是这个共享视图，之后不能再从它取内容）。
      const tabId = currentTabIdRef.current;
      if (tabId) flushTabContent(tabId);
      cancelContentSyncForPanel(panelId);
      setEditorView(panelId, null);
      setEditorViewState(null);
      viewRef.current?.destroy();
      viewRef.current = null;
    };
  }, [panelId]);

  useEffect(() => {
    const reload = () => {
      void loadUserExtensions(invoke).then((commands) => {
        setUserSlashCommands(commands);
      });
      void loadPluginSlashCommands(invoke).then((commands) => {
        setSlashPluginCommands(commands);
      });
    };
    window.addEventListener("extensions-changed", reload);
    return () => window.removeEventListener("extensions-changed", reload);
  }, []);

  /**
   * `.html` 的「编辑」走可视化面板，CM6 退到源码模式（design D7）。
   *
   * CM6 容器只是被 `display:none` 藏起来，**不销毁**——这样源码模式的 undo 栈
   * 与选区在 可视化 → 源码 之间来回切时都还在。
   */
  const htmlVisual = tab?.fileKind === "html" && editorMode === "edit";
  const cmVisible = !!tab && editorMode !== "preview" && !htmlVisual;

  // 切到非编辑页签（预览 / HTML 可视化）时释放本格编辑态媒体占位（round-11）。
  // 切到预览页签时 CM6 插件不再扫描，旧编辑态注册会让覆盖层残留到新文档上
  // （真机「切换到其他页签显示[Image 1]」）。延迟到装饰重配（`decorCompartment`
  // 会销毁编辑态插件并 `syncEditMediaSlots` 重扫）之后再释放，否则重扫会把
  // 旧占位重新 show。切到编辑页签不释放：由下方 re-scan 重新注册。
  useEffect(() => {
    // cmVisible 翻转（模式切换）也会触发本 effect，但只在 tab 真正变化时释放：
    // 模式切换不得最小化预览源（#2254 连续性契约）。
    if (prevTabIdRef.current === tab?.id) return;
    prevTabIdRef.current = tab?.id;
    if (cmVisible) return;
    const raf = requestAnimationFrame(() => {
      releaseEditMediaSlotsForPane(panelId);
      minimizeForeignPreviewSources(panelId, tab?.path ?? null);
    });
    return () => cancelAnimationFrame(raf);
  }, [tab?.id, cmVisible, panelId]);

  // 切回编辑页签时补一次编辑态占位扫描（round-11）。内容同步在「同修订号已
  // 应用」时早退、不 dispatch，`editMediaSlotRegistrar` 的 docChanged 分支
  // 不会跑；而 `releaseEditMediaSlotsForPane` 已清掉注册表，占位不会自动
  // 重新 show → 切回后视频不显示。这里在内容同步后补扫一次。
  useEffect(() => {
    if (!cmVisible) return;
    const view = viewRef.current;
    if (!view) return;
    const raf = requestAnimationFrame(() => {
      if (getEditorView(panelId) !== view) return;
      syncEditMediaSlots(view.dom);
    });
    return () => cancelAnimationFrame(raf);
  }, [tab?.id, cmVisible, panelId]);
  const tabId = tab?.id;
  const searchFloatOpen = useSearchFloatStore((s) => s.openPaneId === panelId);
  const searchPanelPos = useEditorStore(
    (s) => s.config.searchPanel?.defaultPos ?? "center",
  );
  // 属性面板显隐 / 折叠：随 decorCompartment 热重配 frontmatter 隐藏装饰，
  // 不销毁重建 EditorView（折叠态跨模式保留、undo/选区不丢）。
  const propPanelHidden = useDocPropertyPanelStore((s) =>
    tab?.id ? (s.docs[tab.id]?.hidden ?? false) : false,
  );
  const propPanelCollapsed = useDocPropertyPanelStore((s) =>
    tab?.id ? (s.docs[tab.id]?.collapsed ?? false) : false,
  );

  // 含 frontmatter 的 markdown 文档把属性块嵌进正文流；无 frontmatter 的
  // 文档（或面板隐藏时）退回内容区上方的固定宿主。
  const markdownKind = tab?.fileKind === "markdown";
  const frontmatterPresent = useMemo(
    () =>
      markdownKind ? findFrontmatterBlock(tab?.content ?? "") !== null : false,
    [markdownKind, tab?.content],
  );
  // 切页签时释放旧文档的预览态媒体占位 root：PreviewView 随页签切换并不卸载
  // （ContentArea 常驻），新文档若为编辑态则 PreviewView 直接不挂载，其
  // hydrate 里的 release 不会跑——旧 root 的媒体源保持可见，浮层残留（#2746）。
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (el) releasePreviewMediaSlots(el);
  }, [tab?.id]);
  // 嵌入态：编辑态 + 含 frontmatter + 面板可见（折叠态同嵌入，折叠条随正文滚动）。
  // 此时属性块由 frontmatter 块的 replace 型块 widget 承载（高度进 CM6 高度图，
  // 坐标不偏移），固定宿主让位。
  const embedActive =
    markdownKind &&
    editorMode === "edit" &&
    frontmatterPresent &&
    !propPanelHidden;
  const [embedHost, setEmbedHost] = useState<HTMLElement | null>(null);
  // 宿主按本格自查：分屏下模块级单槽会被另一格的 effect 覆盖（#1226）。widget
  // DOM 在 CM 更新期间创建，故在 rAF 里查本格 EditorView DOM。
  //
  // 装饰翻转（选区落入 frontmatter → 隐藏撤销、widget DOM 销毁；选区移出 →
  // 隐藏恢复、widget DOM 重建）不改变上面任一依赖，旧宿主被 detach 后 portal
  // 仍渲染进去 → 属性块不可见（#1244）。用 MutationObserver 跟踪本格 widget 增删，
  // 重建后重新挂到新宿主；identity 比较避免 portal 自身改动触发循环。
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const requery = () => {
      const next = embedActive
        ? view.dom.querySelector<HTMLElement>(`.${DPB_EMBED_CLASS}`)
        : null;
      setEmbedHost((prev) => (prev === next ? prev : next));
    };
    const frame = requestAnimationFrame(requery);
    const observer = new MutationObserver(requery);
    observer.observe(view.contentDOM, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [embedActive, propPanelCollapsed, tab?.id, editorViewState]);

  useEffect(() => {
    const view = viewRef.current;
    if (!embedHost || !view) return;
    const ro = new ResizeObserver(() => view.requestMeasure());
    ro.observe(embedHost);
    return () => ro.disconnect();
  }, [embedHost]);

  // 撤销历史不跨页签（#321）：一个面板只有一个 EditorView，历史却是
  // EditorState 的一部分。切页签时清空它，否则 A 页签的编辑会让 B 页签的
  // 一次 Ctrl+Z 把 B 的内容退回成 A 的内容。`reconfigure([])` 摘掉 history
  // 字段再装回才会重新初始化（见 setup.ts 的 historyCompartment 注释）。
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !tabId) return;
    view.dispatch({ effects: historyCompartment.reconfigure([]) });
    view.dispatch({ effects: historyCompartment.reconfigure(history()) });
    // 切页签 / 卸载时：先把旧页签的待写内容落 store，再注销它的登记，然后把视图
    // 交给新页签复用。cleanup 捕获的是切走前的 tabId，正好是「outgoing 页签」。
    return () => {
      // 卸载：create-view cleanup 已 flush + 按 panelId 全清，且视图即将销毁。
      if (viewDestroyedRef.current) return;
      flushTabContent(tabId);
      cancelContentSync(tabId);
    };
  }, [tabId]);

  // 进入预览（cmVisible 转 false）时视图即将隐藏，先 flush，避免快照停在节流窗口。
  // 然后注销登记：预览态的编辑（如拖宽写回 {width}）走 store 文本路径，隐藏的
  // 编辑器视图内容已过期——若登记留着，自动保存/关闭等路径的 flushTabContent
  // 会把过期视图文本写回 store，把预览写回的宽度覆盖掉（真机「缩小后点别处
  // 画面还原」）。切回编辑时 sync effect 会把 store 现行内容灌进视图。
  useEffect(() => {
    if (cmVisible) return;
    const id = currentTabIdRef.current;
    if (id) {
      flushTabContent(id);
      cancelContentSync(id);
    }
  }, [cmVisible]);

  // Sync tab content → editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !tab) return;
    // 预览态不预热编辑器：把整篇文档 dispatch 进 CM6 会同步跑一遍语法解析，
    // 大 HTML 首屏被它拖慢；初始 dispatch 还会把页签标脏，让 HTML 预览从
    // asset 直载退回禁脚本的 srcdoc。首次切到编辑/源码时再同步（#276）。
    if (!cmVisible) return;

    // 应用前校验视图归属：分屏同页签时另一格的 ContentArea 也可能持有本格
    // panelId 的注册，归属不符说明这份 view 已不是本格在用的那个。
    if (getEditorView(panelId) !== view) return;

    const revision = tab.contentRevision ?? 0;
    const applied = getLastAppliedRevision(view, tab.id);

    // 本面板刚写出去的那一份：回声。标记后跳过，内容不会被自己重灌。
    // 只在「本页签已装载过」时判定——刚切过来的页签不能凭修订号认领回声。
    if (
      applied !== null &&
      tab.lastWriter === panelId &&
      revision === lastWrittenRevisionRef.current
    ) {
      setLastAppliedRevision(view, tab.id, revision);
      return;
    }
    // 已应用过同修订号或更新的内容：陈旧回灌，跳过（否则旧快照倒灌覆盖新输入）。
    if (applied !== null && revision <= applied) return;

    const current = view.state.doc.toString();
    // 最小 diff：只覆盖真正变化的区间。首次装载 / 空文档 → 目标文档时前缀与
    // 后缀都是 0，自然退化成整篇灌入，这正是唯一允许整篇替换的时机。
    const diff = diffContent(current, tab.content);
    if (diff) {
      const docLength = current.length;
      view.dispatch({
        changes: {
          from: Math.min(diff.from, docLength),
          to: Math.min(diff.to, docLength),
          insert: diff.insert,
        },
        // 内容同步不是用户编辑，不能进历史：否则一次 Ctrl+Z 会退回同步前的
        // 空文档，把整篇正文清空且无法恢复（#321）。`isolateHistory` 先于
        // `addToHistory === false` 的早退执行，把这次程序回灌与相邻的用户
        // 编辑分组切断（design D2 / D5）。
        annotations: [
          Transaction.addToHistory.of(false),
          isolateHistory.of("before"),
        ],
      });
    }
    setLastAppliedRevision(view, tab.id, revision);

    if (tab.fileKind !== currentKindRef.current) {
      currentKindRef.current = tab.fileKind;
      view.dispatch({
        effects: langCompartment.reconfigure(
          createLanguageExtension(tab.fileKind),
        ),
      });
    }
    // `tab.content` 也要跟进：可视化编辑不经过 CM6，改完切到源码时必须把新内容
    // dispatch 进去，否则源码里还是打开时的旧文档，再一敲字就把编辑结果覆盖回去。
  }, [
    tab?.id,
    tab?.fileKind,
    tab?.content,
    tab?.contentRevision,
    tab?.lastWriter,
    cmVisible,
  ]);

  /**
   * 新建文档（未落盘）首次装载：把光标放进正文起点并聚焦。
   *
   * 新建走 `newDocFrontmatter()`（`---\ncreated…\nupdated…\n---\n\n`），正文为空；
   * 默认光标停在文首（frontmatter 块起点），属性块下方看不到光标，用户以为
   * 「没定位」。这里在内容同步后把选区设到 `bodyStart`（frontmatter 闭合后
   * 第一行），聚焦并把光标滚进视口（#2553）。
   *
   * 竞态修复（#2617）：旧实现把「已聚焦」标记写在 rAF 之前，而 effect 依赖
   * `tab?.content`——属性面板 / 日期写回 frontmatter 时 content 变化触发重跑，
   * cleanup 取消掉那个还没执行的 rAF，标记却已置位，光标永远不会落到正文。
   * 现在：标记只在 rAF **内**（真正 dispatch 之后）置位；依赖收窄为
   * `contentRevision`（内容同步的离散信号），不再被同修订号的写回重跑；
   * 并在每帧前校验视图归属与块定位，避免过期帧把光标投到别的文档。
   */
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !tab || !cmVisible) return;
    if (tab.path) return;
    if (markdownKind !== true) return;
    if (newDocFocusedRef.current === tab.id) return;
    const tabId = tab.id;
    const frame = requestAnimationFrame(() => {
      // 帧执行时视图可能已被切走 / 复用：归属不符则放弃，交给新页签的 effect。
      if (getEditorView(panelId) !== view) return;
      if (newDocFocusedRef.current === tabId) return;
      const current = useStore.getState().tabs[tabId];
      if (!current || current.path) return;
      const block = findFrontmatterBlock(current.content);
      if (!block) return;
      // 光标落「属性面板下一行行首」：面板 widget 占 block.start..bodyStart，
      // bodyStart 是块后第一行；新建文档该行是空行（newDocFrontmatter 以 `---\n\n`
      // 结尾），光标贴 widget 右缘像「面板右侧」（#2719）。跳过块后连续空行，
      // 落到正文第一个非空行行首；正文为空时落文档末尾。
      const caret = bodyStartAfterBlankLines(current.content, block.bodyStart);
      view.dispatch({
        selection: { anchor: caret },
        scrollIntoView: true,
      });
      view.focus();
      syncDomSelection(view);
      newDocFocusedRef.current = tabId;
    });
    return () => cancelAnimationFrame(frame);
    // 依赖取离散的 contentRevision（内容同步信号）而非整个 tab 对象：tab 每次
    // 渲染都是新引用，带上会让 effect 在无关变化（选区 / 滚动）上重跑，rAF 被
    // 反复取消，反而放大竞态。
  }, [
    tab?.id,
    tab?.path,
    tab?.contentRevision,
    cmVisible,
    markdownKind,
    panelId,
  ]);

  /**
   * 从预览切回编辑时强制重测视口。
   *
   * 编辑器容器在预览态是 `display: none`，CM6 量到的高度是 0，只渲染了很少
   * 几行；切回可见后它**不会自己重新测量**，于是只剩顶部一截内容、下面全空
   * （预览 → 编辑偶发空白）。等一帧让布局落定再 requestMeasure。
   */
  useEffect(() => {
    // 只有 CM6 真正可见时才测；隐藏态的测量结果恒为 0 高度。
    // 依赖里带上 cmVisible，才能覆盖「可视化 → 源码」这条解除隐藏的路径。
    if (!cmVisible) return;
    const view = viewRef.current;
    if (!view) return;
    const frame = requestAnimationFrame(() => view.requestMeasure());
    return () => cancelAnimationFrame(frame);
  }, [editorMode, cmVisible]);

  // Toggle decorations on mode change
  useEffect(() => {
    if (!viewRef.current || !tab) return;
    // 无 frontmatter 时 createFrontmatterHideDecorations 早退为 null，不会建
    // widget，因此这里可以无条件置真；折叠呈现由 DocPropertyBar 依 store 决定。
    // 隐藏态仍须 hide:true 以移除源码，只是不装配 widget 宿主（D5）。
    const frontmatterHide: FrontmatterHideOptions | null =
      editorMode === "edit"
        ? { hide: true, embedPanel: !propPanelHidden }
        : null;
    // 与装饰重配同事务迁移光标：否则「让位」会让面板可见的编辑态一直露出源码块。
    const selection = frontmatterSelectionFix(
      viewRef.current.state,
      frontmatterHide,
    );
    viewRef.current.dispatch({
      ...(selection ? { selection } : {}),
      effects: [
        decorCompartment.reconfigure(
          decorationsForMode(
            editorMode,
            tab.fileKind,
            frontmatterHide,
            panelId,
            decorationOptions,
          ),
        ),
        // 行号按文件类型 + 模式条件装回（#858）：切页签 / 切模式都走这里，
        // 不销毁重建 EditorView。
        lineNumbersCompartment.reconfigure(
          lineNumbersForMode(editorMode, tab.fileKind),
        ),
      ],
    });
  }, [
    editorMode,
    tab?.fileKind,
    editorViewState,
    propPanelHidden,
    propPanelCollapsed,
  ]);

  const renderPropertyBar = () => (
    <DocPropertyBar
      content={tab?.content ?? ""}
      mode={editorMode}
      isNewDoc={!tab?.path}
      docKey={tab?.id ?? ""}
      docId={tab?.path ?? tab?.id ?? ""}
      panelId={panelId}
    />
  );
  const previewHasContent =
    frontmatterPresent || (tab?.content ?? "").trim().length > 0;
  // D8：预览态无论有无 frontmatter 都把属性块放进预览内容流首块；
  // 空文档不渲染空壳（无 frontmatter 且正文为空）。
  const showPreviewPropertyBlock =
    markdownKind &&
    editorMode === "preview" &&
    previewHasContent &&
    !propPanelHidden;
  // 固定宿主：嵌入态与预览内容流块都不渲染它；源码态仍挂载（display:none），
  // 与既有「源码态面板 display:none」断言一致。固定宿主只服务「编辑态 +
  // 无 frontmatter」；源码态仍挂载但 display:none，预览态一律走 PreviewView
  // 的 leading（含空态判定后不渲染）。
  const showFixedPropertyHost =
    markdownKind &&
    editorMode !== "preview" &&
    !embedActive &&
    !showPreviewPropertyBlock &&
    !propPanelHidden;
  // 隐藏态宿主（#2617）：面板隐藏时固定宿主与嵌入宿主都不存在，恢复条无处可挂。
  // 这里补一个轻宿主专门承载恢复条，位置与固定宿主同位（正文上方右侧）。
  const showHiddenReopenHost =
    markdownKind && editorMode !== "preview" && propPanelHidden && !embedActive;

  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        position: "relative",
        // 排版变量挂在公共祖先：属性面板与编辑区同源取 --type-measure，
        // 面板宽度才能对齐正文测量宽度（#1040）。
        ...editorThemeVars,
      }}
      className="dark:bg-gray-800"
    >
      {markdownKind && showFixedPropertyHost && (
        <div
          data-testid="doc-property-host"
          style={{
            flex: "0 0 auto",
            position: "relative",
            // 非活动 docx 常驻层 z-index:0，属性栏需高于它（#3175）。
            zIndex: 1,
            padding: "12px 16px",
            display: editorMode === "source" ? "none" : "block",
          }}
        >
          {renderPropertyBar()}
        </div>
      )}
      {markdownKind && showHiddenReopenHost && (
        <div
          data-testid="doc-property-host"
          style={{
            flex: "0 0 auto",
            position: "relative",
            // 非活动 docx 常驻层 z-index:0，属性栏需高于它（#3175）。
            zIndex: 1,
            padding: "12px 16px",
            display: editorMode === "source" ? "none" : "block",
          }}
        >
          {renderPropertyBar()}
        </div>
      )}
      <div
        ref={scrollContainerRef}
        className="content-scroll"
        style={{
          flex: 1,
          position: "relative",
          // #3175：不透明底 + z-index 盖住非活动 docx 常驻层。只切换堆叠顺序，
          // 不在 docx 层上改 opacity/pointer-events/aria-hidden（那些会触发 WKWebView
          // 对 19 万节点子树重算/重合成，实测 1–4s）。
          background: "var(--app-bg)",
          zIndex: hasActiveDedicatedLayer ? 0 : 1,
          overflow: "auto",
          // 外层滚动容器同样关掉原生滚动锚定（#2722）：编辑态内滚在 .cm-scroller，
          // 预览态滚在本容器；WKWebView 的锚定补偿在含视频块的文档里会拉回
          // scrollTop，表现为视频块周边内容抖动。.cm-scroller 已有同名规则，
          // 此处补齐外层，两态口径一致。
          overflowAnchor: "none",
          // 预览滚动出界（rubber-band）不再穿透露出无底色层（#2829 对账 #2）；
          // WKWebView 特性，headless 不复现，真机确认随交付说明。
          overscrollBehavior: "contain",
        }}
      >
        <div
          ref={editorRef}
          className="cm-editor-container"
          style={{
            height: "100%",
            display: cmVisible ? "block" : "none",
          }}
        />
        {htmlVisual && tab && (
          <HtmlVisualEditor
            content={tab.content}
            filePath={tab.path}
            onContentChange={(updater) => {
              // 可视化回写前先把节流窗口里待写的源码内容落 store，否则基准是旧快照，
              // 可视化编辑会覆盖掉刚敲的字。
              flushTabContent(tab.id);
              // 以 store 里的最新值为基准求值，而不是渲染期的 tab.content
              const prev = useStore.getState().tabs[tab.id]?.content ?? "";
              const next = updater(prev);
              // 可视化回写不是面板输入：写入者记 "external"，源码面板才会把它
              // 当成外部变化灌进来（否则本格回声跳过，切回源码还是旧内容）。
              useStore.getState().updateTabContent(tab.id, next, "external");
              return next;
            }}
          />
        )}
        {liveKeptIds.map((keptId) => {
          const keptTab = tabs[keptId];
          if (
            !keptTab ||
            keptTab.fileKind === "docx" ||
            keptTab.fileKind === "image"
          )
            return null;
          const active = keptId === activeViewerTabId;
          return (
            <div
              key={`keep-alive-${keptId}`}
              data-keep-alive-tab={keptId}
              data-keep-alive-active={active ? "true" : "false"}
              aria-hidden={active ? undefined : true}
              style={{ display: active ? "contents" : "none" }}
            >
              {keptTab.fileKind === "xlsx" ? (
                <XlsxViewer
                  key={keptId}
                  filePath={keptTab.path}
                  sessionKey={keptId}
                />
              ) : keptTab.fileKind === "pptx" ? (
                <PptxViewer
                  key={keptId}
                  filePath={keptTab.path}
                  sessionKey={keptId}
                />
              ) : keptTab.fileKind === "xmind" ? (
                <XmindViewer key={keptId} filePath={keptTab.path} />
              ) : keptTab.fileKind === "excalidraw" ? (
                <ExcalidrawViewer
                  key={keptId}
                  filePath={keptTab.path}
                  sessionKey={keptId}
                  unsavedContent={keptTab.path ? null : keptTab.content || null}
                />
              ) : keptTab.fileKind === "drawio" ||
                keptTab.fileKind === "vsdx" ||
                keptTab.fileKind === "vsd" ? (
                <DrawioViewer
                  key={keptId}
                  filePath={keptTab.path}
                  sessionKey={keptId}
                  unsavedContent={keptTab.path ? null : keptTab.content || null}
                />
              ) : (
                <PreviewView
                  key={keptId}
                  content={keptTab.content}
                  fileKind={keptTab.fileKind}
                  filePath={keptTab.path}
                  sessionKey={keptId}
                  onMediaResize={getMediaResizeHandler(keptId)}
                  leading={
                    active && showPreviewPropertyBlock ? (
                      <div
                        className="doc-property-embed-preview"
                        data-testid="doc-property-host"
                      >
                        {renderPropertyBar()}
                      </div>
                    ) : null
                  }
                />
              )}
            </div>
          );
        })}
        {editorMode === "preview" &&
          tab &&
          EPHEMERAL_VIEWER_KINDS.has(tab.fileKind) &&
          tab.fileKind !== "browser" && (
            <PreviewView
              key={tab.id}
              content={tab.content}
              fileKind={tab.fileKind}
              filePath={tab.path}
              sessionKey={tab.id}
              onMediaResize={getMediaResizeHandler(tab.id)}
              leading={
                showPreviewPropertyBlock ? (
                  <div
                    className="doc-property-embed-preview"
                    data-testid="doc-property-host"
                  >
                    {renderPropertyBar()}
                  </div>
                ) : null
              }
            />
          )}
        {editorMode === "preview" && tab && !readingMode && (
          <ReadingProgressInk scrollEl={activeScrollEl} />
        )}
      </div>
      {docxKeptIds.map((id) => {
        const docxTab = tabs[id];
        if (!docxTab) return null;
        const active = id === activeViewerTabId;
        return (
          <div
            key={`docx-layer-${id}`}
            ref={bindDocxLayer(id)}
            className="docx-keepalive-layer"
            data-keep-alive-tab={id}
            data-keep-alive-active={active ? "true" : "false"}
            data-docx-layer={id}
            style={{
              position: "absolute",
              inset: 0,
              overflow: "auto",
              overflowAnchor: "none",
              overscrollBehavior: "contain",
              background: "var(--app-bg)",
              // #3175：只切 z-index，绝不改 opacity / pointer-events / aria-hidden
              //（后两者继承/触发 AX 重算，会让 WKWebView 重建整棵 19 万节点子树）。
              zIndex: active ? 5 : 0,
            }}
          >
            <DocxViewer
              key={id}
              filePath={docxTab.path}
              sessionKey={id}
              active={active}
            />
          </div>
        );
      })}
      {imageKeptIds.map((id) => {
        const imageTab = tabs[id];
        if (!imageTab) return null;
        const active = id === activeImageKeptId;
        return (
          <div
            key={`image-layer-${id}`}
            className="image-keepalive-layer"
            data-keep-alive-tab={id}
            data-keep-alive-active={active ? "true" : "false"}
            data-image-layer={id}
            style={{
              position: "absolute",
              inset: 0,
              overflow: "hidden",
              background: "var(--app-bg)",
              // #3179：只切 z-index；层始终保持布局（不切 display/opacity）。
              zIndex: active ? 5 : 0,
            }}
          >
            <PreviewView
              content={imageTab.content}
              fileKind={imageTab.fileKind}
              filePath={imageTab.path}
              sessionKey={id}
              onMediaResize={getMediaResizeHandler(id)}
              leading={null}
            />
          </div>
        );
      })}
      {embedHost && embedActive && createPortal(renderPropertyBar(), embedHost)}
      {tab?.fileKind === "markdown" && (
        <OutlineMenu
          mode={editorMode}
          documentText={tab.content}
          view={editorViewState}
          container={scrollContainer}
          panelId={panelId}
        />
      )}
      {tab && (
        // key 跟随默认位置：改设置即重挂浮窗，拖后位置/尺寸让位给新默认。
        <SearchReplacePanel
          key={searchPanelPos}
          open={searchFloatOpen}
          content={tab.content}
          mode={editorMode}
          defaultPos={searchPanelPos}
          container={scrollContainer}
          panelId={panelId}
        />
      )}
      {notice && (
        <div
          role="status"
          data-testid="paste-notice"
          className="fixed bottom-6 left-1/2 z-[2147483000] -translate-x-1/2 rounded-full bg-gray-900/90 px-4 py-2 text-sm text-white shadow-lg dark:bg-gray-700/95"
        >
          {notice}
        </div>
      )}
    </div>
  );
}

// #2069：拖动期三个 props 引用稳定，memo 切断「拖一格 → 全部窗格内容重渲染」。
export default memo(ContentArea);
