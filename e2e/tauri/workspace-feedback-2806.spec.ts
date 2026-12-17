// #2806 真机反馈回归（浏览器分栏/分隔条/地址建议 + 预览裁剪图片/双击查看）。
import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "../helpers/png";

interface BrowserCall {
  cmd: string;
  args: Record<string, unknown>;
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

async function newBrowserTab(page: Page, url?: string): Promise<void> {
  await page.evaluate(
    ([u]) => {
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { newBrowserTab: (url?: string) => void };
          };
        }
      ).__biaoyue_store__
        .getState()
        .newBrowserTab(u);
    },
    [url],
  );
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

function calls(page: Page): Promise<BrowserCall[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_browser_calls__?: BrowserCall[] })
        .__biaoyue_browser_calls__ ?? [],
  );
}

function paneCount(page: Page): Promise<number> {
  return page.locator("[data-pane-id]").count();
}

test("浏览器页签激活时：格头 ⋯ 菜单分栏可用，菜单打开期登记弹层豁免", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/start");
  await expect.poll(() => paneCount(page)).toBe(1);

  await page.getByTestId("pane-menu-button").click();
  await expect(page.getByTestId("pane-menu")).toBeVisible();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => paneCount(page)).toBe(2);

  const log = await calls(page);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("pane-menu-") &&
        c.args.active === true,
    ),
  ).toBe(true);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("pane-menu-") &&
        c.args.active === false,
    ),
  ).toBe(true);
});

test("浏览器页签激活时：页签右键「页签迁移→右分栏」可用并登记弹层豁免", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/start");
  const tabId = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: { getState: () => { activeTabId: string } };
      }
    ).__biaoyue_store__.getState();
    return st.activeTabId;
  });
  await expect.poll(() => paneCount(page)).toBe(1);

  await page.locator(`[data-tab-id="${tabId}"]`).click({ button: "right" });
  await expect(page.locator("[data-tab-menu]")).toBeVisible();
  await page.locator('[data-menu-item="moveTabSubmenu"]').click();
  await expect(page.getByTestId("tab-move-submenu")).toBeVisible();
  await page.locator('[data-move-item="moveTabRight"]').click();
  await expect.poll(() => paneCount(page)).toBe(2);

  const log = await calls(page);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("tab-context-menu-") &&
        c.args.active === true,
    ),
  ).toBe(true);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("tab-context-menu-") &&
        c.args.active === false,
    ),
  ).toBe(true);
});

test("多分栏含浏览器页签时，分隔条连续拖动多次仍可调宽并登记豁免", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/start");
  await page.getByTestId("pane-menu-button").click();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => paneCount(page)).toBe(2);

  const branchId = await page.evaluate(() => {
    const root = (
      window as unknown as {
        __biaoyue_store__: { getState: () => { paneRoot: { id: string } } };
      }
    ).__biaoyue_store__.getState().paneRoot;
    return root.id;
  });
  const ratio = () =>
    page.evaluate(() => {
      const root = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { paneRoot: { ratio: number } };
          };
        }
      ).__biaoyue_store__.getState().paneRoot;
      return root.ratio;
    });
  const divider = page.locator(`[data-pane-divider="${branchId}"]`);

  const dragBy = async (dx: number) => {
    const box = await divider.boundingBox();
    if (!box) throw new Error("分隔条不可测量");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  };

  const r0 = await ratio();
  await dragBy(120);
  const r1 = await ratio();
  expect(r1).not.toBeCloseTo(r0, 3);
  await dragBy(-100);
  const r2 = await ratio();
  expect(r2).not.toBeCloseTo(r1, 3);
  await dragBy(80);
  const r3 = await ratio();
  expect(r3).not.toBeCloseTo(r2, 3);

  const log = await calls(page);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_exempt" &&
        String(c.args.source).startsWith("pane-divider-") &&
        c.args.active === true,
    ),
  ).toBe(true);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("pane-resize-") &&
        c.args.active === true,
    ),
  ).toBe(true);
  expect(
    log.some(
      (c) =>
        c.cmd === "browser_probe_popups" &&
        String(c.args.source).startsWith("pane-resize-") &&
        c.args.active === false,
    ),
  ).toBe(true);
});

