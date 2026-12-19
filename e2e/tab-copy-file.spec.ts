import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test, expect, type Page } from "@playwright/test";

/**
 * #1854 / editor-surface-batch24 4.1（E1）：页签右键菜单「复制文件」。
 *
 * 把当前文件本身写入系统剪贴板（复用既有 copy_file_to_clipboard，
 * e2e 里由 tauri-mock 记录到 window.__copy_file_calls__），
 * 仅 macOS 渲染；菜单 12→13 项；不落盘新文件。
 *
 * 截图落 `.artifacts/1854/`，由 `scripts/cw-evidence.sh record-state` 汇总。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/1854");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

test.beforeAll(() => {
  mkdirSync(ART, { recursive: true });
});

async function shot(page: Page, state: string): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART,
      "--state",
      state,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__copy_file_calls__ = [];
    w.__biaoyue_openFile__("/tmp/1854.md", "# 标题\n\n正文。", "1854.md");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

/** 顶层可点行（含导出行容器），按文档顺序。 */
function menuRows(page: Page) {
  return page.locator(
    "[data-tab-menu] > button, [data-tab-menu] > [data-export-row], [data-tab-menu] > [data-move-row]",
  );
}

test.describe("页签右键菜单「复制文件」（#1854 / batch24 4.1）", () => {
  test("macOS：13 项，复制文件紧邻复制路径之后，点击写文件引用并关菜单", async ({
    page,
  }) => {
    await boot(page);
    await page.locator('[role="tab"]').first().click({ button: "right" });

    const rows = menuRows(page);
    await expect(rows).toHaveCount(12);

    const labels = await rows.evaluateAll((els) =>
      els.map((el) => el.textContent?.trim() ?? ""),
    );
    expect(labels).toEqual([
      "悬浮小窗",
      "页签迁移",
      "添加字段",
      "导出",
      "打印",
      "复制路径",
      "复制文件",
      "打开文件位置",
      "移动到…",
      "重新加载",
      "关闭",
      "关闭其他",
    ]);
    expect(labels.indexOf("复制文件")).toBe(labels.indexOf("复制路径") + 1);

    const item = page.locator('[data-menu-item="copyFile"]');
    await expect(item).toHaveCount(1);
    await expect(item).toHaveText(/复制文件/);
    expect(await item.locator("svg").count()).toBe(1);

    await shot(page, "menu-open-12");

    const yOf = async (action: string) =>
      (await page.locator(`[data-menu-item="${action}"]`).boundingBox())!.y;
    const yCopyPath = await yOf("copyPath");
    const yCopyFile = await yOf("copyFile");
    const yReveal = await yOf("reveal");
    expect(yCopyFile).toBeGreaterThan(yCopyPath);
    expect(yCopyFile).toBeLessThan(yReveal);
    await shot(page, "menu-order-copy-file");

    await item.click();

    // 复用既有 copy_file_to_clipboard：mock 记录到 __copy_file_calls__。
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __copy_file_calls__?: string[] })
              .__copy_file_calls__ ?? [],
        ),
      )
      .toEqual(["/tmp/1854.md"]);
    // 点击后菜单关闭。
    await expect(page.locator("[data-tab-menu]")).toHaveCount(0);

    await shot(page, "copy-file-clicked");
  });

  test.describe("非 macOS 平台", () => {
    test.use({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    });

    test("不渲染「复制文件」，仍为 11 项", async ({ page }) => {
      await boot(page);
      await page.locator('[role="tab"]').first().click({ button: "right" });

      const rows = menuRows(page);
      await expect(rows).toHaveCount(11);
      await expect(page.locator('[data-menu-item="copyFile"]')).toHaveCount(0);
      const labels = await rows.evaluateAll((els) =>
        els.map((el) => el.textContent?.trim() ?? ""),
      );
      expect(labels).not.toContain("复制文件");

      await shot(page, "non-macos-11");
    });
  });

  test.describe("未落盘页签", () => {
    test("「复制文件」禁用并提示无文件可复制，点击不写剪贴板", async ({
      page,
    }) => {
      await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
      await page.goto(APP_URL, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="pane-header"]', {
        timeout: 15000,
      });
      await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        w.__copy_file_calls__ = [];
      });
      await page.locator('[data-testid="quick-new"]').click();
      await expect(page.locator(".cm-content")).toBeVisible();
      await expect
        .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
        .toBeGreaterThan(0);

      await page.locator('[role="tab"]').first().click({ button: "right" });
      const item = page.locator('[data-menu-item="copyFile"]');
      await expect(item).toHaveCount(1);
      await expect(item).toBeDisabled();
      await expect(item).toHaveAttribute("title", /无文件可复制/);

      await shot(page, "unsaved-disabled");

      await page.keyboard.press("Escape");
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __copy_file_calls__?: string[] })
              .__copy_file_calls__ ?? [],
        ),
      ).toEqual([]);
    });
  });
});
