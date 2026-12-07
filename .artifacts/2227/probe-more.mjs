// 探测：resize 拖拽取消、pin 点击、列条拖拽后切页签/切模式的残留。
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
    const line = document.querySelector(".cm-table-drop-line");
    const wrap = document.querySelector(".cm-table-wrap");
    const cell = document.querySelector(".cm-table td");
    return {
      dropLine: line
        ? {
            connected: line.isConnected,
            opacity: line.style.opacity,
            rect: (() => {
              const r = line.getBoundingClientRect();
              return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
            })(),
          }
        : null,
      wrapCls: wrap?.className,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      cellCursor: cell ? getComputedStyle(cell).cursor : null,
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

// 1) resize 拖拽中 Escape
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
  await read(page, "resize-drag-escape");
  await page.close();
}

// 2) 列条拖拽中切页签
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
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/right-edge.md", "| A | B |\n| --- | --- |\n| 1 | 2 |", "right-edge.md");
  });
  await page.waitForTimeout(600);
  await read(page, "col-drag-tab-switch");
  await page.close();
}

// 3) 列条拖拽中切预览
{
  const page = await fresh();
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
  await page.locator('[data-testid="pane-mode"]').click();
  await page.waitForTimeout(600);
  await read(page, "col-drag-switch-preview");
  await page.close();
}

// 4) 列条拖拽中 pointercancel（真 pointercancel 事件）
{
  const page = await fresh();
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
  // CDP 触发真实 pointercancel
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: box.x + 80,
    y: box.y + 150,
    button: "left",
    clickCount: 1,
  });
  await page.waitForTimeout(500);
  await read(page, "col-drag-cdp");
  await page.close();
}

await browser.close();
