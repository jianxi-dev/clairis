import { test, expect } from "@playwright/test";

/**
 * #2079 主窗口/暴露区背景：启动黑屏 + 窗口扩大/全屏时露出黑色未绘制区域。
 *
 * 原生层（tauri.conf.json backgroundColor）headless 测不到，这里守卫
 * WebView 层契约：
 *  - 主窗口：html 计算背景 = light token（#f7f7f6），非透明；
 *  - overlay 悬浮窗（?window=overlay）：html.overlay-win 类存在，body/html
 *    仍透明（lib.rs 的 NSWindow clear 背景链路依赖页面透明，不得被连坐）。
 * 原生层效果（启动无黑屏、resize 暴露区无黑）需真机确认。
 */

test("主窗口 html 背景为主题底色，非透明（#2079）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/");
  const bg = await page.evaluate(() => {
    const html = document.documentElement;
    const cs = getComputedStyle(html);
    return {
      color: cs.backgroundColor,
      isOverlay: html.classList.contains("overlay-win"),
    };
  });
  expect(bg.isOverlay).toBe(false);
  // light 主题 token --app-bg: #f7f7f6（headless prefers-color-scheme: light，
  // 且未配置 dark 时 applyTheme 不加 dark class）。
  expect(bg.color).toBe("rgb(247, 247, 246)");
});

test("overlay 悬浮窗保持透明链路（#2079）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/?window=overlay");
  await expect
    .poll(() =>
      page.evaluate(() =>
        document.documentElement.classList.contains("overlay-win"),
      ),
    )
    .toBe(true);
  const bg = await page.evaluate(() => ({
    html: getComputedStyle(document.documentElement).backgroundColor,
    body: getComputedStyle(document.body).backgroundColor,
  }));
  expect(bg.html).toBe("rgba(0, 0, 0, 0)");
  expect(bg.body).toBe("rgba(0, 0, 0, 0)");
});
