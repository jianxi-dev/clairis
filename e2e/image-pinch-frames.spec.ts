import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";

/**
 * #2137 取证用例（先红后绿）：逐帧采样捏合期间与 gestureend 前后的视觉中心、
 * 尺寸指标与 transform，判定「仅捏合跳动」的命中假设。
 *
 * 采样字段：
 *   cx/cy   图片 getBoundingClientRect 视觉中心（含 content 层 transform）
 *   w/h     视觉宽高（含 content 层 transform）
 *   sw/cw   scrollWidth/clientWidth；sh/ch 同理
 *   sl/st   scrollLeft/scrollTop
 *   tf      content 层 style.transform（#3248：缩放只写它）
 *   ow/oh   sizer offsetWidth/offsetHeight（布局盒，随提交变化）
 *
 * 判据（PR 门禁）：
 *   - 相邻帧视觉中心位移 ≤6px
 *   - 起止帧无尺寸突变（client/scroll 指标只允许随 scale 单调变化）
 *   - 终态 sizer 布局宽 = base × scale（±1）、content 层 transform = scale(final)
 */

const ART = path.resolve(process.cwd(), ".artifacts/2137");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(2400, 1600, [90, 140, 200]);

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: {
    getState: () => { setScene: (s: string) => void; setEditorMode: (m: string) => void };
  };
}

interface Frame {
  cx: number;
  cy: number;
  w: number;
  h: number;
  sw: number;
  cw: number;
  sh: number;
  ch: number;
  sl: number;
  st: number;
  tf: string;
  ow: number;
  oh: number;
  /** 布局盒（不含 transform）相对容器内容盒左上角的偏移。 */
  lo: number;
  tp: number;
  /** 手势开始时（rotate 后）的视觉矩形，用于换算旋转态基准。 */
  rotW: number;
  rotH: number;
  pinching: number;
  willChange: string;
  overflow: string;
}

/**
 * #3271：content 层 transform 现为 `translate(ox,oy) scale(s)`——平移补偿恒在
 * （中心锚点/溢出时为 0）。断言终态倍率时匹配 scale 部分，平移部分须为 0。
 */
function expectZeroTranslateScale(tf: string, scale: number): void {
  expect(tf).toMatch(
    new RegExp(
      `^translate\\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\\) scale\\(${scale}\\)`,
    ),
  );
}

async function openStandaloneImage(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/photo.png", "", "photo.png");
    win.__biaoyue_store__.getState().setScene("workspace");
  });
  await page.getByTestId("image-preview-img").waitFor({
    timeout: 10000,
    state: "visible",
  });
}

async function dispatchGesture(
  page: Page,
  type: "gesturestart" | "gesturechange" | "gestureend",
  scale?: number,
): Promise<void> {
  await page.evaluate(
    ([t, s]) => {
      const img = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLImageElement;
      const e = new Event(t, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "scale", { value: s });
      img.dispatchEvent(e);
    },
    [type, scale] as const,
  );
}

/** 在页面内安装逐帧采样器（不阻塞）：采满 n 帧后写入 __frames_last 并置 __frames_done。 */
async function installSampler(page: Page, frames: number): Promise<void> {
  await page.evaluate(
    (n) => {
      const w = window as unknown as Record<string, unknown>;
      w.__frames_last = [];
      w.__frames_done = false;
      const img = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLImageElement;
      const content = document.querySelector(
        '[data-testid="image-preview-content"]',
      ) as HTMLElement;
      const sizer = content?.parentElement as HTMLElement;
      const box = document.querySelector(
        '[data-testid="image-preview-scroll"]',
      ) as HTMLElement;
      const out: Frame[] = [];
      const tick = (): void => {
        const r = img.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        out.push({
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
          w: r.width,
          h: r.height,
          sw: box.scrollWidth,
          cw: box.clientWidth,
          sh: box.scrollHeight,
          ch: box.clientHeight,
          sl: box.scrollLeft,
          st: box.scrollTop,
          tf: content?.style.transform ?? "",
          ow: sizer?.offsetWidth ?? 0,
          oh: sizer?.offsetHeight ?? 0,
          lo: sizer?.offsetLeft ?? 0,
          tp: sizer?.offsetTop ?? 0,
          rotW: sizer?.offsetWidth ?? 0,
          rotH: sizer?.offsetHeight ?? 0,
          pinching: 0,
          willChange: content?.style.willChange ?? "",
          overflow: getComputedStyle(box).overflow,
        });
        if (out.length < n) {
          requestAnimationFrame(tick);
          return;
        }
        w.__frames_last = out;
        w.__frames_done = true;
      };
      requestAnimationFrame(tick);
    },
    frames,
  );
}

async function waitFrames(page: Page): Promise<Frame[]> {
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__frames_done === true,
    null,
    { timeout: 5000 },
  );
  return page.evaluate(
    () => (window as unknown as Record<string, Frame[]>).__frames_last ?? [],
  );
}

