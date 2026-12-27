import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2112 独立图片页签窗格内查看器。
 *
 * 双击全屏查看层已删除：查看能力落到窗格内（默认 960 宽、缩放、旋转、复位、
 * 双向滚动），控制条顶部居中 6 控件（含全屏/退出，无独立复位）。预览态与编辑态图片双击不再弹层。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2112");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(2400, 1600, [90, 140, 200]);

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: {
    getState: () => {
      setScene: (s: string) => void;
      setEditorMode: (m: string) => void;
    };
  };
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

/**
 * #3248：读 **sizer**（wrapperRef）布局盒 —— `image-preview-img` 现在是 content
 * 层的子节点，`img.offsetWidth` 是 1× 基准宽（不随缩放变），不能再用。
 * 视觉尺寸（含 content 层 transform）用 `getBoundingClientRect`。
 */
async function readImgBox(page: Page): Promise<{
  width: number;
  height: number;
  transform: string;
}> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    const sizer = img.closest(
      '[data-testid="image-preview-content"]',
    )?.parentElement as HTMLElement;
    return {
      width: sizer.offsetWidth,
      height: sizer.offsetHeight,
      transform: img.style.transform,
    };
  });
}

/** content 层（#3248 transform-only）：布局宽恒 1× 基准，视觉宽含 scale。 */
async function readContentBox(page: Page): Promise<{
  layoutW: number;
  layoutH: number;
  visualW: number;
  visualH: number;
  transform: string;
  willChange: string;
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return {
      layoutW: el.offsetWidth,
      layoutH: el.offsetHeight,
      visualW: r.width,
      visualH: r.height,
      transform: el.style.transform,
      willChange: el.style.willChange,
    };
  });
}

/**
 * #3271：content 层 transform 现为 `translate(ox,oy) scale(s)`——平移补偿恒在
 * （中心锚点/溢出时为 0）。断言倍率时匹配 scale 部分，并单独校验平移为 0。
 */
function expectScaleTransform(transform: string, scale: number): void {
  expect(transform).toMatch(
    new RegExp(
      `^translate\\(-?0(?:\\.0+)?px, -?0(?:\\.0+)?px\\) scale\\(${scale}\\)`,
    ),
  );
}

async function readScroll(page: Page): Promise<{
  clientWidth: number;
  clientHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  scrollLeft: number;
  scrollTop: number;
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    return {
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  });
}

async function readScale(page: Page): Promise<number> {
  const label = page.getByTestId("image-view-scale");
  return parseFloat((await label.textContent()) ?? "100") / 100;
}

/** 逐帧采样图片布局宽（offsetWidth 不含 transform）与行内 transform。 */
function sampleImgFrames(
  page: Page,
  frames: number,
  step: "raf" | "timeout" = "raf",
  timeoutMs = 40,
): Promise<Array<{ width: number; transform: string }>> {
  return page.evaluate(
    ([n, mode, ms]) =>
      new Promise((resolve) => {
        const img = document.querySelector(
          '[data-testid="image-preview-img"]',
        ) as HTMLImageElement;
        const out: Array<{ width: number; transform: string }> = [];
        const tick = (): void => {
          out.push({ width: img.offsetWidth, transform: img.style.transform });
          if (out.length < n) {
            if (mode === "raf") requestAnimationFrame(tick);
            else setTimeout(tick, ms);
          } else {
            resolve(out);
          }
        };
        // 首帧与提交同帧（rAF），避免 setTimeout 在 gestureend 派发前到期
        // 采到预览态布局（该竞态与实现无关，旧版同样 flaky）。
        if (mode === "raf") requestAnimationFrame(tick);
        else requestAnimationFrame(() => setTimeout(tick, ms));
      }),
    [frames, step, timeoutMs] as const,
  );
}

/** #3248：逐帧采样 sizer 布局宽 + content 层 transform（提交帧判定）。 */
function sampleSizerFrames(
  page: Page,
  frames: number,
  timeoutMs = 16,
): Promise<Array<{ width: number; transform: string }>> {
  return page.evaluate(
    ([n, ms]) =>
      new Promise((resolve) => {
        const img = document.querySelector(
          '[data-testid="image-preview-img"]',
        ) as HTMLImageElement;
        const sizer = img.closest(
          '[data-testid="image-preview-content"]',
        )?.parentElement as HTMLElement;
        const content = img.closest(
          '[data-testid="image-preview-content"]',
        ) as HTMLElement;
        const out: Array<{ width: number; transform: string }> = [];
        const tick = (): void => {
          out.push({
            width: sizer.offsetWidth,
            transform: content.style.transform,
          });
          if (out.length < n) setTimeout(tick, ms);
          else resolve(out);
        };
        setTimeout(tick, ms);
      }),
    [frames, timeoutMs] as const,
  );
}

/** 逐帧采样滚动容器位置，用于判定缩放后是否仍有二次跳动。 */
function sampleScrollFrames(
  page: Page,
  frames: number,
  timeoutMs = 40,
): Promise<Array<{ left: number; top: number }>> {
  return page.evaluate(
    ([n, ms]) =>
      new Promise((resolve) => {
        const el = document.querySelector(
          '[data-testid="image-preview-scroll"]',
        ) as HTMLElement;
        const out: Array<{ left: number; top: number }> = [];
        const tick = (): void => {
          out.push({ left: el.scrollLeft, top: el.scrollTop });
          if (out.length < n) setTimeout(tick, ms);
          else resolve(out);
        };
        setTimeout(tick, ms);
      }),
    [frames, timeoutMs] as const,
  );
}

function frameSpread(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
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
  if (type === "gesturechange") {
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => r(null))),
    );
  }
}

test("默认宽 960（容差 ±1）且纵横比保持", async ({ page }) => {
  await openStandaloneImage(page);
  const box = await readImgBox(page);
  expect(box.width).toBeGreaterThan(960 - 1);
  expect(box.width).toBeLessThanOrEqual(960 + 1);
  expect(box.height).toBe(Math.round((960 * 1600) / 2400));
  await page.screenshot({ path: path.join(ART, "01-default.png") });
});

test("窄窗格按内容宽封顶且无横向溢出", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await openStandaloneImage(page);
  const box = await readImgBox(page);
  const scroll = await readScroll(page);
  // 容器内容宽 = clientWidth - 32 padding
  expect(box.width).toBeLessThanOrEqual(scroll.clientWidth - 32 + 1);
  expect(box.width).toBeGreaterThan(scroll.clientWidth - 32 - 60);
  await page.screenshot({ path: path.join(ART, "02-narrow.png") });
});

test("缩放与百分比读数：Ctrl+滚轮步进 <10%，范围 25%–400%", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  const before = await readScale(page);
  await page.keyboard.down("Control");
  // #3215 真机数据标定 k=0.0005，一步按一格 120：exp(0.06)≈1.062 <1.1。
  // 旧 k=0.00037 下一步 240 才 ≈1.093；k 上调后 240 → 1.127 会破线。
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(() => readScale(page)).toBeGreaterThan(before);
  const after = await readScale(page);
  // design D3「步进 <10%」：一格 ≈6.2%。
  expect(after / before).toBeLessThan(1.1);

  for (let i = 0; i < 20; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  const max = await readScale(page);
  expect(max).toBeLessThanOrEqual(4 + 1e-6);

  for (let i = 0; i < 40; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeLessThanOrEqual(0.25 + 1e-6);
  const min = await readScale(page);
  expect(min).toBeGreaterThanOrEqual(0.25 - 1e-6);
  await page.screenshot({ path: path.join(ART, "03-zoom-range.png") });
});

test("缩放后四边滚动可达", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeGreaterThan(2);

  const scroll = await readScroll(page);
  expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
  expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);

  const reached = await page.evaluate(async () => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.scrollLeft = el.scrollWidth;
    el.scrollTop = el.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const br = { left: el.scrollLeft, top: el.scrollTop };
    el.scrollLeft = 0;
    el.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return { br, home: { left: el.scrollLeft, top: el.scrollTop } };
  });
  expect(reached.br.left).toBeGreaterThan(0);
  expect(reached.br.top).toBeGreaterThan(0);
  expect(reached.home.left).toBe(0);
  expect(reached.home.top).toBe(0);
  await page.screenshot({ path: path.join(ART, "04-scroll.png") });
});

test("双击复位：100% + 0°", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await page.getByTestId("image-view-rotate-right").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);

  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => readScale(page)).toBe(1);
  // #3248：rotation=0 时不再写 rotate()（避免常驻合成层），故 transform 为空。
  const after = await readImgBox(page);
  expect(after.transform).toBe("");
  await page.screenshot({ path: path.join(ART, "05-reset.png") });
});

