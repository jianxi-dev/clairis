import type { SourceRef } from "../../types";
import { isBrowserKind, useStore } from "../../stores/index";
import { browserFind } from "../browserHost";
import { openSourceDocument } from "../openSourceDocument";

/**
 * #3407：窗口被遮挡/后台时 requestAnimationFrame 可能长期不回调，直接 await
 * 会让定位永久悬挂并卡死后续 chip 点击；与 50ms 定时器竞速兜底。
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(done, 50);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(done);
    } else {
      setTimeout(done, 0);
    }
  });
}

async function waitForTabRender(path: string): Promise<void> {
  const tab = Object.values(useStore.getState().tabs).find(
    (t) => (t.documentHandle?.canonicalPath ?? t.path) === path,
  );
  if (!tab) return;
  for (let i = 0; i < 40; i += 1) {
    await nextFrame();
    const ready = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".preview-content, .cm-content, [data-testid='xlsx-viewer'], [data-testid='drawio-viewer']",
      ),
    ).some((el) => el.childElementCount > 0);
    if (ready) return;
  }
}

/**
 * 源文档引用：docKey 形如 `"<sourceId>:<relPath>"`。返回 null 表示本地文档
 * （`doc:/path`），走既有按路径切换页签的逻辑。
 */
function parseSourceDocKey(docKey: string): {
  sourceId: string;
  relPath: string;
} | null {
  if (!docKey || docKey.startsWith("doc:")) return null;
  const idx = docKey.indexOf(":");
  if (idx <= 0) return null;
  const sourceId = docKey.slice(0, idx);
  const relPath = docKey.slice(idx + 1);
  if (!sourceId || !relPath) return null;
  return { sourceId, relPath };
}

export function scrollDocumentTop(): void {
  const selectors = [
    ".preview-scroll",
    "[data-testid='xlsx-grid-scroll']",
    ".cm-scroller",
    ".content-scroll",
  ];
  for (const sel of selectors) {
    document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
      el.scrollTop = 0;
    });
  }
  if (typeof window !== "undefined") {
    window.scrollTo(0, 0);
  }
}

function findHeading(headingPath: string[]): HTMLElement | null {
  const want = headingPath[headingPath.length - 1];
  if (!want) return null;
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>(
      ".preview-content h1,.preview-content h2,.preview-content h3,.preview-content h4,.preview-content h5,.preview-content h6,.cm-line",
    ),
  );
  return nodes.find((el) => (el.textContent ?? "").trim().includes(want)) ?? null;
}

