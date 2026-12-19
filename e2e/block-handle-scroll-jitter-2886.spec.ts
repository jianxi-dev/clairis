import { test, expect } from "@playwright/test";
import { switchPaneToEdit } from "./helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test("[#2886] 滚动时转换手柄用不取整 translate3d 定位，偏差保持稳定", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  const doc = Array.from(
    { length: 40 },
    (_, i) => `第 ${i} 段正文内容，用来滚动测试。`,
  ).join("\n\n");
  await page.evaluate(
    (c) => (window as any).__biaoyue_openFile__("/tmp/2886.md", c, "2886.md"),
    doc,
  );
  await switchPaneToEdit(page);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);

  const lineIndex = 8;
  const line = page.locator(".cm-line").nth(lineIndex);
  const lb = (await line.boundingBox())!;
  await page.mouse.move(lb.x + 2, lb.y + lb.height / 2);
  const handle = page
    .locator('[data-testid="block-handle"].cm-block-handle-visible')
    .first();
  await handle.waitFor({ timeout: 5000 });

  const style = await handle.evaluate((el) => {
    const h = el as HTMLElement;
    return {
      top: h.style.top,
      left: h.style.left,
      transform: h.style.transform,
    };
  });
  expect(style.top).toBe("0px");
  expect(style.left).toBe("0px");
  expect(style.transform).toMatch(/^translate3d\(/);

  const result = await page.evaluate(async (idx) => {
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    const wait = () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    const rels: Array<{ scrollTop: number; rel: number }> = [];
    for (const top of [0, 20, 60, 120, 60, 20, 0]) {
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event("scroll"));
      await wait();
      const h = document.querySelector(
        '[data-testid="block-handle"].cm-block-handle-visible',
      ) as HTMLElement | null;
      const l = document.querySelectorAll(".cm-line")[idx] as HTMLElement;
      if (!h) throw new Error("handle hidden");
      rels.push({
        scrollTop: scroller.scrollTop,
        rel: h.getBoundingClientRect().top - l.getBoundingClientRect().top,
      });
    }
    return rels;
  }, lineIndex);
  for (const sample of result) {
    // 不取整后手柄顶缘与块行顶缘偏差稳定在亚像素范围内；改动前 Math.round
    // 会带固定 0.25~0.5px 偏差且在真机滚动帧间上下跳。
    expect(
      Math.abs(sample.rel),
      `scrollTop=${sample.scrollTop}`,
    ).toBeLessThanOrEqual(0.05);
  }
  const rels = result.map((r) => r.rel);
  expect(Math.max(...rels) - Math.min(...rels)).toBeLessThanOrEqual(0.05);
});
