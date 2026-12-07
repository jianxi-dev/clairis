// 精确复现：列条拖拽激活后按 Escape，检查 drop-line 与 wrap 类是否残留。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
  "| 丙 | 广州 | 测试内容 |",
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

async function state(label) {
  const s = await page.evaluate(() => {
    const wrap = document.querySelector(".cm-table-wrap");
    const line = document.querySelector(".cm-table-drop-line");
    return {
      dropLine: line
        ? {
            cls: line.className,
            w: line.style.width,
            h: line.style.height,
            left: line.style.left,
            top: line.style.top,
            opacity: line.style.opacity,
            connected: line.isConnected,
            bg: getComputedStyle(line).backgroundColor,
          }
        : null,
      wrapCls: wrap?.className ?? null,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      bodyCls: document.body.className,
      activeElement: document.activeElement?.tagName,
      activeCls: document.activeElement?.className,
    };
  });
  console.log(`\n[${label}]`, JSON.stringify(s, null, 2));
}

await state("before");

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
console.log("bar box", box);
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(300);
await state("drag-active");

await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await state("after-escape");

// 再滚动看是否残留
await page.evaluate(() => {
  document.querySelector(".cm-scroller").scrollTop = 200;
});
await page.waitForTimeout(300);
await state("after-escape-scrolled");

await page.screenshot({ path: ".artifacts/2227/probe-escape-residue.png" });
await browser.close();
