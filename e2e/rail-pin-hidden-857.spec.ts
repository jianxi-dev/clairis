import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 阅读空间左栏两态（viewer-document-foundations / #2762 task 1.1）。
 *
 * 旧「固定隐藏」快捷键 ⌘⇧X 随两态收敛废弃并从键位移除。本 spec 迁移为两态
 * 模型下的等价守卫：⌘\ / ⌘⌥\ 在显示 ↔ 隐藏间往返、隐藏态无边缘条、左缘 hover 不唤出。
 *
 * 走 e2e/mocks/tauri-mock.js；⌘ 用 Control 代替（App 判定 metaKey || ctrlKey）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/857");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  // 本 spec 的语义是「隐藏态起点」：窗口内宽 <960 时自动规则折叠（4.4 / #2936），
  // 用窄视口保留隐藏前提，断言本身不变。
  await page.setViewportSize({ width: 800, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function seed(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__("/tmp/rr/design.md", "# 设计", "设计笔记");
    w.__biaoyue_openFile__("/tmp/rr/spec.html", "<p>设计</p>", "设计规范");
    w.__biaoyue_openFile__("/tmp/rr/plain.txt", "随笔内容", "随笔");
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
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

function railCounts(page: Page): Promise<{ edge: number; panel: number }> {
  return page.evaluate(() => ({
    edge: document.querySelectorAll('[data-testid="rail-edge"]').length,
    panel: document.querySelectorAll('[data-testid="rail-panel"]').length,
  }));
}

async function showRail(page: Page): Promise<void> {
  await page.keyboard.press("Control+\\");
  await expect.poll(() => railCounts(page)).toEqual({ edge: 0, panel: 1 });
}

test("隐藏态无边缘条；左缘 hover 不唤出；⌘\\ 显示为 280px flex 常驻", async ({
  page,
}) => {
  await boot(page);
  await seed(page);

  expect(await railCounts(page)).toEqual({ edge: 0, panel: 0 });
  await shot(page, "01-hidden");

  await page.mouse.move(1000, 500);
  await page.mouse.move(6, 400);
  await page.waitForTimeout(450);
  expect(await railCounts(page)).toEqual({ edge: 0, panel: 0 });
  await shot(page, "02-hover-no-summon");

  await showRail(page);
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveAttribute(
    "data-rail-state",
    "pinned",
  );
  await shot(page, "03-show");
});

test("⌘\\ 与 ⌘⌥\\ 都在显示 ↔ 隐藏间往返；隐藏态正文恢复满宽", async ({
  page,
}) => {
  await boot(page);
  await seed(page);

  const hiddenW = await page
    .locator('[data-testid="workspace-body"]')
    .boundingBox()
    .then((b) => (b ? Math.round(b.width) : -1));

  await page.keyboard.press("Control+\\");
  await expect.poll(() => railCounts(page)).toEqual({ edge: 0, panel: 1 });
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveAttribute(
    "data-rail-state",
    "pinned",
  );

  await page.keyboard.press("Control+\\");
  await expect.poll(() => railCounts(page)).toEqual({ edge: 0, panel: 0 });
  await expect
    .poll(async () =>
      page
        .locator('[data-testid="workspace-body"]')
        .boundingBox()
        .then((b) => (b ? Math.round(b.width) : -1)),
    )
    .toBe(hiddenW);

  await page.keyboard.press("Control+Alt+\\");
  await expect.poll(() => railCounts(page)).toEqual({ edge: 0, panel: 1 });
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveAttribute(
    "data-rail-state",
    "pinned",
  );

  await page.keyboard.press("Control+Alt+\\");
  await expect.poll(() => railCounts(page)).toEqual({ edge: 0, panel: 0 });
});

test("[#924] 网格概览打开时 ⌘⇧X 已废弃：不改变栏态、停留在网格", async ({
  page,
}) => {
  await boot(page);
  await seed(page);
  await page.keyboard.press("Control+Shift+Backslash");
  await expect(page.locator('[data-testid="grid"]')).toBeVisible({
    timeout: 5000,
  });

  await page.keyboard.press("Control+Shift+X");
  await page.waitForTimeout(400);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { scene: string } };
          }
        ).__biaoyue_store__.getState().scene,
    ),
  ).toBe("grid");
  await expect(page.locator('[data-testid="grid"]')).toBeVisible();
});
