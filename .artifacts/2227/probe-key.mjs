// 验证 Escape 路径为何不清除：给 view.dom 的 capture keydown 打点。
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

// 打点：view.dom 是否收到 Escape
await page.evaluate(() => {
  const content = document.querySelector(".cm-content");
  window.__keylog = [];
  content.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") window.__keylog.push("capture-escape");
    },
    true,
  );
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") window.__keylog.push("window-escape");
  });
});

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(300);

const before = await page.evaluate(() => ({
  keylog: window.__keylog,
  active: document.activeElement?.tagName,
  contentFocused: document.activeElement === document.querySelector(".cm-content"),
}));
console.log("before escape:", JSON.stringify(before));

await page.keyboard.press("Escape");
await page.waitForTimeout(400);

const after = await page.evaluate(() => ({
  keylog: window.__keylog,
  dropLine: !!document.querySelector(".cm-table-drop-line"),
  wrapCls: document.querySelector(".cm-table-wrap")?.className,
}));
console.log("after escape:", JSON.stringify(after));

// 尝试聚焦 cm-content 后再按 Escape
await page.locator(".cm-content").click();
await page.waitForTimeout(200);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
const after2 = await page.evaluate(() => ({
  keylog: window.__keylog,
  dropLine: !!document.querySelector(".cm-table-drop-line"),
  wrapCls: document.querySelector(".cm-table-wrap")?.className,
}));
console.log("after focus+escape:", JSON.stringify(after2));

await browser.close();
