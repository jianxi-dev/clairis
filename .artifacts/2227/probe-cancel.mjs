// 全面探测：列条拖拽激活后各取消路径的残留。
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
      dropLine: line ? { connected: line.isConnected, opacity: line.style.opacity } : null,
      wrapCls: wrap?.className,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      cellCursor: cell ? getComputedStyle(cell).cursor : null,
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

async function startColDrag(page) {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
}

// A) Escape（焦点在 pane-mode 按钮）
{
  const page = await fresh();
  await startColDrag(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await read(page, "A escape-unfocused");
  await page.close();
}

// B) pointerup 在窗口外
{
  const page = await fresh();
  await startColDrag(page);
  await page.mouse.move(-20, -20, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await read(page, "B pointerup-outside");
  await page.close();
}

// C) pointercancel（window 派发）
{
  const page = await fresh();
  await startColDrag(page);
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(500);
  await read(page, "C pointercancel");
  await page.close();
}

// D) 拖拽中切预览模式
{
  const page = await fresh();
  await startColDrag(page);
  await page.locator('[data-testid="pane-mode"]').click();
  await page.waitForTimeout(600);
  await read(page, "D switch-preview");
  await page.close();
}

// E) 拖拽中切页签
{
  const page = await fresh();
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(400);
  await startColDrag(page);
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/right-edge.md", "| A | B |\n| --- | --- |\n| 1 | 2 |", "right-edge.md");
  });
  await page.waitForTimeout(600);
  await read(page, "E tab-switch");
  await page.close();
}

// F) 拖拽中窗口 blur
{
  const page = await fresh();
  await startColDrag(page);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.waitForTimeout(500);
  await read(page, "F window-blur");
  await page.close();
}

// G) 正常松手
{
  const page = await fresh();
  await startColDrag(page);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await read(page, "G pointerup-normal");
  await page.close();
}

await browser.close();
