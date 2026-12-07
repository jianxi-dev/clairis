// 探测：pin 悬停线（低阈值）+ 拖拽后切页签 + 拖拽后切模式。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });

async function fresh() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((content) => {
    window.__biaoyue_openFile__(
      "/Users/test/right-edge.md",
      content,
      "right-edge.md",
    );
  }, DOC);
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
        r.width >= 0.5 && r.width <= 3.5 && r.height > 10 && cs.opacity !== "0"
      ) {
        out.push({ tag: el.tagName, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(2), h: +r.height.toFixed(1), bg: cs.backgroundColor, op: cs.opacity });
      }
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width), ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 10 && pcs.opacity !== "0") {
          out.push({ tag: el.tagName + pe, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +pw.toFixed(2), h: +ph.toFixed(1), bg: pcs.backgroundColor, op: pcs.opacity });
        }
      }
    }
    return out;
  });
  console.log(`\n[${label}] 细竖线: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

// pin hover（内部列 pin）
{
  const page = await fresh();
  const pin = page.locator('.cm-table-pin[data-type="col"][data-col="1"]').first();
  await pin.hover();
  await page.waitForTimeout(400);
  await enumLines(page, "pin-hover-col1");
  await page.close();
}

// 拖拽中切页签（先开两个页签）
{
  const page = await fresh();
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(400);
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
  await enumLines(page, "drag-active");
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(600);
  await enumLines(page, "after-tab-switch");
  await page.close();
}

await browser.close();
