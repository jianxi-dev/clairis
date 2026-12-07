// 全枚举：拖拽取消后 pane 内所有 1-2px 竖线（含 cursor 泄漏检查）。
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

async function allLines(label) {
  const rows = await page.evaluate(() => {
    const leaf = document.querySelector(".pane-leaf");
    if (!leaf) return [{ err: "no pane-leaf" }];
    const out = [];
    for (const el of leaf.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.top > 800 || r.bottom < 0) continue;
      const cls = typeof el.className === "string" ? el.className : "";
      // 绝对定位细竖线
      if (
        (cs.position === "absolute" || cs.position === "fixed") &&
        r.width >= 0.5 &&
        r.width <= 3.5 &&
        r.height > 40 &&
        cs.opacity !== "0"
      ) {
        out.push({
          tag: el.tagName,
          cls,
          testid: el.getAttribute("data-testid"),
          x: +r.left.toFixed(1),
          y: +r.top.toFixed(1),
          w: +r.width.toFixed(2),
          h: +r.height.toFixed(1),
          bg: cs.backgroundColor,
          opacity: cs.opacity,
        });
      }
      // 伪元素细竖线
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width);
        const ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 40 && pcs.opacity !== "0") {
          out.push({
            tag: el.tagName + pe,
            cls,
            testid: el.getAttribute("data-testid"),
            x: +r.left.toFixed(1),
            y: +r.top.toFixed(1),
            w: +pw.toFixed(2),
            h: +ph.toFixed(1),
            bg: pcs.backgroundColor,
            opacity: pcs.opacity,
          });
        }
      }
    }
    return out;
  });
  console.log(`\n[${label}] 细竖线: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

await allLines("load");

// 拖拽 → 松手 → 检查 cursor 泄漏
const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(250);
await page.mouse.up();
await page.waitForTimeout(500);

const cursor = await page.evaluate(() => {
  const cell = document.querySelector(".cm-table td");
  const wrap = document.querySelector(".cm-table-wrap");
  return {
    cellCursor: cell ? getComputedStyle(cell).cursor : null,
    wrapData: wrap?.getAttribute("data-bar-dragging"),
    wrapCls: wrap?.className,
  };
});
console.log("\n[after-pointerup cursor]", JSON.stringify(cursor));

await allLines("after-pointerup");
await browser.close();