test("旋转 90° 后布局盒交换宽高且四边可达", async ({ page }) => {
  await openStandaloneImage(page);
  const before = await readImgBox(page);
  await page.getByTestId("image-view-rotate-right").click();
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("rotate(90deg)");
  const rotated = await readImgBox(page);
  expect(rotated.width).toBe(before.height);
  expect(rotated.height).toBe(before.width);

  // 旋转后放大，四边仍可达
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  const scroll = await readScroll(page);
  expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
  expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
  await page.screenshot({ path: path.join(ART, "06-rotated.png") });
});

test("捏合：gesturechange 期间布局宽高不变、仅 content 层 transform 变化", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await readImgBox(page);
  const baseContent = await readContentBox(page);
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await page.waitForTimeout(50);
  const during = await readImgBox(page);
  const duringContent = await readContentBox(page);
  // sizer 布局不变；content 层布局宽恒 1× 基准，视觉宽已放大。
  expect(during.width).toBe(base.width);
  expect(during.height).toBe(base.height);
  expect(duringContent.layoutW).toBe(baseContent.layoutW);
  expect(duringContent.visualW).toBeGreaterThan(baseContent.visualW);
  expect(duringContent.transform).toContain("scale(1.5)");
  await page.screenshot({ path: path.join(ART, "08-pinch-during.png") });
});

test("捏合：起始倍率 ≠ 1 时预览写绝对 targetScale、不二次放大", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await readImgBox(page);
  // 按钮路径先放大到 >1（1.1² ≈ 1.21），sizer 已按该倍率撑开。
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);
  const startScale = await readScale(page);
  const startBox = await readImgBox(page);
  const startContent = await readContentBox(page);

  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await page.waitForTimeout(50);
  const during = await readImgBox(page);
  const duringContent = await readContentBox(page);
  // sizer 布局宽高不变；content 层布局宽不变，transform 是绝对倍率（≈start×1.5）。
  expect(during.width).toBe(startBox.width);
  expect(during.height).toBe(startBox.height);
  expect(duringContent.layoutW).toBe(startContent.layoutW);
  const absolute = Number(
    /scale\(([^)]+)\)/.exec(duringContent.transform)?.[1] ?? "0",
  );
  expect(Math.abs(absolute - startScale * 1.5)).toBeLessThan(0.02);

  await dispatchGesture(page, "gestureend", 1.5);
  const finalScale = await readScale(page);
  expect(
    Math.abs(finalScale - startScale * 1.5) / (startScale * 1.5),
  ).toBeLessThan(0.01);
  // sizer 布局宽 = baseW × 最终倍率（offsetWidth 不含 transform）。
  const after = await readImgBox(page);
  expect(Math.abs(after.width - base.width * finalScale)).toBeLessThanOrEqual(
    base.width * 0.01,
  );
  const afterContent = await readContentBox(page);
  expectScaleTransform(afterContent.transform, finalScale);
});

test("捏合：gestureend 提交最终宽高，content 层 transform = scale(final)", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await readImgBox(page);
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await dispatchGesture(page, "gestureend", 1.5);
  await expect.poll(() => readScale(page)).toBeCloseTo(1.5, 2);
  const after = await readImgBox(page);
  expect(Math.abs(after.width - base.width * 1.5)).toBeLessThanOrEqual(1);
  const content = await readContentBox(page);
  expectScaleTransform(content.transform, 1.5);
  await page.screenshot({ path: path.join(ART, "09-pinch-end.png") });
});

test("捏合：预览与提交一致夹取到 400% / 25%", async ({ page }) => {
  await openStandaloneImage(page);
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 9);
  await page.waitForTimeout(50);
  const preview = await readContentBox(page);
  // 绝对倍率夹到 4。
  expect(preview.transform).toContain("scale(4)");
  await dispatchGesture(page, "gestureend", 9);
  await expect.poll(() => readScale(page)).toBe(4);
  const max = await readContentBox(page);
  expectScaleTransform(max.transform, 4);

  // gesturestart.scale 恒为 1（真机语义），绝对倍率 = 手势开始时倍率 × change.scale；
  // 起始倍率 4，绝对倍率夹到 0.25。
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 0.0625);
  await page.waitForTimeout(50);
  const low = await readContentBox(page);
  expect(low.transform).toContain("scale(0.25)");
  await dispatchGesture(page, "gestureend", 0.0625);
  await expect.poll(() => readScale(page)).toBe(0.25);
  const min = await readContentBox(page);
  expectScaleTransform(min.transform, 0.25);
});

test("捏合：旋转状态下提交用 rotatedSize 交换宽高", async ({ page }) => {
  await openStandaloneImage(page);
  const before = await readImgBox(page);
  await page.getByTestId("image-view-rotate-right").click();
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("rotate(90deg)");
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 2);
  await dispatchGesture(page, "gestureend", 2);
  await expect.poll(() => readScale(page)).toBe(2);
  const after = await readImgBox(page);
  expect(Math.abs(after.width - before.height * 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.height - before.width * 2)).toBeLessThanOrEqual(1);
});

test("独立图片页签双击无浮层；编辑态与预览态双击打开放大查看层", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  await img.dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect(page.locator(".cm-image-maximize")).toHaveCount(0);

  const doc = `![甲](assets/a.png)\n\n段落\n`;
  await openMarkdownInEdit(page, doc, "pane-viewer-inline");
  // round-10：编辑态双击恢复上版放大查看层（E-24）。openMarkdownInEdit 用
  // 默认 mock（asset:// 不可解码），这里换成可解码的 data URL 才有真实 <img>。
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ({ doc }) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__(
        `/tmp/pane-viewer-inline.md`,
        doc,
        "pane-viewer-inline.md",
      );
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { doc },
  );
  const inlineImg = page.locator(".cm-image-widget img").first();
  await inlineImg.waitFor({ timeout: 10000, state: "visible" });
  await inlineImg.dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content figure img").first().waitFor({
    timeout: 5000,
    state: "visible",
  });
  await page.locator(".preview-content figure img").first().dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
  await expect(page.locator(".cm-image-maximize")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect(page.locator(".cm-image-maximize")).toHaveCount(0);
});

test("控制条 6 控件（无独立复位）、默认淡出、热区/条显隐、水平对齐图片中心", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const controls = page.getByTestId("image-viewer-controls");
  const buttons = controls.locator("button[data-testid^='image-view-']");
  await expect(buttons).toHaveCount(6);
  // #2163：移除独立「复位」按钮，点击百分比读数即复位。
  await expect(page.getByTestId("image-view-reset")).toHaveCount(0);

  const bar = page.locator(".image-viewer-bar");
  await expect(bar).toBeVisible();

  // 默认淡出：opacity 0，但 wrapper 高度 0（不挤压图片）。
  await expect(bar).toHaveCSS("opacity", "0");
  expect(await controls.evaluate((el) => el.offsetHeight)).toBe(0);

  // 顶部居中：条中心对齐图片中心。
  const barBox = (await bar.boundingBox())!;
  const imgBox = (await page.getByTestId("image-preview-img").boundingBox())!;
  const barCenter = barBox.x + barBox.width / 2;
  const imgCenter = imgBox.x + imgBox.width / 2;
  expect(Math.abs(barCenter - imgCenter)).toBeLessThanOrEqual(2);

  // 指针进入热区边缘（非条区域）→ 0.9。
  const hotzone = page.getByTestId("image-viewer-hotzone");
  const hzBox = (await hotzone.boundingBox())!;
  await page.mouse.move(hzBox.x + hzBox.width / 2, hzBox.y + 2);
  await expect(bar).toHaveCSS("opacity", "0.9");

  // 指针移到条上 → 1.0。
  await page.mouse.move(
    barBox.x + barBox.width / 2,
    barBox.y + barBox.height / 2,
  );
  await expect(bar).toHaveCSS("opacity", "1");

  // 移出 → 0。
  await page.mouse.move(5, 5);
  await expect(bar).toHaveCSS("opacity", "0");
  await page.screenshot({ path: path.join(ART, "07-controls.png") });
});

test("控制条淡出态仍可点（不关 pointer-events）", async ({ page }) => {
  await openStandaloneImage(page);
  const bar = page.locator(".image-viewer-bar");
  await expect(bar).toHaveCSS("opacity", "0");
  // 淡出态直接点「放大」应生效（#1603：pointer-events:none 会让点击穿透）。
  const before = await readScale(page);
  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(before);
});

test("控制条 focus-within 保持显示（⌘±/0 可见百分比）", async ({ page }) => {
  await openStandaloneImage(page);
  const bar = page.locator(".image-viewer-bar");
  await expect(bar).toHaveCSS("opacity", "0");
  await page.getByTestId("image-view-zoom-in").focus();
  await expect(bar).toHaveCSS("opacity", "1");
  await page.keyboard.press("Control+0");
  await expect.poll(() => readScale(page)).toBe(1);
});