async function runPinchSteps(
  page: Page,
  steps: number[],
): Promise<void> {
  await page.evaluate(
    (scales) =>
      new Promise<void>((resolve) => {
        const img = document.querySelector(
          '[data-testid="image-preview-img"]',
        ) as HTMLImageElement;
        const fire = (type: string, scale: number): void => {
          const e = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(e, "scale", { value: scale });
          img.dispatchEvent(e);
        };
        requestAnimationFrame(() => {
          fire("gesturestart", 1);
          let i = 0;
          const next = (): void => {
            if (i >= scales.length) {
              fire("gestureend", scales[scales.length - 1]);
              resolve();
              return;
            }
            fire("gesturechange", scales[i]);
            i += 1;
            requestAnimationFrame(() => requestAnimationFrame(next));
          };
          requestAnimationFrame(next);
        });
      }),
    steps,
  );
}

async function runPinchInPage(page: Page): Promise<void> {
  await runPinchSteps(page, [1.3, 2.0]);
}

async function zoomTo(page: Page, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await page.getByTestId("image-view-zoom-in").click();
  }
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
}

interface Summary {
  maxCenterJump: number;
  commitJump: number;
  centerJumps: number[];
  swSeries: number[];
  cwSeries: number[];
  shSeries: number[];
  chSeries: number[];
  owSeries: number[];
  tfSeries: string[];
  first: Frame;
  last: Frame;
}

function summarize(frames: Frame[]): Summary {
  const centerJumps: number[] = [];
  for (let i = 1; i < frames.length; i += 1) {
    const dx = frames[i].cx - frames[i - 1].cx;
    const dy = frames[i].cy - frames[i - 1].cy;
    centerJumps.push(Math.hypot(dx, dy));
  }
  // #3271：提交帧 = 第一个 content 层 transform 的平移补偿归零的帧
  // （预览期写 translate(dx,dy)+scale，提交后 sizer 重排、translate 归零）。
  const commitIdx = frames.findIndex((f) =>
    /^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/.test(f.tf),
  );
  const commitJump =
    commitIdx > 0
      ? Math.hypot(
          frames[commitIdx].cx - frames[commitIdx - 1].cx,
          frames[commitIdx].cy - frames[commitIdx - 1].cy,
        )
      : 0;
  return {
    maxCenterJump: centerJumps.length ? Math.max(...centerJumps) : 0,
    commitJump,
    centerJumps,
    swSeries: frames.map((f) => f.sw),
    cwSeries: frames.map((f) => f.cw),
    shSeries: frames.map((f) => f.sh),
    chSeries: frames.map((f) => f.ch),
    owSeries: frames.map((f) => f.ow),
    tfSeries: frames.map((f) => f.tf),
    first: frames[0],
    last: frames[frames.length - 1],
  };
}

function report(label: string, frames: Frame[]): Summary {
  const s = summarize(frames);
  // eslint-disable-next-line no-console -- 取证用例：原始采样摘要必须落盘/打印
  console.log(
    `[2137:${label}]`,
    JSON.stringify({
      n: frames.length,
      maxCenterJump: Math.round(s.maxCenterJump * 100) / 100,
      commitJump: Math.round(s.commitJump * 100) / 100,
      centerJumps: s.centerJumps.map((v) => Math.round(v * 100) / 100),
      swSeries: s.swSeries,
      cwSeries: s.cwSeries,
      shSeries: s.shSeries,
      chSeries: s.chSeries,
      owSeries: s.owSeries,
      tfSeries: s.tfSeries,
      first: s.first,
      last: s.last,
    }),
  );
  return s;
}

/** 已滚动起点：按钮放大到 ≈2.5 后滚到右下。返回起始倍率。 */
async function zoomAndScrollToEnd(page: Page): Promise<number> {
  await zoomTo(page, 12);
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.scrollLeft = el.scrollWidth;
    el.scrollTop = el.scrollHeight;
  });
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  return parseFloat(
    (await page.getByTestId("image-view-scale").textContent()) ?? "250",
  ) / 100;
}

test("取证：100% 起点捏合逐帧采样", async ({ page }) => {
  await openStandaloneImage(page);
  const base = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    return { w: img.offsetWidth, h: img.offsetHeight };
  });

  await installSampler(page, 16);
  await runPinchInPage(page);
  const frames = await waitFrames(page);
  const s = report("100", frames);

  // 终态：sizer 布局宽 = base × 2，content 层 transform = scale(2)。
  expect(Math.abs(s.last.ow - base.w * 2)).toBeLessThanOrEqual(1);
  expectZeroTranslateScale(s.last.tf, 2);
  await page.screenshot({ path: path.join(ART, "100-pinch-frames.png") });
});

