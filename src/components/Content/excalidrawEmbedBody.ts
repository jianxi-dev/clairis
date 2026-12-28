/**
 * 内嵌只读白板的共享渲染（excalidraw-editor-2 1.7 / D9）。
 *
 * Markdown 内嵌白板有三个宿主：编辑态 CM6 widget（`fileEmbed.ts`）、预览态
 * （`PreviewView.tsx`）、容器显示态（`block-dom.ts`）。三者都要「读受控静态
 * 场景 → 挂官方只读视图 + 块内『编辑白板』入口」，且读失败出可读回退、不留
 * 空白白板块。把渲染与错误文案收在这里，避免三条链路各自漂移。
 */
import { invoke } from "@tauri-apps/api/core";
import { isTauriEnv } from "../../utils/tauri";
import { isExcalidrawMarkdownContent } from "../../lib/excalidrawContent";
import { excalidrawErrorMessage } from "./excalidrawSaveBridge";
import {
  mountExcalidrawReadonly,
  type ExcalidrawReadonlyTheme,
} from "./ExcalidrawReadonlyView";
import {
  resolveAppTheme,
  subscribeAppTheme,
} from "../../lib/excalidrawTheme";
import type { ExcalidrawScene } from "./excalidrawTypes";

/** 内嵌白板宿主类名（编辑态 / 预览态 / 容器显示态共用同一套 CSS 词汇）。 */
export const EXCALIDRAW_EMBED_CLASS = "cm-embed-excalidraw";
export const EXCALIDRAW_EMBED_CANVAS_CLASS = "cm-embed-excalidraw-canvas";
export const EXCALIDRAW_EMBED_EDIT_CLASS = "cm-embed-excalidraw-edit";
/**
 * 预览态内部 canvas 的预览态类名（1.2 / A-2.1）。
 *
 * 外层 `.preview-embed-excalidraw` 与内部 `cm-embed-*` 是两套词汇；缺这个名字，
 * reader.css 的画布高度规则命不中，官方根 `height:100%` 的父高为 0 → 画布 0 高。
 */
export const EXCALIDRAW_EMBED_PREVIEW_CANVAS_CLASS =
  "preview-embed-excalidraw-canvas";
export const EXCALIDRAW_EMBED_EDIT_TESTID = "embed-excalidraw-edit";
export const EXCALIDRAW_EMBED_TESTID = "embed-excalidraw";

/** 「编辑白板」：打开该白板页签并进入编辑态（经 App 的打开链路）。 */
export function openExcalidrawForEdit(filePath: string): void {
  window.dispatchEvent(
    new CustomEvent("open-excalidraw-edit", {
      detail: { path: filePath, edit: true },
    }),
  );
}

function resolveTheme(): ExcalidrawReadonlyTheme {
  return resolveAppTheme(document.documentElement);
}

/**
 * 内嵌白板主题跟随（1.4 / D3）：读盘完成后挂载，并订阅 html class 变化——
 * 主题切换时用新主题重挂只读视图（官方 `theme` / 画布背景随之刷新，fit 由
 * `fitToWidth` 重新适配，草稿 / 缩放不跨主题保留，符合只读视图语义）。
 * 返回的清理函数在宿主移除时调用，断开 observer 与退订（零残留）。
 */
function mountEmbedReadonly(
  canvas: HTMLElement,
  scene: ExcalidrawScene,
): () => void {
  let unmount = mountExcalidrawReadonly(canvas, scene, resolveTheme(), true);
  let remounting = false;
  const unsubscribe = subscribeAppTheme(() => {
    if (remounting) return;
    remounting = true;
    unmount();
    queueMicrotask(() => {
      remounting = false;
      if (!canvas.isConnected) return;
      canvas.replaceChildren();
      unmount = mountExcalidrawReadonly(canvas, scene, resolveTheme(), true);
    });
  });
  return () => {
    unsubscribe();
    unmount();
  };
}

