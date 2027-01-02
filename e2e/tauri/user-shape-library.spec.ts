import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3512");
mkdirSync(ART, { recursive: true });
const STAR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5 4 2 7-7-4-7 4 2-7-5-4h7z" fill="#4F46E5"/></svg>';

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openShapeLibrarySettings(page: Page) {
  await page.keyboard.press("Meta+,");
  await page
    .getByTestId("settings-nav-item")
    .filter({ hasText: "图形库" })
    .click();
  await expect(page.getByTestId("shape-library-settings")).toBeVisible();
}

test("用户图形库：设置页增删/隐藏/恢复 + drawio 合并与热刷新", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__mock_shape_library_state__ = {
      library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
      builtins: [
        { id: "wechat", label: "微信" },
        { id: "github", label: "GitHub" },
        { id: "opencode", label: "OpenCode" },
      ],
      snapshots: [],
      warnings: [],
    };
    w.__mock_shape_library_pick__ = {
      fileName: "mystar.svg",
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5 4 2 7-7-4-7 4 2-7-5-4h7z" fill="#4F46E5"/></svg>',
    };
  });

  await openShapeLibrarySettings(page);
  await expect(page.getByTestId("shape-library-summary")).toContainText(
    "自定义 0 个",
  );
  await page.screenshot({ path: `${ART}/01-settings-empty.png` });

  // 添加临时图形并删除
  await page.getByTestId("shape-library-pick").click();
  await expect(page.getByTestId("shape-library-file")).toHaveText("mystar.svg");
  await page.getByTestId("shape-library-label").fill("临时图标");
  await page.getByTestId("shape-library-id").fill("temp-icon");
  await page.getByTestId("shape-library-add").click();
  await expect(page.getByTestId("shape-library-item-temp-icon")).toBeVisible();
  await page.getByTestId("shape-library-remove-temp-icon").click();
  await expect(page.getByTestId("shape-library-item-temp-icon")).toHaveCount(0);

  // 添加保留图形：我的星标（两套 palette 都显示）
  await page.getByTestId("shape-library-pick").click();
  await page.getByTestId("shape-library-label").fill("我的星标");
  await page.getByTestId("shape-library-id").fill("my-star");
  await page.getByTestId("shape-library-add").click();
  await expect(page.getByTestId("shape-library-item-my-star")).toContainText(
    "我的星标",
  );

  // 隐藏内置品牌 → 恢复 → 再隐藏（供 drawio 验证）
  await page.getByTestId("shape-library-builtin-search").fill("微信");
  await page.getByTestId("shape-library-hide-wechat").click();
  await expect(page.getByTestId("shape-library-unhide-wechat")).toBeVisible();
  await page.getByTestId("shape-library-unhide-wechat").click();
  await expect(page.getByTestId("shape-library-hide-wechat")).toBeVisible();
  await page.getByTestId("shape-library-hide-wechat").click();
  await expect(page.getByTestId("shape-library-summary")).toContainText(
    "隐藏内置 1 个",
  );
  await page.screenshot({ path: `${ART}/02-settings-custom-hidden.png` });

  // 关闭设置，打开 drawio 编辑态：用户库合并进两套 palette，内置 wechat 被隐藏
  await page.getByRole("button", { name: "关闭设置" }).click();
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
  await page.waitForTimeout(800);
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
  await page.waitForTimeout(700);
  const collectPalette = async (label: string, shot?: string) => {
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
    await page.waitForTimeout(700);
    if (shot) await page.screenshot({ path: shot });
    const data = await frame.locator("body").evaluate((_body, k) => {
      const target = Array.from(
        document.querySelectorAll(".biaoyue-palette-wrap"),
      ).find((e) => e.getAttribute("data-biaoyue-key") === k);
      const items = Array.from(target?.querySelectorAll(".geItem") ?? []);
      return {
        n: items.length,
        labels: items.map((e) => e.getAttribute("aria-label") ?? ""),
      };
    }, key);
    return data;
  };

  const initial = [
    await collectPalette("网页徽标", `${ART}/03-drawio-palettes-merged.png`),
    await collectPalette("网页图标"),
  ];
  for (const palette of initial) {
    expect(palette.n).toBeGreaterThanOrEqual(100);
    expect(palette.labels).toContain("我的星标");
    expect(palette.labels).not.toContain("微信");
  }

  // 热刷新：模拟 AI 工具写入 + 变更通知，已打开编辑器两个 palette 立即更新且画布不丢
  const beforeSvgLen = await frame.locator("body").evaluate(() => {
    return (
      document.querySelector(".geDiagramContainer svg")?.innerHTML.length ?? 0
    );
  });
  await page.evaluate(async (svg) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: unknown) => Promise<unknown>;
      };
    };
    await w.__TAURI_INTERNALS__.invoke("add_shape_library_item", {
      item: {
        id: "hot-icon",
        label: "热更新图标",
        palettes: ["logos", "icons"],
        svg,
      },
    });
    window.dispatchEvent(new Event("biaoyue:shape-library-changed"));
  }, STAR_SVG);

  await expect
    .poll(
      async () => {
        const palettes = [
          await collectPalette("网页徽标", `${ART}/04-drawio-hot-refresh.png`),
          await collectPalette("网页图标"),
        ];
        return (
          palettes.length === 2 &&
          palettes.every((p) => p.labels.includes("热更新图标"))
        );
      },
      { timeout: 12000, message: "两个 palette 应热刷新出 热更新图标" },
    )
    .toBe(true);
  const afterSvgLen = await frame.locator("body").evaluate(() => {
    return (
      document.querySelector(".geDiagramContainer svg")?.innerHTML.length ?? 0
    );
  });
  expect(afterSvgLen).toBeGreaterThanOrEqual(beforeSvgLen);
  expect(afterSvgLen).toBeGreaterThan(0);

  // 退出编辑 → 设置页恢复默认清空自定义与隐藏
  await frame.locator(".biaoyue-exit-edit").first().click();
  await page.waitForTimeout(400);
  await page.keyboard.press("Meta+,");
  await page
    .getByTestId("settings-nav-item")
    .filter({ hasText: "图形库" })
    .click();
  await expect(page.getByTestId("shape-library-summary")).toContainText(
    "自定义 2 个",
  );
  await page.getByTestId("shape-library-restore-default").click();
  await expect(page.getByTestId("shape-library-summary")).toContainText(
    "自定义 0 个",
  );
  await expect(page.getByTestId("shape-library-summary")).toContainText(
    "隐藏内置 0 个",
  );
  await page.screenshot({ path: `${ART}/05-settings-restored.png` });
});
