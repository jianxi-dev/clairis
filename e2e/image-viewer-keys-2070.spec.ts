import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2070 图片查看浮层两个缺陷（#2054 后续真机反馈）。
 *
 * ① 方向键穿透：查看态按 ArrowUp/Down 无作用，键事件穿透到下层 CM6 编辑器
 *    导致原文滚动/光标移动。修复：maximizeKeyHandler 补 Up/Down + 放大态
 *    Left/Right 平移，全部 stopPropagation + preventDefault。
 * ② 捏合跳变：捏合缩放中途图片突然居左/居上。修复：写入布局尺寸/边距前后
 *    按「视口中心对应的内容点不变」补偿 stage 滚动偏移。
 *
 * headless 只复现「穿透」与「补偿数学」；WKWebView 捏合行为需真机确认。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2070");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const DOC = [
  `![甲](${IMG}){width=600}`,
  "",
  "正文段落一：查看态按方向键不得让这段文字滚动或移动光标。",
  "",
  "正文段落二：同上，用于确认键事件被浮层吞掉。",
  "",
].join("\n");

const THREE_DOC = [
  `![甲](${IMG}){width=600}`,
  `![乙](${IMG}){width=500}`,
  `![丙](${IMG}){width=400}`,
].join("\n\n");

interface Transform {
  tx: number;
  ty: number;
  scale: number;
}

interface StageGeometry {
  stageClientW: number;
  stageClientH: number;
  stageScrollW: number;
  stageScrollH: number;
  stageScrollTop: number;
  stageScrollLeft: number;
  imgW: number;
  imgH: number;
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
  return {
    stageClientW: stage.clientWidth,
    stageClientH: stage.clientHeight,
    stageScrollW: stage.scrollWidth,
    stageScrollH: stage.scrollHeight,
    stageScrollTop: stage.scrollTop,
    stageScrollLeft: stage.scrollLeft,
    imgW: img.offsetWidth,
    imgH: img.offsetHeight,
  };
}

/** 底层 CM6 的编辑器状态：可视区滚动位置 + 光标 anchor。 */
function readEditorState(): { scrollTop: number; anchor: number } {
  const scroller = document.querySelector(".cm-scroller") as HTMLElement | null;
  const view = (
    window as unknown as {
      __biaoyue_editor_ref__?: {
        getActiveEditorView?: () => {
          state: { selection: { main: { anchor: number } } };
        } | null;
      };
    }
  ).__biaoyue_editor_ref__?.getActiveEditorView?.();
  return {
    scrollTop: scroller ? scroller.scrollTop : -1,
    anchor: view ? view.state.selection.main.anchor : -1,
  };
}

/** 记录 document 阶段读到的最近一次 keydown 是否被 preventDefault。 */
function installKeyRecorder(): void {
  document.addEventListener(
    "keydown",
    (e) => {
      (window as unknown as Record<string, unknown>).__keySeen = e.key;
      // capture 阶段读到的是处理器执行前的状态；等事件跑完再取最终值。
      setTimeout(() => {
        (window as unknown as Record<string, unknown>).__keyPrevented =
          e.defaultPrevented;
      }, 0);
    },
    true,
  );
}

function keyPrevented(): boolean {
  return Boolean(
    (window as unknown as Record<string, unknown>).__keyPrevented,
  );
}

async function openMaximize(page: Page, index = 0): Promise<void> {
  await page.locator(".cm-image-widget img").nth(index).dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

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
  await openMarkdownInEdit(page, DOC, "image-viewer-keys-2070");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  await openMaximize(page);
});

test("① 100% 态按 ArrowDown/ArrowUp：底层编辑器不滚动、光标不动、键被吞", async ({
  page,
}) => {
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });
  await page.evaluate(installKeyRecorder);
  const before = await page.evaluate(readEditorState);

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(50);

  const after = await page.evaluate(readEditorState);
  expect(after.scrollTop).toBe(before.scrollTop);
  expect(after.anchor).toBe(before.anchor);
  // 判别式：键事件在 document 阶段已被 preventDefault（修复前为 false）。
  expect(await page.evaluate(keyPrevented)).toBe(true);
  await page.screenshot({ path: path.join(ART, "01-arrow-ud-swallowed.png") });
});

