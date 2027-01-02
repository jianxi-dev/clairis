import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3525");
mkdirSync(ART, { recursive: true });

async function bootEditor(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(
      "/Users/test/sample-fidelity.drawio",
      "",
      "sample-fidelity.drawio",
    );
  });
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(
    frame.locator(".geDiagramContainer, .geBackground").first(),
  ).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1000);
  return frame;
}

test("drawio 左侧栏二轮反馈：便笺本置顶、三图标小型灰色与搜索清除原位（R-1/R-2）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  const info = await frame.locator("body").evaluate(() => {
    const tiles = Array.from(
      document.querySelectorAll(".biaoyue-cat-tile"),
    ).map((e) => e.getAttribute("aria-label") ?? "");
    const titles = Array.from(document.querySelectorAll(".geTitle")).map(
      (e) => (e as HTMLElement & { _paletteId?: string })._paletteId ?? "",
    );
    const actions = Array.from(
      document.querySelectorAll(".biaoyue-sidebar-action"),
    ).map((e) => {
      const btn = e as HTMLElement;
      const svg = btn.querySelector("svg") as SVGElement;
      const r = btn.getBoundingClientRect();
      const sr = svg.getBoundingClientRect();
      const color = getComputedStyle(btn).color;
      const rgb = (color.match(/\d+/g) ?? []).slice(0, 3).map(Number);
      return {
        title: btn.getAttribute("title") ?? "",
        w: r.width,
        h: r.height,
        sw: sr.width,
        sh: sr.height,
        path: svg.querySelector("path")?.getAttribute("d") ?? "",
        gray:
          Math.max(...rgb) - Math.min(...rgb) <= 16 &&
          Math.min(...rgb) >= 60 &&
          Math.max(...rgb) <= 190,
      };
    });
    const input = document.querySelector("#geOmniSearch") as HTMLInputElement;
    const row = input.parentElement as HTMLElement;
    const img = row.querySelector("img.geAdaptiveAsset") as HTMLElement;
    const acts = row.querySelector(".biaoyue-search-actions") as HTMLElement;
    const ir = input.getBoundingClientRect();
    const mr = img.getBoundingClientRect();
    const ar = acts.getBoundingClientRect();
    return {
      tiles,
      titles,
      actions,
      inputRight: ir.right,
      imgLeft: mr.left,
      imgRight: mr.right,
      imgW: mr.width,
      imgH: mr.height,
      imgRightOfInput: mr.right > ir.left + ir.width / 2,
      imgInsideInput: mr.right <= ir.right + 1 && mr.left >= ir.left,
      imgBeforeActions: mr.right <= ar.left + 1,
      imgPointerEvents: getComputedStyle(img).pointerEvents,
      expandedCount: document.querySelectorAll(
        '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
      ).length,
      catBarCount: document.querySelectorAll(".biaoyue-cat-bar").length,
    };
  });

  // 便笺本默认第一位（磁贴与瀑布 DOM 顺序一致）；无独占分类返回条
  expect(info.tiles[0]).toBe("便笺本");
  expect(info.titles[0]).toBe("L.scratchpad");
  expect(info.catBarCount).toBe(0);

  // 双图标：折叠/展开单状态切换（上下三角）+ 更多图形；22px/14px、默认灰
  expect(info.actions.map((a) => a.title)).toEqual(["折叠所有", "更多图形"]);
  for (const action of info.actions) {
    expect(action.w).toBe(22);
    expect(action.h).toBe(22);
    expect(action.sw).toBe(14);
    expect(action.sh).toBe(14);
    expect(action.gray, `图标 ${action.title} 默认应为灰色`).toBe(true);
  }
  expect(info.actions[0].path).toBe("M8 4l5 8H3z");
  expect(info.actions[1].path).toBe("M12 5v14M5 12h14");

  // 原生搜索/清除图标位于输入右侧原位，在三图标之前且可点击
  expect(info.imgRightOfInput).toBe(true);
  expect(info.imgInsideInput).toBe(true);
  expect(info.imgBeforeActions).toBe(true);
  expect(info.imgW).toBe(14);
  expect(info.imgH).toBe(14);
  expect(info.imgPointerEvents).toBe("auto");
  await page.screenshot({ path: `${ART}/01-default-tiles-icons.png` });

  const input = frame.locator("#geOmniSearch");
  await input.fill("矩形");
  await input.press("Enter");
  await page.waitForTimeout(900);
  const searching = await frame.locator("body").evaluate(() => ({
    searching: document.querySelector(".biaoyue-searching") !== null,
    imgTitle:
      document
        .querySelector(".geSearchSidebar img.geAdaptiveAsset")
        ?.getAttribute("title") ?? "",
    resultCount: document.querySelectorAll(".geSearchSidebar .geItem").length,
  }));
  expect(searching.searching).toBe(true);
  expect(searching.resultCount).toBeGreaterThan(0);
  expect(searching.imgTitle).toBe("重置");
  await page.screenshot({ path: `${ART}/02-search-clear.png` });

  await frame
    .locator(".geSearchSidebar > div:first-child > img.geAdaptiveAsset")
    .click();
  await page.waitForTimeout(500);
  const cleared = await frame.locator("body").evaluate(() => ({
    value: (document.querySelector("#geOmniSearch") as HTMLInputElement).value,
    searching: document.querySelector(".biaoyue-searching") !== null,
    tilesVisible:
      (document.querySelector(".biaoyue-cat-tiles") as HTMLElement)
        .offsetParent !== null,
    expandedCount: document.querySelectorAll(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ).length,
    imgTitle:
      document
        .querySelector(".geSearchSidebar img.geAdaptiveAsset")
        ?.getAttribute("title") ?? "",
  }));
  expect(cleared.value).toBe("");
  expect(cleared.searching).toBe(false);
  expect(cleared.tilesVisible).toBe(true);
  expect(cleared.expandedCount).toBe(info.expandedCount);
  expect(cleared.imgTitle).toBe("搜索");
});

