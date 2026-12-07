// 验证 Escape 路径：拖拽激活后聚焦编辑器再按 Escape。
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

// 先聚焦编辑器
await page.locator(".cm-content").click({ position: { x: 300, y: 600 } });
await page.waitForTimeout(200);
console.log(
  "focus before drag:",
  await page.evaluate(() => document.activeElement?.className),
);

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(250);
console.log(
  "focus during drag:",
  await page.evaluate(() => document.activeElement?.className),
);
console.log(
  "dropLine during drag:",
  await page.evaluate(() => !!document.querySelector(".cm-table-drop-line")),
);

await page.keyboard.press("Escape");
await page.waitForTimeout(500);
const after = await page.evaluate(() => {
  const line = document.querySelector(".cm-table-drop-line");
  const wrap = document.querySelector(".cm-table-wrap");
  return {
    dropLine: line
      ? { connected: line.isConnected, opacity: line.style.opacity }
      : null,
    wrapCls: wrap?.className,
    wrapData: wrap?.getAttribute("data-bar-dragging"),
    bodyCls: document.body.className,
  };
});
console.log("after escape (focused):", JSON.stringify(after));

await browser.close();
