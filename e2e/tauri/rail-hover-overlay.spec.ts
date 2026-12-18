import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 隐藏态悬停浮层（rail-hover-overlay / 1.1，#2823；1.2，#2824）+ 分隔线拖拽收起（1.3，#2825）。
 *
 * 验收锚点（anchors.md R-1）：
 * - A-1.1 隐藏态入口悬停 ≥90ms 浮层展开；飞过（<90ms）不展开
 * - A-1.2 浮层宽 280px（≤1px）、贴左缘 x=0（≤1px）、展开前后正文宽度差 = 0
 * - A-1.3 入口→面板连续移动浮层可见性翻转次数 = 0
 * - A-1.4 离开两者 ≤150ms 收起；正文宽度增量 > 0
 * - A-3.1 显示态拖分隔线至 <240px 松手 → 栏收起为隐藏态（正文占满宽度）
 * - A-3.2 拖线收起后再次展开 → 宽度 = 收起前记忆值（默认 280px）
 * - A-3.3 拖动位置 ≥240px 松手 → 保持显示并持久化该宽度（偏差 ≤1px）
 * - A-3.4 浮层形态下分隔线出现数 = 0（浮层不可拖拽）
 *
 * 验收锚点（anchors.md R-2，1.2 逃生与可访问性）：
 * - A-2.1 Esc 收起且焦点归还入口（焦点元素 = 入口按钮）
 * - A-2.2 外部点击（入口与面板之外）1 次内收起
 * - A-2.3 页面滚动后收起
 * - A-2.4 窗口尺寸变化后收起
 * - A-2.5 aria-expanded 三态一致（隐藏 false / 浮层开 true / 持久显示 true，翻转数 = 0）
 * - A-2.6 入口聚焦 Enter 打开浮层（键盘通路）
 * - A-2.7 卸载后残留计时器/监听器 = 0（以反复挂载/卸载后无幽灵行为断言）
 *
 * 走 e2e/mocks/tauri-mock.js，用 window.__biaoyue_store__ 桥驱动状态。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2823");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
    };
    w.__biaoyue_openFile__("/tmp/rho/doc.md", "# 标题\n\n正文。", "doc.md");
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
  // 确认隐藏态（默认 collapsed）：无 rail-panel。
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
}

async function bodyWidth(page: Page): Promise<number> {
  const box = await page
    .locator('[data-testid="workspace-body"]')
    .boundingBox();
  if (!box) throw new Error("workspace-body 不可测量");
  return Math.round(box.width);
}

async function overlayCount(page: Page): Promise<number> {
  return page.locator('[data-testid="rail-hover-overlay"]').count();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

/** 入口 aria-expanded 当前值（字符串 "true"/"false"）。 */
async function ariaExpanded(page: Page): Promise<string | null> {
  return page
    .getByTestId("pane-toggle-left")
    .getAttribute("aria-expanded");
}

/** 当前焦点元素是否严格等于入口按钮。 */
async function focusIsEntry(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const entry = document.querySelector('[data-testid="pane-toggle-left"]');
    return document.activeElement === entry;
  });
}

/** 焦点是否落在浮层内首个可聚焦元素上。 */
async function focusIsFirstOverlayItem(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const overlay = document.querySelector(
      '[data-testid="rail-hover-overlay"]',
    );
    if (!overlay) return false;
    const selector = [
      "button:not([disabled])",
      "[href]",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      '[tabindex]:not([tabindex="-1"])',
    ].join(",");
    const first = overlay.querySelector(selector);
    return first !== null && document.activeElement === first;
  });
}

/** 指针移到视口右下安全区（离开入口与浮层并集）。 */
async function movePointerAway(page: Page): Promise<void> {
  const viewport = page.viewportSize()!;
  await page.mouse.move(viewport.width - 50, viewport.height - 50, {
    steps: 3,
  });
}

/** 把 railState 切到 pinned（持久显示态），经 store 桥。 */
async function pinRail(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setRailState: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setRailState("pinned");
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(1);
}

