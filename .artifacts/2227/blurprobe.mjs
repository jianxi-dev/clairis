import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.goto("http://localhost:1426", { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
const r = await page.evaluate(() => {
  let fired = 0;
  window.addEventListener("blur", () => { fired += 1; });
  window.dispatchEvent(new Event("blur"));
  return { fired };
});
console.log(JSON.stringify(r));
await browser.close();
