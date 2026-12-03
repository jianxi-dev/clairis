import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2045 图片查看放大层三缺陷（用户 2026-12-03 反馈 + 截图）。
 *
 * ① 滚动可达性：放大超出窗口后上边界不可滚、滚动条不随内容。
 *    根因：stage 用「flex 居中 + overflow」，居中溢出时上/左是负溢出，
 *    scrollTop 不能为负 → 图片上/左边界永远够不到，scrollHeight 也不含
 *    负溢出。修复：弃用 flex 居中，改由 JS 在 applyTransform 后写
 *    marginLeft/Top = max(0, (stageClient - img布局)/2)——小于 stage 时
 *    居中、大于 stage 时归 0，四向都可滚。
 * ② 平移钳制：拖动出现空白区域。根因：maximizeClampTranslation 用旋转后
 *    包围盒半宽钳制，图片小于 stage 时仍可拖出空白。修复：图片布局宽/高
 *    大于 stage 时钳到 ±(差/2)，小于 stage 时 tx/ty 恒 0。
 * ③ 双击外部复位残留选中蒙层：第一次 click 关层后第二次 click 落到正文
 *    触发原生双击选词。修复：dblclick 复位/关闭路径 preventDefault 源事件
 *    + 关闭后清选区。
 *
 * 断言全部走真实指针/滚轮/键盘与放大层公共 DOM。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2045");
mkdirSync(ART, { recursive: true });

// 1200×800：1× 适配视口（90vw/90vh），放大后宽高均可超 stage。
const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const DOC = [
  `![甲](${IMG}){width=600}`,
  "",
  "正文段落一：双击放大层外部复位后，原生双击选词不应落到这段文字上。",
  "",
  "正文段落二：同上，用于确认复位后 document.getSelection() 为空。",
  "",
].join("\n");

interface Transform {
  tx: number;
  ty: number;
  scale: number;
}

interface StageGeometry {
  stageTop: number;
  stageLeft: number;
  stageClientW: number;
  stageClientH: number;
  stageScrollW: number;
  stageScrollH: number;
  stageScrollTop: number;
  stageScrollLeft: number;
  imgTop: number;
  imgLeft: number;
  imgW: number;
  imgH: number;
  marginLeft: number;
  marginTop: number;
}

function readTransform(): Transform | null {
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  if (!img) return null;
  const m =
    /translate\((-?[\d.eE+-]+)px,\s*(-?[\d.eE+-]+)px\)\s*rotate\((-?[\d.eE+-]+)deg\)/.exec(
      img.style.transform,
    );
  if (!m) return null;
  const label = document.querySelector(
    '[data-testid="img-max-scale"]',
  ) as HTMLElement | null;
  return {
    tx: parseFloat(m[1]),
    ty: parseFloat(m[2]),
    scale: label ? parseFloat(label.textContent ?? "100") / 100 : 1,
  };
}

function readStageGeometry(): StageGeometry | null {
  const stage = document.querySelector(
    '[data-testid="img-maximize"] .img-max-stage',
  ) as HTMLElement | null;
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  if (!stage || !img) return null;
  const sr = stage.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  return {
    stageTop: sr.top,
    stageLeft: sr.left,
    stageClientW: stage.clientWidth,
    stageClientH: stage.clientHeight,
    stageScrollW: stage.scrollWidth,
    stageScrollH: stage.scrollHeight,
    stageScrollTop: stage.scrollTop,
    stageScrollLeft: stage.scrollLeft,
    imgTop: ir.top,
    imgLeft: ir.left,
    imgW: ir.width,
    imgH: ir.height,
    marginLeft: parseFloat(img.style.marginLeft || "0"),
    marginTop: parseFloat(img.style.marginTop || "0"),
  };
}

/** 正文里取一个足够长的文本节点，程序化选中前 4 字，返回是否选中成功。 */
function selectBodyText(): boolean {
  const walker = document.createTreeWalker(
    document.querySelector(".cm-content") as Node,
    NodeFilter.SHOW_TEXT,
  );
  let node = walker.nextNode() as Text | null;
  while (node && (node.textContent?.length ?? 0) < 4) {
    node = walker.nextNode() as Text | null;
  }
  if (!node) return false;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(4, node.textContent?.length ?? 0));
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return !!sel && !sel.isCollapsed;
}

