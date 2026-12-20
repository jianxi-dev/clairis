import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/tmp/pane-1220/doc.md",
      "# 标题\n\n正文",
      "doc.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForSelector('[data-testid="outline-btn"]', { timeout: 10000 });
}

test("左栏切换钮让出红绿灯簇：不与绿灯重叠且仍在避让区内", async ({ page }) => {
  await boot(page);
  const boxes = await page.evaluate(() => {
    const left = document
      .querySelector('[data-testid="pane-toggle-left"]')!
      .getBoundingClientRect();
    const reserve = document
      .querySelector('[data-testid="window-controls-reserve"]')!
      .getBoundingClientRect();
    const tab = document.querySelector('[role="tab"]')!.getBoundingClientRect();
    return {
      left: { x: left.x, right: left.right, width: left.width },
      reserve: { x: reserve.x, right: reserve.right, width: reserve.width },
      tabLeft: tab.left,
    };
  });
  // 红绿灯簇实测右缘 69px：图标左缘必须在其右侧（留间隙），并仍在避让区内。
  expect(boxes.left.x).toBeGreaterThanOrEqual(76);
  expect(boxes.left.right).toBeLessThanOrEqual(boxes.reserve.right + 1);
  expect(boxes.reserve.width).toBeGreaterThanOrEqual(100);
  expect(boxes.left.right).toBeLessThanOrEqual(boxes.tabLeft + 1);
});

test("右栏切换钮与更多按钮同排对齐、互不重叠；左右栏都随关爱缩放", async ({
  page,
}) => {
  await boot(page);
  await page.locator('[data-testid="pane-header"]').hover();
  const read = () =>
    page.evaluate(() => {
      const q = (sel: string) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          right: r.right,
          bottom: r.bottom,
          cy: r.y + r.height / 2,
        };
      };
      const right = document.querySelector<HTMLElement>(
        '[data-testid="pane-toggle-right"]',
      )!;
      const left = document.querySelector<HTMLElement>(
        '[data-testid="pane-toggle-left"]',
      )!;
      return {
        left: q('[data-testid="pane-toggle-left"]'),
        right: q('[data-testid="pane-toggle-right"]'),
        menu: q('[data-testid="pane-menu-button"]'),
        full: q('[data-testid="pane-fullscreen"]'),
        outline: q('[data-testid="outline-btn"]'),
        rightInHeader: Boolean(right.closest('[data-testid="pane-header"]')),
        leftInHeader: Boolean(left.closest('[data-testid="pane-header"]')),
        rightCount: document.querySelectorAll(
          '[data-testid="pane-toggle-right"]',
        ).length,
      };
    });

  const normal = await read();
  expect(normal.rightCount).toBe(1);
  expect(normal.rightInHeader).toBe(true);
  expect(normal.leftInHeader).toBe(true);
  expect(normal.menu).not.toBeNull();
  expect(normal.right).not.toBeNull();
  // 同一排；右侧栏切换钮在「更多」按钮右侧，互不重叠。
  expect(Math.abs(normal.right!.cy - normal.menu!.cy)).toBeLessThanOrEqual(2);
  expect(normal.right!.x).toBeGreaterThanOrEqual(normal.menu!.right - 1);
  expect(normal.right!.x).toBeGreaterThan(normal.full!.x);
  expect(normal.right!.right).toBeGreaterThan(normal.menu!.right);

  // 关爱缩放 1.2：左右两个切换钮与外层 chrome 同倍率放大（均在 header 内）。
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--pane-scale-factor", "1.2");
    root.dataset.paneScaleActive = "true";
  });
  await page.waitForTimeout(180);
  const cared = await read();
  expect(cared.right!.w).toBeGreaterThan(normal.right!.w + 2);
  expect(cared.left!.w).toBeGreaterThan(normal.left!.w + 2);
  expect(cared.right!.x).toBeGreaterThanOrEqual(cared.menu!.right - 1);
  expect(cared.right!.x).toBeGreaterThan(cared.full!.x);
  expect(Math.abs(cared.right!.cy - cared.menu!.cy)).toBeLessThanOrEqual(3);
});

