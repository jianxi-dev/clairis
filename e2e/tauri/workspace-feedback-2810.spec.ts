// #2810 真机复测跟进：SPA 重放不截断前进栈（Rust 单测守护）、预览点击分隔条不触发降级跳动、编辑态图片随窗格缩放。
import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "../helpers/png";

const IMG = makePngDataUrl(1200, 800, [120, 140, 160]);

async function boot(page: Page, md: string, mode: "edit" | "preview") {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    (
      window as unknown as Record<string, any>
    ).__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ body, mode }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__("/tmp/fb2810/fb.md", body, "fb.md");
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { body: md, mode },
  );
  await page
    .locator(mode === "edit" ? ".cm-content" : ".preview-content")
    .waitFor({
      timeout: 10000,
    });
}

test("预览态点击分隔条不触发布局降级（无拖动不跳动）", async ({ page }) => {
  const para = Array.from(
    { length: 50 },
    (_, i) => `第${i}段 正文内容撑开文档高度，复测点击分隔条不触发布局跳动。`,
  ).join("\n\n");
  const md = `${para}\n\n![map](assets/map.png){width=719 height=427 crop=0,0,1000,700}\n\n${para}`;
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, md, "preview");
  await page.getByTestId("pane-menu-button").click();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);

  const divider = page.locator('[data-testid="pane-divider"]').first();
  const box = (await divider.boundingBox())!;
  const pane = page.locator("[data-pane-id]").first();
  const scroller = pane.locator(".content-scroll");
  await scroller.evaluate((el) => {
    el.scrollTop = 700;
  });
  await page.waitForTimeout(150);
  const scrollBefore = await scroller.evaluate((el) => el.scrollTop);
  const paneBefore = await pane.boundingBox();
  const ratioBefore = await page.evaluate(() => {
    const st = (
      window as unknown as Record<string, any>
    ).__biaoyue_store__.getState();
    return st.paneRoot.ratio as number;
  });

  // 按下分隔条但不移动：不得进入降级态，不改变比例与滚动。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const resizingDuringClick = await page.evaluate(
    () => document.documentElement.dataset.paneResizing ?? null,
  );
  const scrollDuringClick = await scroller.evaluate((el) => el.scrollTop);
  expect(resizingDuringClick).toBeNull();
  expect(scrollDuringClick).toBe(scrollBefore);
  await page.mouse.up();
  const ratioAfter = await page.evaluate(() => {
    const st = (
      window as unknown as Record<string, any>
    ).__biaoyue_store__.getState();
    return st.paneRoot.ratio as number;
  });
  expect(ratioAfter).toBeCloseTo(ratioBefore, 5);

  // 预览正文内点击也不应导致跳动。
  const paneBox = paneBefore!;
  await page.mouse.click(paneBox.x + paneBox.width / 2, paneBox.y + 420);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrollBefore);
});

interface EditGeometry {
  paneRight: number;
  crop: { w: number; h: number; right: number; sx: number; sy: number } | null;
  wide: { w: number; h: number; right: number } | null;
}

async function readEditGeometry(page: Page): Promise<EditGeometry> {
  return page.evaluate(() => {
    const pane = document.querySelector("[data-pane-id]") as HTMLElement;
    const paneRect = pane.getBoundingClientRect();
    const win = document.querySelector(
      ".image-crop-window",
    ) as HTMLElement | null;
    const cimg = win?.querySelector("img") as HTMLImageElement | null;
    const plain = document.querySelector(
      ".cm-image-widget:not(:has(.image-crop-window)) img",
    ) as HTMLImageElement | null;
    const m = cimg
      ? /scale\(([-\d.]+),\s*([-\d.]+)\)/.exec(cimg.style.transform)
      : null;
    const wr = win?.getBoundingClientRect();
    const pr = plain?.getBoundingClientRect();
    return {
      paneRight: paneRect.right,
      crop:
        wr && m
          ? {
              w: wr.width,
              h: wr.height,
              right: wr.right,
              sx: Number(m[1]),
              sy: Number(m[2]),
            }
          : null,
      wide: pr ? { w: pr.width, h: pr.height, right: pr.right } : null,
    };
  });
}

test("编辑态裁剪图与显式宽度图片随窗格缩小等比缩放，不溢出被裁", async ({
  page,
}) => {
  const md = [
    "![map](assets/map.png){width=719 height=427 crop=100,50,1000,700}",
    "",
    "![plain](assets/plain.png){width=719 height=427}",
    "",
  ].join("\n");
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, md, "edit");
  await page.waitForFunction(() => {
    const imgs = Array.from(
      document.querySelectorAll(".cm-image-widget img"),
    ) as HTMLImageElement[];
    return (
      imgs.length >= 2 && imgs.every((i) => i.complete && i.naturalWidth > 0)
    );
  });

  const wide = await readEditGeometry(page);
  expect(wide.crop).not.toBeNull();
  expect(wide.wide).not.toBeNull();
  expect(Math.abs(wide.crop!.w - 719)).toBeLessThanOrEqual(2);
  expect(Math.abs(wide.wide!.w - 719)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 520, height: 800 });
  await expect
    .poll(async () => (await readEditGeometry(page)).crop?.w ?? 0)
    .toBeLessThan(700);
  await page.waitForTimeout(150);
  const narrow = await readEditGeometry(page);
  const crop = narrow.crop!;
  const plain = narrow.wide!;
  expect(crop.w).toBeLessThan(719);
  expect(crop.right).toBeLessThanOrEqual(narrow.paneRight + 1);
  expect(Math.abs(crop.h / crop.w - 427 / 719)).toBeLessThan(0.02);
  // 裁剪可见区铺满外盒：裁剪矩形自然宽高 × 实际缩放 = 外盒宽高。
  expect(Math.abs(1000 * crop.sx - crop.w)).toBeLessThanOrEqual(2);
  expect(Math.abs(700 * crop.sy - crop.h)).toBeLessThanOrEqual(2);

  expect(plain.w).toBeLessThan(719);
  expect(plain.right).toBeLessThanOrEqual(narrow.paneRight + 1);
  expect(Math.abs(plain.h / plain.w - 427 / 719)).toBeLessThan(0.03);
});