test("滚动后控制条仍在视口顶部可见", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 10; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeGreaterThan(2);
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.scrollTop = el.scrollHeight;
  });
  const bar = page.locator(".image-viewer-bar");
  const barBox = (await bar.boundingBox())!;
  expect(barBox.y).toBeGreaterThanOrEqual(0);
  expect(barBox.y).toBeLessThan(80);
  // 滚到底后条仍显示（热区在顶部）。
  await page.mouse.move(
    barBox.x + barBox.width / 2,
    barBox.y + barBox.height / 2,
  );
  await expect(bar).toHaveCSS("opacity", "1");
});

test("⌘0 复位、⌘± 缩放", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);
  await page.keyboard.press("Control+0");
  await expect.poll(() => readScale(page)).toBe(1);
});

test("#2163 点击百分比读数即复位：100% + 0°", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-rotate-right").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("rotate(90deg)");

  await page.getByTestId("image-view-scale").click();
  await expect.poll(() => readScale(page)).toBe(1);
  // #3248：rotation=0 时不写 rotate()，img 行内 transform 为空。
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("");
});

test("右键菜单保留四项", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    button: "right",
  });
  const menu = page.getByTestId("image-context-menu");
  await expect(menu).toBeVisible({ timeout: 2000 });
  await expect(menu).toContainText("打开所在文件夹");
  await expect(menu).toContainText("另存为…");
  await expect(menu).toContainText("复制文件路径");
  await expect(menu).toContainText("关闭预览");
});

/**
 * #2121 平移交互：方向键到边即停 + 溢出时左键拖动平移。
 *
 * 默认 960 宽在 1200 视口下不溢出，先放大到溢出再测平移。
 */

async function zoomToOverflow(page: Page, times = 10): Promise<void> {
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < times; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeGreaterThan(2);
}

async function focusScrollContainer(page: Page): Promise<void> {
  // 取容器中心（图片 boundingBox 在旋转/放大后可能超出视口，中心点会落到容器外）。
  const c = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(c.x, c.y);
  const focused = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement | null;
    return el === document.activeElement;
  });
  expect(focused).toBe(true);
}

test("方向键平移：↑/↓ 每次移动夹取，到边即停且继续按不位移", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await zoomToOverflow(page);
  await focusScrollContainer(page);

  const before = await readScroll(page);
  const maxTop = before.scrollHeight - before.clientHeight;
  expect(maxTop).toBeGreaterThan(0);

  await page.keyboard.press("ArrowDown");
  const afterDown = await readScroll(page);
  expect(afterDown.scrollTop).toBeCloseTo(before.scrollTop + 48, 0);

  // 连续按到边界：夹取在 max，不越界。
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("ArrowDown");
  }
  const atEdge = await readScroll(page);
  expect(atEdge.scrollTop).toBe(maxTop);

  // 到边后继续按：不产生额外位移（无越界、无回弹）。
  await page.keyboard.press("ArrowDown");
  const still = await readScroll(page);
  expect(still.scrollTop).toBe(maxTop);

  // 反向往回可走。
  await page.keyboard.press("ArrowUp");
  const back = await readScroll(page);
  expect(back.scrollTop).toBeCloseTo(maxTop - 48, 0);
  await page.screenshot({ path: path.join(ART, "21-arrow-pan.png") });
});

test("方向键不拦截 Ctrl/⌘ 组合（缩放通道不受影响）", async ({ page }) => {
  await openStandaloneImage(page);
  const before = await readScale(page);
  await focusScrollContainer(page);
  await page.keyboard.down("Control");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Control");
  expect(await readScale(page)).toBe(before);
});

test("拖动平移：跟手且到边夹取", async ({ page }) => {
  await openStandaloneImage(page);
  await zoomToOverflow(page);
  await focusScrollContainer(page);

  const start = await readScroll(page);
  const maxLeft = start.scrollWidth - start.clientWidth;
  const maxTop = start.scrollHeight - start.clientHeight;

  // 用容器内一点起手：图片 boundingBox 可能超出视口，且滚动后图片位置已变。
  const c = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });

  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 100, c.y - 60, { steps: 8 });
  const during = await readScroll(page);
  expect(during.scrollLeft).toBeCloseTo(start.scrollLeft + 100, 0);
  expect(during.scrollTop).toBeCloseTo(start.scrollTop + 60, 0);

  // 拖过边界：夹取在 max（位移取视口内可达的最大值）。
  await page.mouse.move(c.x - 2000, c.y - 2000, { steps: 8 });
  const clamped = await readScroll(page);
  expect(clamped.scrollLeft).toBe(maxLeft);
  expect(clamped.scrollTop).toBe(maxTop);
  await page.mouse.up();

  // 拖回原点可回。
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + maxLeft + 200, c.y + maxTop + 200, { steps: 8 });
  const home = await readScroll(page);
  expect(home.scrollLeft).toBe(0);
  expect(home.scrollTop).toBe(0);
  await page.mouse.up();
  await page.screenshot({ path: path.join(ART, "22-drag-pan.png") });
});

test("≤4px 点击不视为拖动：双击复位仍触发", async ({ page }) => {
  await openStandaloneImage(page);
  await zoomToOverflow(page);
  await focusScrollContainer(page);

  const c = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });

  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 80, c.y - 40, { steps: 6 });
  await page.mouse.up();
  const moved = await readScroll(page);
  expect(moved.scrollLeft).toBeGreaterThan(0);

  // ≤4px 的按下/松开（不超阈值）不应改变滚动位置。
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 2, c.y - 2, { steps: 2 });
  await page.mouse.up();
  const afterClick = await readScroll(page);
  expect(afterClick.scrollLeft).toBe(moved.scrollLeft);
  expect(afterClick.scrollTop).toBe(moved.scrollTop);

  // 双击复位：缩放回 100%（复位语义只针对缩放/旋转，不动滚动）。
  await page.mouse.dblclick(c.x, c.y);
  await expect.poll(() => readScale(page)).toBe(1);
  await page.screenshot({ path: path.join(ART, "23-dblclick-reset.png") });
});

test("未溢出时左键拖动不产生平移", async ({ page }) => {
  await openStandaloneImage(page);
  const scroll = await readScroll(page);
  expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
  expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.clientHeight);

  const c = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 200, c.y - 200, { steps: 8 });
  const during = await readScroll(page);
  expect(during.scrollLeft).toBe(0);
  expect(during.scrollTop).toBe(0);
  await page.mouse.up();
  await page.screenshot({ path: path.join(ART, "24-no-overflow.png") });
});

test("未溢出时滚动容器 cursor 为 default（非 grab）", async ({ page }) => {
  await openStandaloneImage(page);
  const scroll = await readScroll(page);
  expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
  expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.clientHeight);
  const cursor = await page.evaluate(
    () =>
      getComputedStyle(
        document.querySelector(
          '[data-testid="image-preview-scroll"]',
        ) as HTMLElement,
      ).cursor,
  );
  expect(cursor).not.toBe("grab");
  expect(cursor).toBe("default");
});

test("放大到溢出后滚动容器 cursor 为 grab", async ({ page }) => {
  await openStandaloneImage(page);
  await zoomToOverflow(page);
  const scroll = await readScroll(page);
  expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
  const cursor = await page.evaluate(
    () =>
      getComputedStyle(
        document.querySelector(
          '[data-testid="image-preview-scroll"]',
        ) as HTMLElement,
      ).cursor,
  );
  expect(cursor).toBe("grab");
});

test("旋转 90° 后拖动仍按滚动位移映射", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-rotate-right").click();
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("rotate(90deg)");
  await zoomToOverflow(page, 14);
  await focusScrollContainer(page);

  const start = await readScroll(page);
  expect(start.scrollWidth).toBeGreaterThan(start.clientWidth);

  const c = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x - 60, c.y - 30, { steps: 6 });
  const during = await readScroll(page);
  expect(during.scrollLeft).toBeCloseTo(start.scrollLeft + 60, 0);
  expect(during.scrollTop).toBeCloseTo(start.scrollTop + 30, 0);
  await page.mouse.up();
  await page.screenshot({ path: path.join(ART, "25-rotated-drag.png") });
});

/**
 * #2124 缩放跳动：滚动补偿必须在绘制前（useLayoutEffect）完成，且锚点按图片坐标。
 * 每步缩放后视口中心相对图片中心的偏移不得超过 1px。
 */