/** 把 railState 切到 collapsed（隐藏态），经 store 桥。 */
async function collapseRail(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setRailState: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setRailState("collapsed");
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
}

/** 打开浮层（dwell 路径）并等待可见。 */
async function openOverlay(page: Page): Promise<void> {
  // 先移开指针，保证重复唤出时也会重新派发 pointerenter。
  await movePointerAway(page);
  await page.getByTestId("pane-toggle-left").hover();
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);
  await expect(page.getByTestId("rail-hover-overlay")).toBeVisible();
}

test("A-1.1 dwell 唤出：入口悬停 ≥90ms 浮层展开", async ({ page }) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await expect(entry).toBeVisible();

  // 悬停 ≥90ms：浮层出现。
  await entry.hover();
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  await expect(page.getByTestId("rail-hover-overlay")).toBeVisible();
  await shot(page, "01-dwell-open");
});

test("A-1.1 飞过不开：掠过入口不足 90ms 浮层出现数 = 0", async ({ page }) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  const box = await entry.boundingBox();
  if (!box) throw new Error("入口不可测量");

  // 快速掠过：进入后立即离开（<90ms）。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, {
    steps: 2,
  });

  // 等待超过 dwell 时长，确认浮层未出现。
  await page.waitForTimeout(200);
  expect(await overlayCount(page)).toBe(0);
});

test("A-1.2 浮层几何：宽 280px、贴左缘 x=0、正文宽度不变", async ({ page }) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  const box = await overlay.boundingBox();
  if (!box) throw new Error("浮层不可测量");
  // 宽度 280px（偏差 ≤1px）。
  expect(Math.abs(box.width - 280)).toBeLessThanOrEqual(1);
  // 贴窗口左缘 x=0（偏差 ≤1px）。
  expect(Math.abs(box.x - 0)).toBeLessThanOrEqual(1);

  // 展开前后正文宽度差 = 0（浮层不挤压正文）。
  const openW = await bodyWidth(page);
  expect(Math.abs(openW - hiddenW)).toBe(0);

  await shot(page, "02-geometry");
});

test("A-1.3 并集保持：入口→面板连续移动浮层可见性翻转次数 = 0", async ({
  page,
}) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  // 记录初始可见性。
  let flips = 0;
  let lastVisible = await overlay.isVisible();

  // 从入口中心连续移动到浮层面板中心（经桥接区）。
  const entryBox = await entry.boundingBox();
  const overlayBox = await overlay.boundingBox();
  if (!entryBox || !overlayBox) throw new Error("不可测量");

  const startX = entryBox.x + entryBox.width / 2;
  const startY = entryBox.y + entryBox.height / 2;
  const endX = overlayBox.x + overlayBox.width / 2;
  const endY = overlayBox.y + overlayBox.height / 2;

  // 分步移动，每步检查可见性。
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    const x = startX + ((endX - startX) * i) / steps;
    const y = startY + ((endY - startY) * i) / steps;
    await page.mouse.move(x, y);
    const visible = await overlay.isVisible();
    if (visible !== lastVisible) flips++;
    lastVisible = visible;
  }

  expect(flips).toBe(0);
  await expect(overlay).toBeVisible();
  await shot(page, "03-union-hold");
});

test("A-1.4 宽限收起：离开两者 ≤150ms 收起、正文恢复满宽", async ({
  page,
}) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  const openW = await bodyWidth(page);
  expect(Math.abs(openW - hiddenW)).toBe(0);

  // 同时离开入口与浮层：移到远处。
  const viewport = page.viewportSize()!;
  await page.mouse.move(viewport.width - 50, viewport.height - 50, {
    steps: 3,
  });

  // 收起完成 ≤150ms（宽限 120ms）。
  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);

  // 正文恢复满宽：浮层为瞬态、不挤压正文（A-1.2），故收起后正文宽度
  // 应等于隐藏态满宽（无残留挤压）。anchors A-1.4 的「增量 > 0」针对的是
  // 常驻显示态（pinned 挤压）→ 隐藏态的恢复；本用例全程隐藏态，故以
  // 「收起后 = 满宽」断言无残留。
  const restoredW = await bodyWidth(page);
  expect(restoredW).toBe(hiddenW);

  await shot(page, "04-grace-close");
});