test("drawio 左侧栏二轮反馈：磁贴常驻多分类展开、磁贴层折叠/展开与标题对称（R-1）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  const tileCount = await frame.locator(".biaoyue-cat-tile").count();
  expect(tileCount).toBeGreaterThanOrEqual(8);

  // 磁贴页直接折叠所有（无需进入独占分类）
  await frame.locator('.biaoyue-sidebar-action[title="折叠所有"]').click();
  await page.waitForTimeout(700);
  const collapsed = await frame.locator("body").evaluate(() => ({
    expanded: document.querySelectorAll(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ).length,
    tilesVisible:
      (document.querySelector(".biaoyue-cat-tiles") as HTMLElement)
        .offsetParent !== null,
  }));
  expect(collapsed.expanded).toBe(0);
  expect(collapsed.tilesVisible).toBe(true);
  const collapsedToggle = frame.locator(
    '.biaoyue-sidebar-action[title="展开所有"]',
  );
  await expect(collapsedToggle).toHaveAttribute(
    "data-biaoyue-state",
    "collapsed",
  );
  await expect(collapsedToggle.locator("path")).toHaveAttribute(
    "d",
    "M8 12L3 4h10z",
  );
  await page.screenshot({ path: `${ART}/03-collapsed-in-tile-view.png` });

  // 磁贴页直接展开所有
  await frame.locator('.biaoyue-sidebar-action[title="展开所有"]').click();
  await page.waitForTimeout(1200);
  const expandedAll = await frame.locator("body").evaluate(() => ({
    expanded: document.querySelectorAll(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ).length,
    tilesExpanded: document.querySelectorAll(
      '.biaoyue-cat-tile[aria-expanded="true"]',
    ).length,
    tilesVisible:
      (document.querySelector(".biaoyue-cat-tiles") as HTMLElement)
        .offsetParent !== null,
  }));
  expect(expandedAll.expanded).toBeGreaterThanOrEqual(tileCount);
  expect(expandedAll.tilesExpanded).toBeGreaterThanOrEqual(tileCount);
  expect(expandedAll.tilesVisible).toBe(true);
  const expandedToggle = frame.locator(
    '.biaoyue-sidebar-action[title="折叠所有"]',
  );
  await expect(expandedToggle).toHaveAttribute(
    "data-biaoyue-state",
    "expanded",
  );
  await expect(expandedToggle.locator("path")).toHaveAttribute(
    "d",
    "M8 4l5 8H3z",
  );

  // 先收起全部，再验证多分类同时展开
  await frame.locator('.biaoyue-sidebar-action[title="折叠所有"]').click();
  await page.waitForTimeout(700);
  await frame.locator('.biaoyue-cat-tile[aria-label="基本"]').click();
  await page.waitForTimeout(500);
  await frame.locator('.biaoyue-cat-tile[aria-label="流程图"]').click();
  await page.waitForTimeout(700);
  const multi = await frame.locator("body").evaluate(() => ({
    tilesVisible:
      (document.querySelector(".biaoyue-cat-tiles") as HTMLElement)
        .offsetParent !== null,
    expandedKeys: Array.from(
      document.querySelectorAll(
        '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
      ),
    ).map((e) => e.getAttribute("data-biaoyue-key")),
    expandedTiles: Array.from(
      document.querySelectorAll('.biaoyue-cat-tile[aria-expanded="true"]'),
    ).map((e) => e.getAttribute("aria-label")),
  }));
  expect(multi.tilesVisible).toBe(true);
  expect(multi.expandedKeys).toEqual(
    expect.arrayContaining(["basic", "flowchart"]),
  );
  expect(multi.expandedTiles).toEqual(
    expect.arrayContaining(["基本", "流程图"]),
  );
  await page.screenshot({ path: `${ART}/04-multi-expanded.png` });

  // 再次点击磁贴收起该分类，另一分类仍保持展开
  await frame.locator('.biaoyue-cat-tile[aria-label="基本"]').click();
  await page.waitForTimeout(400);
  await expect(
    frame.locator('.biaoyue-palette-wrap[data-biaoyue-key="basic"]'),
  ).toHaveAttribute("data-biaoyue-expanded", "0");
  await expect(
    frame.locator('.biaoyue-palette-wrap[data-biaoyue-key="flowchart"]'),
  ).toHaveAttribute("data-biaoyue-expanded", "1");

  // 瀑布标题折叠/展开与磁贴 aria-expanded 双向同步
  const flowTitle = frame.locator(
    '.biaoyue-palette-title[data-biaoyue-key="flowchart"]',
  );
  await flowTitle.click();
  await page.waitForTimeout(400);
  await expect(
    frame.locator('.biaoyue-cat-tile[aria-label="流程图"]'),
  ).toHaveAttribute("aria-expanded", "false");
  await frame.locator('.biaoyue-cat-tile[aria-label="流程图"]').click();
  await page.waitForTimeout(400);
  await expect(
    frame.locator('.biaoyue-cat-tile[aria-label="流程图"]'),
  ).toHaveAttribute("aria-expanded", "true");
});

