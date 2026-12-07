// 探测分栏 gutter 与 pin 悬停线：是否含 1-2px 竖线残留。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "::: {.col-2}",
  "",
  "左栏内容",
  "",
  "右栏内容",
  "",
  ":::",
].join("\n");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.goto(APP, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
await page.evaluate((content) => {
  window.__biaoyue_openFile__("/Users/test/cols.md", content, "cols.md");
}, DOC);
const modeBtn = page.locator('[data-testid="pane-mode"]').first();
if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
await page.locator(".cm-content").waitFor({ timeout: 10000 });
await page.waitForTimeout(600);

async function enumLines(label) {
  const rows = await page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const out = [];
    for (const el of content.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cls = typeof el.className === "string" ? el.className : "";
      const inView = r.top < 800 && r.bottom > 0;
      if (!inView) continue;
      // 绝对定位细竖线
      if (
        (cs.position === "absolute" || cs.position === "fixed") &&
        r.width >= 0.5 &&
        r.width <= 3.5 &&
        r.height > 40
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
      // 边框
      for (const side of ["borderRightWidth", "borderLeftWidth"]) {
        const bw = parseFloat(cs[side]);
        if (bw >= 1 && bw <= 2.5 && r.height > 40) {
          out.push({
            tag: el.tagName,
            cls,
            testid: el.getAttribute("data-testid"),
            side,
            x: +r.left.toFixed(1),
            y: +r.top.toFixed(1),
            w: +r.width.toFixed(2),
            h: +r.height.toFixed(1),
            bg: cs[side.replace("Width", "Color")],
            opacity: cs.opacity,
          });
        }
      }
      // 伪元素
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

await enumLines("columns-load");

// hover gutter
const gutter = page.locator('[data-testid="column-gutter"]').first();
if (await gutter.count()) {
  await gutter.hover();
  await page.waitForTimeout(400);
  await enumLines("columns-hover-gutter");
}

await page.screenshot({ path: ".artifacts/2227/probe-columns.png" });
await browser.close();
