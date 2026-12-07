// 全面枚举：拖拽取消后 pane 内所有 1-2px 竖线（含表格外框、gutter、pin、cursor）。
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

async function enumAll(label) {
  const rows = await page.evaluate(() => {
    const leaf = document.querySelector(".pane-leaf");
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
        r.width >= 0.5 && r.width <= 3.5 && r.height > 10 && cs.opacity !== "0"
      ) {
        out.push({ kind: "abs", tag: el.tagName, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(2), h: +r.height.toFixed(1), bg: cs.backgroundColor });
      }
      // 伪元素
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width), ph = parseFloat(pcs.height);
        if (pw >= 0.5 && pw <= 3.5 && ph > 10 && pcs.opacity !== "0") {
          out.push({ kind: "pseudo", tag: el.tagName + pe, cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +pw.toFixed(2), h: +ph.toFixed(1), bg: pcs.backgroundColor });
        }
      }
      // 表格外框
      if (el.tagName === "TABLE" && cls.includes("cm-table")) {
        out.push({ kind: "table-border", cls, x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), bg: cs.borderRightColor });
      }
    }
    return out;
  });
  console.log(`\n[${label}] 节点: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
}

await enumAll("load");

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(250);
await enumAll("drag-active");

await page.keyboard.press("Escape");
await page.waitForTimeout(600);
await enumAll("after-escape");

await page.screenshot({ path: ".artifacts/2227/probe-enum-all.png" });
await browser.close();
