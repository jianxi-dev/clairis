// 探测分栏 gutter 拖拽取消 + 拖拽中切页签。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const COLS = ["::: {.col-2}", "", "左栏内容", "", "右栏内容", "", ":::"].join("\n");
const DOC = [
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

async function enumAll(page, label) {
  const rows = await page.evaluate(() => {
    const leaf = document.querySelector(".pane-leaf");
    const out = [];
    for (const el of leaf.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.top > 800 || r.bottom < 0) continue;
      const cls = typeof el.className === "string" ? el.className : "";
      if (
        (cs.position === "absolute" || cs.position === "fixed") &&
        r.width >= 0.5 && r.width <= 3.5 && r.height > 10 && cs.opacity !== "0"
      ) {
        out.push({ kind: "abs", tag: el.tagName, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(2), h: +r.height.toFixed(1), bg: cs.backgroundColor });
      }
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width), ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 10 && pcs.opacity !== "0") {
          out.push({ kind: "pseudo", tag: el.tagName + pe, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +pw.toFixed(2), h: +ph.toFixed(1), bg: pcs.backgroundColor });
        }
      }
    }
    return out;
  });
  console.log(`\n[${label}] 节点: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

// 分栏 gutter 拖拽
{
  const page = await fresh(COLS);
  const gutter = page.locator('[data-testid="column-gutter"]').first();
  const box = await gutter.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(300);
  await enumAll(page, "gutter-drag-active");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await enumAll(page, "gutter-drag-escape");
  await page.mouse.up();
  await page.waitForTimeout(300);
  await enumAll(page, "gutter-drag-up");
  await page.close();
}

// 拖拽中切页签
{
  const page = await fresh(DOC);
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/doc.md", "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |", "doc.md");
  });
  await page.waitForTimeout(500);
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
  await enumAll(page, "drag-active");
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(600);
  await enumAll(page, "after-tab-switch");
  await page.close();
}

await browser.close();
