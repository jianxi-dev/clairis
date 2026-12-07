import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.goto("http://localhost:1426", { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
await page.evaluate(() => {
  window.__biaoyue_openFile__("/Users/test/t.md", "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |", "t.md");
});
const modeBtn = page.locator('[data-testid="pane-mode"]').first();
if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
await page.locator(".cm-content").waitFor({ timeout: 10000 });
await page.waitForTimeout(600);
const zone = page.locator('[data-testid="cm-table-resize"]').first();
await zone.hover();
await page.waitForTimeout(400);
const r = await page.evaluate(() => {
  const z = document.querySelector('[data-testid="cm-table-resize"]');
  const cs = getComputedStyle(z, "::after");
  const rect = z.getBoundingClientRect();
  return { after: { w: cs.width, h: cs.height, opacity: cs.opacity, bg: cs.backgroundColor }, zone: { x: rect.left, y: rect.top, w: rect.width, h: rect.height } };
});
console.log(JSON.stringify(r));
await browser.close();