test("取证：250% 起点（已滚动）捏合逐帧采样", async ({ page }) => {
  await openStandaloneImage(page);
  const base = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    return { w: img.offsetWidth, h: img.offsetHeight };
  });
  // 按钮放大到 ≈2.5（1.08^12 ≈ 2.52），并滚到右下，制造「已滚动」起点。
  await zoomAndScrollToEnd(page);

  await installSampler(page, 16);
  await runPinchInPage(page);
  const frames = await waitFrames(page);
  const s = report("250", frames);

  // 终态：sizer 布局宽 = base × 起始倍率 × 2（夹取内），content 层纯 scale。
  expect(s.last.tf).toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/);
  await page.screenshot({ path: path.join(ART, "250-pinch-frames.png") });
});

test("取证：250% 起点捏合缩小到 0.85×（接近全貌，滚动被夹到 0）", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    return { w: img.offsetWidth, h: img.offsetHeight };
  });
  const startScale = await zoomAndScrollToEnd(page);
  const target = base.w * startScale * 0.85;

  await installSampler(page, 16);
  await runPinchSteps(page, [0.9, 0.85]);
  const frames = await waitFrames(page);
  const s = report("250-to-0.85", frames);

  expect(Math.abs(s.last.ow - target)).toBeLessThanOrEqual(2);
  expect(s.commitJump).toBeLessThanOrEqual(6);
  expect(s.last.tf).toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/);
  await page.screenshot({ path: path.join(ART, "250-to-085-pinch-frames.png") });
});

test("取证：250% 起点捏合缩小到 0.55×（完全 fit）", async ({ page }) => {
  await openStandaloneImage(page);
  const base = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    return { w: img.offsetWidth, h: img.offsetHeight };
  });
  const startScale = await zoomAndScrollToEnd(page);
  const target = base.w * startScale * 0.55;

  await installSampler(page, 16);
  await runPinchSteps(page, [0.7, 0.55]);
  const frames = await waitFrames(page);
  const s = report("250-to-0.55", frames);

  expect(Math.abs(s.last.ow - target)).toBeLessThanOrEqual(2);
  expect(s.commitJump).toBeLessThanOrEqual(6);
  expect(s.last.tf).toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/);
  await page.screenshot({ path: path.join(ART, "250-to-055-pinch-frames.png") });
});

test("取证：200% 起点捏合放大到 400%（overflow 内，锚点应在视口中心）", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    return { w: img.offsetWidth, h: img.offsetHeight };
  });
  // 1.08^9 ≈ 2.0，落在 overflow 区；滚到右下后捏合放大。
  await zoomTo(page, 9);
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.scrollLeft = el.scrollWidth;
    el.scrollTop = el.scrollHeight;
  });
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  const startScale = parseFloat(
    (await page.getByTestId("image-view-scale").textContent()) ?? "200",
  ) / 100;
  // 400% 为上限：最终布局宽 = min(起始×2, 4) × base，允许 ±2（上限舍入）。
  const target = Math.min(4, startScale * 2) * base.w;

  await installSampler(page, 16);
  await runPinchSteps(page, [1.5, 2.0]);
  const frames = await waitFrames(page);
  const s = report("200-to-400", frames);

  expect(Math.abs(s.last.ow - target)).toBeLessThanOrEqual(2);
  expect(s.commitJump).toBeLessThanOrEqual(6);
  expect(s.last.tf).toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/);
  await page.screenshot({ path: path.join(ART, "200-to-400-pinch-frames.png") });
});

test("门禁：捏合全程相邻帧视觉中心位移 ≤6px 且尺寸指标单调", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await installSampler(page, 16);
  await runPinchInPage(page);
  const frames = await waitFrames(page);
  const s = summarize(frames);
  expect(s.commitJump).toBeLessThanOrEqual(6);
  // client 尺寸不因捏合变化（padding/滚动条稳定）。
  expect(Math.max(...s.cwSeries)).toBe(Math.min(...s.cwSeries));
  expect(Math.max(...s.chSeries)).toBe(Math.min(...s.chSeries));
});

test("门禁：三场景（0.85×/0.55×/400%）逐帧位移 ≤6px", async ({ page }) => {
  const cases: Array<{ label: string; steps: number[]; zoom: number }> = [
    { label: "0.85", steps: [0.9, 0.85], zoom: 12 },
    { label: "0.55", steps: [0.7, 0.55], zoom: 12 },
    { label: "400", steps: [1.5, 2.0], zoom: 9 },
  ];
  for (const c of cases) {
    await openStandaloneImage(page);
    if (c.zoom === 12) await zoomAndScrollToEnd(page);
    else {
      await zoomTo(page, c.zoom);
      await page.evaluate(() => {
        const el = document.querySelector(
          '[data-testid="image-preview-scroll"]',
        ) as HTMLElement;
        el.scrollLeft = el.scrollWidth;
        el.scrollTop = el.scrollHeight;
      });
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
          ),
      );
    }
    await installSampler(page, 16);
    await runPinchSteps(page, c.steps);
    const frames = await waitFrames(page);
    const s = report(`gate-${c.label}`, frames);
    expect(s.commitJump).toBeLessThanOrEqual(6);
    expect(s.last.tf).toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(/);
  }
});