test("地址匹配建议/补全/默认动作不显示 http(s):// 与 www.，点击仍导航完整 URL", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page);
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("example.co");

  const suggestions = page.getByTestId("browser-address-suggestions");
  await expect(suggestions).toBeVisible();
  await expect(
    page.getByTestId("browser-address-completion-row"),
  ).toContainText("补全到 example.com/b");
  await expect(
    page.getByTestId("browser-address-completion-row"),
  ).not.toContainText("https://");
  await expect(
    page.getByTestId("browser-address-suggestion-default"),
  ).toContainText("打开 example.co");
  await expect(suggestions).not.toContainText("https://");
  await expect(suggestions).not.toContainText("www.");
  const rows = page.getByTestId("browser-address-suggestion");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("example.com/b");
  await expect(rows.nth(1)).toContainText("example.com/a");

  await rows.nth(0).click();
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) =>
          c.cmd === "browser_open" && c.args.url === "https://example.com/b",
      ),
    )
    .toBe(true);
});

const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);

async function bootPreview(page: Page, markdown: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { convertFileSrc: (path: string) => string };
      }
    ).__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((md) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
      __biaoyue_store__: {
        getState: () => { setEditorMode: (m: string) => void };
      };
    };
    w.__biaoyue_openFile__("/tmp/fb-2806/fb.md", md, "fb.md");
    w.__biaoyue_store__.getState().setEditorMode("preview");
  }, markdown);
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
}

interface CropGeometry {
  w: number;
  h: number;
  sx: number;
  sy: number;
  transform: string;
}

function readCrop(page: Page): Promise<CropGeometry> {
  return page.evaluate(() => {
    const wrap = document.querySelector(
      ".preview-img-crop",
    ) as HTMLElement | null;
    const img = wrap?.querySelector("img") as HTMLImageElement | null;
    if (!wrap || !img) throw new Error("裁剪图片未渲染");
    const r = wrap.getBoundingClientRect();
    const transform = img.style.transform;
    const m = /scale\(([-\d.]+),\s*([-\d.]+)\)/.exec(transform);
    return {
      w: r.width,
      h: r.height,
      sx: m ? Number(m[1]) : NaN,
      sy: m ? Number(m[2]) : NaN,
      transform,
    };
  });
}

test("预览态裁剪图片随窗格缩小等比缩放，裁剪区域完整可见", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await bootPreview(
    page,
    "![map](assets/map.png){width=600 height=400 crop=100,50,1000,700}\n",
  );
  await page.locator(".preview-img-crop").waitFor({ timeout: 10000 });
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".preview-img-crop img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth === 1200;
  });

  const wide = await readCrop(page);
  expect(Math.abs(wide.w - 600)).toBeLessThanOrEqual(2);
  expect(Math.abs(wide.h - 400)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 520, height: 800 });
  await expect
    .poll(async () => Math.round((await readCrop(page)).w))
    .toBeLessThan(600);
  await expect
    .poll(async () => {
      const g = await readCrop(page);
      return Math.abs(1000 * g.sx - g.w);
    })
    .toBeLessThanOrEqual(2);
  const narrow = await readCrop(page);
  expect(narrow.w).toBeLessThan(600);
  expect(Math.abs(narrow.h / narrow.w - 400 / 600)).toBeLessThan(0.02);
  expect(Math.abs(1000 * narrow.sx - narrow.w)).toBeLessThanOrEqual(2);
  expect(Math.abs(700 * narrow.sy - narrow.h)).toBeLessThanOrEqual(2);
  expect(narrow.transform).toMatch(/^translate\(/);
  expect(narrow.transform).toContain("scale(");
});

test("预览态双击嵌入图片进入查看模式，Esc 关闭且不改文档", async ({ page }) => {
  const md = "![map](assets/map.png){width=300}\n\n正文\n";
  await bootPreview(page, md);
  const img = page.locator(".preview-content figure img").first();
  await img.waitFor({ state: "visible", timeout: 10000 });
  await img.dblclick();
  const maximize = page.getByTestId("img-maximize");
  await expect(maximize).toBeVisible();
  await expect(maximize.locator("img").first()).toHaveAttribute("src", IMG);
  await page.keyboard.press("Escape");
  await expect(maximize).toHaveCount(0);

  const content = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            tabs: Record<string, { content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
  expect(content).toBe(md);
});