test("更多菜单在大纲按钮之上，不被大纲按钮穿透覆盖", async ({ page }) => {
  await boot(page);
  await page.locator('[data-testid="pane-menu-button"]').click();
  const menu = page.locator('[data-testid="pane-menu"]');
  await expect(menu).toBeVisible();
  const top = await page.evaluate(() => {
    const outline = document
      .querySelector('[data-testid="outline-btn"]')!
      .getBoundingClientRect();
    const hit = document.elementFromPoint(
      outline.x + outline.width / 2,
      outline.y + outline.height / 2,
    );
    return {
      inMenu: Boolean(hit?.closest('[data-testid="pane-menu"]')),
      hitOutline: Boolean(hit?.closest('[data-testid="outline-btn"]')),
    };
  });
  expect(top.inMenu).toBe(true);
  expect(top.hitOutline).toBe(false);
});

test("右栏切换钮默认恒显，左右边栏切换钮无悬浮信息提示（title）", async ({
  page,
}) => {
  await boot(page);
  // 不 hover 顶栏，直接读取初始状态：右栏图标必须已经显示。
  const initial = await page.evaluate(() => {
    const right = document.querySelector<HTMLElement>(
      '[data-testid="pane-toggle-right"]',
    );
    const left = document.querySelector<HTMLElement>(
      '[data-testid="pane-toggle-left"]',
    );
    if (!right || !left) return null;
    const rs = getComputedStyle(right);
    const rr = right.getBoundingClientRect();
    const ls = getComputedStyle(left);
    const lr = left.getBoundingClientRect();
    return {
      right: {
        display: rs.display,
        visibility: rs.visibility,
        opacity: rs.opacity,
        w: rr.width,
        h: rr.height,
        title: right.getAttribute("title"),
        ariaLabel: right.getAttribute("aria-label"),
        inActions: Boolean(right.closest(".pane-actions")),
      },
      left: {
        display: ls.display,
        visibility: ls.visibility,
        opacity: ls.opacity,
        w: lr.width,
        h: lr.height,
        title: left.getAttribute("title"),
        ariaLabel: left.getAttribute("aria-label"),
      },
    };
  });
  expect(initial).not.toBeNull();
  expect(["flex", "inline-flex"]).toContain(initial!.right.display);
  expect(initial!.right.visibility).toBe("visible");
  expect(initial!.right.opacity).toBe("1");
  expect(initial!.right.w).toBeGreaterThan(0);
  expect(initial!.right.h).toBeGreaterThan(0);
  expect(initial!.right.inActions).toBe(false);
  expect(initial!.left.w).toBeGreaterThan(0);
  expect(initial!.left.visibility).toBe("visible");
  expect(initial!.left.opacity).toBe("1");

  // title 会触发全局 TooltipLayer 悬浮信息提示：左右边栏图标都不得带 title。
  expect(initial!.right.title).toBeNull();
  expect(initial!.left.title).toBeNull();
  expect(initial!.right.ariaLabel).toBeTruthy();
  expect(initial!.left.ariaLabel).toBeTruthy();

  await page.locator('[data-testid="pane-toggle-right"]').hover();
  await page.waitForTimeout(700);
  await expect(page.locator(".app-tip")).toHaveCount(0);
});

