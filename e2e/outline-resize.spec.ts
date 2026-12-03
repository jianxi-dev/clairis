import { test, expect, type Page } from "@playwright/test";

/**
 * #1989（editor-surface-batch26 / 1.1）：大纲面板可拖拽宽高 + 随窗格自适应 + 内容完整滚动。
 *
 * 几何契约：
 * - 右缘 / 下缘 / 右下角把手拖拽 → 面板计算宽 / 高随之变化；
 * - 窗格调矮后 max-height ≤ 窗格可用高，列表 scrollHeight > clientHeight（可完整滚动）；
 * - 重开回默认尺寸（会话内，无残留）。
 */

const APP_URL = "/";

const DOC = [
  "# 第一章",
  "",
  ...Array.from({ length: 30 }, (_, i) => `段落 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
  "## 第二节",
  "",
  ...Array.from({ length: 30 }, (_, i) => `尾段 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
  "### 小节 A",
  "",
  "结尾。",
  "",
  // 追加足够多的标题，保证窗格变矮时列表内容溢出、可完整滚动。
  ...Array.from({ length: 20 }, (_, i) => [`## 附${i + 1}节`, "", `附文${i + 1}。`, ""]).flat(),
].join("\n");

async function boot(page: Page, doc: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-resize.md",
      body,
      "outline-resize.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, doc);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 内容较少的文档：默认高度未达上限，便于验证拖高生效。 */
const SMALL_DOC = [
  "# 第一章",
  "",
  "正文。",
  "",
  "## 第二节",
  "",
  "更多。",
  "",
  "### 小节 A",
  "",
  "结尾。",
  "",
].join("\n");

/** 打开面板（点击图钉，稳定展开）。 */
async function openPanel(page: Page) {
  const btn = page.locator('[data-testid="outline-btn"]');
  await btn.click();
  const menu = page.locator('[data-testid="outline-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** 读面板计算尺寸。 */
function panelSize(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
}

/** 读面板所在窗格（.biaoyue-outline 的父级，即 ContentArea 根）的可用高度。 */
function paneHeight(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const pane = (el.closest(".biaoyue-outline") as HTMLElement | null)
      ?.parentElement as HTMLElement | null;
    return pane ? pane.getBoundingClientRect().height : 0;
  });
}

/** 读面板所在窗格的左缘 x（西缘拖拽钳制不越此界）。 */
function paneLeft(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const pane = (el.closest(".biaoyue-outline") as HTMLElement | null)
      ?.parentElement as HTMLElement | null;
    return pane ? pane.getBoundingClientRect().left : 0;
  });
}

/** 读面板左缘 x。 */
function panelLeft(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => el.getBoundingClientRect().left);
}

