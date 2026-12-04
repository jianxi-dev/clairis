/**
 * #2096 图片查看缩放压力测量（临时诊断脚本，不纳入 CI）。
 *
 * 用法：
 *   PW_BASE_URL=http://localhost:1421 node scripts/measure-image-zoom-stress.mjs
 *
 * 打开图片查看层，3 轮 × 每轮 20 步放大 + 20 步缩小，逐步记录：
 *   - applyMs：单次 maximizeApplyTransform 的耗时（JS 侧，读计划 + 写 style + 补偿）
 *   - frameGapMs：相邻 rAF 帧间隔（渲染侧节奏）
 *   - imgW/imgH：当前图片布局尺寸（重排成本随尺寸增长）
 *
 * 输出每轮前 10 步 vs 后 10 步的均值/趋势，用于区分 JS 侧（applyMs 涨）
 * 与渲染侧（frameGapMs 涨而 applyMs 平）。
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
  win.__stress = { applies: [], frames: [] };
  const origRaf = win.requestAnimationFrame.bind(win);
  const wrapped = (cb) => {
    const t0 = performance.now();
    return origRaf(() => {
      const t1 = performance.now();
      if (win.__stress.frames.length > 0) {
        win.__stress.frames.push(t1 - (win.__stress.lastFrame ?? t1));
      } else {
        win.__stress.frames.push(0);
      }
      win.__stress.lastFrame = t1;
      const a0 = performance.now();
      cb(t1);
      win.__stress.applies.push(performance.now() - a0);
    });
  };
  wrapped.toString = () =>
    "function requestAnimationFrame() { [native code] }";
  win.requestAnimationFrame = wrapped;
});
await page.goto(BASE_URL, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]');
await page.evaluate(
  ({ body, name }) => {
    const win = window;
    win.__biaoyue_openFile__(`/tmp/${name}.md`, body, `${name}.md`);
    win.__biaoyue_store__.getState().setEditorMode("edit");
  },
  { body: DOC, name: "measure-2096" },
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

const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const trend = (a) => {
  const half = Math.floor(a.length / 2);
  if (half === 0) return { first: 0, last: 0 };
  return { first: avg(a.slice(0, half)), last: avg(a.slice(-half)) };
};

const rounds = [];
for (let round = 0; round < 3; round++) {
  await page.evaluate(() => {
    window.__stress.applies.length = 0;
    window.__stress.frames.length = 0;
    window.__stress.lastFrame = 0;
  });
  const steps = [];
  for (let i = 0; i < 20; i++) {
    await page.mouse.wheel(0, -240);
    const g = await page.evaluate(() => {
      const img = document.querySelector(
        '[data-testid="img-maximize"] img',
      );
      return img ? { w: img.offsetWidth, h: img.offsetHeight } : { w: 0, h: 0 };
    });
    steps.push(g.w);
  }
  for (let i = 0; i < 20; i++) {
    await page.mouse.wheel(0, 240);
    const g = await page.evaluate(() => {
      const img = document.querySelector(
        '[data-testid="img-maximize"] img',
      );
      return img ? { w: img.offsetWidth, h: img.offsetHeight } : { w: 0, h: 0 };
    });
    steps.push(g.w);
  }
  const stat = await page.evaluate(() => ({
    applies: window.__stress.applies.slice(),
    frames: window.__stress.frames.slice(),
  }));
  rounds.push({ round, maxW: Math.max(...steps), ...stat });
  await page.waitForTimeout(200);
}

await browser.close();

for (const r of rounds) {
  const applyTrend = trend(r.applies);
  const frameTrend = trend(r.frames);
  console.log(
    `round ${r.round + 1}: maxW=${r.maxW}  ` +
      `applyMs avg=${avg(r.applies).toFixed(2)} ` +
      `前10=${applyTrend.first.toFixed(2)} 后10=${applyTrend.last.toFixed(2)}  ` +
      `frameGapMs avg=${avg(r.frames).toFixed(2)} ` +
      `前10=${frameTrend.first.toFixed(2)} 后10=${frameTrend.last.toFixed(2)}`,
  );
}
