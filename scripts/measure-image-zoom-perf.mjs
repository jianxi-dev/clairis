/**
 * #2094 图片查看缩放性能测量（临时诊断脚本，不纳入 CI）。
 *
 * 用法：
 *   PW_BASE_URL=http://localhost:1421 node scripts/measure-image-zoom-perf.mjs
 *
 * 打开图片查看层，模拟滚轮连续放大 30 步 → 缩小 30 步，重复 3 轮。
 * 在每帧 rAF 回调里统计本帧的布局写入耗时与写入次数，输出首轮 vs 第三轮。
 *
 * 指标口径：
 *   - applyMs：单次 maximizeApplyTransform 的耗时（读计划 + 写 style + 补偿）
 *   - appliesPerFrame：每帧 apply 次数（帧合并后应 ≤1）
 *   - imgW：当前图片布局宽度（重排成本随尺寸增长）
 *
 * 计数通过包装 PerformanceObserver 不便，改为在页面里 hook rAF：统计相邻
 * rAF 间隔（帧间隔）与帧内 apply 耗时（用 performance.now 差）。
 */
import { chromium } from "@playwright/test";
import { makePngDataUrl } from "../e2e/helpers/png.ts";

const BASE_URL = process.env.PW_BASE_URL ?? "http://localhost:1421";
const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const DOC = `![甲](${IMG}){width=600}\n`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.addInitScript(() => {
  const win = window;
  win.__perf = {
    frames: [],
    last: 0,
    reflows: 0,
    applyMs: [],
    applyCount: 0,
    wheelCount: 0,
  };
  // 统计 wheel 事件数（模块监听在 overlay 上，这里在 document 捕获）。
  document.addEventListener(
    "wheel",
    () => {
      win.__perf.wheelCount++;
    },
    true,
  );
  const origRaf = win.requestAnimationFrame.bind(win);
  const wrapped = (cb) => {
    const t0 = performance.now();
    return origRaf(() => {
      const t1 = performance.now();
      if (win.__perf.last) win.__perf.frames.push(t1 - win.__perf.last);
      win.__perf.last = t1;
      const a0 = performance.now();
      cb(t1);
      const d = performance.now() - a0;
      win.__perf.applyMs.push(d);
      win.__perf.applyCount++;
    });
  };
  // 保留 native 标记：imageToolbar 的 rAF 可用性检测靠 toString 是否含
  // "[native code]"，包装后必须伪装，否则测量会退回同步路径。
  wrapped.toString = () =>
    "function requestAnimationFrame() { [native code] }";
  win.requestAnimationFrame = wrapped;
  for (const prop of [
    "offsetWidth",
    "offsetHeight",
    "clientWidth",
    "clientHeight",
    "scrollWidth",
    "scrollHeight",
  ]) {
    for (const proto of [HTMLElement.prototype, Element.prototype]) {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc || !desc.get) continue;
      Object.defineProperty(proto, prop, {
        configurable: true,
        get() {
          win.__perf.reflows++;
          return desc.get.call(this);
        },
      });
      break;
    }
  }
});
await page.goto(BASE_URL, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]');
await page.evaluate(
  ({ body, name }) => {
    const win = window;
    win.__biaoyue_openFile__(`/tmp/${name}.md`, body, `${name}.md`);
    win.__biaoyue_store__.getState().setEditorMode("edit");
  },
  { body: DOC, name: "measure-2094" },
);
await page.locator(".cm-content").waitFor();
await page.waitForFunction(() => {
  const img = document.querySelector(".cm-image-widget img");
  return !!img && img.complete && img.naturalWidth > 0;
});
await page.locator(".cm-image-widget img").dblclick();
await page.waitForSelector('[data-testid="img-maximize"]');
await page.waitForTimeout(300);

const img = page.getByTestId("img-maximize").locator("img");
const box = await img.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

const rounds = [];
for (let round = 0; round < 3; round++) {
  await page.evaluate(() => {
    window.__perf.frames.length = 0;
    window.__perf.reflows = 0;
    window.__perf.applyMs.length = 0;
    window.__perf.applyCount = 0;
    window.__perf.wheelCount = 0;
  });
  let maxImgW = 0;
  const t0 = Date.now();
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(0, -240);
    const w = await page.evaluate(
      () =>
        document.querySelector('[data-testid="img-maximize"] img')?.offsetWidth ??
        0,
    );
    if (w > maxImgW) maxImgW = w;
  }
  const elapsed = Date.now() - t0;
  const stat = await page.evaluate(() => {
    const f = window.__perf.frames;
    const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
    return {
      frameAvg: avg(f),
      frameMax: f.length ? Math.max(...f) : 0,
      frames: f.length,
      reflows: window.__perf.reflows,
      applyAvg: avg(window.__perf.applyMs),
      applyMax: window.__perf.applyMs.length ? Math.max(...window.__perf.applyMs) : 0,
      applies: window.__perf.applyCount ?? 0,
      wheelEvents: window.__perf.wheelCount ?? 0,
    };
  });
  rounds.push({ round, maxImgW, elapsed, ...stat });
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 240);
  await page.waitForTimeout(200);
}

await browser.close();

const fmt = (n) => (typeof n === "number" ? n.toFixed(2) : n);
for (const r of rounds) {
  console.log(
    `round ${r.round + 1}: maxImgW=${r.maxImgW} 30步总耗时=${r.elapsed}ms  ` +
      `帧数=${r.frames} frameAvg=${fmt(r.frameAvg)}ms  ` +
      `applyAvg=${fmt(r.applyAvg)}ms applyMax=${fmt(r.applyMax)}ms  ` +
      `apply次数=${r.applies} wheel事件=${r.wheelEvents} 强制重排读取=${r.reflows}`,
  );
}
