// 探测 resize 拖拽各取消路径 + pin 点击。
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

async function read(page, label) {
  const s = await page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const lines = [];
    for (const el of content.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.top > 800 || r.bottom < 0) continue;
      if (
        (cs.position === "absolute" || cs.position === "fixed") &&
        r.width >= 0.5 && r.width <= 3.5 && r.height > 40 && cs.opacity !== "0"
      ) {
        lines.push({ cls: el.className, w: r.width, h: r.height, bg: cs.backgroundColor });
      }
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width), ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 40 && pcs.opacity !== "0") {
          lines.push({ cls: el.className + pe, w: pw, h: ph, bg: pcs.backgroundColor });
        }
      }
    }
    return {
      lines,
      wrapData: document.querySelector(".cm-table-wrap")?.getAttribute("data-bar-dragging"),
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

// resize 拖拽中 Escape
{
  const page = await fresh();
  const zone = page.locator('[data-testid="cm-table-resize"]').first();
  const box = await zone.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(250);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await read(page, "resize-escape");
  await page.close();
}

// resize 拖拽中 pointerup 窗外
{
  const page = await fresh();
  const zone = page.locator('[data-testid="cm-table-resize"]').first();
  const box = await zone.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(250);
  await page.mouse.move(-20, -20, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await read(page, "resize-outside");
  await page.close();
}

// pin 点击（首列 pin，边缘）
{
  const page = await fresh();
  const pin = page.locator('.cm-table-pin[data-type="col"][data-col="0"]').first();
  await pin.hover();
  await page.waitForTimeout(300);
  await pin.click();
  await page.waitForTimeout(500);
  await read(page, "pin-click-edge");
  await page.close();
}

await browser.close();