test("分屏一侧被拖到 0 宽：右栏/左栏图标仍留在可见 pane 顶栏，不消失", async ({
  page,
}) => {
  await boot(page);
  const state = await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    const store = w.__biaoyue_store__.getState();
    store.splitPane("row");
    const root = w.__biaoyue_store__.getState().paneRoot as {
      id?: string;
      type?: string;
    };
    const branchId = root.id as string;
    w.__biaoyue_store__.getState().setPaneRatio(branchId, 1);
    return { branchId };
  });
  expect(state.branchId).toBeTruthy();
  await page.waitForTimeout(250);

  const check = await page.evaluate(() => {
    const read = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const pane = el.closest<HTMLElement>("[data-pane-id]");
      return {
        visible: getComputedStyle(el).visibility,
        opacity: getComputedStyle(el).opacity,
        w: r.width,
        h: r.height,
        right: r.right,
        paneW: pane ? pane.getBoundingClientRect().width : 0,
      };
    };
    return {
      rightCount: document.querySelectorAll('[data-testid="pane-toggle-right"]')
        .length,
      leftCount: document.querySelectorAll('[data-testid="pane-toggle-left"]')
        .length,
      right: read('[data-testid="pane-toggle-right"]'),
      left: read('[data-testid="pane-toggle-left"]'),
    };
  });
  expect(check.rightCount).toBe(1);
  expect(check.leftCount).toBe(1);
  expect(check.right).not.toBeNull();
  expect(check.left).not.toBeNull();
  // 图标不能落在被拖成 0 宽的隐藏 pane（之前根因：topRight 指向零宽 leaf）。
  expect(check.right!.paneW).toBeGreaterThan(100);
  expect(check.left!.paneW).toBeGreaterThan(100);
  expect(check.right!.w).toBeGreaterThan(0);
  expect(check.right!.right).toBeLessThanOrEqual(1200);
  expect(check.right!.opacity).toBe("1");
  // 收起态分隔条不能把命中区扩进可见格右缘的滚动条：拖滚动条不应改 pane 宽。
  const edge = await page.evaluate(() => {
    const sc = document.querySelector<HTMLElement>(".cm-scroller")!;
    const r = sc.getBoundingClientRect();
    const x = r.right - 4;
    const hit = document.elementFromPoint(x, r.top + 120);
    const divider = document.querySelector<HTMLElement>(
      '[data-testid="pane-divider"]',
    );
    return {
      x,
      y: r.top + 120,
      hitDivider: Boolean(hit?.closest('[data-testid="pane-divider"]')),
      collapsed: divider?.dataset.collapsed ?? null,
      dividerLeft: divider?.getBoundingClientRect().left ?? 0,
      scrollerRight: r.right,
    };
  });
  expect(edge.collapsed).toBe("true");
  expect(edge.dividerLeft).toBeGreaterThanOrEqual(edge.scrollerRight - 1);
  expect(edge.hitDivider).toBe(false);
  // 0 宽折叠态仍保留可见细分割线（不因收窄命中区而隐藏）。
  const paint = await page.evaluate(() => {
    const divider = document.querySelector<HTMLElement>(
      '[data-testid="pane-divider"]',
    )!;
    return {
      background: getComputedStyle(divider).backgroundColor,
      width: divider.getBoundingClientRect().width,
    };
  });
  expect(paint.width).toBeGreaterThan(0);
  expect(paint.background).not.toBe("rgba(0, 0, 0, 0)");
  const ratioBefore = await page.evaluate(
    () =>
      (window as unknown as Record<string, any>).__biaoyue_store__.getState()
        .paneRoot.ratio,
  );
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y + 160, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const ratioAfter = await page.evaluate(
    () =>
      (window as unknown as Record<string, any>).__biaoyue_store__.getState()
        .paneRoot.ratio,
  );
  expect(ratioAfter).toBe(ratioBefore);

  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
});

test("拖动/滚动滚动条期间隐藏大纲入口，停稳后恢复", async ({ page }) => {
  await boot(page);
  const longDoc = Array.from(
    { length: 80 },
    (_, i) => `## 第 ${i + 1} 节\n\n这是用于撑出滚动条的正文。`,
  ).join("\n\n");
  await page.evaluate((doc) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/pane-1220/long.md", doc, "long.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  }, longDoc);
  await page.waitForSelector('[data-testid="outline-btn"]', { timeout: 10000 });

  const wrap = page.locator('[data-testid="outline-wrap"]');
  await wrap.hover();
  await expect(page.locator('[data-testid="outline-menu"]')).toBeVisible();

  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    scroller.scrollTop = 400;
    scroller.dispatchEvent(new Event("scroll"));
  });
  await expect(wrap).toHaveAttribute("data-scrolling", "true");
  await expect(page.locator('[data-testid="outline-menu"]')).toHaveCount(0);
  await expect
    .poll(() => wrap.evaluate((el) => getComputedStyle(el).opacity), {
      timeout: 1000,
    })
    .toBe("0");

  await expect
    .poll(async () => wrap.getAttribute("data-scrolling"), { timeout: 2500 })
    .toBeNull();
  await expect
    .poll(() => wrap.evaluate((el) => getComputedStyle(el).opacity), {
      timeout: 1500,
    })
    .toBe("1");
});