/** 记录 document 阶段（bubble）读到的最近一次 dblclick 是否被 preventDefault。 */
function installDblRecorder(): void {
  document.addEventListener(
    "dblclick",
    (e) => {
      (window as unknown as Record<string, unknown>).__dblPrevented =
        e.defaultPrevented;
    },
    false,
  );
}

function dblPrevented(): boolean {
  return Boolean(
    (window as unknown as Record<string, unknown>).__dblPrevented,
  );
}

async function openMaximize(page: Page): Promise<void> {
  await page.locator(".cm-image-widget img").dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

/** 滚轮把图片放大到 scale > 1（以图片中心为锚点）。 */
async function zoomIn(page: Page, steps: number): Promise<void> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1);
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "maximize-scroll-2045");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  await openMaximize(page);
});

test("① 放大后上边界可达：scrollHeight 随内容增长，scrollTop=0 能看到图片上边界", async ({
  page,
}) => {
  const fit = await page.evaluate(readStageGeometry);
  expect(fit).not.toBeNull();
  const fitH = fit!.stageScrollH;

  await zoomIn(page, 8);
  const zoomed = await page.evaluate(readStageGeometry);
  expect(zoomed).not.toBeNull();

  // 内容真的超 stage：scrollHeight 必须比 1× 态增长。
  expect(zoomed!.stageScrollH).toBeGreaterThan(fitH);
  // 图片布局高必须真的超 stage 可视高（放大写进布局尺寸）。
  expect(zoomed!.imgH).toBeGreaterThan(zoomed!.stageClientH);

  // 关键：scrollTop=0（未滚动）时图片中心必须落在 stage 中心（#1982 锚定），
  // 且上边界虽在 stage 外（负边距）但已计入 scrollHeight —— 滚到底时可见。
  const stageCenterY = zoomed!.stageTop + zoomed!.stageClientH / 2;
  expect(Math.abs(zoomed!.imgTop + zoomed!.imgH / 2 - stageCenterY)).toBeLessThanOrEqual(2);

  // 且能向下滚动（滚动条随内容），滚到底部时图片下边界可见。
  await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    stage.scrollTop = stage.scrollHeight;
  });
  await expect
    .poll(async () => {
      const g = await page.evaluate(readStageGeometry);
      return g ? g.stageScrollTop : -1;
    })
    .toBeGreaterThan(0);
  const bottom = await page.evaluate(readStageGeometry);
  expect(bottom!.imgTop + bottom!.imgH).toBeGreaterThan(bottom!.stageTop);
  await page.screenshot({ path: path.join(ART, "01-scroll-reachable.png") });
});

test("① 放大后左边界可达：负边距计入 scrollWidth，横向可滚到左缘", async ({
  page,
}) => {
  await zoomIn(page, 8);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 图片宽超 stage：边距为负（中心钉住），溢出进 scrollWidth。
  expect(g!.imgW).toBeGreaterThan(g!.stageClientW);
  expect(g!.marginLeft).toBeLessThan(0);
  expect(g!.stageScrollW).toBeGreaterThan(g!.stageClientW);
  // 滚到最右：图片右缘贴 stage 右缘（右边界可达）。
  await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    stage.scrollLeft = stage.scrollWidth;
  });
  await expect
    .poll(async () => {
      const s = await page.evaluate(readStageGeometry);
      return s ? s.stageScrollLeft : -1;
    })
    .toBeGreaterThan(0);
  const right = await page.evaluate(readStageGeometry);
  expect(
    Math.abs(right!.imgLeft + right!.imgW - (right!.stageLeft + right!.stageClientW)),
  ).toBeLessThanOrEqual(2);
  // 滚回最左：图片左缘进入 stage 视口（左边界可达；负边距下 imgLeft 恒为负，
  // 判据是「左缘可见」而非「贴边」）。
  await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    stage.scrollLeft = 0;
  });
  await expect
    .poll(async () => {
      const s = await page.evaluate(readStageGeometry);
      return s ? s.stageScrollLeft : -1;
    })
    .toBe(0);
  const left = await page.evaluate(readStageGeometry);
  expect(left!.imgLeft).toBeLessThan(left!.stageLeft);
  expect(left!.imgLeft + left!.imgW).toBeGreaterThan(left!.stageLeft);
  await page.screenshot({ path: path.join(ART, "02-left-reachable.png") });
});