test.describe("大纲面板拖拽缩放（#1989）", () => {
  test("拖右缘改宽", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-e"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 80, hb.y + hb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();

    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(before.w + 40);
  });

  test("拖下缘改高", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-s"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("下缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 80, {
      steps: 5,
    });
    await page.mouse.up();

    await expect
      .poll(async () => (await panelSize(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 40);
  });

  test("拖右下角同时改宽高", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-se"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右下角把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      hb.x + hb.width / 2 + 60,
      hb.y + hb.height / 2 + 60,
      { steps: 5 },
    );
    await page.mouse.up();

    const after = await panelSize(menu);
    expect(after.w).toBeGreaterThan(before.w + 30);
    expect(after.h).toBeGreaterThan(before.h + 30);
  });

  test("窗格调矮：max-height ≤ 窗格可用高且列表可完整滚动", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);

    // 把浏览器视口调矮，窗格随之变矮。
    await page.setViewportSize({ width: 1200, height: 360 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(340);

    const pane = await paneHeight(menu);
    const maxH = await menu.evaluate(
      (el) => parseFloat(getComputedStyle(el).maxHeight),
    );
    // 面板最大显示高度不得超过窗格可用高度（留边距）。
    expect(maxH).toBeLessThanOrEqual(pane);
    expect(maxH).toBeGreaterThan(0);

    // 列表可滚动：内容高度 > 可视高度，且能滚到底部条目。
    const list = menu.locator(".biaoyue-outline-list");
    await expect(list).toBeVisible();
    const metrics = await list.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const scrolled = await list.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
  });

  /** 面板内是否出现选区（#2016）：选区锚点落在面板内且非折叠即视为误选。 */
  function panelSelection(menu: ReturnType<Page["locator"]>) {
    return menu.evaluate((el) => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return { collapsed: true, inside: false };
      const anchor = sel.anchorNode;
      return {
        collapsed: false,
        inside: Boolean(anchor && el.contains(anchor)),
      };
    });
  }

  /**
   * 在元素内制造确定性选区（#2016）：取第一个足够长的文本节点按字符偏移选中。
   * 用于区分「user-select 被抑制」与「指针拖选根本没生效」。
   */
  function selectInside(menu: ReturnType<Page["locator"]>) {
    return menu.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text | null;
      while (node && (node.textContent?.length ?? 0) < 4) {
        node = walker.nextNode() as Text | null;
      }
      if (!node) throw new Error("面板内没有足够长的文本节点");
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(4, node.textContent?.length ?? 0));
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      return { collapsed: sel?.isCollapsed ?? true };
    });
  }

  test("拖拽缩放手柄期间面板内无选区，松手恢复可选（#2016）", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);

    // 前置对照：面板文字默认可选（否则后面的「无选区」证明不了抑制生效）。
    expect(await selectInside(menu)).toEqual({ collapsed: false });
    await page.evaluate(() => window.getSelection()?.removeAllRanges());

    const handle = page.locator('[data-testid="outline-resize-se"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右下角把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    // 拖拽路径扫过列表文字：分多步移动，模拟真实拖选轨迹。
    await page.mouse.move(
      hb.x + hb.width / 2 + 40,
      hb.y + hb.height / 2 + 40,
      { steps: 6 },
    );
    expect(await panelSelection(menu)).toEqual({
      collapsed: true,
      inside: false,
    });

    await page.mouse.up();
    // 松手后 user-select 恢复：同一文本节点可再被选中。
    expect(await selectInside(menu)).toEqual({ collapsed: false });
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
  });

  test("重开回默认尺寸（会话内无残留）", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const initial = await panelSize(menu);

    // 拖右缘放大。
    const handle = page.locator('[data-testid="outline-resize-e"]');
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右缘把手无边界");
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 70, hb.y + hb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(initial.w + 30);

    // 关闭（Esc）后重开：宽度沿用拖拽后的值（batch28 / B.1 起持久化）。
    const resized = (await panelSize(menu)).w;
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    const reopened = await openPanel(page);
    const fresh = await panelSize(reopened);
    expect(Math.abs(fresh.w - resized)).toBeLessThanOrEqual(1);
  });
});