test("分栏拖到 0 宽再拖出：分隔条始终 4px 视觉宽，不变粗", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const st = (
      window as unknown as Record<string, any>
    ).__biaoyue_store__.getState();
    st.splitPane("row");
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .focusPane("main");
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .splitPane("col");
  });
  await page.waitForTimeout(300);
  const vertical = page.locator(".pane-divider-h");
  await expect(vertical).toHaveCount(1);

  const measure = () =>
    vertical.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        width: r.width,
        flexGrow: cs.flexGrow,
        flexShrink: cs.flexShrink,
        flexBasis: cs.flexBasis,
      };
    });

  const initial = await measure();
  expect(initial.width).toBeCloseTo(4, 1);

  // 拖到右侧 0 宽（折叠）。
  let box = (await vertical.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(900, box.y + 200, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, any>).__biaoyue_store__.getState()
          .paneRoot.ratio,
    ),
  ).toBe(1);
  expect((await measure()).width).toBeCloseTo(4, 1);

  // 再从折叠状态拖出；分隔条不得变粗、不得被 flex 拉伸。
  box = (await vertical.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(450, box.y + 200, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const after = await measure();
  expect(after.width).toBeCloseTo(4, 1);
  expect(after.flexGrow).toBe("0");
  expect(after.flexShrink).toBe("0");
  expect(after.flexBasis).toBe("4px");
});

test("嵌套分栏一侧 0 宽时父子相邻分隔条不叠加成 8px 粗线", async ({ page }) => {
  await boot(page);
  const ids = await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    const st = w.__biaoyue_store__.getState();
    st.splitPane("row");
    let root = w.__biaoyue_store__.getState().paneRoot as any;
    const rightId = root.children[1].id as string;
    w.__biaoyue_store__.getState().focusPane(rightId);
    w.__biaoyue_store__.getState().splitPane("row");
    root = w.__biaoyue_store__.getState().paneRoot as any;
    const nestedId = root.children[1].id as string;
    // 右侧子分支把左格拖到 0 宽：子分隔条贴到父分隔条右缘。
    w.__biaoyue_store__.getState().setPaneRatio(nestedId, 0);
    return { rootId: root.id as string, nestedId };
  });
  await page.waitForTimeout(250);
  const state = await page.evaluate(() => {
    const vis = [...document.querySelectorAll<HTMLElement>(".pane-divider-h")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, right: r.right, width: r.width };
      });
    return {
      visible: vis,
      ratio: (
        window as unknown as Record<string, any>
      ).__biaoyue_store__.getState().paneRoot.children[1].ratio,
    };
  });
  expect(state.ratio).toBe(0);
  expect(state.visible).toHaveLength(1);
  expect(state.visible[0].width).toBeCloseTo(4, 1);
  expect(state.visible[0].right).toBeLessThanOrEqual(900);
  expect(ids.rootId).not.toBe(ids.nestedId);

  // 拖出后子分隔条恢复，两者各自 4px 且不再相邻重叠。
  await page.evaluate(({ nestedId }) => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setPaneRatio(nestedId, 0.5);
  }, ids);
  await page.waitForTimeout(200);
  const restored = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".pane-divider-h")].map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, right: r.right, width: r.width };
    }),
  );
  expect(restored).toHaveLength(2);
  for (const d of restored) expect(d.width).toBeCloseTo(4, 1);
  expect(restored[0].right).toBeLessThanOrEqual(restored[1].x + 1);
});
