import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3520");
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
  ).toBeVisible({
    timeout: 30000,
  });
  await page.waitForTimeout(800);
  return frame;
}

async function ensureTileExpanded(
  frame: ReturnType<Page["frameLocator"]>,
  label: string,
) {
  const tile = frame
    .locator(`.biaoyue-cat-tile[aria-label="${label}"]`)
    .first();
  await expect(tile).toBeVisible({ timeout: 15000 });
  const key = await tile.getAttribute("data-biaoyue-key");
  expect(key).toBeTruthy();
  const wrap = frame.locator(
    `.biaoyue-palette-wrap[data-biaoyue-key="${key}"]`,
  );
  if ((await wrap.getAttribute("data-biaoyue-expanded")) !== "1") {
    await tile.click();
  }
  await expect(wrap).toHaveAttribute("data-biaoyue-expanded", "1", {
    timeout: 10000,
  });
  await expect(wrap.locator(".geItem").first()).toBeVisible({
    timeout: 10000,
  });
  return { tile, wrap, key: key! };
}

function contrastRatio(rgb1: string, rgb2: string): number {
  const parse = (s: string) => (s.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const lum = (rgb: number[]) => {
    const a = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  };
  const l1 = lum(parse(rgb1));
  const l2 = lum(parse(rgb2));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

test("drawio 左侧栏：分类磁贴 + 吸顶搜索/三图标 + 按钮对比（R-1 / R-2）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  const tiles = await frame.locator("body").evaluate(() => {
    const el = document.querySelector(".biaoyue-cat-tiles") as HTMLElement;
    return {
      labels: Array.from(document.querySelectorAll(".biaoyue-cat-tile")).map(
        (e) => e.getAttribute("aria-label") ?? "",
      ),
      columns: getComputedStyle(el).gridTemplateColumns.split(" ").length,
      footer: document.querySelectorAll(".geSidebarFooter").length,
      actions: Array.from(
        document.querySelectorAll(".biaoyue-sidebar-action"),
      ).map((e) => e.getAttribute("title") ?? ""),
    };
  });
  expect(tiles.columns).toBe(2);
  expect(tiles.labels[0]).toBe("便笺本");
  expect(tiles.labels).toEqual(
    expect.arrayContaining(["通用", "基本", "流程图", "UML", "便笺本"]),
  );
  expect(tiles.footer).toBe(0);
  expect(tiles.actions).toEqual(["折叠所有", "展开所有", "更多图形"]);

  // 点击磁贴 → 磁贴保持可见，下方瀑布展开该分类（多分类可同时展开）
  const { tile: basicTile, wrap: basicWrap } = await ensureTileExpanded(
    frame,
    "基本",
  );
  await page.waitForTimeout(500);
  const cat = await frame.locator("body").evaluate(() => {
    const wrap = document.querySelector(
      '.biaoyue-palette-wrap[data-biaoyue-key="basic"]',
    ) as HTMLElement | null;
    return {
      tilesVisible:
        (document.querySelector(".biaoyue-cat-tiles") as HTMLElement)
          .offsetParent !== null,
      barCount: document.querySelectorAll(".biaoyue-cat-bar").length,
      tileExpanded: (
        document.querySelector(
          '.biaoyue-cat-tile[data-biaoyue-key="basic"]',
        ) as HTMLElement | null
      )?.getAttribute("aria-expanded"),
      wrapExpanded: wrap?.getAttribute("data-biaoyue-expanded"),
      wrapVisible: wrap ? wrap.offsetParent !== null : false,
      items: wrap?.querySelectorAll(".geItem").length ?? 0,
    };
  });
  expect(cat.tilesVisible).toBe(true);
  expect(cat.barCount).toBe(0);
  expect(cat.tileExpanded).toBe("true");
  expect(cat.wrapExpanded).toBe("1");
  expect(cat.wrapVisible).toBe(true);
  expect(cat.items).toBeGreaterThan(0);
  await page.screenshot({ path: `${ART}/01-category-basic.png` });
  // 再次点击磁贴收起，磁贴仍可见
  await basicTile.click();
  await page.waitForTimeout(300);
  await expect(basicWrap).toHaveAttribute("data-biaoyue-expanded", "0");
  await basicTile.click();
  await page.waitForTimeout(300);
  await expect(basicWrap).toHaveAttribute("data-biaoyue-expanded", "1");

  // 启用 Web Icons 库：磁贴重建为分类项；进网页徽标分类验证吸顶/折叠展开
  await frame.locator("body").evaluate(() => {
    (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: {
            showEntries: (k: string, m: boolean, n: boolean) => void;
          };
        };
      }
    ).__drawioEditorUi?.sidebar?.showEntries("webicons", false, true);
  });
  await page.waitForTimeout(800);
  const { wrap: logosWrap } = await ensureTileExpanded(frame, "网页徽标");
  await page.waitForTimeout(700);
  const sticky = await frame.locator("body").evaluate(() => {
    const scroller = document.querySelector(
      ".geEditor > .geSidebarContainer > div:first-child",
    ) as HTMLElement;
    const input = document.querySelector("#geOmniSearch") as HTMLElement;
    const before = input.getBoundingClientRect().top;
    scroller.scrollTop = 250;
    return {
      scrollTop: scroller.scrollTop,
      before,
      after: input.getBoundingClientRect().top,
      overflowY: getComputedStyle(scroller).overflowY,
    };
  });
  expect(sticky.overflowY).toBe("auto");
  expect(sticky.scrollTop).toBeGreaterThan(100);
  expect(Math.abs(sticky.after - sticky.before)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${ART}/02-category-web-logos-sticky.png` });

  // 折叠所有 / 展开所有
  await frame.locator('.biaoyue-sidebar-action[title="折叠所有"]').click();
  await page.waitForTimeout(600);
  const collapsed = await logosWrap.evaluate((wrap) => {
    const content = wrap.querySelector(":scope > .geSidebar") as HTMLElement;
    return getComputedStyle(content).display;
  });
  expect(collapsed).toBe("none");
  await frame.locator('.biaoyue-sidebar-action[title="展开所有"]').click();
  await page.waitForTimeout(900);
  const expanded = await logosWrap.evaluate((wrap) => {
    const content = wrap.querySelector(":scope > .geSidebar") as HTMLElement;
    return {
      display: getComputedStyle(content).display,
      items: content.querySelectorAll(".geItem").length,
    };
  });
  expect(expanded.display).not.toBe("none");
  expect(expanded.items).toBeGreaterThan(0);

  // 更多图形图标打开弹窗，旧版/停用项不存在
  await frame.locator('.biaoyue-sidebar-action[title="更多图形"]').click();
  await page.waitForTimeout(600);
  const dialog = await frame.locator("body").evaluate(() => ({
    open: !!document.querySelector(".geMoreShapesSectionHeader"),
    old: Array.from(document.querySelectorAll(".geMoreShapesItem"))
      .map((e) => (e.textContent ?? "").trim())
      .filter((x) => /旧版|已停用|停用/.test(x)),
  }));
  expect(dialog.open).toBe(true);
  expect(dialog.old).toEqual([]);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 搜索：吸顶、显示结果、更多结果按钮对比度（浅/深）
  const input = frame.locator("#geOmniSearch");
  const inputTopBefore = await frame.locator("body").evaluate(() => {
    return (
      document.querySelector("#geOmniSearch") as HTMLElement
    ).getBoundingClientRect().top;
  });
  await input.fill("矩形");
  await page.waitForTimeout(150);
  await input.press("Enter");
  await page.waitForTimeout(1100);
  const searched = await frame.locator("body").evaluate(() => {
    const inputEl = document.querySelector("#geOmniSearch") as HTMLElement;
    const wrap = document.querySelector(
      ".biaoyue-search-sticky",
    ) as HTMLElement;
    const active = document.querySelector(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ) as HTMLElement | null;
    const results = Array.from(
      document.querySelectorAll(".geSearchSidebar .geItem"),
    ).filter((e) => (e as HTMLElement).offsetParent !== null);
    const more = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "更多结果",
    ) as HTMLElement | undefined;
    const ui = (
      window as unknown as {
        __drawioEditorUi?: { setDarkMode?: (v: boolean) => void };
      }
    ).__drawioEditorUi;
    const style = () =>
      more
        ? {
            color: getComputedStyle(more).color,
            bg: getComputedStyle(more).backgroundColor,
          }
        : null;
    const light = style();
    try {
      ui?.setDarkMode?.(true);
    } catch {
      /* ignore */
    }
    const dark = style();
    try {
      ui?.setDarkMode?.(false);
    } catch {
      /* ignore */
    }
    return {
      inputTop: inputEl.getBoundingClientRect().top,
      inputVisible: inputEl.offsetParent !== null,
      wrapScrollable: wrap.scrollHeight >= wrap.clientHeight,
      activeDisplay: active ? getComputedStyle(active).display : null,
      resultCount: results.length,
      resultLabels: results
        .slice(0, 12)
        .map((e) => e.getAttribute("aria-label") ?? ""),
      moreVisible: !!more && more.offsetParent !== null,
      light,
      dark,
    };
  });
  expect(searched.inputVisible).toBe(true);
  expect(Math.abs(searched.inputTop - inputTopBefore)).toBeLessThanOrEqual(1);
  expect(searched.activeDisplay).toBe("none");
  expect(searched.resultCount).toBeGreaterThan(0);
  expect(searched.resultLabels).toContain("矩形");
  expect(searched.moreVisible).toBe(true);
  expect(searched.light).not.toBeNull();
  expect(
    contrastRatio(searched.light!.color, searched.light!.bg),
  ).toBeGreaterThanOrEqual(4.5);
  expect(searched.dark).not.toBeNull();
  expect(
    contrastRatio(searched.dark!.color, searched.dark!.bg),
  ).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: `${ART}/03-search-results.png` });

  // 点击右侧原生清除图标：清空并恢复磁贴与已展开分类
  await frame
    .locator(".geSearchSidebar > div:first-child > img.geAdaptiveAsset")
    .click();
  await page.waitForTimeout(500);
  await expect(input).toHaveValue("");
  await expect(frame.locator(".biaoyue-cat-tiles")).toBeVisible();
  await expect(logosWrap).toHaveAttribute("data-biaoyue-expanded", "1");
  await expect(
    frame.locator(".biaoyue-palette-wrap[data-biaoyue-expanded='1']").first(),
  ).toBeVisible();
});

test("drawio 图形库：标识分类中文、旧版清理、品牌互补与 WorkBuddy 等新增（R-3）", async ({
  page,
}) => {
  const frame = await bootEditor(page);

  // 标识分类全中文
  await frame.locator("body").evaluate(() => {
    (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: {
            showEntries: (k: string, m: boolean, n: boolean) => void;
          };
        };
      }
    ).__drawioEditorUi?.sidebar?.showEntries("signs", false, true);
  });
  await page.waitForTimeout(800);
  const signsTiles = await frame
    .locator("body")
    .evaluate(() =>
      Array.from(document.querySelectorAll(".biaoyue-cat-tile")).map(
        (e) => e.getAttribute("aria-label") ?? "",
      ),
    );
  expect(signsTiles).toEqual(
    expect.arrayContaining(["标识 / 自然", "标识 / 科学", "标识 / 运动"]),
  );
  expect(signsTiles.some((x) => /Nature|Science|Sports/.test(x))).toBe(false);
  const { key: natureKey } = await ensureTileExpanded(frame, "标识 / 自然");
  await page.waitForTimeout(500);
  const nature = await frame.locator("body").evaluate((_body, k) => {
    const wrap = Array.from(
      document.querySelectorAll(".biaoyue-palette-wrap"),
    ).find((e) => e.getAttribute("data-biaoyue-key") === k);
    const title = Array.from(
      document.querySelectorAll(".biaoyue-palette-title"),
    ).find((e) => e.getAttribute("data-biaoyue-key") === k);
    return {
      title: (title?.textContent ?? "").trim(),
      items: wrap?.querySelectorAll(".geItem").length ?? 0,
    };
  }, natureKey);
  expect(nature.title).toBe("标识 / 自然");
  expect(nature.items).toBeGreaterThan(0);
  await page.screenshot({ path: `${ART}/04-signs-nature.png` });

  // 旧版/停用分类从 entries/config 清理
  const oldEntries = await frame.locator("body").evaluate(() => {
    const sb = (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: { entries: unknown[]; configuration: { id?: string }[] };
        };
      }
    ).__drawioEditorUi?.sidebar;
    const items: unknown[] = [];
    const walk = (list: unknown) => {
      if (!Array.isArray(list)) return;
      for (const raw of list) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as { title?: string; id?: string; entries?: unknown };
        if (item.title) items.push(item);
        if (item.entries) walk(item.entries);
      }
    };
    walk(sb?.entries ?? []);
    return {
      entries: items.filter((x) => {
        const it = x as { title?: string; id?: string };
        return /旧版|已停用|停用|legacy|deprecated/i.test(
          `${it.title ?? ""} ${it.id ?? ""}`,
        );
      }).length,
      config: (sb?.configuration ?? []).filter((c) =>
        /atlassian$|aws4r$|citrix$|legacy|deprecated/i.test(c.id ?? ""),
      ).length,
    };
  });
  expect(oldEntries.entries).toBe(0);
  expect(oldEntries.config).toBe(0);
  const legacyShape = await frame.locator("body").evaluate(() => {
    const zh = (
      window as unknown as { __biaoyueZhTitle?: (s: string) => string }
    ).__biaoyueZhTitle;
    const host = document.querySelector(".geSidebar");
    const sample = document.createElement("a");
    sample.className = "geItem";
    sample.setAttribute("aria-label", "旧版云");
    host?.appendChild(sample);
    const display = getComputedStyle(sample).display;
    sample.remove();
    return { display, translated: zh?.("legacy cloud") ?? "" };
  });
  expect(legacyShape.display).toBe("none");
  expect(legacyShape.translated).toContain("旧版");

  // 品牌互补拆分（237）与 WorkBuddy 等新增
  await frame.locator("body").evaluate(() => {
    (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: {
            showEntries: (k: string, m: boolean, n: boolean) => void;
          };
        };
      }
    ).__drawioEditorUi?.sidebar?.showEntries("webicons", false, true);
  });
  await page.waitForTimeout(800);
  const collect = async (label: string) => {
    const { key } = await ensureTileExpanded(frame, label);
    await page.waitForTimeout(700);
    const data = await frame.locator("body").evaluate((_body, k) => {
      const wrap = Array.from(
        document.querySelectorAll(".biaoyue-palette-wrap"),
      ).find((e) => e.getAttribute("data-biaoyue-key") === k);
      const items = Array.from(wrap?.querySelectorAll(".geItem") ?? []);
      return {
        labels: items.map((e) => e.getAttribute("aria-label") ?? ""),
        imgs: Array.from(wrap?.querySelectorAll("image") ?? []).map(
          (e) => e.getAttribute("xlink:href") || e.getAttribute("href") || "",
        ),
      };
    }, key);
    return data;
  };
  const logos = await collect("网页徽标");
  const icons = await collect("网页图标");
  expect(logos.labels.length + icons.labels.length).toBe(237);
  expect(logos.labels.filter((x) => icons.labels.includes(x))).toEqual([]);
  for (const label of [
    "微信",
    "抖音",
    "WorkBuddy",
    "OpenAI",
    "Claude",
    "DeepSeek",
    "Kimi",
    "通义千问",
    "携程",
    "大疆",
    "OPPO",
  ]) {
    expect(logos.labels, `网页徽标应包含 ${label}`).toContain(label);
  }
  for (const label of [
    "OpenCode",
    "Pi",
    "Orca",
    "Omarchy",
    "CodeBuddy",
    "Replit",
    "v0",
    "NotebookLM",
    "Framer",
    "Arc",
    "Zen Browser",
    "Vivaldi",
    "GitHub Actions",
    "Jupyter",
    "Kaggle",
  ]) {
    expect(icons.labels, `网页图标应包含 ${label}`).toContain(label);
  }
  expect([...logos.labels, ...icons.labels]).not.toContain("Windows");
  expect(logos.imgs.every((x) => x.includes("/resources/brands/"))).toBe(true);
  expect(icons.imgs.every((x) => x.includes("/resources/brand-icons/"))).toBe(
    true,
  );
  const workbuddy = readFileSync(
    path.resolve(
      process.cwd(),
      "public/viewers/drawio/editor/resources/brands/workbuddy.svg",
    ),
    "utf-8",
  );
  expect(workbuddy).toContain("M2.2 5h3.4");
  await page.screenshot({ path: `${ART}/05-workbuddy-brands.png` });
});
