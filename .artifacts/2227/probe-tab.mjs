// 拖拽激活中切页签 / 切模式，检查 drop-line 残留。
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
  // 先开第二个页签，便于切走
  await page.evaluate((content) => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/first.md", content, "first.md");
    store.openFile("/Users/test/second.md", "# 第二页\n\n正文", "second.md");
    store.openFile("/Users/test/first.md", content, "first.md");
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
    return {
      dropLine: line
        ? {
            connected: line.isConnected,
            opacity: line.style.opacity,
            bg: getComputedStyle(line).backgroundColor,
            rect: (() => {
              const r = line.getBoundingClientRect();
              return {
                x: +r.left.toFixed(1),
                y: +r.top.toFixed(1),
                w: +r.width.toFixed(1),
                h: +r.height.toFixed(1),
              };
            })(),
          }
        : null,
      wrapCls: wrap?.className ?? null,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

async function startDrag(page) {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
}

// 拖拽中切到第二页签
{
  const page = await fresh();
  await startDrag(page);
  await read(page, "drag-active");
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/second.md", "# 第二页\n\n正文", "second.md");
  });
  await page.waitForTimeout(700);
  await read(page, "after-tab-switch");
  // 切回第一页
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/first.md", document.querySelector(".cm-content")?.textContent ?? "", "first.md");
  });
  await page.waitForTimeout(700);
  await read(page, "after-switch-back");
  await page.close();
}

// 拖拽中切预览再切回编辑
{
  const page = await fresh();
  await startDrag(page);
  await page.locator('[data-testid="pane-mode"]').click();
  await page.waitForTimeout(500);
  await read(page, "after-to-preview");
  await page.locator('[data-testid="pane-mode"]').click();
  await page.waitForTimeout(500);
  await read(page, "after-back-to-edit");
  await page.close();
}

await browser.close();
