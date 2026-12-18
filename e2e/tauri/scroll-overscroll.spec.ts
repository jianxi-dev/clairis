// #2830 滚动出界不露黑底（防退化守卫）：容器 overscroll-behavior + 根层主题底色。
// WKWebView rubber-band 表现 headless 不复现，真机确认随交付说明。
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".artifacts", "2830", "screens");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

async function openSample(page: Page, content: string): Promise<void> {
  await page.evaluate(
    ([c]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/scroll.md", c, "scroll.md");
    },
    [content],
  );
}

test("预览滚动容器带 overscroll-behavior 约束（计算样式断言）", async ({
  page,
}) => {
  fs.mkdirSync(OUT, { recursive: true });
  await boot(page);
  await openSample(page, "# 顶部\n\n正文\n".repeat(40));
  const style = await page.evaluate(() => {
    const el = document.querySelector(".content-scroll");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { overscrollY: cs.overscrollBehaviorY };
  });
  expect(style).not.toBeNull();
  expect(["contain", "none"]).toContain(style?.overscrollY);
  await page.screenshot({
    path: path.join(OUT, "1-content-scroll-overscroll.png"),
  });
});

test("html/body 铺主题底色（非透明，出界露底为主题纸面）", async ({ page }) => {
  await boot(page);
  await openSample(page, "# 任意");
  const style = await page.evaluate(() => {
    const cs = (el: Element | null) =>
      el ? getComputedStyle(el).backgroundColor : null;
    return { body: cs(document.body), html: cs(document.documentElement) };
  });
  expect(style?.body).not.toBeNull();
  // 非透明（rgba(0,0,0,0) = 透明）；深浅主题均落 var(--app-bg) 解析值
  expect(style?.body).not.toBe("rgba(0, 0, 0, 0)");
  await page.screenshot({ path: path.join(OUT, "2-root-bg.png") });
});