test("① 100% 态单图：ArrowLeft/ArrowRight 也不穿透（无多图可切但必须吞键）", async ({
  page,
}) => {
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });
  await page.evaluate(installKeyRecorder);
  const before = await page.evaluate(readEditorState);

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(50);

  const after = await page.evaluate(readEditorState);
  expect(after.scrollTop).toBe(before.scrollTop);
  expect(after.anchor).toBe(before.anchor);
  expect(await page.evaluate(keyPrevented)).toBe(true);
});

test("② 放大态四方向键平移图片（transform 变化），底层编辑器不动", async ({
  page,
}) => {
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });
  await zoomIn(page, 8);
  const before = await page.evaluate(readTransform);
  const editorBefore = await page.evaluate(readEditorState);
  expect(before).not.toBeNull();
  expect(before!.scale).toBeGreaterThan(1);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  const after = await page.evaluate(readTransform);
  expect(after).not.toBeNull();
  // 右移 + 下移：tx/ty 各增一步。
  expect(after!.tx).toBeGreaterThan(before!.tx);
  expect(after!.ty).toBeGreaterThan(before!.ty);

  const editorAfter = await page.evaluate(readEditorState);
  expect(editorAfter.scrollTop).toBe(editorBefore.scrollTop);
  expect(editorAfter.anchor).toBe(editorBefore.anchor);
  await page.screenshot({ path: path.join(ART, "02-zoom-pan.png") });
});

test("② 放大态平移到边界被钳制（不越界、不露空白）", async ({ page }) => {
  await zoomIn(page, 8);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  const maxTx = (g!.imgW - g!.stageClientW) / 2;
  const maxTy = (g!.imgH - g!.stageClientH) / 2;
  expect(maxTx).toBeGreaterThan(0);
  expect(maxTy).toBeGreaterThan(0);

  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
  }
  const t = await page.evaluate(readTransform);
  expect(t).not.toBeNull();
  expect(Math.abs(t!.tx)).toBeLessThanOrEqual(maxTx + 1);
  expect(Math.abs(t!.ty)).toBeLessThanOrEqual(maxTy + 1);
});

test("③ 100% 态多图：ArrowLeft/Right 仍切图（#1564 语义不回归）", async ({
  page,
}) => {
  await openMarkdownInEdit(page, THREE_DOC, "image-viewer-keys-2070-multi");
  await page.waitForFunction(() => {
    const imgs = [
      ...document.querySelectorAll(".cm-image-widget img"),
    ] as HTMLImageElement[];
    return (
      imgs.length === 3 && imgs.every((i) => i.complete && i.naturalWidth > 0)
    );
  });
  await openMaximize(page, 0);
  await expect(page.getByTestId("img-max-index")).toHaveText("1/3");

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("img-max-index")).toHaveText("2/3");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("img-max-index")).toHaveText("1/3");
});

test("④ 捏合/滚轮缩放全程：视口中心对应的图片内容点稳定（不居左跳变）", async ({
  page,
}) => {
  // 放大到内容超 stage，滚到非中心位置，再连续缩放，断言中心内容点比例守恒。
  await zoomIn(page, 8);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 滚到右下方（非中心）。
  await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    stage.scrollLeft = stage.scrollWidth * 0.8;
    stage.scrollTop = stage.scrollHeight * 0.8;
  });
  await expect
    .poll(async () => (await page.evaluate(readStageGeometry))?.stageScrollLeft)
    .toBeGreaterThan(0);

  const ratioBefore = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    return {
      rx:
        (stage.scrollLeft + stage.clientWidth / 2) /
        Math.max(1, stage.scrollWidth),
      ry:
        (stage.scrollTop + stage.clientHeight / 2) /
        Math.max(1, stage.scrollHeight),
    };
  });

  // 连续缩放 6 次（模拟捏合连续改写布局尺寸）。
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.5);

  const ratioAfter = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement;
    return {
      rx:
        (stage.scrollLeft + stage.clientWidth / 2) /
        Math.max(1, stage.scrollWidth),
      ry:
        (stage.scrollTop + stage.clientHeight / 2) /
        Math.max(1, stage.scrollHeight),
    };
  });

  // 容差 0.02：补偿后中心内容点比例应守恒（修复前 WKWebView 重置偏移 → 比例归 0）。
  expect(Math.abs(ratioAfter.rx - ratioBefore.rx)).toBeLessThanOrEqual(0.02);
  expect(Math.abs(ratioAfter.ry - ratioBefore.ry)).toBeLessThanOrEqual(0.02);
  await page.screenshot({ path: path.join(ART, "03-pinch-center-stable.png") });
});