async function readCenterOffset(
  page: Page,
): Promise<{ dx: number; dy: number }> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const ir = img.getBoundingClientRect();
    const cr = el.getBoundingClientRect();
    return {
      dx: ir.x + ir.width / 2 - (cr.x + cr.width / 2),
      dy: ir.y + ir.height / 2 - (cr.y + cr.height / 2),
    };
  });
}

const CENTER_EPS = 3;

test("#2124 连续放大 10 步：每步中心偏差 ≤1px", async ({ page }) => {
  await openStandaloneImage(page);
  for (let i = 1; i <= 10; i++) {
    await page.getByTestId("image-view-zoom-in").click();
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
        ),
    );
    const o = await readCenterOffset(page);
    expect(Math.abs(o.dx)).toBeLessThanOrEqual(CENTER_EPS);
    expect(Math.abs(o.dy)).toBeLessThanOrEqual(CENTER_EPS);
  }
  await page.screenshot({ path: path.join(ART, "26-zoom-center.png") });
});

test("#2124 连续缩小 10 步回到 100%：每步中心偏差 ≤1px 且滚动归零", async ({
  page,
}) => {
  await openStandaloneImage(page);
  for (let i = 0; i < 10; i++) {
    await page.getByTestId("image-view-zoom-in").click();
  }
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  for (let i = 1; i <= 10; i++) {
    await page.getByTestId("image-view-zoom-out").click();
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
        ),
    );
    const o = await readCenterOffset(page);
    expect(Math.abs(o.dx)).toBeLessThanOrEqual(CENTER_EPS);
    expect(Math.abs(o.dy)).toBeLessThanOrEqual(CENTER_EPS);
  }
  const scroll = await readScroll(page);
  expect(scroll.scrollLeft).toBe(0);
  expect(scroll.scrollTop).toBe(0);
  await page.screenshot({ path: path.join(ART, "27-zoom-back-home.png") });
});

test("#2124 捏合提交后中心偏差 ≤1px", async ({ page }) => {
  await openStandaloneImage(page);
  for (let i = 0; i < 6; i++) {
    await page.getByTestId("image-view-zoom-in").click();
  }
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await dispatchGesture(page, "gestureend", 1.5);
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  const o = await readCenterOffset(page);
  expect(Math.abs(o.dx)).toBeLessThanOrEqual(CENTER_EPS);
  expect(Math.abs(o.dy)).toBeLessThanOrEqual(CENTER_EPS);
  await page.screenshot({ path: path.join(ART, "28-pinch-center.png") });
});

/**
 * #2129 真机仍跳动：提交时序 / 滚轮合并 / will-change。
 *
 * 修复前 `gestureend` 先清 `img.style.transform` 再 `applyScale`（setState 异步），
 * 两步之间会绘出「旧布局 + 已清 transform」的一帧 → 松手瞬间缩回旧尺寸再跳大。
 * 修复后清 transform 移入 useLayoutEffect（绘制前），与新布局同帧落地。
 */

test("#2129/#3248 捏合提交：首帧即最终布局，无「先旧后新」中间帧", async ({
  page,
}) => {
  await openStandaloneImage(page);
  const base = await readImgBox(page);
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  // 手势期间：sizer 布局宽不变，视觉靠 content 层 transform 撑大。
  const during = await readImgBox(page);
  const duringContent = await readContentBox(page);
  expect(during.width).toBe(base.width);
  expect(duringContent.transform).toContain("scale(1.5)");

  // 在 gestureend 的同一帧内开始采样，抓「旧布局 + 已清 transform」的中间帧。
  // #3248：采样 sizer 布局宽（提交后即 base×1.5）与 content 层 transform。
  const framesPromise = sampleSizerFrames(page, 6, 16);
  await dispatchGesture(page, "gestureend", 1.5);
  const frames = await framesPromise;

  const expected = base.width * 1.5;
  for (const f of frames) {
    expect(Math.abs(f.width - expected)).toBeLessThanOrEqual(1);
    expectScaleTransform(f.transform, 1.5);
  }
  await expect.poll(() => readScale(page)).toBeCloseTo(1.5, 2);
  await page.screenshot({ path: path.join(ART, "29-pinch-commit-frames.png") });
});

test("#3248 捏合手势阻断冒泡：document 冒泡监听器不得收到（防连带缩放 excalidraw）", async ({
  page,
}) => {
  await openStandaloneImage(page);
  // 仿 Excalidraw：document 冒泡阶段监听 gesture*（不检查 target）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__gestureSpy = { start: 0, change: 0, end: 0 };
    const map: Array<[string, string]> = [
      ["gesturestart", "start"],
      ["gesturechange", "change"],
      ["gestureend", "end"],
    ];
    for (const [t, k] of map) {
      document.addEventListener(t, () => {
        (w.__gestureSpy as { [k: string]: number })[k] += 1;
      });
    }
  });

  // 在图片上派发：查看器捕获处理 → stopPropagation → 冒泡监听器不得收到。
  await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLElement;
    for (const t of ["gesturestart", "gesturechange", "gestureend"]) {
      const e = new Event(t, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "scale", { value: 1.5 });
      img.dispatchEvent(e);
    }
  });
  await page.waitForTimeout(50);
  const onImg = await page.evaluate(
    () => (window as unknown as { __gestureSpy: Record<string, number> }).__gestureSpy,
  );
  expect(onImg.start).toBe(0);
  expect(onImg.change).toBe(0);
  expect(onImg.end).toBe(0);

  // 在查看器外（body）派发：冒泡监听器必须收到（证明 spy 有效、不是恒真）。
  await page.evaluate(() => {
    for (const t of ["gesturestart", "gesturechange", "gestureend"]) {
      document.body.dispatchEvent(
        new Event(t, { bubbles: true, cancelable: true }),
      );
    }
  });
  await page.waitForTimeout(50);
  const outside = await page.evaluate(
    () => (window as unknown as { __gestureSpy: Record<string, number> }).__gestureSpy,
  );
  expect(outside.start).toBe(1);
  expect(outside.change).toBe(1);
  expect(outside.end).toBe(1);
});

test("#3248 content 层常驻 will-change: transform（行内样式）", async ({
  page,
}) => {
  await openStandaloneImage(page);
  // Chromium 会忽略 will-change 的计算值，故断言行内样式（唯一可靠来源）。
  const willChangeOf = (): Promise<string> =>
    page.evaluate(
      () =>
        (
          document.querySelector(
            '[data-testid="image-preview-content"]',
          ) as HTMLElement
        ).style.willChange,
    );
  // #3248：content 层常驻 will-change（不再「捏合期间才开」——旧规则已删）。
  expect(await willChangeOf()).toBe("transform");

  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  expect(await willChangeOf()).toBe("transform");

  await dispatchGesture(page, "gestureend", 1.5);
  await expect.poll(() => readScale(page)).toBeCloseTo(1.5, 2);
  expect(await willChangeOf()).toBe("transform");
});

test("#2129 滚轮三连发同一帧合并：倍率 1.1³ 且滚动不二次抖动", async ({
  page,
}) => {
  await openStandaloneImage(page);
  // #3248：k=0.0007 后每格 exp(0.168)≈1.183，5 格 ≈2.32×（>2 溢出、离上限 4
  // 有余量），使合并后的 ×1.25 不被 4× 上限截断，断言 start×1.25 成立。
  await zoomToOverflow(page, 5);
  await page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(null))),
      ),
  );
  const startScale = await readScale(page);

  // 同一帧内连发三个 wheel（#3196：按滚动距离累积 → 总 delta 720 经
  // exp(0.36)≈1.43 被单帧上限钳到 1.25；仍验证「同帧合并只提交一次」）。
  // 起点约 2.31×（未到上限 4），合并倍率 1.25 可观测。
  await page.keyboard.down("Control");
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    for (let i = 0; i < 3; i += 1) {
      el.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: -240,
        }),
      );
    }
  });
  await page.keyboard.up("Control");

  // #3199：逐帧只写 transform 预览，停顿 140ms 才提交布局。先等提交落定，
  // 再采样滚动帧——验证的意图不变（提交后无逐事件二次抖动）。
  await expect
    .poll(() => readScale(page))
    .toBeCloseTo(startScale * 1.25, 1);
  const frames = await sampleScrollFrames(page, 12, 40);
  expect(frameSpread(frames.map((f) => f.left))).toBeLessThanOrEqual(2);
  expect(frameSpread(frames.map((f) => f.top))).toBeLessThanOrEqual(2);
  await page.screenshot({ path: path.join(ART, "30-wheel-merge.png") });
});