test("drawio 左侧栏二轮反馈：磁贴拖拽排序同步瀑布与 libraryOrder 持久化（R-3）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  await frame.locator('.biaoyue-sidebar-action[title="折叠所有"]').click();
  await page.waitForTimeout(700);
  const before = await frame
    .locator(".biaoyue-cat-tile")
    .evaluateAll((nodes) =>
      nodes.map((e) => e.getAttribute("data-biaoyue-key") ?? ""),
    );
  expect(before[0]).toBe("L.scratchpad");
  const first = await frame.locator(".biaoyue-cat-tile").first().boundingBox();
  const third = await frame.locator(".biaoyue-cat-tile").nth(2).boundingBox();
  expect(first).not.toBeNull();
  expect(third).not.toBeNull();
  if (!first || !third) return;

  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    first.x + first.width / 2 + 12,
    first.y + first.height / 2 + 10,
    { steps: 3 },
  );
  await page.mouse.move(third.x + third.width / 2, third.y + third.height - 4, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(600);

  const after = await frame.locator("body").evaluate(() => ({
    tiles: Array.from(document.querySelectorAll(".biaoyue-cat-tile")).map(
      (e) => e.getAttribute("data-biaoyue-key") ?? "",
    ),
    domTitles: Array.from(document.querySelectorAll(".geTitle")).map(
      (e) => (e as HTMLElement & { _paletteId?: string })._paletteId ?? "",
    ),
    order:
      (
        window as unknown as {
          mxSettings?: { getLibraryOrder?: () => string[] | null };
        }
      ).mxSettings?.getLibraryOrder?.() ?? null,
  }));
  expect(after.tiles.slice(0, 3)).toEqual(["general", "misc", "L.scratchpad"]);
  expect(after.domTitles.slice(0, 3)).toEqual(after.tiles.slice(0, 3));
  expect(after.order?.slice(0, 3)).toEqual(after.tiles.slice(0, 3));
  await page.screenshot({ path: `${ART}/05-tile-reordered.png` });

  // 阈值内小位移仍按点击展开（不误判为拖拽）
  const targetTile = frame.locator('.biaoyue-cat-tile[aria-label="高级"]');
  const tb = await targetTile.boundingBox();
  expect(tb).not.toBeNull();
  if (!tb) return;
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2 + 2, tb.y + tb.height / 2 + 2);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(targetTile).toHaveAttribute("aria-expanded", "true");
});