test.describe("大纲拖拽高度生效 + w/sw 把手（#2022 / batch27 A.1）", () => {
  /** 拖下缘把面板拉高到超过默认 420 上限，高度随拖拽增大且不被压回。 */
  test("拖下缘拉高超 420 不被压回（高度随拖拽增大）", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);
    const pane = await paneHeight(menu);
    // 默认态上限 420；窗格远高于此，拖高应能突破 420。
    expect(pane).toBeGreaterThan(500);

    const handle = page.locator('[data-testid="outline-resize-s"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("下缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    // 向下拖到接近窗格底（超过 420 的量）。
    await page.mouse.move(
      hb.x + hb.width / 2,
      hb.y + hb.height / 2 + Math.max(200, pane - before.h - 20),
      { steps: 8 },
    );
    await page.mouse.up();

    const after = await panelSize(menu);
    expect(after.h).toBeGreaterThan(420);
    expect(after.h).toBeGreaterThan(before.h + 100);
    // 拖拽态上限 = 窗格可用高，不得溢出窗格。
    expect(after.h).toBeLessThanOrEqual(pane);
  });

  test("拖左缘面板左移变宽、右缘锚死且不越窗格左界", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);
    const beforeLeft = await panelLeft(menu);
    const paneL = await paneLeft(menu);

    const handle = page.locator('[data-testid="outline-resize-w"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("左缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    // 向左拖：左缘跟随指针左移、宽度增大（右缘锚死）。
    await page.mouse.move(hb.x + hb.width / 2 - 80, hb.y + hb.height / 2, {
      steps: 6,
    });
    await page.mouse.up();

    const after = await panelSize(menu);
    const afterLeft = await panelLeft(menu);
    expect(after.w).toBeGreaterThan(before.w + 40);
    expect(afterLeft).toBeLessThan(beforeLeft - 40);
    // 右缘锚死：右缘坐标基本不变。
    expect(Math.abs(afterLeft + after.w - (beforeLeft + before.w))).toBeLessThanOrEqual(2);
    // 不越窗格左界。
    expect(afterLeft).toBeGreaterThanOrEqual(paneL - 1);
  });

  test("拖左下角面板左移变宽变高且不越窗格左界", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);
    const beforeLeft = await panelLeft(menu);
    const paneL = await paneLeft(menu);

    const handle = page.locator('[data-testid="outline-resize-sw"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("左下角把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      hb.x + hb.width / 2 - 70,
      hb.y + hb.height / 2 + 70,
      { steps: 6 },
    );
    await page.mouse.up();

    const after = await panelSize(menu);
    const afterLeft = await panelLeft(menu);
    expect(after.w).toBeGreaterThan(before.w + 30);
    expect(after.h).toBeGreaterThan(before.h + 30);
    expect(afterLeft).toBeLessThan(beforeLeft - 30);
    expect(afterLeft).toBeGreaterThanOrEqual(paneL - 1);
  });

  test("w/sw 拖拽后重开回默认尺寸（w/h/x 均无残留）", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const initial = await panelSize(menu);
    const initialRight = (await panelLeft(menu)) + initial.w;

    // 拖左缘放大。
    const wHandle = page.locator('[data-testid="outline-resize-w"]');
    const wb = await wHandle.boundingBox();
    if (!wb) throw new Error("左缘把手无边界");
    await page.mouse.move(wb.x + wb.width / 2, wb.y + wb.height / 2);
    await page.mouse.down();
    await page.mouse.move(wb.x + wb.width / 2 - 60, wb.y + wb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(initial.w + 25);

    // 关闭（Esc）后重开：宽度沿用拖拽后的值；右缘锚死（x 偏移不持久，回到贴右缘）。
    const resized = (await panelSize(menu)).w;
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    const reopened = await openPanel(page);
    const fresh = await panelSize(reopened);
    const freshRight = (await panelLeft(reopened)) + fresh.w;
    expect(Math.abs(fresh.w - resized)).toBeLessThanOrEqual(1);
    expect(Math.abs(freshRight - initialRight)).toBeLessThanOrEqual(1);
  });
});

