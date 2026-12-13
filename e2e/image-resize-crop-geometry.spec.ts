import { test, expect, type Page } from "@playwright/test";

/**
 * #2546 图片编辑态缩放/裁剪几何：
 * - 裁剪图拖角按裁剪可见区比例等比缩放（不回到原图高）。
 * - 远程图（无显式 width）默认宽度不超正文列（--type-measure）。
 * - 远程图拖角可放大/缩小，比例保持。
 */

interface BridgeState {
  setEditorMode: (mode: string) => void;
  tabs: Record<string, { content: string }>;
  activeTabId: string;
}

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

const PNG_2000x1400 = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 2000;
  canvas.height = 1400;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#336699";
  ctx.fillRect(0, 0, 2000, 1400);
  return canvas.toDataURL("image/png");
};

async function openEditor(
  page: Page,
  doc: string,
  name: string,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  const dataUrl = await page.evaluate(PNG_2000x1400);
  const base64 = dataUrl.split(",")[1];
  // 远程 URL 无扩展名 → 预览态走 preview-remote-image 分支；route 回放真实
  // PNG 字节，编辑态与预览态拿到同一份可解码图片。
  await page.route("**/cdn.example.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(base64, "base64"),
    }),
  );
  await page.evaluate(
    ({ doc: d, name: n }) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__(
        `/tmp/${n}/${n}.md`,
        d.replaceAll("@SRC@", "https://cdn.example.com/pic"),
        `${n}.md`,
      );
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { doc, name },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
}

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    const state = win.__biaoyue_store__.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

async function dragHandle(
  page: Page,
  handle: string,
  dx: number,
  dy: number,
): Promise<void> {
  const el = page.locator(`.cm-image-widget [data-handle="${handle}"]`);
  const box = (await el.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + dx,
    box.y + box.height / 2 + dy,
    { steps: 6 },
  );
  await page.mouse.up();
}

test("裁剪图拖角：按裁剪可见区比例等比缩放，不回到原图高", async ({ page }) => {
  // 原图 2000×1400（比例 10/7），裁剪可见区 400×400（比例 1）。
  // 修复前用原图比例推高度 → 拖大时高度按 10/7 涨，可见区比例被破坏。
  await openEditor(page, "![pic](@SRC@){crop=800,500,400,400}\n", "crop-geo");
  const widget = page.locator(".cm-image-widget");
  await widget.click();

  const before = await page.evaluate(() => {
    const img = document.querySelector(".cm-image-widget img") as HTMLElement;
    const r = img.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(before.w).toBeGreaterThan(0);
  expect(before.h).toBeGreaterThan(0);

  await dragHandle(page, "se", 120, 120);

  const after = await page.evaluate(() => {
    const img = document.querySelector(".cm-image-widget img") as HTMLElement;
    const r = img.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(after.w).toBeGreaterThan(before.w);
  expect(after.h).toBeGreaterThan(before.h);
  // 可见区比例 1:1 保持（不是原图的 10:7）。
  expect(after.w / after.h).toBeCloseTo(1, 1);

  const final = await content(page);
  const block = /\{[^}]*crop=800,500,400,400[^}]*\}/.exec(final);
  expect(block).not.toBeNull();
  const width = /width=(\d+)/.exec(final);
  const height = /height=(\d+)/.exec(final);
  expect(width).not.toBeNull();
  expect(height).not.toBeNull();
  // 写回的可见显示尺寸与拖后可见盒一致（等比）。
  expect(Number(width![1])).toBeGreaterThan(0);
  expect(Number(width![1]) / Number(height![1])).toBeCloseTo(1, 1);
});

test("远程图默认宽度不超正文列（预览态）", async ({ page }) => {
  await openEditor(page, "![远程](@SRC@)\n", "remote-default-width");
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.waitForSelector(".preview-remote-image", { timeout: 10000 });
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".preview-remote-image",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });

  const box = await page.evaluate(() => {
    const img = document.querySelector(".preview-remote-image") as HTMLElement;
    const cs = getComputedStyle(img);
    return {
      imgWidth: img.getBoundingClientRect().width,
      measure: cs.getPropertyValue("--type-measure").trim(),
    };
  });
  const measure = Number.parseFloat(box.measure) || 1080;
  expect(box.imgWidth).toBeLessThanOrEqual(measure + 1);
  expect(box.imgWidth).toBeGreaterThan(0);
});

test("远程图拖角可放大与缩小，比例保持", async ({ page }) => {
  page.on("console", (m) => {
    if (m.text().startsWith("DBG")) console.log("PAGE", m.text());
  });
  // 放大视口：图片默认铺满宽通道时四周无拖拽余量，会拖出视口。
  await page.setViewportSize({ width: 1600, height: 1200 });
  await openEditor(page, "![远程](@SRC@)\n", "remote-resize");
  const widget = page.locator(".cm-image-widget");
  await widget.click();

  const readSize = () =>
    page.evaluate(() => {
      const img = document.querySelector(".cm-image-widget img") as HTMLElement;
      const r = img.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });

  const before = await readSize();
  await dragHandle(page, "se", 100, 100);
  await expect.poll(() => content(page)).toContain("{width=");
  const grown = await readSize();
  expect(grown.w).toBeGreaterThan(before.w);
  expect(grown.w / grown.h).toBeCloseTo(before.w / before.h, 1);

  await dragHandle(page, "se", -150, -150);
  await expect.poll(() => content(page)).toMatch(/\{width=\d+/);
  const shrunk = await readSize();
  expect(shrunk.w).toBeLessThan(grown.w);
  expect(shrunk.w / shrunk.h).toBeCloseTo(before.w / before.h, 1);
});
