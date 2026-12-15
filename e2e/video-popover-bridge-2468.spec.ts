import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2468：控制条二级菜单在指针滑入前消失。
 *
 * 根因：菜单 `bottom = popoverAnchor.bottom + 8`（VideoPlayer.tsx）与按钮间有
 * 8px 无桥间隙；指针离开按钮即触发 180ms 宽限关闭，若穿越间隙耗时 > 180ms，
 * 菜单在指针到达前关闭。修复＝在按钮与菜单间加透明 hover 桥（覆盖 8px 间隙，
 * onMouseEnter/onPointerEnter 取消关闭），保留 8px 视觉间距。
 *
 * 断言全部走真实指针路径：`locator.hover()` 是瞬移，穿不出 mouseleave 序列
 * （见 helpers/ui-probe.ts 的 #107 教训），故一律用 page.mouse.move 分步移动。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2468");
mkdirSync(ART, { recursive: true });

async function openPlayer(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/Users/test/clip.mp4", "", "clip.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
}

/** 读按钮与菜单的几何（取整，避免子像素噪声）。 */
async function geometry(page: Page) {
  return page.evaluate(() => {
    const btn = document.querySelector<HTMLElement>(
      ".art-control[data-name='rate']",
    );
    const menu = document.querySelector<HTMLElement>(".rate-menu");
    if (!btn || !menu) return null;
    const b = btn.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    return {
      btn: { x: b.x, y: b.y, width: b.width, height: b.height },
      menu: { x: m.x, y: m.y, width: m.width, height: m.height },
      gap: b.top - m.bottom,
    };
  });
}

/** elementFromPoint 命中信息（类名 + data-* 属性），用于证明间隙被桥覆盖。 */
async function hitAt(page: Page, x: number, y: number) {
  return page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (!el) return { tag: "null", cls: "", testid: "", name: "" };
      return {
        tag: el.tagName,
        cls: el.className?.toString?.() ?? "",
        testid: el.getAttribute("data-testid") ?? "",
        name: el.getAttribute("data-name") ?? "",
      };
    },
    { x, y },
  );
}

/** 当前播放速率（浏览器真实生效值，菜单关闭后仍可读）。 */
async function playbackRate(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement | null;
    return v ? v.playbackRate : null;
  });
}

test("慢速穿越 8px 间隙：菜单全程存活、可点中、移出即关", async ({
  page,
}) => {
  await openPlayer(page);

  const btn = page.locator(".art-control[data-name='rate']");
  const btnBox = (await btn.boundingBox())!;
  const cx = btnBox.x + btnBox.width / 2;

  // 落进按钮中心，唤出菜单
  await page.mouse.move(cx, btnBox.y + btnBox.height / 2, { steps: 3 });
  await expect(page.locator(".rate-menu")).toHaveCount(1);

  const geo = (await geometry(page))!;
  // 8px 视觉间距必须保留（不得取消间隙）
  expect(Math.round(geo.gap)).toBe(8);

  // 间隙中点：修复前这里 elementFromPoint 命中播放器/控制条（非桥非菜单）
  const gapX = cx;
  const gapY = geo.menu.y + geo.menu.height + geo.gap / 2;
  const hit = await hitAt(page, gapX, gapY);
  // 桥必须覆盖间隙：命中 .vp-popover-bridge 或菜单自身
  const covered =
    hit.cls.includes("vp-popover-bridge") || hit.cls.includes("rate-menu");
  expect(covered).toBe(true);

  // 慢速（每步停顿 60ms，穿 8px 约 5 步 > 180ms）从按钮上缘移向菜单
  const startY = btnBox.y + 2;
  const endY = geo.menu.y + geo.menu.height - 6;
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    const y = startY + ((endY - startY) * i) / steps;
    await page.mouse.move(gapX, y);
    await page.waitForTimeout(60);
  }

  // 穿越后菜单必须仍在
  await expect(page.locator(".rate-menu")).toHaveCount(1);
  await page.screenshot({ path: path.join(ART, "01-pointer-in-gap.png") });

  // 进入菜单并点中 1.5×
  const item = page.locator(".rate-menu-item", { hasText: "1.5×" }).first();
  const itemBox = (await item.boundingBox())!;
  await page.mouse.move(itemBox.x + itemBox.width / 2, itemBox.y + 6, {
    steps: 3,
  });
  await item.click();
  await expect(page.locator(".rate-menu")).toHaveCount(0);
  expect(await playbackRate(page)).toBe(1.5);
  await page.screenshot({ path: path.join(ART, "02-item-selected.png") });

  // 重新打开，移出按钮+菜单+桥并集 → 宽限内关闭
  await page.mouse.move(cx, btnBox.y + btnBox.height / 2, { steps: 3 });
  await expect(page.locator(".rate-menu")).toHaveCount(1);
  await page.mouse.move(20, 20, { steps: 4 });
  await expect(page.locator(".rate-menu")).toHaveCount(0, { timeout: 2000 });
  await page.screenshot({ path: path.join(ART, "03-closed-after-leave.png") });
});