test.describe("大纲尺寸落配置持久化（batch28 / B.1）", () => {
  /** 读持久化配置里的 outlineW / outlineMaxH（mock 落 localStorage）。 */
  function storedOutline(page: Page) {
    return page.evaluate(() => {
      const raw = localStorage.getItem("__mock_config");
      if (!raw) return { outlineW: undefined, outlineMaxH: undefined };
      const cfg = JSON.parse(raw) as Record<string, unknown>;
      return {
        outlineW: typeof cfg.outlineW === "number" ? cfg.outlineW : undefined,
        outlineMaxH:
          typeof cfg.outlineMaxH === "number" ? cfg.outlineMaxH : undefined,
      };
    });
  }

  /** 拖右缘改宽（落定即写配置）。 */
  async function dragWidth(page: Page, delta: number) {
    const handle = page.locator('[data-testid="outline-resize-e"]');
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右缘把手无边界");
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + delta, hb.y + hb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
  }

  /** 拖下缘改高（落定即写配置）。 */
  async function dragHeight(page: Page, delta: number) {
    const handle = page.locator('[data-testid="outline-resize-s"]');
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("下缘把手无边界");
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + delta, {
      steps: 5,
    });
    await page.mouse.up();
  }

  test("拖宽 / 拖高落盘，重载后沿用保存值", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    await dragWidth(page, 80);
    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(before.w + 40);
    await dragHeight(page, 120);
    await expect
      .poll(async () => (await panelSize(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 60);

    // 拖拽落定 → scheduleSave 防抖 500ms 后落盘。
    await expect
      .poll(async () => (await storedOutline(page)).outlineW, { timeout: 4000 })
      .toBeGreaterThan(before.w + 40);
    const stored = await storedOutline(page);
    expect(stored.outlineMaxH).toBeGreaterThan(before.h + 60);

    // 重载后 mock 的 load_config 从 localStorage 回读保存档，宽度沿用。
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
    await page.evaluate((body) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/outline-resize.md",
        body,
        "outline-resize.md",
      );
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    }, SMALL_DOC);
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);
    const reopened = await openPanel(page);
    const fresh = await panelSize(reopened);
    expect(Math.abs(fresh.w - (stored.outlineW as number))).toBeLessThanOrEqual(1);
    expect(fresh.w).not.toBe(240);
  });

  test("拖高落盘后重载：高度上限沿用（内容多于上限时贴上限）", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    // 用内容较多的 DOC：拖高到超过默认 420 后落盘。
    await dragHeight(page, 160);
    await expect
      .poll(async () => (await panelSize(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(420);
    await expect
      .poll(async () => (await storedOutline(page)).outlineMaxH, { timeout: 4000 })
      .toBeGreaterThan(420);
    const stored = await storedOutline(page);

    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
    await page.evaluate((body) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/outline-resize.md",
        body,
        "outline-resize.md",
      );
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    }, DOC);
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);
    const reopened = await openPanel(page);
    const maxH = await reopened.evaluate(
      (el) => parseFloat(getComputedStyle(el).maxHeight),
    );
    expect(Math.abs(maxH - (stored.outlineMaxH as number))).toBeLessThanOrEqual(1);
    expect(maxH).toBeGreaterThan(420);
  });

  test("内容不足时按保存上限收缩（无空壳）", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    // 拖高到 300 后落盘，再换一份内容更少的文档：高度应收缩到内容高（< 300）。
    await dragHeight(page, 120);
    await expect
      .poll(async () => (await panelSize(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 60);
    await expect
      .poll(async () => (await storedOutline(page)).outlineMaxH, { timeout: 4000 })
      .toBeGreaterThan(before.h + 60);

    const tiny = ["# 唯一标题", "", "正文。", ""].join("\n");
    await page.evaluate((body) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__("/tmp/outline-tiny.md", body, "outline-tiny.md");
      win.__biaoyue_store__.getState().setEditorMode("edit");
    }, tiny);
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    const reopened = await openPanel(page);
    const h = (await panelSize(reopened)).h;
    const stored = await storedOutline(page);
    expect(h).toBeLessThan((stored.outlineMaxH as number) - 20);
    expect(h).toBeGreaterThan(0);
  });

  test("窄窗：保存的宽度不横向溢出窗格", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    await dragWidth(page, 120);
    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(300);
    await expect
      .poll(async () => (await storedOutline(page)).outlineW, { timeout: 4000 })
      .toBeGreaterThan(300);

    // 视口收窄后重载：面板右缘不得越过窗格右缘。
    await page.setViewportSize({ width: 520, height: 700 });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
    await page.evaluate((body) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(
        "/tmp/outline-resize.md",
        body,
        "outline-resize.md",
      );
      win.__biaoyue_store__.getState().setEditorMode("edit");
    }, SMALL_DOC);
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);
    const reopened = await openPanel(page);
    const geo = await reopened.evaluate((el) => {
      const root = el.closest(".biaoyue-outline") as HTMLElement | null;
      const pane = root?.parentElement as HTMLElement | null;
      const r = el.getBoundingClientRect();
      const p = pane?.getBoundingClientRect();
      return { right: r.right, paneRight: p?.right ?? null, w: r.width };
    });
    expect(geo.paneRight).not.toBeNull();
    expect(geo.right).toBeLessThanOrEqual((geo.paneRight as number) + 1);
  });

  test("缺省配置（老用户）：宽度 240、高度上限 420，行为与现状一致", async ({
    page,
  }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const size = await panelSize(menu);
    expect(Math.abs(size.w - 240)).toBeLessThanOrEqual(1);
    const maxH = await menu.evaluate(
      (el) => parseFloat(getComputedStyle(el).maxHeight),
    );
    expect(maxH).toBeLessThanOrEqual(420);
    expect(maxH).toBeGreaterThan(0);
    // 未拖拽不落盘新字段。
    const stored = await storedOutline(page);
    expect(stored.outlineW ?? null).toBeNull();
    expect(stored.outlineMaxH ?? null).toBeNull();
  });
});