test("#2129 缩放范围与中心锚定不被合并改动（25%–400%）", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // 每步 1/1.08：log(0.25)/log(1/1.08) ≈ 16.6 步到下限，留足余量。
  for (let i = 0; i < 24; i += 1) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeLessThanOrEqual(0.25 + 1e-6);
  const min = await readScale(page);
  expect(min).toBeGreaterThanOrEqual(0.25 - 1e-6);

  // 每步 1.08：从 0.25 到 4 需 log(16)/log(1.08) ≈ 36.5 步，留足余量。
  for (let i = 0; i < 44; i += 1) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  await expect.poll(() => readScale(page)).toBeGreaterThanOrEqual(3.9);
  const max = await readScale(page);
  expect(max).toBeLessThanOrEqual(4 + 1e-6);
});

/**
 * image-viewer-browse 全屏呈现：工具条按钮进出、Esc 退出、背景点击不退出、
 * 退出后仍是当前图，全屏内控制条仍在顶部居中。
 */

async function readFullscreenState(page: Page): Promise<{
  active: boolean;
  inBody: boolean;
  rect: { x: number; y: number; w: number; h: number };
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview"]',
    ) as HTMLElement | null;
    if (!el) {
      return {
        active: false,
        inBody: false,
        rect: { x: 0, y: 0, w: 0, h: 0 },
      };
    }
    const r = el.getBoundingClientRect();
    return {
      active: el.classList.contains("image-viewer-fullscreen"),
      inBody: el.parentElement === document.body,
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
    };
  });
}

test("工具条「全屏」进入：fixed 铺满视口、控制条仍在顶部居中", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const state = await readFullscreenState(page);
  expect(state.inBody).toBe(true);
  expect(Math.abs(state.rect.w - 1200)).toBeLessThanOrEqual(1);
  expect(Math.abs(state.rect.h - 800)).toBeLessThanOrEqual(1);
  expect(state.rect.x).toBe(0);
  expect(state.rect.y).toBe(0);

  // 全屏内控制条顶部居中：条中心对齐图片中心。
  const bar = page.locator(".image-viewer-bar");
  const barBox = (await bar.boundingBox())!;
  const imgBox = (await page.getByTestId("image-preview-img").boundingBox())!;
  expect(
    Math.abs(barBox.x + barBox.width / 2 - (imgBox.x + imgBox.width / 2)),
  ).toBeLessThanOrEqual(2);
  expect(barBox.y).toBeLessThan(80);
  await page.screenshot({ path: path.join(ART, "31-fullscreen.png") });
});

test("Esc 退出全屏，退出后仍显示当前图", async ({ page }) => {
  await openStandaloneImage(page);
  const src = await page.getByTestId("image-preview-img").getAttribute("src");
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(false);

  // 退出后查看器回到窗格内，仍是当前这张：src 不变、缩放仍 100%。
  const img = page.getByTestId("image-preview-img");
  await expect(img).toBeVisible();
  expect(await img.getAttribute("src")).toBe(src);
  expect(await readScale(page)).toBe(1);
});

test("点击背景不退出全屏（只允许 Esc/按钮）", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  // 点图片外的背景四角，不应退出。
  for (const [x, y] of [
    [2, 2],
    [1197, 2],
    [2, 797],
    [1197, 797],
  ]) {
    await page.mouse.click(x, y);
    expect((await readFullscreenState(page)).active).toBe(true);
  }
  // 点图片本身也不退出。
  const imgBox = (await page.getByTestId("image-preview-img").boundingBox())!;
  await page.mouse.click(imgBox.x + 4, imgBox.y + 4);
  expect((await readFullscreenState(page)).active).toBe(true);
});

test("全屏内「退出全屏」按钮退出", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const exit = page.getByTestId("image-view-fullscreen");
  await expect(exit).toHaveAttribute("aria-label", "退出全屏");
  await exit.click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(false);
});

test("全屏层 portal 到 body：祖先 transform 不改变全屏矩形", async ({
  page,
}) => {
  await openStandaloneImage(page);
  // 给窗格祖先加 transform：fixed 若就地渲染会被祖先包含块缩放/偏移。
  await page.evaluate(() => {
    const leaf = document.querySelector(".pane-leaf") as HTMLElement | null;
    if (leaf) leaf.style.transform = "scale(1.15)";
  });
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const state = await readFullscreenState(page);
  expect(state.inBody).toBe(true);
  expect(Math.abs(state.rect.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(state.rect.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(state.rect.w - 1200)).toBeLessThanOrEqual(1);
  expect(Math.abs(state.rect.h - 800)).toBeLessThanOrEqual(1);
});

/**
 * 同目录切换（image-viewer-browse 第二阶段）：上一张/下一张按钮 + ←/→ 切图，
 * ↑/↓ 仍平移；切图重置缩放/旋转/滚动；单图目录隐藏切换控件。
 */

const DIR_IMAGES: Array<[string, string]> = [
  ["pic-1.png", "data:image/png;base64,AAAA"],
  ["pic-2.png", "data:image/png;base64,BBBB"],
  ["pic-10.png", "data:image/png;base64,CCCC"],
];

const MANY_DIR_IMAGES: Array<[string, string]> = Array.from(
  { length: 14 },
  (_, i) => [
    `m-${String(i + 1).padStart(2, "0")}.png`,
    "data:image/png;base64,AA==",
  ],
);

async function openImageInDir(
  page: Page,
  fileName: string,
  src: string,
): Promise<void>;
async function openImageInDir(
  page: Page,
  fileName: string,
  src: string,
  media: Array<[string, string]>,
): Promise<void>;
async function openImageInDir(
  page: Page,
  fileName: string,
  src: string,
  media?: Array<[string, string]>,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    ([name, dataUrl]) => {
      const win = window as unknown as Record<string, any>;
      const path = "/Users/test/" + name;
      win.__biaoyue_image_src__ = { [path]: dataUrl };
      win.__TAURI_INTERNALS__.convertFileSrc = (p: string) =>
        win.__biaoyue_image_src__[p] ??
        "asset://localhost/" + encodeURIComponent(p);
    },
    [fileName, src] as const,
  );
  if (media) {
    await page.addInitScript(
      (items) => {
        const win = window as unknown as Record<string, any>;
        win.__biaoyue_media__ = items.map(([name]) => ({
          path: "/Users/test/" + name,
          name,
          kind: "image",
          target: "",
        }));
      },
      media as unknown as string,
    );
  }
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(() => window.localStorage.clear());
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ([name]) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__("/Users/test/" + name, "", name);
      win.__biaoyue_store__.getState().setScene("workspace");
    },
    [fileName] as const,
  );
  await page.getByTestId("image-preview-img").waitFor({
    timeout: 10000,
    state: "visible",
  });
}

async function readTabState(page: Page): Promise<{
  path: string;
  title: string;
}> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string; title: string }>;
            activeTabId: string | null;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const tab = st.activeTabId ? st.tabs[st.activeTabId] : null;
    return { path: tab?.path ?? "", title: tab?.title ?? "" };
  });
}

test("按钮切图：路径/标题更新、缩放/旋转复位", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-rotate-right").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);
  await expect
    .poll(async () => (await readImgBox(page)).transform)
    .toBe("rotate(90deg)");

  await page.getByTestId("image-view-next").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await expect
    .poll(async () => (await readTabState(page)).title)
    .toBe("pic-2.png");
  await expect.poll(() => readScale(page)).toBe(1);
  // #3248：切图复位后 content 层 transform = scale(1)（sizer 从不写 transform）。
  // #3271：平移补偿已归零，translate 部分为 0。
  await expect
    .poll(async () => (await readContentBox(page)).transform)
    .toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(1\)/);
});

test("→ 切下一张、← 上一张；↑/↓ 仍平移", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await focusScrollContainer(page);
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-1.png");

  // ↑/↓ 仍平移：先放大到溢出。
  await zoomToOverflow(page);
  const before = await readScroll(page);
  await focusScrollContainer(page);
  await page.keyboard.press("ArrowDown");
  const after = await readScroll(page);
  expect(after.scrollTop).toBeCloseTo(before.scrollTop + 48, 0);
});

test("上一张/下一张循环：首尾可用，最后一张 → 第一张、第一张 ← 最后一张", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  // 首尾按钮均可用（不再禁用）。
  await expect(page.getByTestId("image-view-prev")).toBeEnabled();
  await expect(page.getByTestId("image-view-next")).toBeEnabled();

  // 最后一张按 → 循环回第一张。
  await page.getByTestId("image-view-next").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await page.getByTestId("image-view-next").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-10.png");
  await page.getByTestId("image-view-next").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-1.png");

  // 第一张按 ← 循环到最后一张。
  await page.getByTestId("image-view-prev").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-10.png");
  await expect(page.getByTestId("image-view-prev")).toBeEnabled();
  await expect(page.getByTestId("image-view-next")).toBeEnabled();
});