/** 去 URL fragment（引用匹配按去 fragment 后的地址比对）。 */
function stripFragment(url: string): string {
  const idx = url.indexOf("#");
  return (idx >= 0 ? url.slice(0, idx) : url).trim();
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * 网页引用定位（票 2.3 / design D8）：从 `docKey`（`web:<url>`）取 URL，找
 * 同 URL 的浏览器页签并激活（无则新建），再经提取桥按引述滚动高亮。激活成功
 * 即返回 true；页内查找失败不影响返回值（激活是主结果，由调用方提示降级）。
 */
async function locateWebCitation(sourceRef: SourceRef): Promise<boolean> {
  const docKey = sourceRef.docKey ?? "";
  const url = stripFragment(docKey.startsWith("web:") ? docKey.slice(4) : "");
  if (!isHttpUrl(url)) return false;

  const st = useStore.getState();
  const existing = Object.values(st.tabs).find(
    (t) =>
      isBrowserKind(t.fileKind) &&
      stripFragment(t.browserState?.url ?? t.path ?? "") === url,
  );
  let tabId: string;
  if (existing) {
    if (st.activeTabId !== existing.id) {
      st.switchTab(existing.id);
      await nextFrame();
      await nextFrame();
    }
    tabId = existing.id;
  } else {
    tabId = st.newBrowserTab(url);
    for (let i = 0; i < 20; i += 1) {
      const now = useStore.getState();
      if (now.tabs[tabId] && now.activeTabId === tabId) break;
      await nextFrame();
    }
  }

  const needle =
    (sourceRef.quote ?? "").split(/\r?\n/)[0]?.trim().slice(0, 60) ||
    (sourceRef.title ?? "").trim();
  if (needle) {
    try {
      await browserFind(tabId, "find", needle);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await browserFind(tabId, "goto", "1");
    } catch {
      // 页内查找失败不改变激活结果；调用方只看返回值。
    }
  }
  return true;
}

/**
 * 引用 chip 定位：按 `sourceRef.locator` 定位锚点并滚动到可见；未知锚点返回
 * false（调用方负责回文档顶部 + 可见提示）。不依赖任何全局活动 EditorView。
 */
export async function locateCitation(sourceRef: SourceRef): Promise<boolean> {
  const loc = sourceRef.locator ?? {};
  const docKey = sourceRef.docKey ?? "";
  if (sourceRef.kind === "web" || docKey.startsWith("web:")) {
    return locateWebCitation(sourceRef);
  }
  const sourceDoc = parseSourceDocKey(docKey);
  if (sourceDoc) {
    const opened = await openSourceDocument(
      sourceDoc.sourceId,
      sourceDoc.relPath,
    ).catch(() => null);
    if (!opened) return false;
    await waitForTabRender(opened.canonicalPath);
    return locateInActiveDocument(loc, sourceRef);
  }

  const path = docKey.startsWith("doc:/") ? docKey.slice(4) : "";
  if (path) {
    const st = useStore.getState();
    const tab = Object.values(st.tabs).find((t) => t.path === path);
    if (tab && st.activeTabId !== tab.id) {
      st.switchTab(tab.id);
      await nextFrame();
      await nextFrame();
    }
  }

  return locateInActiveDocument(loc, sourceRef);
}

async function locateInActiveDocument(
  loc: SourceRef["locator"],
  sourceRef: SourceRef,
): Promise<boolean> {
  let target: HTMLElement | null = null;

  if (loc.sheet || loc.range) {
    if (loc.sheet) {
      const tabs = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="xlsx-sheet-tab"]'),
      );
      const tab = tabs.find((t) => (t.textContent ?? "").trim() === loc.sheet);
      if (tab) {
        tab.click();
        await nextFrame();
      }
    }
    const startRef = (loc.range ?? "").split(":")[0];
    if (startRef) {
      target =
        Array.from(
          document.querySelectorAll<HTMLElement>('[data-testid="xlsx-cell"]'),
        ).find((el) => el.getAttribute("title") === startRef) ?? null;
    }
    if (!target) {
      const grid = document.querySelector<HTMLElement>(
        '[data-testid="xlsx-grid-scroll"]',
      );
      if (grid) {
        grid.scrollTop = 0;
        target =
          document.querySelector<HTMLElement>(
            '[data-testid="xlsx-sheet-tab"][aria-selected="true"]',
          ) ?? grid;
      }
    }
  } else if ((loc.unitId ?? "").startsWith("page:")) {
    const pageId = (loc.unitId ?? "").slice(5);
    const tabs = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="drawio-page-tab"]'),
    );
    const quote = sourceRef.quote ?? "";
    const tab =
      tabs.find((t) => t.getAttribute("data-page-id") === pageId) ??
      tabs.find((t) => {
        const text = (t.textContent ?? "").trim();
        return !!text && (quote.startsWith(text) || text === sourceRef.title);
      });
    if (tab) {
      tab.click();
      await nextFrame();
      target = tab;
    }
  } else if (loc.unitId) {
    target = document.querySelector<HTMLElement>(
      `[data-biaoyue-anchor="${CSS.escape(loc.unitId)}"]`,
    );
  }

  if (!target && (loc.headingPath?.length || (loc.unitId ?? "").length > 0)) {
    if (loc.headingPath?.length) {
      target = findHeading(loc.headingPath);
    }
  }

  if (!target) {
    scrollDocumentTop();
    return false;
  }
  target.scrollIntoView({ block: "start", inline: "nearest" });
  return true;
}