test("drawio 左侧栏二轮反馈：瀑布标题拖拽排序同步磁贴与持久化（R-3）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  await frame.locator('.biaoyue-sidebar-action[title="折叠所有"]').click();
  await page.waitForTimeout(700);
  await frame.locator('.biaoyue-cat-tile[aria-label="通用"]').click();
  await page.waitForTimeout(500);
  await frame.locator('.biaoyue-cat-tile[aria-label="基本"]').click();
  await page.waitForTimeout(600);

  const basicTitle = frame.locator(
    '.biaoyue-palette-title[data-biaoyue-key="basic"]',
  );
  const generalTitle = frame.locator(
    '.biaoyue-palette-title[data-biaoyue-key="general"]',
  );
  await basicTitle.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const b = await basicTitle.boundingBox();
  const g = await generalTitle.boundingBox();
  expect(b).not.toBeNull();
  expect(g).not.toBeNull();
  if (!b || !g) return;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y - 25, { steps: 4 });
  await page.mouse.move(g.x + g.width / 2, g.y + 4, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(700);

  const after = await frame.locator("body").evaluate(() => ({
    tiles: Array.from(document.querySelectorAll(".biaoyue-cat-tile")).map(
      (e) => e.getAttribute("data-biaoyue-key") ?? "",
    ),
    titles: Array.from(document.querySelectorAll(".geTitle")).map(
      (e) => (e as HTMLElement & { _paletteId?: string })._paletteId ?? "",
    ),
    order:
      (
        window as unknown as {
          mxSettings?: { getLibraryOrder?: () => string[] | null };
        }
      ).mxSettings?.getLibraryOrder?.() ?? null,
  }));
  expect(after.tiles.slice(0, 2)).toEqual(["L.scratchpad", "basic"]);
  expect(after.titles.slice(0, 2)).toEqual(["L.scratchpad", "basic"]);
  expect(after.order?.slice(0, 2)).toEqual(["L.scratchpad", "basic"]);
  await page.screenshot({ path: `${ART}/06-native-title-drag.png` });
});