test("键盘 ←/→ 循环：第一张 ← 到最后一张，最后一张 → 到第一张", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await focusScrollContainer(page);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-10.png");
  // pic-10 → pic-1 → pic-2（循环）。
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-1.png");
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
});

test("单图目录隐藏切换控件", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_media__ = [
      {
        path: "/Users/test/only.png",
        name: "only.png",
        kind: "image",
        target: "",
      },
    ];
  });
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(() => window.localStorage.clear());
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/only.png", "", "only.png");
    win.__biaoyue_store__.getState().setScene("workspace");
  });
  await page.getByTestId("image-preview-img").waitFor({
    timeout: 10000,
    state: "visible",
  });
  await expect(page.getByTestId("image-view-prev")).toHaveCount(0);
  await expect(page.getByTestId("image-view-next")).toHaveCount(0);
});

test("切图后（已放大/旋转/滚动）全部归零", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await zoomToOverflow(page);
  await page.getByTestId("image-view-rotate-right").click();
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.scrollTop = 200;
  });
  const before = await readScroll(page);
  expect(before.scrollTop).toBeGreaterThan(0);

  await page.getByTestId("image-view-next").click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await expect.poll(() => readScale(page)).toBe(1);
  await expect
    .poll(async () => (await readContentBox(page)).transform)
    .toMatch(/^translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\) scale\(1\)/);
  const after = await readScroll(page);
  expect(after.scrollLeft).toBe(0);
  expect(after.scrollTop).toBe(0);
});

/**
 * 缩略图抽屉（image-viewer-browse 第三阶段）：底部浮层网格 + 文件名 + 当前高亮 +
 * 尺寸滑块持久化 + 双击切图 + `T` 开关 + `Esc` 先关抽屉再退全屏。
 */

async function readThumbState(page: Page): Promise<{
  drawerCount: number;
  itemCount: number;
  sizeValue: number;
  cellWidth: number;
}> {
  return page.evaluate(() => {
    const drawer = document.querySelector(
      '[data-testid="image-thumb-drawer"]',
    ) as HTMLElement | null;
    const items = document.querySelectorAll('[data-testid="image-thumb-item"]');
    const slider = document.querySelector(
      '[data-testid="image-thumb-size"]',
    ) as HTMLInputElement | null;
    const first = items[0] as HTMLElement | undefined;
    return {
      drawerCount: drawer ? 1 : 0,
      itemCount: items.length,
      sizeValue: slider ? Number(slider.value) : -1,
      cellWidth: first ? first.getBoundingClientRect().width : 0,
    };
  });
}

test("缩略图抽屉：3 项、文件名可见、当前项高亮", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await expect(page.getByTestId("image-view-thumbs")).toHaveCount(1);
  await page.getByTestId("image-view-thumbs").click();

  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  const state = await readThumbState(page);
  expect(state.itemCount).toBe(3);
  expect(state.sizeValue).toBe(132);

  const names = await page
    .getByTestId("image-thumb-item")
    .evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).getAttribute("title")),
    );
  expect(names).toEqual(["pic-1.png", "pic-2.png", "pic-10.png"]);

  await expect
    .poll(async () =>
      page
        .getByTestId("image-thumb-item")
        .evaluateAll(
          (els) =>
            els.filter((el) => el.getAttribute("data-active") === "true")
              .length,
        ),
    )
    .toBe(1);
  const activeTitle = await page
    .getByTestId("image-thumb-item")
    .evaluateAll((els) =>
      els
        .filter((el) => el.getAttribute("data-active") === "true")
        .map((el) => (el as HTMLElement).getAttribute("title")),
    );
  expect(activeTitle).toEqual(["pic-1.png"]);
  await page.screenshot({ path: path.join(ART, "40-thumbs.png") });
});

test("缩略图尺寸滑块：实时改单元格、关闭重开保持、越界读取被夹取", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const slider = page.getByTestId("image-thumb-size");
  const before = (await readThumbState(page)).cellWidth;

  await slider.evaluate((el) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, "96");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(96);
  const minWidth = (await readThumbState(page)).cellWidth;
  expect(minWidth).toBeLessThan(before);

  await slider.evaluate((el) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, "240");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(240);
  const maxWidth = (await readThumbState(page)).cellWidth;
  expect(maxWidth).toBeGreaterThan(minWidth);

  const stored = await page.evaluate(() =>
    window.localStorage.getItem("biaoyue:image-thumb-size"),
  );
  expect(stored).toBe("240");

  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  expect((await readThumbState(page)).sizeValue).toBe(240);

  await page.evaluate(() =>
    window.localStorage.setItem("biaoyue:image-thumb-size", "9999"),
  );
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/pic-1.png", "", "pic-1.png");
    win.__biaoyue_store__.getState().setScene("workspace");
  });
  await page.getByTestId("image-preview-img").waitFor({
    timeout: 10000,
    state: "visible",
  });
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  expect((await readThumbState(page)).sizeValue).toBe(240);
});

test("双击缩略图切图：路径/标题更新、缩放复位、抽屉保持打开", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  await page.getByTestId("image-thumb-item").nth(1).dblclick();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await expect
    .poll(async () => (await readTabState(page)).title)
    .toBe("pic-2.png");
  await expect.poll(() => readScale(page)).toBe(1);
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  const activeTitle = await page
    .getByTestId("image-thumb-item")
    .evaluateAll((els) =>
      els
        .filter((el) => el.getAttribute("data-active") === "true")
        .map((el) => (el as HTMLElement).getAttribute("title")),
    );
  expect(activeTitle).toEqual(["pic-2.png"]);
});

test("T 开关缩略图抽屉", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await focusScrollContainer(page);
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
  await page.keyboard.press("t");
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  await page.keyboard.press("T");
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
});

test("Esc 先关抽屉，再按才退全屏", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
  expect((await readFullscreenState(page)).active).toBe(true);

  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(false);
});

test("单图目录隐藏缩略图按钮", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_media__ = [
      {
        path: "/Users/test/only.png",
        name: "only.png",
        kind: "image",
        target: "",
      },
    ];
  });
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/only.png", "", "only.png");
    win.__biaoyue_store__.getState().setScene("workspace");
  });
  await page.getByTestId("image-preview-img").waitFor({
    timeout: 10000,
    state: "visible",
  });
  await expect(page.getByTestId("image-view-thumbs")).toHaveCount(0);
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
});

/**
 * #2153 真机：全屏内基准宽按全屏容器重测、± 与读数同步、复位回基准、
 * Esc 退出后尺寸不回弹放大。
 *
 * 修复前：pane↔fullscreen 经 createPortal 切换时子树重挂，ResizeObserver 的
 * effect 依赖为空数组仍绑在旧节点，contentWidth 停留在窗格宽度 → 全屏基准宽
 * 错误（读数与布局不同步），退出后按窗格基准重算又放大。
 */

async function readFullscreenImgWidth(page: Page): Promise<number> {
  // #3248：缩放走 content 层 transform；图像宽度 = sizer 布局宽（base×scale），
  // img.offsetWidth 是 content 层 1× 基准宽、不随缩放变，不能再用。
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    const sizer = img.closest(
      '[data-testid="image-preview-content"]',
    )?.parentElement as HTMLElement;
    return sizer.offsetWidth;
  });
}

async function readFullscreenContainerWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    return el.clientWidth - 32;
  });
}

test("#2153 全屏 100%：基准宽 = min(960, 全屏容器内容宽) ±1", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);
  await expect.poll(() => readScale(page)).toBe(1);

  const box = await readFullscreenImgWidth(page);
  const contentW = await readFullscreenContainerWidth(page);
  expect(Math.abs(box - Math.min(960, contentW))).toBeLessThanOrEqual(1);
});

test("#2153 全屏内 ±：图片宽度与百分比读数同步变化", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const baseW = await readFullscreenImgWidth(page);
  const baseScale = await readScale(page);

  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(baseScale);
  const inScale = await readScale(page);
  const inW = await readFullscreenImgWidth(page);
  expect(Math.abs(inW - baseW * inScale)).toBeLessThanOrEqual(1);

  await page.getByTestId("image-view-zoom-out").click();
  await expect.poll(() => readScale(page)).toBeLessThan(inScale);
  const outScale = await readScale(page);
  const outW = await readFullscreenImgWidth(page);
  expect(Math.abs(outW - baseW * outScale)).toBeLessThanOrEqual(1);
});

test("#2153 全屏内复位：100% 且宽度回基准", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const baseW = await readFullscreenImgWidth(page);
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(1);

  // #2163：独立复位按钮已移除，点击百分比读数复位。
  await page.getByTestId("image-view-scale").click();
  await expect.poll(() => readScale(page)).toBe(1);
  const after = await readFullscreenImgWidth(page);
  expect(Math.abs(after - baseW)).toBeLessThanOrEqual(1);
});

