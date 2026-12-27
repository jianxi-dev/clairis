import { test, expect, type Page } from "@playwright/test";

/**
 * 真机缺陷回归：图片页签打开过（keep-alive 常驻）后再开 pptx，
 * pptx 页签活动时按方向键必须只翻幻灯片，不得被隐藏的图片查看器截走。
 *
 * 根因：ContentArea 的 keep-alive 会为每个最近访问的查看器页签常驻挂载
 * PreviewView（非活动 display:none）。图片分支此前把「全局活动页签 id」当成
 * 自己的 tabId 传给 ImageViewer，于是隐藏的图片查看器在任何非图片页签活动时
 * 都判定自己是活动格，注册窗口捕获级 keydown 抢走方向键：→ 触发同目录切图
 * 并把 path/title 写到「当前活动页签」（正是 pptx 页签）→ pptx 被改名成图片
 * 路径但仍标 fileKind=pptx → 读取失败。
 *
 * 修复：PreviewView 把「拥有它的页签 id」（sessionKey）传给 ImageViewer，
 * 隐藏实例的 isActivePane() 恒为 false；同时保留图片页签活动时的同目录切换。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const IMG_A = "/Users/mason/Desktop/long-a.png";
const IMG_B = "/Users/mason/Desktop/long-b.png";
const PPTX = "/Users/test/arrow-guard.pptx";

interface StoreWindow {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: {
    getState: () => {
      tabs: Record<
        string,
        { id: string; path: string | null; fileKind: string }
      >;
      activeTabId: string | null;
      switchTab: (id: string) => void;
      setScene: (s: string) => void;
    };
  };
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 同目录两图：让图片查看器的「上一张/下一张」可用（hasDir 需 ≥2 张）。
  await page.addInitScript({
    content: `
      window.__biaoyue_media__ = [
        { path: ${JSON.stringify(IMG_A)}, name: "long-a.png", kind: "image", target: "" },
        { path: ${JSON.stringify(IMG_B)}, name: "long-b.png", kind: "image", target: "" }
      ];
    `,
  });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "第一页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第一页正文", size: 28 }] }] }] },
        { title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (window as unknown as StoreWindow).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

async function openTab(page: Page, filePath: string): Promise<string> {
  return page.evaluate((p) => {
    const w = window as unknown as StoreWindow;
    w.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
    const st = w.__biaoyue_store__.getState();
    const tab = Object.values(st.tabs).find((t) => t.path === p);
    return tab?.id ?? "";
  }, filePath);
}

function activeTab(page: Page) {
  return page.evaluate(() => {
    const st = (window as unknown as StoreWindow).__biaoyue_store__.getState();
    const tab = st.activeTabId ? st.tabs[st.activeTabId] : null;
    return tab ? { id: tab.id, path: tab.path, fileKind: tab.fileKind } : null;
  });
}

test("图片页签打开过后，pptx 活动时方向键只翻幻灯片、不改页签路径", async ({
  page,
}) => {
  await boot(page);

  // 先开图片页签（随后被 keep-alive 常驻隐藏），再开 pptx 并使其活动。
  const imgId = await openTab(page, IMG_A);
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1);
  const pptxId = await openTab(page, PPTX);
  await expect(page.getByTestId("pptx-viewer")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");

  // 两个查看器都常驻：图片实例隐藏但仍挂载（缺陷的触发前提）。
  await expect(page.locator(`[data-keep-alive-tab="${imgId}"]`)).toHaveCount(1);
  await expect(
    page.locator(`[data-keep-alive-tab="${imgId}"]`),
  ).toHaveAttribute("data-keep-alive-active", "false");

  // 焦点落进 pptx 舞台（真机上点击幻灯片后才可能按键）。
  await page.getByTestId("pptx-viewer").click();

  // →：翻到第 2 页；活动页签仍是 pptx，路径未被改写成图片路径。
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  let active = await activeTab(page);
  expect(active?.id).toBe(pptxId);
  expect(active?.path).toBe(PPTX);
  await expect(page.getByTestId("pptx-viewer")).toBeVisible();
  await expect(page.getByTestId("pptx-viewer")).not.toContainText(
    "无法预览：演示读取失败",
  );

  // ←：翻回第 1 页，路径不变。
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  active = await activeTab(page);
  expect(active?.id).toBe(pptxId);
  expect(active?.path).toBe(PPTX);

  // ↑ / ↓：pptx 不实现上下翻页，但也绝不能改写页签路径（修复前被图片查看器
  // 当平移吞掉）。
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  active = await activeTab(page);
  expect(active?.id).toBe(pptxId);
  expect(active?.path).toBe(PPTX);
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await expect(page.getByTestId("pptx-viewer")).not.toContainText(
    "无法预览：演示读取失败",
  );
});

test("图片页签活动时方向键仍在同目录切图（保留既有行为）", async ({ page }) => {
  await boot(page);

  const imgId = await openTab(page, IMG_A);
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1);
  // 打开 pptx 再切回图片页签：图片实例此时是活动格。
  await openTab(page, PPTX);
  await expect(page.getByTestId("pptx-viewer")).toHaveCount(1);
  await page.locator(`[data-tab-id="${imgId}"]`).click();
  await expect(
    page.locator(`[data-keep-alive-tab="${imgId}"]`),
  ).toHaveAttribute("data-keep-alive-active", "true");

  // →：切到同目录下一张，页签 id 不变、path 更新为 long-b.png。
  await page.getByTestId("image-preview").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("image-preview-img")).toHaveAttribute(
    "src",
    /long-b\.png/,
  );
  const active = await activeTab(page);
  expect(active?.id).toBe(imgId);
  expect(active?.path).toBe(IMG_B);
});
