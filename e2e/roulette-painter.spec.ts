import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOTKEY = `${MOD}+Shift+Space`;
const WHEEL = '[data-testid="selection-roulette"]';
const HUB = '[data-testid="roulette-center"]';
const DOC = [
  '**<span class="mdb-color-green">彩色段落</span>**',
  "",
  "第一段正文",
  "",
  "第二段正文",
  "",
].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((body) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/roulette-painter.md", body, "painter.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__.getState().setConfig({
      selectionToolbar: "roulette",
    });
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
});

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 选中源段（第 0 行）并召唤轮盘，返回 hub 定位器。 */
async function openWheel(page: Page) {
  await page.locator(".cm-line").nth(0).click({ clickCount: 3 });
  await page.keyboard.press(HOTKEY);
  await expect(page.locator(WHEEL)).toBeVisible({ timeout: 3000 });
  return page.locator(HUB);
}

/** 在目标行右端三击选中整行。 */
async function selectLine(page: Page, index: number) {
  const viewport = page.viewportSize()!;
  const farX = viewport.width - 40;
  const box = (await page.locator(".cm-line").nth(index).boundingBox())!;
  await page.mouse.click(farX, box.y + box.height / 2, { clickCount: 3 });
}

test("单击格式刷：刷一次后自动退出", async ({ page }) => {
  const hub = await openWheel(page);
  await hub.click({ force: true });
  await expect(hub).toHaveAttribute("data-painter", "true");

  await selectLine(page, 2);
  await expect.poll(() => content(page)).toContain(
    '**<span class="mdb-color-green">第一段正文</span>**',
  );
  // 刷完一次即退出（Word 语义）。
  await expect(hub).toHaveAttribute("data-painter", "false");
});

test("双击格式刷：锁定连续刷，Esc 退出", async ({ page }) => {
  const hub = await openWheel(page);
  await hub.dblclick({ force: true });
  await expect(hub).toHaveAttribute("data-painter", "true");

  await selectLine(page, 2);
  await expect.poll(() => content(page)).toContain(
    '**<span class="mdb-color-green">第一段正文</span>**',
  );
  // 锁定态：刷完不退出。
  await expect(hub).toHaveAttribute("data-painter", "true");

  await selectLine(page, 4);
  await expect.poll(() => content(page)).toContain(
    '**<span class="mdb-color-green">第二段正文</span>**',
  );
  await expect(hub).toHaveAttribute("data-painter", "true");

  await page.keyboard.press("Escape");
  await expect(hub).toHaveAttribute("data-painter", "false");
});

test("双击圆心切换形态，不再误触格式刷", async ({ page }) => {
  const hub = await openWheel(page);
  // 双击圆心：切到整盘形态；格式刷不应被「单击—回退」舞蹈干扰。
  await hub.dblclick({ force: true });
  await expect(page.locator(`${WHEEL}[data-form="disk"]`)).toHaveCount(1);
  // 锁定态是确定性的单击/双击语义，而非旧实现的「第一下误触再回退」。
  await expect(hub).toHaveAttribute("data-painter", "true");
  await page.keyboard.press("Escape");
  await expect(hub).toHaveAttribute("data-painter", "false");
  // 再双击切回圆心形态。
  await hub.dblclick({ force: true });
  await expect(page.locator(`${WHEEL}[data-form="hub"]`)).toHaveCount(1);
});

test("格式刷不把目标段本来已有的同色再包一层", async ({ page }) => {
  const hub = await openWheel(page);
  await hub.click({ force: true });
  await expect(hub).toHaveAttribute("data-painter", "true");

  const viewport = page.viewportSize()!;
  const farX = viewport.width - 40;
  const line0 = (await page.locator(".cm-line").nth(0).boundingBox())!;
  await page.mouse.click(farX, line0.y + line0.height / 2, { clickCount: 3 });
  await page.waitForTimeout(400);

  const source = await content(page);
  const spans = source.match(/mdb-color-green/g)?.length ?? 0;
  expect(spans).toBe(1);
  await expect(hub).toHaveAttribute("data-painter", "false");
});