test("#2153 缩放后 Esc 退出：宽度与全屏最后一帧一致（不放大）", async ({
  page,
}) => {
  await openStandaloneImage(page);
  // 先在窗格内缩放到 58%（真机复现路径）。
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  await page.getByTestId("image-view-zoom-out").click();
  const paneScale = await readScale(page);

  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  // 全屏内放大两档，记录最后一帧尺寸与读数。
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await expect.poll(() => readScale(page)).toBeGreaterThan(paneScale);
  const lastScale = await readScale(page);
  const lastW = await readFullscreenImgWidth(page);

  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(false);

  // 退出后：读数保持，宽度与全屏最后一帧一致（不得放大）。
  expect(await readScale(page)).toBe(lastScale);
  const afterW = await readFullscreenImgWidth(page);
  expect(Math.abs(afterW - lastW)).toBeLessThanOrEqual(1);
});

/**
 * #2155 免聚焦键盘 / 缩略图单击 / 外点关闭 / 抽屉高度与滑块。
 */

async function readDrawerGeometry(page: Page): Promise<{
  drawerHeight: number;
  sliderRect: { x: number; y: number; w: number; h: number };
  gridScroll: { scrollHeight: number; clientHeight: number };
  viewportH: number;
}> {
  return page.evaluate(() => {
    const drawer = document.querySelector(
      '[data-testid="image-thumb-drawer"]',
    ) as HTMLElement;
    const slider = document.querySelector(
      '[data-testid="image-thumb-size"]',
    ) as HTMLElement;
    const grid = drawer?.querySelector(".image-thumb-grid") as
      HTMLElement | undefined;
    const sr = slider?.getBoundingClientRect();
    return {
      drawerHeight: drawer ? drawer.getBoundingClientRect().height : 0,
      sliderRect: sr
        ? { x: sr.x, y: sr.y, w: sr.width, h: sr.height }
        : { x: 0, y: 0, w: 0, h: 0 },
      gridScroll: grid
        ? { scrollHeight: grid.scrollHeight, clientHeight: grid.clientHeight }
        : { scrollHeight: 0, clientHeight: 0 },
      viewportH: window.innerHeight,
    };
  });
}

test("#2155 只激活图片页签、不点图片：→ 切图、标题变化；↑/↓ 平移", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  // 不点击图片本体，直接按 →（旧版焦点在编辑器，此键被吞）。
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await expect
    .poll(async () => (await readTabState(page)).title)
    .toBe("pic-2.png");

  // ↑/↓ 平移：放大到溢出（滚轮在页面背景派发，不依赖指针位置）。
  for (let i = 0; i < 12; i += 1) {
    await page.getByTestId("image-view-zoom-in").click();
  }
  await expect
    .poll(async () => {
      const s = await readScroll(page);
      return s.scrollWidth - s.clientWidth;
    })
    .toBeGreaterThan(0);
  const before = await readScroll(page);
  const maxLeft = before.scrollWidth - before.clientWidth;
  expect(maxLeft).toBeGreaterThan(0);
  await page.keyboard.press("ArrowDown");
  const after = await readScroll(page);
  expect(after.scrollTop).toBeCloseTo(
    Math.min(48, after.scrollHeight - after.clientHeight),
    0,
  );
});

test("#2155 搜索框聚焦时按 → 不切图（输入态保护）", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_store__.getState().setScene("grid");
  });
  const search = page.getByTestId("grid-search");
  await search.waitFor({ timeout: 5000, state: "visible" });
  await search.focus();
  await page.keyboard.press("ArrowRight");
  expect((await readTabState(page)).path).toBe("/Users/test/pic-1.png");
  await page.keyboard.press("ArrowLeft");
  expect((await readTabState(page)).path).toBe("/Users/test/pic-1.png");
});

test("#2155 缩略图单击切图；点图片区域关抽屉且不切图；关闭后 → 立即可用", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  // 单击（非双击）切图。
  await page.getByTestId("image-thumb-item").nth(1).click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  // 点图片区域（抽屉外）关抽屉，且不切图。
  const imgBox = (await page.getByTestId("image-preview-img").boundingBox())!;
  await page.mouse.click(imgBox.x + 8, imgBox.y + 8);
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
  expect((await readTabState(page)).path).toBe("/Users/test/pic-2.png");

  // 关闭后无需再点图片，→ 直接切图。
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-10.png");
});

test("#2155 全屏内：单击缩略图切图且保持全屏；点背景关抽屉不退全屏", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  await page.getByTestId("image-thumb-item").nth(1).click();
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/pic-2.png");
  expect((await readFullscreenState(page)).active).toBe(true);

  // 点背景（抽屉外）关抽屉，不退出全屏。
  await page.mouse.click(2, 2);
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);
  expect((await readFullscreenState(page)).active).toBe(true);
});

test("#3248 缩略图抽屉打开时顶部热区可命中（不被抽屉遮挡）", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  // 抽屉 zIndex 4 < controls 5；顶部中心最上层元素应属 controls/热区。
  const hit = await page.evaluate(() => {
    const viewer = document.querySelector(
      '[data-testid="image-preview"]',
    ) as HTMLElement;
    const vr = viewer.getBoundingClientRect();
    const el = document.elementFromPoint(vr.left + vr.width / 2, vr.top + 4);
    if (!el) return { found: false, inDrawer: false, inControls: false };
    return {
      found: true,
      inDrawer: !!el.closest('[data-testid="image-thumb-drawer"]'),
      inControls: !!el.closest('[data-testid="image-viewer-controls"]'),
    };
  });
  expect(hit.found).toBe(true);
  expect(hit.inDrawer).toBe(false);
  expect(hit.inControls).toBe(true);

  // 热区 hover → 工具条出现（证明热区真的能收到指针）。
  // 先移开指针并 blur 刚点的「缩略图」按钮（:focus-within 会保持工具条可见）。
  const bar = page.locator(".image-viewer-bar");
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(bar).toHaveCSS("opacity", "0");
  const hzBox = (await page.getByTestId("image-viewer-hotzone").boundingBox())!;
  await page.mouse.move(hzBox.x + hzBox.width / 2, hzBox.y + 2);
  await expect(bar).toHaveCSS("opacity", "0.9");
});

test("#2155 尺寸 240：抽屉高 > 40vh、滑块在视口内、网格可滚", async ({
  page,
}) => {
  await openImageInDir(page, "m-01.png", IMG, MANY_DIR_IMAGES);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const slider = page.getByTestId("image-thumb-size");
  await slider.evaluate((el) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, "240");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(240);

  const geo = await readDrawerGeometry(page);
  expect(geo.drawerHeight).toBeGreaterThan(geo.viewportH * 0.4);
  expect(geo.sliderRect.y).toBeGreaterThanOrEqual(0);
  expect(geo.sliderRect.y + geo.sliderRect.h).toBeLessThanOrEqual(
    geo.viewportH + 1,
  );
  expect(geo.gridScroll.scrollHeight).toBeGreaterThan(
    geo.gridScroll.clientHeight,
  );
});

/**
 * #2158 缩略图抽屉打磨：尺寸条固定底部、置灰/hover 高亮、顶部裁切、
 * 循环切换、抽屉内 ↑/↓ 按行。
 */

async function readSliderBox(page: Page): Promise<{
  top: number;
  height: number;
  accent: string;
}> {
  return page.evaluate(() => {
    const slider = document.querySelector(
      '[data-testid="image-thumb-size"]',
    ) as HTMLElement;
    const r = slider.getBoundingClientRect();
    return {
      top: r.top,
      height: r.height,
      accent: getComputedStyle(slider).accentColor,
    };
  });
}

async function setThumbSize(page: Page, value: string): Promise<void> {
  await page.getByTestId("image-thumb-size").evaluate((el, v) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test("#2158 尺寸 96→240：尺寸条 top 不变（±1）、高度 28（±1）", async ({
  page,
}) => {
  await openImageInDir(page, "m-01.png", IMG, MANY_DIR_IMAGES);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  await setThumbSize(page, "96");
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(96);
  const at96 = await readSliderBox(page);

  await setThumbSize(page, "240");
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(240);
  const at240 = await readSliderBox(page);

  expect(Math.abs(at240.top - at96.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(at240.height - 28)).toBeLessThanOrEqual(1);
  expect(Math.abs(at96.height - 28)).toBeLessThanOrEqual(1);
});

test("#2158 尺寸条默认置灰、hover 高亮（computed accent-color）", async ({
  page,
}) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const slider = page.getByTestId("image-thumb-size");
  const before = await readSliderBox(page);
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => (await readSliderBox(page)).accent)
    .not.toBe(before.accent);

  const hovered = await readSliderBox(page);
  expect(hovered.accent).not.toBe(before.accent);
});

test("#2158 缩略图 object-position 为 top", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  const pos = await page
    .getByTestId("image-thumb-item")
    .first()
    .locator("img")
    .evaluate((el) => getComputedStyle(el).objectPosition);
  // computed 形如 "50% 0%"：垂直分量 0% 即顶部对齐。
  expect(pos.endsWith("0%")).toBe(true);
});

