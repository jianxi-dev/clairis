import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2032：图片查看层放大后拖动平移，指针超出上下边界后底层文档内容被选中；
 * 偶发无法拖动。与 #2016（大纲拖拽全选）同缺陷类。
 *
 * 根因：放大层 pointerdown 既没有 preventDefault 兜底原生拖选，也没有拖拽期
 * user-select 抑制；pointermove / pointerup 挂在 document 上，指针拖出浮层
 * （fixed inset:0）后事件落点离开 overlay，原生拖选在底层文档上继续进行。
 *
 * 断言（每条都带前置对照，避免「拖选根本没生效」蒙混过关）：
 *   1. 放大后按住图片拖出视口上/下边界，全程 document.getSelection() 无选区；
 *   2. 拖动全程 transform 持续变化（平移不中断 = 偶发无法拖动一并修）；
 *   3. 松手后正文文本节点恢复可选（抑制是拖拽期临时态）。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2032");
mkdirSync(ART, { recursive: true });

// 1200×800：1× 适配视口，放大后高度可超视口，拖出上下边界。
const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const DOC = `![甲](${IMG}){width=600}\n\n正文段落一：拖动放大后的图片扫过这里不应被选中。\n\n正文段落二：原生拖选若未被抑制，会落在这段文字上。\n`;

interface Transform {
  tx: number;
  ty: number;
  scale: number;
}

/** 选区状态：是否非折叠 + 锚点是否落在浮层外（底层文档）。 */
interface SelectionState {
  collapsed: boolean;
  outsideOverlay: boolean;
  text: string;
}

/** 浮层根的计算态 user-select：拖拽期必须被抑制为 none（#2032 修复判别式）。 */
function overlayUserSelect(): string {
  const overlay = document.querySelector(
    '[data-testid="img-maximize"]',
  ) as HTMLElement | null;
  return overlay ? getComputedStyle(overlay).userSelect : "";
}

/**
 * 图片 pointerdown 是否被 preventDefault（#2032 修复判别式）：修复后
 * maximizeOnPointerDown 对图片按下 preventDefault 兜底原生拖选；修复前不
 * 阻止，defaultPrevented 为 false。
 */
function installDownRecorder(): void {
  document.addEventListener(
    "pointerdown",
    (e) => {
      (window as unknown as Record<string, unknown>).__downDefaultPrevented =
        e.defaultPrevented;
    },
    false,
  );
}

function downDefaultPrevented(): boolean {
  return Boolean(
    (window as unknown as Record<string, unknown>).__downDefaultPrevented,
  );
}

async function readTransform(page: Page): Promise<Transform | null> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    if (!img) return null;
    const m =
      /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*rotate\((-?[\d.]+)deg\)/.exec(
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
  });
}

function readSelection(): SelectionState {
  const sel = window.getSelection();
  const overlay = document.querySelector(
    '[data-testid="img-maximize"]',
  ) as HTMLElement | null;
  const anchor = sel?.anchorNode ?? null;
  return {
    collapsed: sel?.isCollapsed ?? true,
    outsideOverlay: Boolean(
      anchor && overlay && !overlay.contains(anchor),
    ),
    text: sel?.toString() ?? "",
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
    .poll(async () => (await readTransform(page))?.scale)
    .toBeGreaterThan(1);
}

/** 前置对照：正文文本默认可被程序化选中（否则「无选区」证明不了抑制生效）。 */
async function assertBodySelectable(page: Page): Promise<void> {
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "viewer-drag-select");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  await openMaximize(page);
});

test("放大后拖出上边界：底层文档无选区且平移持续（#2032）", async ({
  page,
}) => {
  await assertBodySelectable(page);
  await zoomIn(page, 8);
  const before = await readTransform(page);
  expect(before).not.toBeNull();

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  // 起点必须落在图片可见区且避开底部按钮条（dock/controls 会截走 pointerdown）。
  const vh = page.viewportSize()?.height ?? 800;
  const startY = Math.min(Math.max(box.y + box.height / 2, 40), vh - 120);

  await page.mouse.move(cx, startY);
  await page.evaluate(installDownRecorder);
  await page.mouse.down();
  // 分多步拖出视口上边界（y → -20），模拟真实拖选轨迹扫过底层文档。
  await page.mouse.move(cx, startY - 100, { steps: 5 });
  await page.mouse.move(cx, -20, { steps: 5 });

  // 判别式：图片按下被 preventDefault（修复前为 false）。
  expect(await page.evaluate(downDefaultPrevented)).toBe(true);
  // 拖出边界后：底层文档不得出现非折叠选区（拖选被抑制）。
  const sel = await page.evaluate(readSelection);
  expect(sel.collapsed, `出现选区: ${sel.text}`).toBe(true);
  // 判别式：拖拽期浮层根 user-select 必须为 none（headless 不产生选区，
  // 只能靠计算态区分修复前后；修复前为 auto）。
  expect(await page.evaluate(overlayUserSelect)).toBe("none");

  // 平移仍在持续（transform 相对起点变化），证明拖动未中断。
  const mid = await readTransform(page);
  expect(mid).not.toBeNull();
  expect(Math.abs(mid!.ty - before!.ty)).toBeGreaterThan(1);

  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.screenshot({ path: path.join(ART, "drag-out-top.png") });
  void vh;
});

test("放大后拖出下边界：底层文档无选区且平移持续（#2032）", async ({
  page,
}) => {
  await assertBodySelectable(page);
  await zoomIn(page, 8);
  const before = await readTransform(page);
  expect(before).not.toBeNull();

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  const vh = page.viewportSize()?.height ?? 800;
  const startY = Math.min(Math.max(box.y + box.height / 2, 40), vh - 120);

  await page.mouse.move(cx, startY);
  await page.evaluate(installDownRecorder);
  await page.mouse.down();
  // 先向上再向下：无论图片是否填满视口高度，ty 都会变化（平移持续）。
  await page.mouse.move(cx, startY - 100, { steps: 5 });
  await page.mouse.move(cx, vh + 20, { steps: 5 });

  expect(await page.evaluate(downDefaultPrevented)).toBe(true);
  const sel = await page.evaluate(readSelection);
  expect(sel.collapsed, `出现选区: ${sel.text}`).toBe(true);
  expect(await page.evaluate(overlayUserSelect)).toBe("none");
  const mid = await readTransform(page);
  expect(mid).not.toBeNull();
  expect(Math.abs(mid!.ty - before!.ty)).toBeGreaterThan(1);

  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.screenshot({ path: path.join(ART, "drag-out-bottom.png") });
});

test("松手后底层文档恢复可选（抑制是拖拽期临时态）", async ({ page }) => {
  await assertBodySelectable(page);
  await zoomIn(page, 8);
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  await page.mouse.move(cx, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx, -20, { steps: 5 });
  await page.mouse.up();

  // 浮层仍在，但拖拽结束：user-select 恢复，正文文本节点可被程序化选中。
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
});
