// 定位 MD 右缘多余竖线：枚举编辑滚动容器内所有「细竖线」来源。
// 用法: node .artifacts/2227/probe.mjs [stage]
// stage: load | hover-pin | hover-resize | drag-cancel | scroll | pointercancel
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const stage = process.argv[2] ?? "load";

const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
  "| 丙 | 广州 | 测试内容 |",
  "",
  "正文段落，用于撑出滚动高度。",
  "",
  "| 列A | 列B |",
  "| --- | --- |",
  "| 值1 | 值2 |",
].join("\n");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
page.on("console", (m) => {
  if (m.type() === "error") console.log("[console.error]", m.text());
});
page.on("pageerror", (e) => console.log("[pageerror]", e.message));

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
const editor = page.locator(".cm-content");
await editor.waitFor({ state: "visible", timeout: 10000 });
await page.waitForTimeout(600);

async function enumerate(label) {
  const rows = await page.evaluate(() => {
    const scroller = document.querySelector(".cm-scroller");
    const content = document.querySelector(".cm-content");
    if (!scroller || !content) return [{ err: "no scroller/content" }];
    const sRect = scroller.getBoundingClientRect();
    const out = [];
    const seen = new Set();
    const push = (o) => {
      const key = `${o.tag}|${o.cls}|${o.x}|${o.y}|${o.w}|${o.h}|${o.bg}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(o);
    };
    for (const el of content.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right <= sRect.left || r.left >= sRect.right) continue;
      const cls = typeof el.className === "string" ? el.className : "";
      const testid = el.getAttribute("data-testid");
      const parentCls = el.parentElement
        ? typeof el.parentElement.className === "string"
          ? el.parentElement.className
          : ""
        : "";
      // 元素自身边框（右/左）1-2px 且高度 > 40
      for (const side of ["borderRightWidth", "borderLeftWidth"]) {
        const bw = parseFloat(cs[side]);
        if (bw >= 1 && bw <= 2.5 && r.height > 40) {
          push({
            tag: el.tagName,
            cls,
            testid,
            side,
            x: +r.left.toFixed(1),
            y: +r.top.toFixed(1),
            w: +r.width.toFixed(2),
            h: +r.height.toFixed(1),
            right: +r.right.toFixed(1),
            bg: cs[side.replace("Width", "Color")],
            opacity: cs.opacity,
            zIndex: cs.zIndex,
            parentCls,
          });
        }
      }
      // 绝对定位细竖线元素
      if (cs.position === "absolute" || cs.position === "fixed") {
        if (r.width >= 0.5 && r.width <= 3.5 && r.height > 40) {
          push({
            tag: el.tagName,
            cls,
            testid,
            side: "abs",
            x: +r.left.toFixed(1),
            y: +r.top.toFixed(1),
            w: +r.width.toFixed(2),
            h: +r.height.toFixed(1),
            right: +r.right.toFixed(1),
            bg: cs.backgroundColor,
            opacity: cs.opacity,
            zIndex: cs.zIndex,
            parentCls,
          });
        }
      }
      // 伪元素
      for (const pe of ["::after", "::before"]) {
        const pcs = getComputedStyle(el, pe);
        if (pcs.content === "none" || pcs.content === '""' || pcs.content === "") continue;
        const pw = parseFloat(pcs.width);
        const ph = parseFloat(pcs.height);
        if (pw < 0.5 || pw > 3.5) continue;
        if (ph < 40) continue;
        if (pcs.opacity === "0") continue;
        push({
          tag: el.tagName + pe,
          cls,
          testid,
          side: "pseudo",
          x: +r.left.toFixed(1),
          y: +r.top.toFixed(1),
          w: +pw.toFixed(2),
          h: +ph.toFixed(1),
          right: +r.right.toFixed(1),
          bg: pcs.backgroundColor,
          opacity: pcs.opacity,
          zIndex: pcs.zIndex,
          parentCls,
        });
      }
    }
    return out;
  });
  console.log(`\n=== [${label}] 细竖线元素数: ${rows.length} ===`);
  for (const r of rows) console.log(JSON.stringify(r));
  return rows;
}

await enumerate(stage === "load" ? "load" : stage);

if (stage === "hover-pin") {
  const pin = page.locator('.cm-table-pin[data-type="col"]').first();
  await pin.hover();
  await page.waitForTimeout(400);
  await enumerate("hover-pin");
} else if (stage === "hover-resize") {
  const zone = page.locator('[data-testid="cm-table-resize"]').first();
  await zone.hover();
  await page.waitForTimeout(400);
  await enumerate("hover-resize");
} else if (stage === "drag-cancel") {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + 3);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 200, { steps: 8 });
    await page.waitForTimeout(200);
    await enumerate("drag-active");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await enumerate("drag-cancel-escape");
  }
} else if (stage === "pointercancel") {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + 3);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 200, { steps: 8 });
    await page.waitForTimeout(200);
    await enumerate("drag-active");
    // 模拟 pointercancel（窗口失焦/系统手势）
    await page.evaluate(() => {
      const ev = new PointerEvent("pointercancel", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      window.dispatchEvent(ev);
    });
    await page.waitForTimeout(400);
    await enumerate("drag-pointercancel");
  }
} else if (stage === "scroll") {
  await page.evaluate(() => {
    document.querySelector(".cm-scroller").scrollTop = 400;
  });
  await page.waitForTimeout(400);
  await enumerate("scrolled");
}

await page.screenshot({ path: `.artifacts/2227/probe-${stage}.png` });
await browser.close();
