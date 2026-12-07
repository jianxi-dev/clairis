// 探测分栏 gutter 拖拽取消 + 表格 pin 悬停线。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const COLS = ["::: {.col-2}", "", "左栏内容", "", "右栏内容", "", ":::"].join("\n");
const TBL = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });

async function fresh(doc) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((content) => {
    window.__biaoyue_openFile__("/Users/test/doc.md", content, "doc.md");
  }, doc);
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  return page;
}

async function enumLines(page, label) {
  const rows = await page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const out = [];
    for (const el of content.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.top > 800 || r.bottom < 0) continue;
      const cls = typeof el.className === "string" ? el.className : "";
      if (
        (cs.position === "absolute" || cs.position === "fixed") &&
        r.width >= 0.5 && r.width <= 3.5 && r.height > 40 && cs.opacity !== "0"
      ) {
        out.push({ tag: el.tagName, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(2), h: +r.height.toFixed(1), bg: cs.backgroundColor });
      }
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width), ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 40 && pcs.opacity !== "0") {
          out.push({ tag: el.tagName + pe, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +pw.toFixed(2), h: +ph.toFixed(1), bg: pcs.backgroundColor });
        }
      }
    }
    return out;
  });
  console.log(`\n[${label}] 细竖线: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

// 分栏 gutter 拖拽
{
  const page = await fresh(COLS);
  const gutter = page.locator('[data-testid="column-gutter"]').first();
  const box = await gutter.boundingBox();
  console.log("gutter box", box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(300);
  await enumLines(page, "gutter-drag-active");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await enumLines(page, "gutter-drag-escape");
  await page.mouse.up();
  await page.waitForTimeout(300);
  await enumLines(page, "gutter-drag-up");
  await page.close();
}

// 表格 pin 悬停（内部列）
{
  const page = await fresh(TBL);
  const pin = page.locator('.cm-table-pin[data-type="col"][data-col="1"]').first();
  await pin.hover();
  await page.waitForTimeout(400);
  await enumLines(page, "pin-hover-col1");
  await page.mouse.move(900, 700); await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(400);
  await enumLines(page, "pin-hover-then-click-away");
  await page.close();
}

await browser.close();