test("同一 hover 桥路径覆盖宽度档菜单（共享 popoverStyle）", async ({
  page,
}) => {
  await openPlayer(page);

  const btn = page.locator(".art-control[data-name='width']");
  const btnBox = (await btn.boundingBox())!;
  const cx = btnBox.x + btnBox.width / 2;
  await page.mouse.move(cx, btnBox.y + btnBox.height / 2, { steps: 3 });

  const menu = page.getByTestId("width-menu");
  await expect(menu).toHaveCount(1);
  const mbox = (await menu.boundingBox())!;
  const gap = btnBox.y - mbox.y - mbox.height;
  expect(Math.round(gap)).toBe(8);

  const hit = await hitAt(page, cx, mbox.y + mbox.height + gap / 2);
  const covered =
    hit.cls.includes("vp-popover-bridge") || hit.cls.includes("width-menu");
  expect(covered).toBe(true);

  // 慢速穿越，菜单存活
  const startY = btnBox.y + 2;
  const endY = mbox.y + mbox.height - 6;
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(cx, startY + ((endY - startY) * i) / 5);
    await page.waitForTimeout(60);
  }
  await expect(menu).toHaveCount(1);
});

test("桥不遮挡其他控件：点击相邻控件仍生效", async ({ page }) => {
  await openPlayer(page);

  // 打开倍速菜单后，点击相邻的 rotate 控件（在按钮行内，不在间隙带内）
  const btn = page.locator(".art-control[data-name='rate']");
  const btnBox = (await btn.boundingBox())!;
  await page.mouse.move(
    btnBox.x + btnBox.width / 2,
    btnBox.y + btnBox.height / 2,
    { steps: 3 },
  );
  await expect(page.locator(".rate-menu")).toHaveCount(1);

  const rotate = page.locator(".art-control[data-name='rotate']");
  const rbox = (await rotate.boundingBox())!;
  await rotate.click();
  // 菜单因点击外部而关闭，且旋转控件可点（无桥遮挡报错）
  await expect(page.locator(".rate-menu")).toHaveCount(0);
  expect(rbox).not.toBeNull();
});

test("内嵌态同一 hover 桥路径：慢速穿越间隙菜单存活", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/emb/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  // 内嵌态控制条默认隐藏，滑入显示
  const pbox = (await player.boundingBox())!;
  await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + pbox.height - 20, {
    steps: 3,
  });
  const btn = page.locator(
    "[data-media-pane] .art-control[data-name='rate']",
  );
  await btn.waitFor({ timeout: 3000 });
  const btnBox = (await btn.boundingBox())!;
  const cx = btnBox.x + btnBox.width / 2;
  await page.mouse.move(cx, btnBox.y + btnBox.height / 2, { steps: 3 });

  const menu = page.locator("[data-media-pane] .rate-menu");
  await expect(menu).toHaveCount(1);
  const mbox = (await menu.boundingBox())!;
  const gap = btnBox.y - mbox.y - mbox.height;
  expect(Math.round(gap)).toBe(8);

  const hit = await hitAt(page, cx, mbox.y + mbox.height + gap / 2);
  expect(
    hit.cls.includes("vp-popover-bridge") || hit.cls.includes("rate-menu"),
  ).toBe(true);

  const startY = Math.round(btnBox.y) + 2;
  const endY = Math.round(mbox.y + mbox.height) - 6;
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(cx, Math.round(startY + (endY - startY) * i / 5));
    await page.waitForTimeout(60);
  }
  await expect(menu).toHaveCount(1);
});

test("#2723 指针滑入浮窗后停留不消失（保持区含面板自身）", async ({
  page,
}) => {
  await openPlayer(page);

  const btn = page.locator(".art-control[data-name='rate']");
  const btnBox = (await btn.boundingBox())!;
  const cx = btnBox.x + btnBox.width / 2;
  await page.mouse.move(cx, btnBox.y + btnBox.height / 2, { steps: 3 });
  await expect(page.locator(".rate-menu")).toHaveCount(1);

  const menu = page.locator(".rate-menu");
  const mbox = (await menu.boundingBox())!;
  // 慢速穿间隙进入面板内部（真机「滑入即消失」的复现路径）。
  const startY = Math.round(btnBox.y) + 2;
  const endY = Math.round(mbox.y + mbox.height) - 6;
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(cx, Math.round(startY + (endY - startY) * i / 5));
    await page.waitForTimeout(60);
  }
  await expect(menu).toHaveCount(1);

  // 在面板内停留超过 180ms 宽限：保持区判定（按钮 ∪ 面板）应取消关闭。
  await page.mouse.move(cx, mbox.y + mbox.height / 2, { steps: 2 });
  await page.waitForTimeout(400);
  await expect(menu).toHaveCount(1);
  await page.screenshot({ path: path.join(ART, "04-popover-stays-on-hover.png") });
});