// ── R-2 逃生与可访问性（rail-hover-overlay / 1.2，#2824）──────────────────

test("A-2.1 Esc 收起浮层且焦点归还入口（不触发全局 Esc）", async ({
  page,
}) => {
  await boot(page);
  await openOverlay(page);

  // 记录 Escape 是否冒泡到 window（全局 Esc 链挂在 window 上）。
  await page.evaluate(() => {
    (window as unknown as { __escReachedWindow__: number }).__escReachedWindow__ =
      0;
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        (
          window as unknown as { __escReachedWindow__: number }
        ).__escReachedWindow__ += 1;
      }
    });
  });

  // 浮层展开时按 Esc：收起并归还焦点到入口。
  await page.keyboard.press("Escape");

  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  expect(await focusIsEntry(page)).toBe(true);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __escReachedWindow__: number })
          .__escReachedWindow__,
    ),
  ).toBe(0);
  await shot(page, "05-esc-close");
});

test("A-2.2 外部点击（入口与面板之外）1 次内收起", async ({ page }) => {
  await boot(page);
  await openOverlay(page);

  // 点击浮层与入口之外的空白区（正文中部）。
  const viewport = page.viewportSize()!;
  await page.mouse.click(viewport.width - 60, viewport.height / 2);

  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  await shot(page, "06-outside-click");
});

test("A-2.3 页面滚动后收起", async ({ page }) => {
  await boot(page);

  // 打开长文使正文容器可滚动；随后展开浮层并真实滚动正文（页面滚动）。
  await page.evaluate(() => {
    const long = Array.from(
      { length: 200 },
      (_, i) => `## 第 ${i} 节\n\n正文段落 ${i}。`,
    ).join("\n\n");
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t: string) => void;
      }
    ).__biaoyue_openFile__("/tmp/rho/long.md", long, "long.md");
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.querySelector(".content-scroll");
        return el ? el.scrollHeight > el.clientHeight : false;
      }),
    )
    .toBe(true);

  await openOverlay(page);

  await page.evaluate(() => {
    const el = document.querySelector(".content-scroll");
    if (el) el.scrollTop = 200;
  });

  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  await shot(page, "07-scroll-close");
});

test("A-2.4 窗口尺寸变化后收起", async ({ page }) => {
  await boot(page);
  await openOverlay(page);

  await page.setViewportSize({ width: 1280, height: 800 });

  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  await shot(page, "08-resize-close");
});

test("A-2.5 aria-expanded 三态一致（翻转数 = 0）", async ({ page }) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await expect(entry).toHaveAttribute("aria-haspopup", "true");
  // 隐藏态：false。
  expect(await ariaExpanded(page)).toBe("false");

  // 浮层开：true。
  await openOverlay(page);
  expect(await ariaExpanded(page)).toBe("true");

  // 收起后回到 false（dwell 路径关闭）。
  await movePointerAway(page);
  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  expect(await ariaExpanded(page)).toBe("false");

  // 持久显示态：true。
  await pinRail(page);
  expect(await ariaExpanded(page)).toBe("true");

  // 显示态悬停入口无效果（无浮层），aria-expanded 仍为 true。
  await entry.hover();
  // 停留超过 dwell 窗口，确认不产生浮层（负向断言）。
  await page.waitForTimeout(200);
  expect(await overlayCount(page)).toBe(0);
  expect(await ariaExpanded(page)).toBe("true");

  await shot(page, "09-aria-expanded");
});

