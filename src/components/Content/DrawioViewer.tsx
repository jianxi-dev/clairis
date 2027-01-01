import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { base64ToBytes } from "../../lib/export/base64";
import { drawioErrorMessage } from "./drawioSaveBridge";
import {
  getDrawioScaleMemory,
  setDrawioScaleMemory,
} from "../../lib/viewerZoomMemory";
import {
  registerDrawioSvgProvider,
  unregisterDrawioSvgProvider,
} from "../../lib/drawioSvgRegistry";
import { importVsdxToMxfile } from "../../lib/vsdxImport";

/** 老式二进制 Visio（.vsd）：官方客户端无离线转换路径，给可读提示。 */
const VSD_UNSUPPORTED =
  "离线不支持老式二进制 Visio（.vsd）转换，请另存为 .vsdx 或 .drawio 后再打开";

/**
 * 新建 Drawio 图的种子：最小 mxfile XML（未压缩、结构完整），可渲染为空白画布。
 * 与 `builtins.ts` 的 `new-drawio-file` 命令共用（单一真相源）。
 */
export const DRAWIO_SEED_XML =
  '<mxfile><diagram id="page-1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';

/** 判断路径是否为老式二进制 Visio（.vsd）。 */
function isLegacyVsdPath(filePath: string | null): boolean {
  if (!filePath) return false;
  const name = filePath.split("/").pop() ?? filePath;
  return name.toLowerCase().endsWith(".vsd");
}

/**
 * drawio 只读查看（format-fidelity-a 票 4.2 / #2796）。
 *
 * 官方 `viewer.min.js`（Apache-2.0，v32.8.8，本地打包于
 * `public/viewers/drawio/viewer.min.js`）在 **sandbox iframe** 内离线渲染，
 * 替换自研 SVG（唯一渲染路径，自研实现仅存于 git 历史）。
 *
 * 数据链路：
 * - 页清单 / 告警：`read_drawio_pages`（Rust 解码 `<diagram>` 含压缩页）；
 * - 原文：`read_file_base64` 取真实文件字节 → 前端逐页抽出 mxGraphModel XML
 *   （含 URL-encode → base64 → raw deflate 压缩页）并净化；
 * - 渲染：宿主经 `postMessage` 把净化后的 mxGraphModel XML 传入 iframe，
 *   iframe 内 `GraphViewer` 渲染到自己的容器（宿主 DOM 不注入 drawio HTML）；
 * - 压缩页前端无法解压（或解压失败）时回退传完整 mxfile，由 iframe 内官方
 *   viewer 的 pako 解压并再次净化，任何路径都不丢页。
 *
 * 安全边界（审计 §2.5 前提 3）：
 * - iframe `sandbox="allow-scripts"`（不含 `allow-same-origin`，opaque origin）；
 * - per-response CSP：`default-src 'none'`、`connect-src 'none'`（零远程请求）、
 *   `img-src`/`font-src`/`style-src` 仅 `self`/`data:`/`blob:`（+ 内联样式）；
 * - 覆盖 `window.STYLE_PATH` / `window.RESOURCE_BASE` / `window.DRAWIO_BASE_URL`
 *   等为空、`window.mxLanguage="en"`、`mxLoadResources`/`mxLoadStylesheets`
 *   关闭、关闭 stencil 动态加载 / eval；
 * - 净化 `mxGraphModel@style` 未知值、`extFonts`、远程图片 URL、标签内危险
 *   HTML（宿主净化 + iframe 渲染前再次净化，双重防线）。
 *
 * 只读：无 contenteditable / 编辑入口 / CM6 / 保存路径；文件字节不变。
 * 多页：消费 `read_drawio_pages` 页清单，页签切换 → 画布呈现对应页；
 * `decodeFailed` 页显示错误态页条目（不丢页）。
 * 缩放：适应画布（fit）/ 放大 / 缩小 / 重置。
 * 告警：解析告警（含不支持的自定义 stencil）显式告警条，不静默丢弃。
 *
 * 样式走独立只读作用域（.viewer-scope，见 styles/viewers.css）。
 */