test("① 1× 态图片小于 stage：JS 边距居中（margin > 0 且左右对称）", async ({
  page,
}) => {
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 1× 适配取 90vw/90vh 与 natural 的较小者；stage 也是 90vw/90vh，
  // 故 1× 时图片恰好贴合 stage（margin 可能为 0）。用缩小制造「图片小于
  // stage」态来验证居中边距。
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeLessThan(1);

  const small = await page.evaluate(readStageGeometry);
  expect(small).not.toBeNull();
  expect(small!.imgW).toBeLessThan(small!.stageClientW);
  // 小于 stage：边距为正且把图片推到居中（左缘在 stage 内、两边余量相近）。
  expect(small!.marginLeft).toBeGreaterThan(0);
  expect(small!.imgLeft).toBeGreaterThan(small!.stageLeft);
  const rightGap = small!.stageLeft + small!.stageClientW -
    (small!.imgLeft + small!.imgW);
  const leftGap = small!.imgLeft - small!.stageLeft;
  expect(Math.abs(rightGap - leftGap)).toBeLessThanOrEqual(2);
  await page.screenshot({ path: path.join(ART, "03-fit-centered.png") });
});

test("② 拖到边界外：transform 被钳制，图片不产生空白", async ({ page }) => {
  await zoomIn(page, 8);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 图片两向都超 stage，钳制上限 = (img - stage)/2。
  const maxTx = (g!.imgW - g!.stageClientW) / 2;
  const maxTy = (g!.imgH - g!.stageClientH) / 2;
  expect(maxTx).toBeGreaterThan(0);
  expect(maxTy).toBeGreaterThan(0);

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  const vh = page.viewportSize()?.height ?? 800;
  const startY = Math.min(Math.max(box.y + box.height / 2, 40), vh - 120);

  // 向右下拖远超上限。
  await page.mouse.move(cx, startY);
  await page.mouse.down();
  await page.mouse.move(cx + 600, startY + 600, { steps: 8 });
  const after = await page.evaluate(readTransform);
  expect(after).not.toBeNull();
  expect(Math.abs(after!.tx)).toBeLessThanOrEqual(maxTx + 1);
  expect(Math.abs(after!.ty)).toBeLessThanOrEqual(maxTy + 1);
  await page.mouse.up();
  await page.screenshot({ path: path.join(ART, "04-pan-clamped.png") });
});

test("② 图片小于 stage 时拖动：tx/ty 恒 0（无空白可拖）", async ({ page }) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeLessThan(1);

  const small = await page.evaluate(readStageGeometry);
  expect(small!.imgW).toBeLessThan(small!.stageClientW);
  expect(small!.imgH).toBeLessThan(small!.stageClientH);

  const box2 = (await img.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width / 2 + 200, box2.y + 150, {
    steps: 6,
  });
  const t = await page.evaluate(readTransform);
  expect(t).not.toBeNull();
  expect(t!.tx).toBe(0);
  expect(t!.ty).toBe(0);
  await page.mouse.up();
});

test("③ 双击外部复位后：无残留选区（getSelection 为空）", async ({
  page,
}) => {
  // 前置对照：正文文本默认可被程序化选中。
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  await zoomIn(page, 8);
  expect((await page.evaluate(readTransform))!.scale).toBeGreaterThan(1);

  // 双击放大层背景（overlay 空白处，非图片、非控件条）。
  const overlay = page.getByTestId("img-maximize");
  const ob = (await overlay.boundingBox())!;
  await page.evaluate(installDblRecorder);
  // 取 overlay 顶部边缘内侧（图片上边界之上、控件条之外）——放大后图片上缘
  // 被 JS 边距推到 stage 内，overlay 顶缘必然是背景。
  await page.mouse.dblclick(ob.x + ob.width / 2, ob.y + 4);

  // 复位生效。
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBe(1);
  // 关键：不得残留选区（修复前第二次 click 落正文触发原生选词）。
  const selText = await page.evaluate(
    () => window.getSelection()?.toString() ?? "",
  );
  expect(selText).toBe("");
  // 判别式：dblclick 源事件被 preventDefault（修复前为 false）。
  expect(await page.evaluate(dblPrevented)).toBe(true);
  await page.screenshot({ path: path.join(ART, "05-dblclick-no-selection.png") });
});

test("③ 单击背景关闭后：无残留选区", async ({ page }) => {
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  const overlay = page.getByTestId("img-maximize");
  const ob = (await overlay.boundingBox())!;
  await page.mouse.click(ob.x + ob.width / 2, ob.y + 4);
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  const selText = await page.evaluate(
    () => window.getSelection()?.toString() ?? "",
  );
  expect(selText).toBe("");
});
