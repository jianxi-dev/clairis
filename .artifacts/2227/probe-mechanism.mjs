// 精确复现：拖拽激活 → Escape（焦点不在编辑器）→ 检查残留；再验证各路径。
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
  return s;
}

async function startDrag(page) {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
}

// A) Escape 焦点在 pane-mode 按钮（默认）
{
  const page = await fresh();
  await startDrag(page);
  await read(page, "A drag-active");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await read(page, "A after-escape");
  await page.close();
}

// B) Escape 焦点在编辑器
{
  const page = await fresh();
  await startDrag(page);
  // 拖拽中指针仍按下，用键盘聚焦编辑器不可行；改为先松手再验证 Escape 路径。
  // 这里验证：拖拽激活后把焦点放到编辑器（拖拽中点击正文区）。
  await page.mouse.move(600, 700, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await read(page, "B after-pointerup-elsewhere");
  await page.close();
}

// C) 拖拽中切走页签（widget 重建）
{
  const page = await fresh();
  await startDrag(page);
  await page.evaluate(() => {
    const store = window.__biaoyue_store__.getState();
    store.openFile("/Users/test/other.md", "# 其他\n", "other.md");
  });
  await page.waitForTimeout(600);
  await read(page, "C after-tab-switch");
  await page.close();
}

// D) pointerup 后 wrapData 泄漏检查（正常松手）
{
  const page = await fresh();
  await startDrag(page);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await read(page, "D after-pointerup");
  await page.close();
}

await browser.close();