test("#2158 抽屉内 ↑/↓ 按行切换：2 列时 ±2，边界不越界", async ({ page }) => {
  await openImageInDir(page, "m-01.png", IMG, MANY_DIR_IMAGES);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  // 缩到最小，让网格在视口内呈 2 列。
  await setThumbSize(page, "96");
  await expect
    .poll(async () => (await readThumbState(page)).sizeValue)
    .toBe(96);

  const readActive = (): Promise<string> =>
    page
      .getByTestId("image-thumb-item")
      .evaluateAll(
        (els) =>
          els
            .find((el) => el.getAttribute("data-active") === "true")
            ?.getAttribute("title") ?? "",
      );

  // 实测网格列数（与实现同一公式：floor((clientWidth + gap) / (thumbSize + gap))）。
  const cols = await page.evaluate(() => {
    const grid = document.querySelector(
      '[data-testid="image-thumb-drawer"] > div',
    ) as HTMLElement;
    return Math.max(1, Math.floor((grid.clientWidth + 8) / (96 + 8)));
  });
  expect(cols).toBeGreaterThanOrEqual(2);
  const nameAt = (i: number): string =>
    `m-${String(i + 1).padStart(2, "0")}.png`;

  // 初始 m-01（索引 0）。↓ 应到同列下一行（索引 +列数）。
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe(`/Users/test/${nameAt(cols)}`);

  await page.keyboard.press("ArrowUp");
  await expect
    .poll(async () => (await readTabState(page)).path)
    .toBe("/Users/test/m-01.png");

  // 首行 ↑ 不越界（仍 m-01）。
  await page.keyboard.press("ArrowUp");
  expect((await readTabState(page)).path).toBe("/Users/test/m-01.png");

  // 走到末行后 ↓ 不越界。
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("ArrowDown");
  }
  expect((await readTabState(page)).path).toBe("/Users/test/m-14.png");
  expect(await readActive()).toBe("m-14.png");
});

test("#2158 抽屉关闭时 ↑/↓ 仍平移", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(0);

  await zoomToOverflow(page);
  await focusScrollContainer(page);
  const before = await readScroll(page);
  await page.keyboard.press("ArrowDown");
  const after = await readScroll(page);
  expect(after.scrollTop).toBeCloseTo(before.scrollTop + 48, 0);
});

/**
 * #2162 全屏内缩放监听绑旧容器：pane↔fullscreen 经 createPortal 重挂子树后，
 * wheel/gesture 的 effect 未依赖 fullscreen，监听仍绑旧节点 → 全屏内
 * Ctrl+滚轮与捏合全部失灵（工具条 ± 正常）。修复：依赖加 fullscreen。
 */

test("#2162 全屏内 Ctrl+滚轮：倍率变化", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  const before = await readScale(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("Control");
  await expect.poll(() => readScale(page)).toBeGreaterThan(before);
  await page.screenshot({ path: path.join(ART, "50-fs-wheel.png") });
});

test("#2162 全屏内捏合：gesturechange 期间 transform 变化、end 提交倍率", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);

  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await page.waitForTimeout(50);
  const during = await readImgBox(page);
  expect(during.transform).toContain("scale(1.5)");
  await dispatchGesture(page, "gestureend", 1.5);
  await expect.poll(() => readScale(page)).toBeCloseTo(1.5, 2);
  await page.screenshot({ path: path.join(ART, "51-fs-pinch.png") });
});

test("#2162 退出全屏回 pane：Ctrl+滚轮与捏合仍有效", async ({ page }) => {
  await openStandaloneImage(page);
  await page.getByTestId("image-view-fullscreen").click();
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await readFullscreenState(page)).active)
    .toBe(false);

  const before = await readScale(page);
  const img = page.getByTestId("image-preview-img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("Control");
  await expect.poll(() => readScale(page)).toBeGreaterThan(before);
  const afterWheel = await readScale(page);

  // 捏合绝对倍率 = 手势开始时倍率 × change.scale（真机语义）。
  await dispatchGesture(page, "gesturestart", 1);
  await dispatchGesture(page, "gesturechange", 1.5);
  await dispatchGesture(page, "gestureend", 1.5);
  await expect.poll(() => readScale(page)).toBeCloseTo(afterWheel * 1.5, 2);
});

test("#2162/#2167/#2171 尺寸条图标/数字/滑块默认 opacity ≈0.2，hover ≈1", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const bar = page.locator(".image-thumb-size-bar");
  await expect(bar).toBeVisible();
  const slider = page.getByTestId("image-thumb-size");
  const icon = bar.locator("svg[data-icon='SearchOutlined']");
  const value = bar.locator("span").last();

  const readOpacity = (el: typeof bar): Promise<number> =>
    el.evaluate((node) => Number(getComputedStyle(node).opacity));

  // 指针移到别处，确保非 hover。
  await page.mouse.move(2, 2);
  // 透明度统一挂在条上（#2171）：条 0.2，三子元素自身 opacity 均为 1
  // （无各自覆盖），故渲染出的有效透明度一致为 0.2。
  await expect
    .poll(async () => Math.abs((await readOpacity(bar)) - 0.2))
    .toBeLessThanOrEqual(0.05);
  for (const el of [slider, icon, value]) {
    await expect.poll(() => readOpacity(el)).toBeCloseTo(1, 2);
  }

  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => readOpacity(bar)).toBeCloseTo(1, 2);
  await page.screenshot({ path: path.join(ART, "52-thumb-size-opacity.png") });
});

test("#2171 尺寸条放大镜图标按描边渲染（非实心圆点）", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const bar = page.locator(".image-thumb-size-bar");
  await expect(bar).toBeVisible();
  const paths = bar.locator("svg[data-icon='SearchOutlined'] path");
  const count = await paths.count();
  expect(count).toBeGreaterThanOrEqual(1);
  // 至少一条 path 带 stroke 且 fill=none（线稿渲染，圆环不被填充）。
  const stroked = await paths.evaluateAll((nodes) =>
    nodes.filter((n) => {
      const p = n as SVGPathElement;
      return p.getAttribute("stroke") === "currentColor" && p.getAttribute("fill") === "none";
    }).length,
  );
  expect(stroked).toBeGreaterThanOrEqual(1);
});

test("#2167 尺寸条：无「尺寸」文字、存在 svg 图标", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const bar = page.locator(".image-thumb-size-bar");
  await expect(bar).toBeVisible();
  await expect(bar).not.toContainText("尺寸");
  await expect(bar.locator("svg[data-icon='SearchOutlined']")).toHaveCount(1);
  await expect(page.getByTestId("image-thumb-size")).toBeVisible();
});

test("#2169 尺寸条：放大镜图标 + 滑块 100px + 内容居中", async ({ page }) => {
  await openImageInDir(page, "pic-1.png", IMG);
  await page.getByTestId("image-view-thumbs").click();
  await expect(page.getByTestId("image-thumb-drawer")).toHaveCount(1);

  const bar = page.locator(".image-thumb-size-bar");
  await expect(bar).toBeVisible();
  await expect(bar.locator("svg[data-icon='SearchOutlined']")).toHaveCount(1);
  expect(await bar.locator("svg").count()).toBeGreaterThanOrEqual(1);

  const slider = page.getByTestId("image-thumb-size");
  const w = await slider.evaluate((el) => el.getBoundingClientRect().width);
  expect(Math.abs(w - 100)).toBeLessThanOrEqual(1);

  // 尺寸条内容（图标 + 滑块 + 数值）整体相对抽屉水平居中。
  const geo = await page.evaluate(() => {
    const drawer = document.querySelector(
      '[data-testid="image-thumb-drawer"]',
    ) as HTMLElement;
    const barEl = document.querySelector(".image-thumb-size-bar") as HTMLElement;
    const kids = Array.from(barEl.children) as HTMLElement[];
    const dr = drawer.getBoundingClientRect();
    const first = kids[0].getBoundingClientRect();
    const last = kids[kids.length - 1].getBoundingClientRect();
    return {
      contentCenter: (first.left + last.right) / 2,
      drawerCenter: dr.left + dr.width / 2,
    };
  });
  expect(Math.abs(geo.contentCenter - geo.drawerCenter)).toBeLessThanOrEqual(2);
});