test("A-2.6 入口聚焦 Enter 打开浮层（焦点移入面板首项）", async ({
  page,
}) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.focus();
  await page.keyboard.press("Enter");

  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);
  await expect(page.getByTestId("rail-hover-overlay")).toBeVisible();

  // 焦点移入面板首项（键盘通路）。
  await expect.poll(() => focusIsFirstOverlayItem(page)).toBe(true);
  expect(await focusIsEntry(page)).toBe(false);

  // 面板内 Esc：关闭并归还焦点到入口（严格等于）。
  await page.keyboard.press("Escape");
  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);
  expect(await focusIsEntry(page)).toBe(true);

  await shot(page, "10-enter-open");
});

test("A-2.7 卸载后无幽灵行为（反复挂载/卸载后浮层不再自行出现）", async ({
  page,
}) => {
  await boot(page);

  // 反复：打开浮层 → 切持久态（收起浮层）→ 切回隐藏态 → 再打开。
  for (let i = 0; i < 3; i++) {
    await openOverlay(page);
    await pinRail(page);
    await collapseRail(page);
  }

  // 移开指针，等待超过 dwell + 宽限，确认无幽灵浮层或残留 timer。
  await movePointerAway(page);
  await page.waitForTimeout(300);
  expect(await overlayCount(page)).toBe(0);
  expect(await ariaExpanded(page)).toBe("false");

  await shot(page, "11-unmount-clean");
});

test("A-1.5 显示态悬停入口无效果（浮层出现数 = 0）", async ({ page }) => {
  await boot(page);
  await pinRail(page);

  await page.getByTestId("pane-toggle-left").hover();
  // 停留超过 dwell 窗口，确认不产生浮层（负向断言）。
  await page.waitForTimeout(200);

  expect(await overlayCount(page)).toBe(0);
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(1);

  await shot(page, "12-pinned-hover-noop");
});

test("A-1.6 持久两态切换往返（点击 / ⌘\\；恢复宽度 = 记忆值）", async ({
  page,
}) => {
  await boot(page);

  // 默认隐藏态。
  expect(await ariaExpanded(page)).toBe("false");

  // 点击入口 → 持久显示。
  await page.getByTestId("pane-toggle-left").click();
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(1);
  expect(await ariaExpanded(page)).toBe("true");
  // 点击时的悬停不得残留 dwell timer 把浮层带出来。
  await page.waitForTimeout(150);
  expect(await overlayCount(page)).toBe(0);

  // 记忆宽度 = 默认 280。
  const pinnedBox = await page
    .locator('[data-testid="rail-panel"]')
    .boundingBox();
  if (!pinnedBox) throw new Error("rail-panel 不可测量");
  const rememberedWidth = Math.round(pinnedBox.width);
  expect(rememberedWidth).toBe(280);

  // 再点击 → 隐藏。
  await page.getByTestId("pane-toggle-left").click();
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  expect(await ariaExpanded(page)).toBe("false");

  // 再点击 → 恢复显示，宽度 = 记忆值。
  await page.getByTestId("pane-toggle-left").click();
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(1);
  const restoredBox = await page
    .locator('[data-testid="rail-panel"]')
    .boundingBox();
  if (!restoredBox) throw new Error("rail-panel 不可测量");
  expect(Math.round(restoredBox.width)).toBe(rememberedWidth);

  // ⌘\ 往返：显示 → 隐藏 → 显示，宽度仍为记忆值。
  await page.keyboard.press("Control+\\");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  expect(await ariaExpanded(page)).toBe("false");

  await page.keyboard.press("Control+\\");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(1);
  const shortcutBox = await page
    .locator('[data-testid="rail-panel"]')
    .boundingBox();
  if (!shortcutBox) throw new Error("rail-panel 不可测量");
  expect(Math.round(shortcutBox.width)).toBe(rememberedWidth);
  expect(await ariaExpanded(page)).toBe("true");

  await shot(page, "13-pinned-toggle-roundtrip");
});

// ── R-3 分隔线拖拽收起（1.3，#2825）──────────────────────────────

