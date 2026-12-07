import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto("http://localhost:1426", { waitUntil: "domcontentloaded" });
const r = await page.evaluate(() => {
  const d = document.createElement("div");
  d.dataset.barDragging = "1";
  const before = d.outerHTML;
  d.removeAttribute("barDragging");
  const after = d.outerHTML;
  const e = document.createElement("div");
  e.dataset.barDragging = "1";
  e.removeAttribute("data-bar-dragging");
  const after2 = e.outerHTML;
  return { before, after, after2 };
});
console.log(JSON.stringify(r, null, 2));
await browser.close();