function appendFallback(body: HTMLElement, message: string): void {
  const el = document.createElement("div");
  el.className = "cm-embed-fallback";
  el.textContent = message;
  body.appendChild(el);
}

/** 读受控静态场景；失败抛错（由调用方转可读文案）。 */
export async function readExcalidrawEmbedScene(
  filePath: string,
): Promise<ExcalidrawScene> {
  return invoke<ExcalidrawScene>("read_excalidraw_document", { path: filePath });
}

/** 裸 `.md` 引用：读内容嗅探是否 Obsidian 白板（普通 md 交回 md 内嵌渲染）。 */
async function bareMarkdownIsBoard(filePath: string): Promise<boolean> {
  if (!isTauriEnv()) return false;
  try {
    const res = await invoke<{ content: string }>("open_file_direct", {
      path: filePath,
    });
    return isExcalidrawMarkdownContent(res.content);
  } catch {
    return false;
  }
}

/**
 * 裸 `.md` 内嵌：先嗅探内容，命中白板才按白板渲染，否则按内嵌 Markdown 文档渲染。
 * 返回 false 表示「不是白板」，调用方交回 md 渲染（不重复读盘）。
 */
export async function renderBareMarkdownEmbed(
  body: HTMLElement,
  loading: HTMLElement,
  filePath: string | null,
): Promise<boolean> {
  if (!filePath) {
    body.replaceChildren();
    appendFallback(body, "无法读取白板：文档未保存或路径无法解析");
    return true;
  }
  if (!(await bareMarkdownIsBoard(filePath))) return false;
  renderExcalidrawEmbedBody(body, loading, filePath);
  return true;
}

/**
 * 把只读白板挂进 `body`（替换 `loading`）。返回卸载函数（宿主移除时调用）。
 * 读失败时把 `loading` 换成可读回退文案，不留空白白板块、不出编辑入口。
 */
export function renderExcalidrawEmbedBody(
  body: HTMLElement,
  loading: HTMLElement,
  filePath: string | null,
  onReady?: () => void,
  variant: "edit" | "preview" = "edit",
): void {
  if (!filePath) {
    body.replaceChildren();
    appendFallback(body, "无法读取白板：文档未保存或路径无法解析");
    return;
  }
  if (!isTauriEnv()) {
    loading.className = "cm-embed-fallback";
    loading.textContent = "无法读取白板：需在 Tauri 桌面环境中运行";
    return;
  }
  void readExcalidrawEmbedScene(filePath)
    .then((scene) => {
      if (!body.isConnected) return;
      const host = document.createElement("div");
      host.className = EXCALIDRAW_EMBED_CLASS;
      host.dataset.testid = EXCALIDRAW_EMBED_TESTID;
      const canvas = document.createElement("div");
      canvas.className =
        variant === "preview"
          ? `${EXCALIDRAW_EMBED_CANVAS_CLASS} ${EXCALIDRAW_EMBED_PREVIEW_CANVAS_CLASS}`
          : EXCALIDRAW_EMBED_CANVAS_CLASS;
      host.appendChild(canvas);
      const unmountTheme = mountEmbedReadonly(canvas, scene);
      const entry = document.createElement("button");
      entry.type = "button";
      entry.className = EXCALIDRAW_EMBED_EDIT_CLASS;
      entry.dataset.testid = EXCALIDRAW_EMBED_EDIT_TESTID;
      entry.textContent = "编辑白板";
      entry.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openExcalidrawForEdit(filePath);
      });
      host.appendChild(entry);
      body.replaceChild(host, loading);
      const observer = new MutationObserver(() => {
        if (!host.isConnected) {
          observer.disconnect();
          unmountTheme();
        }
      });
      observer.observe(body, { childList: true, subtree: true });
      onReady?.();
    })
    .catch((e: unknown) => {
      if (!body.isConnected) return;
      loading.className = "cm-embed-fallback";
      loading.textContent = excalidrawErrorMessage(e, "无法读取白板");
    });
}