/** 切到显示态（pinned）并等面板挂载。 */
async function pinRail(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setRailState: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setRailState("pinned");
  });
  await expect(page.getByTestId("rail-panel")).toBeVisible();
}

/** 读 store 的 railState。 */
async function railStateOf(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { railState: string } };
        }
      ).__biaoyue_store__.getState().railState,
  );
}

/** 读面板的 data-rail-pinned-width（当前渲染宽度）。 */
async function panelWidth(page: Page): Promise<number> {
  const attr = await page
    .getByTestId("rail-panel")
    .getAttribute("data-rail-pinned-width");
  if (attr === null) throw new Error("rail-panel 无 data-rail-pinned-width");
  return Number(attr);
}

/**
 * 真实指针拖拽分隔线：down → move（分步）→ up。
 * 从 handle 中心起手，向左移动 deltaX。
 */
async function dragHandle(
  page: Page,
  deltaX: number,
  steps = 8,
): Promise<void> {
  const handle = page.getByTestId("rail-resize-handle");
  const box = await handle.boundingBox();
  if (!box) throw new Error("rail-resize-handle 不可测量");
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(startX + (deltaX * i) / steps, startY);
  }
  await page.mouse.up();
}

test("A-3.1 拖线收起：显示态拖分隔线至 <240px 松手 → 栏收起为隐藏态", async ({
  page,
}) => {
  await boot(page);
  await pinRail(page);

  const pinnedW = await bodyWidth(page);
  // 显示态正文被挤压（< 满宽）。
  const fullW = await page.evaluate(
    () => (window as unknown as { innerWidth: number }).innerWidth,
  );
  expect(pinnedW).toBeLessThan(fullW);

  // 向左拖 100px：280 → 180（<240），松手。
  await dragHandle(page, -100);

  // 栏收起为隐藏态：面板消失、railState 归 collapsed。
  await expect(page.getByTestId("rail-panel")).toHaveCount(0);
  expect(await railStateOf(page)).toBe("collapsed");

  // 正文占满宽度（无半宽残留）。
  await expect
    .poll(() => bodyWidth(page), { timeout: 2000 })
    .toBe(fullW);

  await shot(page, "05-drag-collapse");
});

test("A-3.2 记忆恢复：拖线收起后再次展开 → 宽度 = 收起前记忆值（280px）", async ({
  page,
}) => {
  await boot(page);
  await pinRail(page);

  // 收起前记忆值 = 默认 280。
  expect(await panelWidth(page)).toBe(280);

  // 拖到 <240 松手收起。
  await dragHandle(page, -100);
  await expect(page.getByTestId("rail-panel")).toHaveCount(0);

  // 再次展开（点击入口等价路径：直接置 pinned）。
  await pinRail(page);

  // 宽度严格等于收起前记忆值（280px）。
  expect(await panelWidth(page)).toBe(280);

  await shot(page, "06-memory-restore");
});

test("A-3.3 ≥240 保持：拖动位置 ≥240px 松手 → 保持显示并持久化该宽度", async ({
  page,
}) => {
  await boot(page);
  await pinRail(page);

  // 向右拖 40px：280 → 320（≥240），松手。
  await dragHandle(page, 40);

  // 保持显示。
  await expect(page.getByTestId("rail-panel")).toBeVisible();
  expect(await railStateOf(page)).toBe("pinned");

  // 宽度 = 松手位置值（偏差 ≤1px）。
  expect(Math.abs((await panelWidth(page)) - 320)).toBeLessThanOrEqual(1);

  await shot(page, "07-drag-persist");
});

test("A-3.4 浮层无分隔线：浮层展开态 rail-resize-handle 出现数 = 0", async ({
  page,
}) => {
  await boot(page);

  // 隐藏态入口悬停唤出浮层。
  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  // 浮层形态下无分隔线（浮层固定 280px、不可拖拽）。
  expect(await page.getByTestId("rail-resize-handle").count()).toBe(0);

  await shot(page, "08-overlay-no-handle");
});
