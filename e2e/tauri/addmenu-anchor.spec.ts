// #2831 空行「+」插入菜单锚定手柄右缘：位置稳定、两路径一致。
// 复用 842 号票沉淀的 summonAddHandle 两段式召唤 helper；断言菜单坐标计算值。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { summonAddHandle } from "../helpers/block-handle";

const OUT = path.join(process.cwd(), ".artifacts", "2831", "screens");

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

async function openDoc(page: Page, doc: string): Promise<void> {
  await page.evaluate(
    ([d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/addmenu.md", d, "addmenu.md");
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    },
    [doc],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

/** 量测可见手柄与菜单的矩形（DOM 真值，避免 locator boundingBox 的空窗）。 */
async function measure(page: Page): Promise<{
  menu: { left: number; top: number } | null;
  handle: { left: number; top: number; right: number } | null;
}> {
  return page.evaluate(() => {
    const m = document.querySelector(".mdb-slash-menu");
    const h = document.querySelector(
      '[data-testid="block-handle"].cm-block-handle-visible',
    );
    if (!m || !h) return { menu: null, handle: null };
    const mr = m.getBoundingClientRect();
    const hr = h.getBoundingClientRect();
    return {
      menu: { left: mr.left, top: mr.top },
      handle: { left: hr.left, top: hr.top, right: hr.right },
    };
  });
}

async function menuCount(page: Page): Promise<number> {
  return page.locator(".mdb-slash-menu").count();
}

const DOC = "第一段正文\n\n\n第二段正文\n";

test("空行加号菜单贴手柄右缘且多次唤出位置一致（不同指针落点）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, DOC);

  const add = page.locator(".cm-block-handle-add").first();
  await expect(add).toHaveCount(1);
  await summonAddHandle(page, add);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(1, {
    timeout: 3000,
  });
  const first = await measure(page);
  expect(first.menu).not.toBeNull();
  expect(first.handle).not.toBeNull();
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, "1-hover-posA.png") });

  // 指针移出（宽限关闭菜单）
  await page.mouse.move(600, 80);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0, {
    timeout: 3000,
  });

  // 不同落点二次唤出（helper 内部重新召唤）
  await expect(add).toHaveCount(1);
  await summonAddHandle(page, add);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(1, {
    timeout: 3000,
  });
  const second = await measure(page);
  expect(second.menu).not.toBeNull();
  await page.screenshot({ path: path.join(OUT, "2-hover-posB-stable.png") });

  expect(Math.abs(first.menu!.left - second.menu!.left)).toBeLessThanOrEqual(2);
  expect(Math.abs(first.menu!.top - second.menu!.top)).toBeLessThanOrEqual(2);
  const gap = first.menu!.left - first.handle!.right;
  expect(gap).toBeGreaterThanOrEqual(-1);
  expect(gap).toBeLessThanOrEqual(8);
});

test("按压路径与悬停路径菜单位置一致且命令集相同", async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);

  const add = page.locator(".cm-block-handle-add").first();
  await expect(add).toHaveCount(1);
  await summonAddHandle(page, add);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(1, {
    timeout: 3000,
  });
  const hover = await measure(page);
  const hoverItems = await page.locator(".mdb-slash-menu button").count();
  expect(hover.menu).not.toBeNull();
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, "3-hover-menu.png") });

  await page.mouse.move(600, 80);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0, {
    timeout: 3000,
  });

  // 按压路径（pointerdown 主键）
  await expect(add).toHaveCount(1);
  await summonAddHandle(page, add);
  await add.click();
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(1, {
    timeout: 3000,
  });
  const press = await measure(page);
  const pressItems = await page.locator(".mdb-slash-menu button").count();

  expect(press.menu).not.toBeNull();
  await page.screenshot({ path: path.join(OUT, "4-press-parity.png") });
  expect(Math.abs(hover.menu!.left - press.menu!.left)).toBeLessThanOrEqual(2);
  expect(Math.abs(hover.menu!.top - press.menu!.top)).toBeLessThanOrEqual(2);
  expect(pressItems).toBe(hoverItems);
});
