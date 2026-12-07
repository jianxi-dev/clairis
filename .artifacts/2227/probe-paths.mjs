// 探测各取消路径的残留：pointerup-outside / pointercancel / tab 切换 / 窗口失焦。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });

async function scenario(name, actions) {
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

  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);

  await actions(page);

  await page.waitForTimeout(500);
  const s = await page.evaluate(() => {
    const line = document.querySelector(".cm-table-drop-line");
    const wrap = document.querySelector(".cm-table-wrap");
    return {
      dropLine: line
        ? {
            connected: line.isConnected,
            w: line.style.width,
            h: line.style.height,
            opacity: line.style.opacity,
            bg: getComputedStyle(line).backgroundColor,
            rect: (() => {
              const r = line.getBoundingClientRect();
              return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
            })(),
          }
        : null,
      wrapCls: wrap?.className ?? null,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      bodyCls: document.body.className,
    };
  });
  console.log(`\n[${name}]`, JSON.stringify(s));
  await page.close();
}

// 1) pointerup 在窗口外（拖到视口角落外松手）
await scenario("pointerup-outside", async (page) => {
  await page.mouse.move(2, 2, { steps: 5 });
  await page.mouse.up();
});

// 2) pointercancel
await scenario("pointercancel", async (page) => {
  await page.evaluate(() => {
    window.dispatchEvent(
      new PointerEvent("pointercancel", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
  });
});

// 3) 拖拽中切到预览模式（widget 重建）
await scenario("switch-preview", async (page) => {
  await page.locator('[data-testid="pane-mode"]').click();
});

// 4) 拖拽中窗口失焦（blur）
await scenario("window-blur", async (page) => {
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
});

// 5) 拖拽中点文档其他位置（pointerup 在别处）
await scenario("pointerup-elsewhere", async (page) => {
  await page.mouse.move(600, 700, { steps: 5 });
  await page.mouse.up();
});

await browser.close();
