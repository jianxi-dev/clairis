// #2814 编辑态拖动分栏：装饰块百叶窗式闪烁。拖动期关闭编辑态装饰过渡，
// 避免连续重排时 opacity/geometry 过渡反复触发；松手恢复静态过渡。
import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "../helpers/png";

const IMG = makePngDataUrl(1200, 800, [120, 140, 160]);

async function boot(page: Page, md: string) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    (
      window as unknown as Record<string, any>
    ).__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/fb2814/fb2814.md", body, "fb2814.md");
    w.__biaoyue_store__.getState().setEditorMode("edit");
  }, md);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("编辑态拖动分栏时装饰过渡关闭，松手恢复", async ({ page }) => {
  const md = [
    "![img](assets/img.png){width=719 height=427}",
    "",
    "| 表头 | 表头 |",
    "| --- | --- |",
    "| 单元 | 单元 |",
    "",
    "> [!note] 标注标题",
    "> 标注内容",
  ].join("\n");
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, md);
  await page.getByTestId("pane-menu-button").click();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  await page.waitForFunction(() => {
    const imgs = Array.from(
      document.querySelectorAll(".cm-image-widget img"),
    ) as HTMLImageElement[];
    return (
      imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0)
    );
  });

  const readTransition = () =>
    page.evaluate(() => {
      const pane = (
        Array.from(document.querySelectorAll("[data-pane-id]")) as HTMLElement[]
      ).find((p) => p.querySelector(".cm-image-widget"));
      const el = pane?.querySelector<HTMLElement>(".cm-image-widget");
      if (!el) return null;
      return {
        resizing: document.documentElement.dataset.paneResizing ?? null,
        transition: getComputedStyle(el).transition,
        animation: getComputedStyle(el).animationName,
      };
    });

  const before = await readTransition();
  expect(before).not.toBeNull();
  expect(before!.resizing).toBeNull();
  // 非拖动态应保留静态过渡（不为 none），证明我们只做拖动期定向关闭。
  expect(before!.transition).not.toBe("none");

  const divider = page.locator('[data-testid="pane-divider"]').first();
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // 位移超过 DRAG_ACTIVATE_PX 后才会进入拖动态。
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2);
  await page.waitForTimeout(80);
  const during = await readTransition();
  expect(during).not.toBeNull();
  expect(during!.resizing).toBe("true");
  expect(during!.transition).toBe("none");
  expect(during!.animation).toBe("none");

  await page.mouse.up();
  await page.waitForTimeout(120);
  const after = await readTransition();
  expect(after).not.toBeNull();
  expect(after!.resizing).toBeNull();
  expect(after!.transition).not.toBe("none");
});