/** 受控图节点（与 Rust `DrawioNode` camelCase 对齐）。 */
export interface DrawioNode {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 受控图连线（与 Rust `DrawioEdge` camelCase 对齐）。 */
export interface DrawioEdge {
  id: string;
  source: string;
  target: string;
  label: string;
}

/** 多页 drawio 的页条目（与 Rust `DrawioPage` camelCase 对齐）。 */
export interface DrawioPage {
  pageId: string;
  name: string;
  nodes: DrawioNode[];
  edges: DrawioEdge[];
  decodeFailed: boolean;
}

/** 解析告警（与 Rust `DrawioParseWarning` camelCase 对齐）。 */
export interface DrawioParseWarning {
  kind: string;
  detail: string;
}

/** 多页解码结果（与 Rust `DrawioPages` camelCase 对齐）。 */
export interface DrawioPages {
  pages: DrawioPage[];
  warnings: DrawioParseWarning[];
}

interface DrawioViewerProps {
  /** drawio 绝对路径；为空时显示占位。 */
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放大小，关页签/重启重置。 */
  sessionKey?: string | null;
  /** 未落盘新建图的种子 mxfile XML；有值时跳过读盘直接进编辑态。 */
  unsavedContent?: string | null;
}

/** 宿主 → iframe 的消息类型。 */
type HostMessage =
  | {
      type: "drawio:render";
      /** 净化后的 mxGraphModel XML；回退路径下为完整 mxfile XML。 */
      xml: string;
      pageId: string;
      pageIndex: number;
      dark?: boolean;
      /** 切回已打开过的页签时恢复上次缩放比例。 */
      scale?: number;
    }
  | { type: "drawio:zoom"; delta: number }
  | { type: "drawio:fit" }
  | { type: "drawio:reset" }
  | { type: "drawio:get-svg"; requestId: number };

/** iframe → 宿主的消息类型。 */
type FrameMessage =
  | { type: "drawio:ready" }
  | { type: "drawio:rendered"; pageId: string }
  | { type: "drawio:scale"; scale: number }
  | { type: "drawio:svg"; requestId: number; svg: string }
  | { type: "drawio:error"; message: string };

/** 本地打包的官方 viewer 脚本路径（同源，离线）。 */
const VIEWER_SCRIPT_PATH = "/viewers/drawio/viewer.min.js";

/** drawio 解析 / 读取失败时的可读错误。 */
const INVALID_DRAWIO_XML = "不是有效的 Draw.io 图（XML 解析失败）";
const INVALID_DRAWIO_STRUCTURE =
  "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）";

/**
 * 净化 mxGraphModel DOM（原地修改）。
 *
 * 自包含（不引用模块级变量）：会被 `toString()` 注入 iframe bootstrap，
 * 在官方 viewer 渲染前再次净化（审计 §2.5 前提 3(d) 双重防线）。
 */
export function sanitizeDrawioModel(model: Element): void {
  const LOCAL_ASSET = /^(data:|blob:)/i;
  const ALLOWED_THEME: Record<string, boolean> = {
    "default-style2": true,
    darkTheme: true,
    "default-old": true,
  };

  const sanitizeStyle = (style: string): string => {
    let out = style;
    // 远程 / 非本地 image= 项整段剔除（图片只走 data: / blob: 受控通路）。
    out = out.replace(
      /(^|;)\s*image\s*=\s*([^;]*)/gi,
      (whole: string, sep: string, val: string) =>
        LOCAL_ASSET.test(val.trim()) ? whole : sep,
    );
    // 远程 url(...) 引用（字体 / 背景）替换为 none。
    out = out.replace(
      /url\(\s*["']?\s*(?:(?:https?:)?\/\/|javascript:|data:text\/html)[^)]*\)/gi,
      "none",
    );
    return out;
  };

  const sanitizeLabel = (value: string): string => {
    let out = value;
    out = out.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "");
    out = out.replace(/<script\b[^>]*\/?>/gi, "");
    out = out.replace(
      /<(iframe|object|embed|link|meta)\b[\s\S]*?<\/\1\s*>/gi,
      "",
    );
    out = out.replace(/<(iframe|object|embed|link|meta)\b[^>]*\/?>/gi, "");
    out = out.replace(/<img\b[^>]*>/gi, (tag: string) => {
      const m = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
      const src = m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
      return LOCAL_ASSET.test(src.trim()) ? tag : "";
    });
    out = out.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    out = out.replace(/javascript\s*:/gi, "");
    return out;
  };

  const elements: Element[] = [model];
  const descendants = model.getElementsByTagName("*");
  for (let i = 0; i < descendants.length; i += 1) {
    elements.push(descendants[i]);
  }
  for (const el of elements) {
    if (el.hasAttribute("extFonts")) el.removeAttribute("extFonts");
    const style = el.getAttribute("style");
    if (style !== null) {
      if (el.nodeName === "mxGraphModel") {
        const theme = style.trim();
        // 未知主题名会诱发 STYLE_PATH/<style>.xml 条件加载 → 剔除。
        if (theme !== "" && !ALLOWED_THEME[theme]) {
          el.removeAttribute("style");
        }
      } else {
        el.setAttribute("style", sanitizeStyle(style));
      }
    }
    if (el.nodeName === "mxGraphModel" && el.hasAttribute("backgroundImage")) {
      const bg = el.getAttribute("backgroundImage") ?? "";
      let ok = false;
      try {
        const parsed = JSON.parse(bg) as { src?: unknown };
        ok =
          typeof parsed.src === "string" && LOCAL_ASSET.test(parsed.src.trim());
      } catch {
        ok = false;
      }
      if (!ok) el.removeAttribute("backgroundImage");
    }
    for (const attr of ["value", "label"]) {
      const v = el.getAttribute(attr);
      if (v !== null && v.indexOf("<") >= 0) {
        el.setAttribute(attr, sanitizeLabel(v));
      }
    }
  }
}

/** viewer.min.js 文本缓存（模块级，避免每次开图重新拉取 3.86MB）。 */
let viewerScriptCache: string | null = null;
let viewerScriptPromise: Promise<string> | null = null;

/**
 * 取本地 viewer.min.js 文本（同源请求，离线判定门：非远程）。
 * 失败时 reject，由调用方显示错误态。
 */
function loadViewerScript(): Promise<string> {
  if (viewerScriptCache !== null) return Promise.resolve(viewerScriptCache);
  if (viewerScriptPromise) return viewerScriptPromise;
  viewerScriptPromise = fetch(VIEWER_SCRIPT_PATH)
    .then((res) => {
      if (!res.ok) {
        throw new Error(`viewer.min.js 加载失败（HTTP ${res.status}）`);
      }
      return res.text();
    })
    .then((text) => {
      viewerScriptCache = text;
      return text;
    })
    .catch((e: unknown) => {
      viewerScriptPromise = null;
      throw e;
    });
  return viewerScriptPromise;
}

/**
 * iframe 内联 bootstrap：离线配置覆盖 + 消息监听 + 净化 + GraphViewer 渲染。
 *
 * 该脚本与 viewer.min.js 一起内联进 srcdoc（opaque origin 无法跨源加载脚本）。
 * 渲染容器为 `#drawio-canvas`；每次 render 清空重建，避免旧图残留。
 */
function buildFrameBootstrap(): string {
  const sanitizerSource = sanitizeDrawioModel.toString();
  return `
(function () {
  // ── 审计 §2.5 前提 3(b)：离线配置覆盖（不配 url，不开资源/样式表加载）──
  window.STYLE_PATH = "";
  window.RESOURCE_BASE = "";
  window.SHAPES_PATH = "";
  window.STENCIL_PATH = "";
  window.DRAWIO_BASE_URL = "";
  window.DRAWIO_VIEWER_BASE = "";
  window.PROXY_URL = "";
  window.mxLanguage = "en";
  window.mxLoadResources = false;
  window.mxLoadStylesheets = false;
  try {
    if (window.mxStencilRegistry) {
      // 禁止动态拉取外部 stencil 库（离线）；同时关闭 eval。
      window.mxStencilRegistry.dynamicLoading = false;
      window.mxStencilRegistry.allowEval = false;
    }
  } catch (e) { /* 忽略 */ }

  var sanitizeModel = ${sanitizerSource};

  var container = document.getElementById("drawio-canvas");
  var currentViewer = null;
  var renderSeq = 0;

  function post(msg) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, "*");
      }
    } catch (e) { /* 宿主已卸载 */ }
  }

  function destroyViewer() {
    if (currentViewer) {
      try {
        if (currentViewer.graph && currentViewer.graph.destroy) {
          currentViewer.graph.destroy();
        }
      } catch (e) { /* 忽略 */ }
      currentViewer = null;
    }
    if (container) container.innerHTML = "";
  }

  // 把当前图形在视口内水平 / 垂直居中（GraphViewer 自带 fit 只贴左上，宽图
  // 或高图缩放后会在另一轴留下大块空白）。
  function centerCurrentGraph() {
    if (!currentViewer || !currentViewer.graph) return;
    try {
      var g = currentViewer.graph;
      var v = g.view;
      var b = g.getGraphBounds();
      if (!b || !isFinite(b.width) || !isFinite(b.height)) return;
      var sc = v.getScale() || 1;
      var tr = v.getTranslate();
      var cw = g.container.clientWidth;
      var ch = g.container.clientHeight;
      var dx = (cw - b.width) / 2 - b.x;
      var dy = (ch - b.height) / 2 - b.y;
      v.setTranslate(tr.x + dx / sc, tr.y + dy / sc);
    } catch (e) { /* 忽略居中失败 */ }
  }

  function fitAndCenter() {
    if (!currentViewer || !currentViewer.graph) return;
    try { currentViewer.graph.fit(); } catch (e) { /* 忽略 */ }
    centerCurrentGraph();
    lastWidth = container ? container.clientWidth : 0;
    lastHeight = container ? container.clientHeight : 0;
    postScale();
  }

  var lastWidth = 0;
  var lastHeight = 0;
  var resizeRaf = 0;
  var panRaf = 0;
  var pendingPanX = 0;
  var pendingPanY = 0;
  var dragState = null;
  var gestureBaseScale = 1;
  var pinchAnchorX = null;
  var pinchAnchorY = null;

  function postScale() {
    if (!currentViewer || !currentViewer.graph) return;
    var sc = viewScale();
    if (isFinite(sc) && sc > 0) post({ type: "drawio:scale", scale: sc });
  }

  function graphView() {
    return currentViewer && currentViewer.graph ? currentViewer.graph.view : null;
  }

  function viewScale() {
    var v = graphView();
    return v ? (v.getScale() || 1) : 1;
  }

  function flushPan() {
    panRaf = 0;
    var dx = pendingPanX;
    var dy = pendingPanY;
    pendingPanX = 0;
    pendingPanY = 0;
    if (!dx && !dy) return;
    var v = graphView();
    if (!v) return;
    var sc = v.getScale() || 1;
    var tr = v.getTranslate();
    try {
      v.setTranslate(tr.x + dx / sc, tr.y + dy / sc);
    } catch (e) { /* 忽略平移失败 */ }
  }

  function panBy(dx, dy) {
    if (!graphView()) return;
    pendingPanX += dx;
    pendingPanY += dy;
    if (!panRaf) panRaf = requestAnimationFrame(flushPan);
  }

  // 以视口内某点为锚设置绝对缩放（滚轮 / 捏合 / 工具条共用）。
  function applyScale(newScale, clientX, clientY) {
    var v = graphView();
    if (!v || !container) return;
    var oldScale = v.getScale() || 1;
    newScale = Math.max(0.05, Math.min(12, newScale));
    if (Math.abs(newScale - oldScale) < 0.0005) return;
    var rect = container.getBoundingClientRect();
    var px = typeof clientX === "number" ? clientX - rect.left : rect.width / 2;
    var py = typeof clientY === "number" ? clientY - rect.top : rect.height / 2;
    px = Math.max(0, Math.min(rect.width, px));
    py = Math.max(0, Math.min(rect.height, py));
    var tr = v.getTranslate();
    // mxGraph 视图换算：屏幕坐标 = (图坐标 + translate) * scale。
    var gx = px / oldScale - tr.x;
    var gy = py / oldScale - tr.y;
    var tx = px / newScale - gx;
    var ty = py / newScale - gy;
    try {
      if (v.scaleAndTranslate) v.scaleAndTranslate(newScale, tx, ty);
      else { v.setScale(newScale); v.setTranslate(tx, ty); }
      postScale();
    } catch (e) { /* 忽略缩放失败 */ }
  }

  function zoomAt(factor, clientX, clientY) {
    applyScale(viewScale() * factor, clientX, clientY);
  }

  // 捏合直接按手势目标比例缩放（不再做缓动插值 / 每帧重建整图），
  // 手指松开前始终零延迟跟手；滚轮与捏合共用同一轻量路径。

  function scheduleRefit() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      if (!container || !currentViewer || !currentViewer.graph || dragState) return;
      var w = container.clientWidth;
      var h = container.clientHeight;
      if (w === lastWidth && h === lastHeight) return;
      fitAndCenter();
    });
  }

  function parseDoc(text) {
    var doc = mxUtils.parseXml(text);
    if (!doc || !doc.documentElement) throw new Error("notADiagramFile");
    return doc;
  }

  // 从收到 XML 中取出目标页的 mxGraphModel：支持裸 mxGraphModel / mxfile
  // （含压缩页：用官方 bundle 自带 pako 的 Graph.decompress）。
  function extractModel(xml, pageId, pageIndex) {
    var doc = parseDoc(xml);
    var root = doc.documentElement;
    if (root.nodeName === "mxGraphModel") return root;
    var diagram = null;
    if (root.nodeName === "diagram") {
      diagram = root;
    } else {
      var diagrams = root.getElementsByTagName("diagram");
      if (diagrams.length > 0) {
        if (pageId) {
          for (var i = 0; i < diagrams.length; i += 1) {
            if (diagrams[i].getAttribute("id") === pageId) {
              diagram = diagrams[i];
              break;
            }
          }
        }
        if (!diagram) {
          var idx = Math.max(0, Math.min(diagrams.length - 1, pageIndex || 0));
          diagram = diagrams[idx];
        }
      }
    }
    if (!diagram) throw new Error("notADiagramFile");
    var child = null;
    var kids = diagram.childNodes || [];
    for (var c = 0; c < kids.length; c += 1) {
      if (kids[c].nodeType === 1 && kids[c].nodeName === "mxGraphModel") {
        child = kids[c];
        break;
      }
    }
    if (!child) {
      var text = mxUtils.trim(mxUtils.getTextContent(diagram));
      if (text.length > 0) {
        var xmlText = text;
        if (xmlText.charAt(0) !== "<") {
          var out = null;
          try { out = Graph.decompress(xmlText); } catch (e) { out = null; }
          if (!out || out.charAt(0) !== "<") {
            try {
              var decoded = decodeURIComponent(xmlText);
              if (decoded !== xmlText) out = Graph.decompress(decoded);
            } catch (e) { out = null; }
          }
          if (!out) throw new Error("decompressFailed");
          xmlText = out;
        }
        child = parseDoc(xmlText).documentElement;
        if (child.nodeName !== "mxGraphModel") {
          var inner = child.getElementsByTagName("mxGraphModel");
          child = inner.length > 0 ? inner[0] : null;
        }
      }
    }
    if (!child) throw new Error("notADiagramFile");
    return child;
  }

  function render(xml, pageId, pageIndex, dark, restoreScale) {
    var seq = (renderSeq += 1);
    try { document.documentElement.classList.toggle("dark", !!dark); } catch (e) {}
    try {
      var model = extractModel(xml, pageId, pageIndex);
      // 渲染前再次净化（审计 §2.5 前提 3(d)）。
      sanitizeModel(model);
      var modelXml = mxUtils.getXml(model);
      destroyViewer();
      if (!container) throw new Error("noContainer");
      var div = document.createElement("div");
      div.className = "mxgraph";
      div.style.width = "100%";
      div.style.height = "100%";
      div.setAttribute("data-mxgraph", JSON.stringify({
        xml: modelXml,
        "auto-fit": false,
        "auto-crop": false,
        resize: false,
        border: 8,
        nav: false,
        lightbox: false,
        editable: false,
        "show-link-icons": false,
        "show-tooltip-icons": false,
        "dark-mode": !!dark
      }));
      container.appendChild(div);
      GraphViewer.createViewerForElement(div, function (viewer) {
        if (seq !== renderSeq) {
          try {
            if (viewer.graph && viewer.graph.destroy) viewer.graph.destroy();
          } catch (e) { /* 忽略 */ }
          return;
        }
        currentViewer = viewer;
        // 初始适应画布并居中：resize:false 下官方 viewer 不自动 fit 到视口。
        fitAndCenter();
        // 切回已打开过的页签：恢复上次缩放比例（保持视口中心）。
        if (typeof restoreScale === "number" && isFinite(restoreScale) && restoreScale > 0) {
          if (Math.abs(restoreScale - viewScale()) > 0.001) {
            applyScale(restoreScale);
          }
        }
        if (container) {
          lastWidth = container.clientWidth;
          lastHeight = container.clientHeight;
        }
        postScale();
        post({ type: "drawio:rendered", pageId: pageId });
      });
    } catch (e) {
      post({ type: "drawio:error", message: String(e && e.message ? e.message : e) });
    }
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var data = ev.data;
    if (!data || typeof data !== "object" || typeof data.type !== "string") return;
    if (data.type === "drawio:render") {
      render(data.xml, data.pageId, data.pageIndex, !!data.dark, data.scale);
    } else if (data.type === "drawio:zoom") {
      zoomAt(data.delta > 0 ? 1.2 : 1 / 1.2);
    } else if (data.type === "drawio:fit") {
      fitAndCenter();
    } else if (data.type === "drawio:reset") {
      try {
        if (currentViewer && currentViewer.graph) {
          currentViewer.graph.zoomActual();
          centerCurrentGraph();
          postScale();
        }
      } catch (e) { /* 忽略 */ }
    } else if (data.type === "drawio:get-svg") {
      var svg = "";
      try {
        // 打印用：官方 getSvg 输出内容包围盒 SVG（不依赖当前视口缩放/居中）。
        var g = currentViewer && currentViewer.graph;
        var theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
        var content = g && g.getSvg ? g.getSvg(null, 1, 8, false, null, true, null, null, null, false, null, theme) : null;
        if (content) {
          svg = mxUtils.getXml(content);
        } else {
          var svgEl = container && container.querySelector("svg");
          if (svgEl) svg = new XMLSerializer().serializeToString(svgEl);
        }
      } catch (e) { /* 忽略 */ }
      post({ type: "drawio:svg", requestId: data.requestId, svg: svg });
    }
  });

  // ── 交互：鼠标拖动平移 / 滚轮平移 / Ctrl或Cmd+滚轮缩放 / 触控板捏合 ──
  if (container) {
    container.style.touchAction = "none";
    container.style.cursor = "grab";
    container.addEventListener("pointerdown", function (ev) {
      if (!currentViewer || !currentViewer.graph) return;
      if (ev.button !== undefined && ev.button !== 0) return;
      var target = ev.target;
      if (target && target.closest && target.closest("a")) return;
      dragState = {
        id: ev.pointerId,
        x: ev.clientX,
        y: ev.clientY
      };
      try { container.setPointerCapture(ev.pointerId); } catch (e) {}
      container.style.cursor = "grabbing";
      ev.preventDefault();
    });
    container.addEventListener("pointermove", function (ev) {
      if (!dragState || ev.pointerId !== dragState.id) return;
      var dx = ev.clientX - dragState.x;
      var dy = ev.clientY - dragState.y;
      if (dx || dy) {
        dragState.x = ev.clientX;
        dragState.y = ev.clientY;
        panBy(dx, dy);
      }
      ev.preventDefault();
    });
    function endDrag(ev) {
      if (!dragState || (ev && ev.pointerId !== dragState.id)) return;
      try { if (container.hasPointerCapture && container.hasPointerCapture(dragState.id)) container.releasePointerCapture(dragState.id); } catch (e) {}
      dragState = null;
      container.style.cursor = "grab";
    }
    container.addEventListener("pointerup", endDrag);
    container.addEventListener("pointercancel", endDrag);
    container.addEventListener("lostpointercapture", endDrag);
    container.addEventListener("wheel", function (ev) {
      if (!currentViewer || !currentViewer.graph) return;
      ev.preventDefault();
      var mult = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? container.clientHeight : 1;
      if (ev.ctrlKey || ev.metaKey) {
        zoomAt(Math.pow(1.0015, -ev.deltaY * mult), ev.clientX, ev.clientY);
      } else {
        panBy(-ev.deltaX * mult, -ev.deltaY * mult);
      }
    }, { passive: false });
    document.addEventListener("gesturestart", function (ev) {
      if (!currentViewer || !currentViewer.graph) return;
      ev.preventDefault();
      gestureBaseScale = viewScale();
      pinchAnchorX = typeof ev.clientX === "number" ? ev.clientX : null;
      pinchAnchorY = typeof ev.clientY === "number" ? ev.clientY : null;
    }, { passive: false });
    document.addEventListener("gesturechange", function (ev) {
      if (!currentViewer || !currentViewer.graph) return;
      ev.preventDefault();
      var sc = ev.scale;
      if (typeof sc !== "number" || !isFinite(sc) || sc <= 0) return;
      if (typeof ev.clientX === "number") pinchAnchorX = ev.clientX;
      if (typeof ev.clientY === "number") pinchAnchorY = ev.clientY;
      var target = Math.max(0.05, Math.min(12, gestureBaseScale * sc));
      applyScale(target, pinchAnchorX, pinchAnchorY);
    }, { passive: false });
  }

  // 容器尺寸变化（窗口 / 阅读宽度）→ 自动重新适应画布并居中。
  if (typeof ResizeObserver !== "undefined" && container) {
    try { new ResizeObserver(scheduleRefit).observe(container); } catch (e) {}
  }
  window.addEventListener("resize", scheduleRefit);

  // 通知宿主：iframe 已就绪，可发送 render。
  post({ type: "drawio:ready" });
})();
`;
}

/**
 * 构造 iframe srcdoc：CSP + 内联 viewer.min.js + bootstrap。
 *
 * CSP 关键点：`connect-src 'none'` 阻断一切网络请求（A-9.1）；
 * `script-src 'unsafe-inline'` 允许内联 viewer（opaque origin 无法跨源加载）；
 * `img-src`/`font-src`/`style-src` 仅 `'self'`/`data:`/`blob:`（style 另需
 * `'unsafe-inline'` 供官方 viewer 的 inline style）。
 */
function buildFrameSrcdoc(viewerScript: string): string {
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'self' data: blob: 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  #drawio-canvas { width: 100%; height: 100%; overflow: hidden; }
  #drawio-canvas > div.mxgraph { width: 100%; height: 100%; }
  /* GraphViewer 用 light-dark() 计算底色/文字，但会把 .mxgraph 的 color-scheme 设成
     light；深色主题下必须整棵子树强制 dark，标签才会取 light-dark 的亮色分支。 */
  html.dark, html.dark body, html.dark #drawio-canvas,
  html.dark #drawio-canvas * { color-scheme: dark !important; }
  /* 画布不再自带白色纸面背景：透明后由宿主查看器背景（深/浅主题）透出。 */
  #drawio-canvas svg { background-color: transparent !important; }
</style>
</head>
<body>
<div id="drawio-canvas"></div>
<script>${viewerScript}</script>
<script>${buildFrameBootstrap()}</script>
</body>
</html>`;
}

/** 解析 XML 文本；病态 XML 返回 null（不抛异常）。 */
function parseXmlDocument(text: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) return null;
    return doc;
  } catch {
    return null;
  }
}

/** 从文档取 mxGraphModel 根元素（裸模型或嵌套模型）。 */
function modelFromDocument(doc: Document | null): Element | null {
  if (!doc || !doc.documentElement) return null;
  const root = doc.documentElement;
  if (root.nodeName === "mxGraphModel") return root;
  if (root.getElementsByTagName) {
    const inner = root.getElementsByTagName("mxGraphModel")[0];
    if (inner) return inner;
  }
  return null;
}

/** raw deflate 解压（浏览器原生 DecompressionStream；不可用时 reject）。 */
async function inflateRawDeflate(bytes: Uint8Array): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("deflate-unsupported");
  }
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const stream = new Blob([buffer])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return await new Response(stream).text();
}

/**
 * 解码压缩 diagram 内容：官方格式 URL-encode → base64 → raw deflate
 * （wbits=-15）→ 可能二次 URL-encode（与 Rust `decode_compressed_diagram` 对齐）。
 */
async function decodeCompressedDiagramText(text: string): Promise<string> {
  let decoded = text.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // 非法百分号序列：按原文尝试 base64
  }
  const bytes = base64ToBytes(decoded.trim());
  const inflated = await inflateRawDeflate(bytes);
  if (inflated.trimStart().startsWith("%")) {
    try {
      const second = decodeURIComponent(inflated);
      if (second.trimStart().startsWith("<")) return second;
    } catch {
      // 二次解码失败：按原内容解析
    }
  }
  return inflated;
}

/** 从 `<diagram>` 抽出 mxGraphModel 元素（文本 / 元素 / 压缩三种形态）。 */
async function extractModelFromDiagram(
  diagram: Element,
): Promise<Element | null> {
  const childModels = diagram.getElementsByTagName("mxGraphModel");
  if (childModels.length > 0) {
    return childModels[0].cloneNode(true) as Element;
  }
  const raw = (diagram.textContent ?? "").trim();
  if (!raw) return null;
  let xmlText: string;
  if (raw.startsWith("<")) {
    xmlText = raw;
  } else {
    try {
      xmlText = await decodeCompressedDiagramText(raw);
    } catch {
      return null;
    }
  }
  return modelFromDocument(parseXmlDocument(xmlText));
}

/**
 * 逐页抽出并净化 mxGraphModel XML。
 * 抽不出的页（如 DecompressionStream 不可用）不写入 map，由调用方回退传完整
 * mxfile 给 iframe 内官方 viewer 解压并净化。
 */
async function buildPageXmlMap(
  rawXml: string,
  pages: DrawioPage[],
): Promise<Record<string, string>> {
  const doc = parseXmlDocument(rawXml);
  if (!doc) throw new Error(INVALID_DRAWIO_XML);
  const root = doc.documentElement;
  if (!root) throw new Error(INVALID_DRAWIO_STRUCTURE);

  const serializeSanitized = (model: Element): string => {
    sanitizeDrawioModel(model);
    return new XMLSerializer().serializeToString(model);
  };
  const map: Record<string, string> = {};

  if (root.nodeName === "mxGraphModel") {
    const xml = serializeSanitized(root);
    for (const p of pages) map[p.pageId] = xml;
    return map;
  }
  if (root.nodeName !== "mxfile" && root.nodeName !== "diagram") {
    throw new Error(INVALID_DRAWIO_STRUCTURE);
  }

  const diagrams =
    root.nodeName === "diagram"
      ? [root]
      : Array.from(root.getElementsByTagName("diagram"));
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page.decodeFailed) continue;
    const diagram =
      diagrams.find((d) => d.getAttribute("id") === page.pageId) ?? diagrams[i];
    if (!diagram) continue;
    const model = await extractModelFromDiagram(diagram);
    if (model) map[page.pageId] = serializeSanitized(model);
  }
  return map;
}

/** 抽取官方 viewer 无法离线加载的自定义 stencil 引用（如 `shape=mxgraph.*`）。 */
export function detectUnsupportedStencils(
  xmls: string[],
): DrawioParseWarning[] {
  const names = new Set<string>();
  for (const xml of xmls) {
    const re = /\bshape\s*=\s*([A-Za-z0-9_-]+\.[A-Za-z0-9_.-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      names.add(m[1]);
    }
  }
  return Array.from(names).map((name) => ({
    kind: "unknown-stencil",
    detail: `未知 stencil: ${name}`,
  }));
}

/**
 * 告警文案：把解析告警聚合为可读中文。
 *
 * `unknown-cell*` 是旧解析器对 drawio 复杂单元格样式/子元素的提示；官方
 * viewer 已能正常渲染，这类提示没有用户可操作价值，全部过滤，不再显示。
 */
function warningText(warnings: DrawioParseWarning[]): string {
  const relevant = warnings.filter(
    (w) =>
      w.kind !== "unknown-cell" &&
      w.kind !== "unknown-element" &&
      w.kind !== "unknown-cell-child",
  );
  if (relevant.length === 0) return "";
  const stencil = relevant.filter((w) => /stencil/i.test(w.kind)).length;
  const decodeFailed = relevant.filter((w) =>
    /^diagram-|decode-failed|^empty-diagram$|^page-parse$/.test(w.kind),
  ).length;
  const parts: string[] = [];
  if (stencil > 0) parts.push("不支持的自定义 stencil");
  if (decodeFailed > 0) parts.push("页解码失败");
  const known = stencil + decodeFailed;
  const other = relevant.length - known;
  const summary = parts.length > 0 ? parts.join("、") : "解析告警";
  return `${summary}（共 ${relevant.length} 条${other > 0 ? `，含其他 ${other} 条` : ""}）`;
}

let cachedFrameSrcdocScript: string | null = null;
let cachedFrameSrcdocText: string | null = null;

/** 复用同一个 viewer.min.js 文本生成的 3.7MB srcdoc，避免每次开图重复拼接。 */
function buildFrameSrcdocCached(viewerScript: string): string {
  if (
    cachedFrameSrcdocScript === viewerScript &&
    cachedFrameSrcdocText !== null
  ) {
    return cachedFrameSrcdocText;
  }
  cachedFrameSrcdocText = buildFrameSrcdoc(viewerScript);
  cachedFrameSrcdocScript = viewerScript;
  return cachedFrameSrcdocText;
}

export default function DrawioViewer({
  filePath,
  sessionKey,
  unsavedContent,
}: DrawioViewerProps) {
  const [pages, setPages] = useState<DrawioPage[]>([]);
  const [warnings, setWarnings] = useState<DrawioParseWarning[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const [pageXmlMap, setPageXmlMap] = useState<Record<string, string>>({});
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [dark, setDark] = useState(
    () =>
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark"),
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // 只读预览重载令牌：退出编辑 / 保存后 +1，触发只读读取 effect 重跑。
  const [reloadToken, setReloadToken] = useState(0);
  // 打印取 SVG：requestId → resolve 回调（等 iframe 回 drawio:svg）。
  const svgPendingRef = useRef(new Map<number, (svg: string | null) => void>());
  const svgReqRef = useRef(0);

  // 编辑态（drawio-editing 1.1）：默认只读；点「编辑」动态加载官方编辑器。
  const [editing, setEditing] = useState(false);
  const [editModule, setEditModule] = useState<
    typeof import("./DrawioEditor") | null
  >(null);
  const [editSource, setEditSource] = useState<{
    xml: string | null;
    vsdxBase64: string | null;
    baseSha256: string;
  } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const startingRef = useRef(false);

  // vsdx（Visio OOXML）：默认只读预览（官方导入模块离线转 mxfile 后走 viewer）；点编辑再进编辑表面。
  const isVsdx = useMemo(() => {
    if (!filePath) return false;
    const name = filePath.split("/").pop() ?? filePath;
    return name.toLowerCase().endsWith(".vsdx");
  }, [filePath]);

  const startEditing = useCallback(async () => {
    if (startingRef.current || !filePath) return;
    startingRef.current = true;
    setEditError(null);
    try {
      const mod = await import("./DrawioEditor");
      if (isVsdx) {
        const source = await (
          await import("./drawioSource")
        ).readVsdxSource(filePath);
        setEditSource({
          xml: null,
          vsdxBase64: source.content,
          baseSha256: source.baseSha256,
        });
      } else {
        const source = await (
          await import("./drawioSource")
        ).readDrawioSource(filePath);
        setEditSource({
          xml: source.content,
          vsdxBase64: null,
          baseSha256: source.baseSha256,
        });
      }
      setEditModule(() => mod);
      setEditing(true);
    } catch (e: unknown) {
      log.warn("DrawioViewer", "进入 drawio 编辑失败", e);
      setEditError(drawioErrorMessage(e, "无法读取 Draw.io 源码，请重试"));
    } finally {
      startingRef.current = false;
    }
  }, [filePath, isVsdx]);

  // 未落盘新建图：无磁盘源码可读，用种子 mxfile 直接挂编辑宿主（可画）。
  // 用户显式「退出编辑」后不再自动重挂（否则退出无效且会丢弃未保存改动）。
  const unsavedDismissedRef = useRef(false);
  useEffect(() => {
    if (filePath || !unsavedContent) return;
    if (editing || unsavedDismissedRef.current) return;
    let cancelled = false;
    void (async () => {
      const mod = await import("./DrawioEditor");
      if (cancelled) return;
      setEditSource({
        xml: unsavedContent,
        vsdxBase64: null,
        baseSha256: "",
      });
      setEditModule(() => mod);
      setEditing(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [filePath, unsavedContent, editing]);

  const stopEditing = useCallback(() => {
    setEditing(false);
    setEditModule(null);
    setEditSource(null);
    setEditError(null);
    // 退出编辑 → 只读预览刷新（保存成功时磁盘已是新内容）。
    setReloadToken((n) => n + 1);
  }, []);

  // 未落盘新建图的退出：标记 dismissed，避免自动重挂编辑宿主（否则退出无效，
  // 且新挂载的编辑器从种子重开，会丢弃未保存改动）。
  const handleExitUnsaved = useCallback(() => {
    unsavedDismissedRef.current = true;
    stopEditing();
  }, [stopEditing]);

  // 保存成功留在编辑态（1.3 / A-3.1）：不动 reloadToken —— 只读读取 effect 的
  // setLoading(true) 会先于 editing 分支卸载编辑器（画布回退 + baseSha256 陈旧）。
  // 磁盘已由 Rust 写新；退出编辑时 stopEditing 的 reloadToken 会刷新只读预览。
  const handleSaved = useCallback(() => {}, []);

  // 主题切换（html.dark）时重渲染：官方 viewer 只在渲染时读取 dark-mode，
  // 同时宿主对 mxCell 配色做深色映射，主题变化必须重发渲染消息。
  useEffect(() => {
    if (
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return;
    }
    const root = document.documentElement;
    const sync = () => setDark(root.classList.contains("dark"));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  const activePage = pages.find((p) => p.pageId === activePageId) ?? null;

  // ── 第一阶段：取页清单 + 原文 + viewer 脚本 ──
  useEffect(() => {
    if (!filePath) {
      setPages([]);
      setWarnings([]);
      setActivePageId(null);
      setError(null);
      setRenderError(null);
      setSrcdoc(null);
      setPageXmlMap({});
      setRawXml(null);
      setIframeReady(false);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    // 编辑态（含未落盘新建、首次另存为后 null → path）：只读读取的 setLoading(true)
    // 会先于 editing 分支卸载编辑宿主（画布回退）。编辑态不跑只读读取；退出编辑时
    // stopEditing 的 reloadToken 会刷新只读预览。
    if (editing) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRenderError(null);
    setPages([]);
    setWarnings([]);
    setActivePageId(null);
    setSrcdoc(null);
    setPageXmlMap({});
    setRawXml(null);
    setIframeReady(false);

    void (async () => {
      try {
        // 并行：viewer.min.js 读取与 vsdx 转换/文件读取同时进行，不串行等待。
        const scriptPromise = loadViewerScript();
        let result: DrawioPages | null = null;
        let rawText: string;
        let script: string;
        if (isVsdx) {
          // vsdx 默认只读预览：官方导入器离线转成 mxfile XML 后再走只读 viewer。
          const [source, loadedScript] = await Promise.all([
            (await import("./drawioSource")).readVsdxSource(filePath),
            scriptPromise,
          ]);
          script = loadedScript;
          rawText = await importVsdxToMxfile(
            source.content,
            filePath.split("/").pop() ?? "import.vsdx",
            source.baseSha256,
          );
        } else {
          const [resultPages, base64, loadedScript] = await Promise.all([
            invoke<DrawioPages>("read_drawio_pages", { path: filePath }),
            invoke<string>("read_file_base64", { path: filePath }),
            scriptPromise,
          ]);
          result = resultPages;
          script = loadedScript;
          rawText = new TextDecoder("utf-8").decode(base64ToBytes(base64));
        }
        if (cancelled) return;
        let pageList = result?.pages ?? [];
        const rawDoc = parseXmlDocument(rawText);
        if (isVsdx && pageList.length === 0) {
          const diagrams = rawDoc?.getElementsByTagName("diagram") ?? [];
          for (let di = 0; di < diagrams.length; di += 1) {
            const d = diagrams[di];
            pageList.push({
              pageId: d.getAttribute("id") || `page-${di + 1}`,
              name: d.getAttribute("name") || `Page-${di + 1}`,
              nodes: [],
              edges: [],
              decodeFailed: false,
            });
          }
        }
        // 裸 mxGraphModel 文件（无 <diagram>）：Rust 页清单为空，补合成单页。
        if (
          pageList.length === 0 &&
          rawDoc?.documentElement?.nodeName === "mxGraphModel"
        ) {
          pageList = [
            {
              pageId: "page-1",
              name: "Page-1",
              nodes: [],
              edges: [],
              decodeFailed: false,
            },
          ];
        }
        const map = await buildPageXmlMap(rawText, pageList);
        if (cancelled) return;
        const detected = detectUnsupportedStencils(Object.values(map));
        setPages(pageList);
        setWarnings([...(result?.warnings ?? []), ...detected]);
        setActivePageId(pageList.length > 0 ? pageList[0].pageId : null);
        setPageXmlMap(map);
        setRawXml(rawText);
        setSrcdoc(buildFrameSrcdocCached(script));
        setLoading(false);
      } catch (e: unknown) {
        if (cancelled) return;
        log.warn("DrawioViewer", "读取 drawio 失败", e);
        setError(
          e instanceof Error
            ? e.message
            : typeof e === "string"
              ? e
              : "无法预览：图读取失败",
        );
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [filePath, reloadToken, isVsdx, editing]);

  // ── iframe 消息监听（仅接受来自当前 iframe 的消息） ──
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || ev.source !== frameWindow) return;
      const data = ev.data as FrameMessage | undefined;
      if (!data || typeof data !== "object" || typeof data.type !== "string") {
        return;
      }
      if (data.type === "drawio:ready") {
        setIframeReady(true);
      } else if (data.type === "drawio:rendered") {
        setRenderError(null);
      } else if (data.type === "drawio:scale") {
        setDrawioScaleMemory(sessionKey, data.scale);
      } else if (data.type === "drawio:svg") {
        const resolve = svgPendingRef.current.get(data.requestId);
        if (resolve) {
          svgPendingRef.current.delete(data.requestId);
          resolve(data.svg || null);
        }
      } else if (data.type === "drawio:error") {
        log.warn("DrawioViewer", "iframe 渲染失败", data.message);
        setRenderError("该页无法渲染：Draw.io 渲染失败");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sessionKey]);

  // 页签右键「打印」的 SVG 提供者（经 postMessage 向只读 viewer 要当前画布 SVG）。
  useEffect(() => {
    if (!sessionKey) return;
    registerDrawioSvgProvider(sessionKey, () => {
      const iframe = iframeRef.current;
      if (!iframe || !iframe.contentWindow) return Promise.resolve(null);
      const win = iframe.contentWindow;
      return new Promise<string | null>((resolve) => {
        const id = ++svgReqRef.current;
        const timer = window.setTimeout(() => {
          svgPendingRef.current.delete(id);
          resolve(null);
        }, 1500);
        svgPendingRef.current.set(id, (svg) => {
          window.clearTimeout(timer);
          resolve(svg);
        });
        try {
          win.postMessage({ type: "drawio:get-svg", requestId: id }, "*");
        } catch {
          window.clearTimeout(timer);
          svgPendingRef.current.delete(id);
          resolve(null);
        }
      });
    });
    return () => {
      unregisterDrawioSvgProvider(sessionKey);
    };
  }, [sessionKey]);

  // ── 页切换 / iframe 就绪 → 发送净化后的 mxGraphModel XML ──
  useEffect(() => {
    if (!activePage || activePage.decodeFailed || !iframeReady) return;
    const iframe = iframeRef.current;
    if (!iframe || !rawXml) return;
    const xml = pageXmlMap[activePage.pageId] ?? rawXml;
    const pageIndex = Math.max(
      0,
      pages.findIndex((p) => p.pageId === activePage.pageId),
    );
    setRenderError(null);
    const msg: HostMessage = {
      type: "drawio:render",
      xml,
      pageId: activePage.pageId,
      pageIndex,
      dark,
      scale: getDrawioScaleMemory(sessionKey),
    };
    iframe.contentWindow?.postMessage(msg, "*");
  }, [activePage, iframeReady, pageXmlMap, rawXml, pages, dark, sessionKey]);

  // ── 缩放 / 适应画布 ──
  const sendToFrame = useCallback((msg: HostMessage) => {
    iframeRef.current?.contentWindow?.postMessage(msg, "*");
  }, []);

  const handleZoomIn = useCallback(() => {
    sendToFrame({ type: "drawio:zoom", delta: 1 });
  }, [sendToFrame]);

  const handleZoomOut = useCallback(() => {
    sendToFrame({ type: "drawio:zoom", delta: -1 });
  }, [sendToFrame]);

  const handleFit = useCallback(() => {
    sendToFrame({ type: "drawio:fit" });
  }, [sendToFrame]);

  const handleReset = useCallback(() => {
    sendToFrame({ type: "drawio:reset" });
  }, [sendToFrame]);

  // 只读预览态 ⌘+/⌘-/⌘0（App preview-scale 事件，原生菜单与键盘统一通道）：
  // 缩放 drawio 画布内容，而不是改全局字号（否则会放大按钮/界面）。分屏按 paneId 隔离。
  useEffect(() => {
    if (editing) return;
    const onScale = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail as
        number | { delta?: number; paneId?: string };
      const delta = typeof detail === "number" ? detail : detail?.delta;
      const paneId = typeof detail === "number" ? undefined : detail?.paneId;
      if (paneId !== undefined) {
        const paneEl = rootRef.current?.closest("[data-pane-id]");
        if (!paneEl || paneEl.getAttribute("data-pane-id") !== paneId) return;
      }
      if (delta === undefined || !Number.isFinite(delta)) return;
      if (delta === 0) handleReset();
      else if (delta > 0) handleZoomIn();
      else handleZoomOut();
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [editing, handleZoomIn, handleZoomOut, handleReset]);

  const warnText = useMemo(() => warningText(warnings), [warnings]);

  // ── 占位 / 加载 / 错误态 ──
  if (!filePath && !(unsavedContent && editSource)) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div
          className="viewer-scope drawio-readonly"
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

  // 老式二进制 Visio（.vsd）：不挂载编辑器、不渲染画布，只给可读提示。
  if (isLegacyVsdPath(filePath)) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div className="viewer-scope drawio-readonly">
          <div
            className="drawio-decode-failed"
            data-testid="drawio-vsd-unsupported"
            role="alert"
          >
            {VSD_UNSUPPORTED}
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div
          className="viewer-scope drawio-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Draw.io 图…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        <div className="viewer-scope drawio-readonly">
          <div
            className="drawio-decode-failed"
            data-testid="drawio-error"
            style={{ color: "var(--app-danger)" }}
          >
            {error}
          </div>
        </div>
      </div>
    );
  }

  // 编辑态（含未落盘新建图：filePath 为空、以种子内容直挂编辑宿主）。
  if (editing || (!filePath && unsavedContent)) {
    const EditorHost = editModule?.default ?? null;
    return (
      <div className="preview-shell" data-testid="drawio-viewer">
        {editError ? (
          <div
            className="viewer-scope drawio-readonly"
            style={{
              padding: "24px",
              textAlign: "center",
              color: "var(--app-danger)",
            }}
            role="alert"
          >
            {editError}
          </div>
        ) : EditorHost && editSource ? (
          <EditorHost
            tabId={sessionKey ?? ""}
            filePath={filePath ?? ""}
            initialXml={editSource.xml}
            initialVsdxBase64={editSource.vsdxBase64}
            baseSha256={editSource.baseSha256}
            dark={dark}
            onExit={filePath ? stopEditing : handleExitUnsaved}
            onSaved={handleSaved}
          />
        ) : (
          <div
            className="viewer-scope drawio-readonly"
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
    <div ref={rootRef} className="preview-shell" data-testid="drawio-viewer">
      <div
        className="viewer-scope drawio-readonly"
        data-testid="drawio-viewer-content"
      >
        {/* 编辑入口（drawio-editing 1.1）：默认只读，点「编辑」进编辑态 */}
        <div className="drawio-readonly-leading">
          <button
            type="button"
            className="drawio-tool"
            data-testid="drawio-edit-entry"
            onClick={startEditing}
          >
            编辑
          </button>
          {editError ? (
            <span
              data-testid="drawio-edit-error"
              role="alert"
              style={{ color: "var(--app-danger)", fontSize: "var(--fs-12)" }}
            >
              {editError}
            </span>
          ) : null}
        </div>
        {/* 页签 */}
        {pages.length > 0 && (
          <div
            className="drawio-page-tabs"
            role="tablist"
            aria-label="Draw.io 页"
            data-testid="drawio-page-tabs"
          >
            {pages.map((p) => (
              <button
                type="button"
                key={p.pageId}
                role="tab"
                aria-selected={p.pageId === activePageId}
                className="drawio-page-tab"
                data-active={p.pageId === activePageId ? "true" : "false"}
                data-decode-failed={p.decodeFailed ? "true" : "false"}
                data-page-id={p.pageId}
                data-testid="drawio-page-tab"
                onClick={() => setActivePageId(p.pageId)}
              >
                {p.name}
                {p.decodeFailed ? "（解码失败）" : ""}
              </button>
            ))}
          </div>
        )}

        {/* 告警条（显式，不静默丢弃） */}
        {warnText && (
          <div
            className="drawio-warning-bar"
            role="status"
            data-testid="drawio-warning-bar"
          >
            {warnText}
          </div>
        )}

        {/* 缩放工具条 */}
        {pages.length > 0 && (
          <div className="drawio-toolbar" data-testid="drawio-toolbar">
            <button
              type="button"
              className="drawio-tool"
              data-testid="drawio-zoom-in"
              onClick={handleZoomIn}
              aria-label="放大"
            >
              放大
            </button>
            <button
              type="button"
              className="drawio-tool"
              data-testid="drawio-zoom-out"
              onClick={handleZoomOut}
              aria-label="缩小"
            >
              缩小
            </button>
            <button
              type="button"
              className="drawio-tool"
              data-testid="drawio-fit"
              onClick={handleFit}
              aria-label="适应画布"
            >
              适应画布
            </button>
            <button
              type="button"
              className="drawio-tool"
              data-testid="drawio-reset"
              onClick={handleReset}
              aria-label="重置缩放"
            >
              重置
            </button>
          </div>
        )}

        {/* 画布：sandbox iframe（页解码失败时展示错误页条目，不丢页） */}
        {pages.length === 0 ? (
          <div
            className="drawio-state"
            data-testid="drawio-empty"
            style={{ color: "var(--viewer-ink-3)" }}
          >
            该 Draw.io 图没有可显示的页。
          </div>
        ) : activePage?.decodeFailed ? (
          <div
            className="drawio-decode-failed"
            data-testid="drawio-decode-failed"
          >
            该页解码失败，无法渲染（页条目保留，不丢页）。
          </div>
        ) : srcdoc ? (
          <>
            {renderError && (
              <div
                className="drawio-decode-failed"
                data-testid="drawio-render-error"
              >
                {renderError}
              </div>
            )}
            <iframe
              ref={iframeRef}
              className="drawio-frame"
              data-testid="drawio-frame"
              title="Draw.io 图"
              sandbox="allow-scripts"
              srcDoc={srcdoc}
              hidden={!!renderError}
            />
          </>
        ) : (
          <div
            className="drawio-state"
            data-testid="drawio-frame-loading"
            style={{ color: "var(--viewer-ink-3)" }}
          >
            正在加载渲染器…
          </div>
        )}
      </div>
    </div>
  );
}
