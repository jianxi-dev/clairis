import type { SourceRef } from "../../types";
import { useStore } from "../../stores/index";

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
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

/**
 * 引用 chip 定位：按 `sourceRef.locator` 定位锚点并滚动到可见；未知锚点返回
 * false（调用方负责回文档顶部 + 可见提示）。不依赖任何全局活动 EditorView。
 */
export async function locateCitation(sourceRef: SourceRef): Promise<boolean> {
  const loc = sourceRef.locator ?? {};
  const docKey = sourceRef.docKey ?? "";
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
