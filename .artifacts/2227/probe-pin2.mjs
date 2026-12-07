// 枚举 pin/resize hover 的 ::after 几何（含 pin 盒位置）。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.goto(APP, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
await page.evaluate((content) => {
  window.__biaoyue_openFile__("/Users/test/right-edge.md", content, "right-edge.md");
}, DOC);
const modeBtn = page.locator('[data-testid="pane-mode"]').first();
if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
await page.locator(".cm-content").waitFor({ timeout: 10000 });
await page.waitForTimeout(600);

async function dump(label) {
  const rows = await page.evaluate(() => {
    const out = [];
    const pins = document.querySelectorAll(".cm-table-pin");
    for (const el of pins) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const after = getComputedStyle(el, "::after");
      out.push({
        cls: el.className,
        col: el.dataset.col,
        row: el.dataset.row,
        pinRect: { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
        pinOpacity: cs.opacity,
        after: {
          w: after.width,
          h: after.height,
          opacity: after.opacity,
          bg: after.backgroundColor,
          content: after.content,
        },
      });
    }
    return out;
  });
  console.log(`\n[${label}] pins: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

await dump("load");

const pin = page.locator('.cm-table-pin[data-type="col"][data-col="1"]').first();
await pin.hover();
await page.waitForTimeout(400);
await dump("pin-hover-col1");

const zone = page.locator('[data-testid="cm-table-resize"]').first();
await zone.hover();
await page.waitForTimeout(400);
await dump("resize-hover");

await browser.close();
