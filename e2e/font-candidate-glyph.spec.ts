import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * 字体候选按自身字形显示（#1849 / change editor-surface-batch24 2.2）。
 *
 * 候选列表每项 `<span>` 计算 `font-family` 等于该字体原始族名（非 inherit）；
 * 显示名仍为本地化名。标题选择器（heading-font-*）与正文字体选择器
 * （body-font-*，#1848 引入）共用同一渲染。
 *
 * 走 e2e/mocks/tauri-mock.js：list_system_fonts 返回固定已安装列表。
 * 字体原始族名直接 invoke mock 的 list_system_fonts 取（独立数据源，不硬编码）；
 * 断言一律读真实计算样式（getComputedStyle）。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1849");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

function shot(page: Page, name: string, state: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  return page.screenshot({ path: file }).then(() => {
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
    return file;
  });
}

function norm(value: string): string {
  return value
    .split(",")
    .map((part) => part.trim().replace(/^["']+|["']+$/g, ""))
    .filter((part) => part.length > 0)
    .join(",");
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: unknown) => unknown;
      };
    };
    const internals = w.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return;
    const orig = internals.invoke;
    internals.invoke = async (cmd: string, args?: unknown) => {
      if (cmd === "save_config") {
        const config = (
          args as { config?: Record<string, unknown> } | undefined
        )?.config;
        if (config) {
          try {
            localStorage.setItem("__config__", JSON.stringify(config));
          } catch {
            /* ignore */
          }
        }
      }
      return orig(cmd, args);
    };
  });
  await page.goto(`http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
}

async function openAppearance(page: Page): Promise<void> {
  await page.locator('[data-settings-nav="appearance"]').click();
  await expect(
    page.locator("input[data-testid^='heading-font-h']"),
  ).toHaveCount(6);
}

/** 直接 invoke mock 的 list_system_fonts 取真实枚举（独立数据源）。 */
async function systemFonts(
  page: Page,
): Promise<{ family: string; localized: string }[]> {
  return page.evaluate(async () => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__?: {
          invoke?: (cmd: string) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return [];
    const fonts = (await internals.invoke("list_system_fonts")) as {
      family: string;
      localized: string;
    }[];
    return fonts;
  });
}

/** 读取每个候选 span 的 computed font-family 与文本。 */
async function candidateStyles(
  page: Page,
  prefix: string,
): Promise<{ family: string; text: string }[]> {
  const options = page.locator(
    `[data-testid="${prefix}-options"] [role="option"] span`,
  );
  return options.evaluateAll((els) =>
    els.map((el) => ({
      family: getComputedStyle(el as HTMLElement).fontFamily,
      text: (el as HTMLElement).textContent ?? "",
    })),
  );
}

/** 每个候选 span 的归一化 font-family 等于该字体原始族名。 */
function expectGlyphMatchesFamily(
  styles: { family: string; text: string }[],
  fonts: { family: string; localized: string }[],
): void {
  expect(styles).toHaveLength(fonts.length);
  for (let i = 0; i < fonts.length; i++) {
    expect(norm(styles[i].family)).toBe(norm(fonts[i].family));
    expect(norm(styles[i].family).toLowerCase()).not.toBe("inherit");
    expect(norm(styles[i].family).toLowerCase()).not.toBe("");
  }
}

function storedConfig(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("__config__");
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
}

test.beforeEach(async () => {
  mkdirSync(ART, { recursive: true });
});

test("标题候选每项计算 font-family 严格等于该字体原始族名（非 inherit）", async ({
  page,
}) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  await page.locator('[data-testid="heading-font-h1"]').focus();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);

  expectGlyphMatchesFamily(await candidateStyles(page, "heading-font"), fonts);

  await shot(page, "heading-candidate-glyph", "heading-candidate-glyph");
});

test("候选显示名仍为本地化名，与原始族名分离", async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  await page.locator('[data-testid="heading-font-h1"]').focus();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);

  const styles = await candidateStyles(page, "heading-font");
  expect(styles.map((s) => s.text)).toEqual(fonts.map((f) => f.localized));
  const localizedOnly = fonts.filter((f) => f.localized !== f.family);
  expect(localizedOnly.length).toBeGreaterThan(0);

  // hover 第二项以高亮态截图，与无高亮的面板态区分。
  await page
    .locator('[data-testid="heading-font-options"] [role="option"]')
    .nth(1)
    .hover();
  await shot(
    page,
    "heading-candidate-localized",
    "heading-candidate-localized",
  );
});

test("正文字体候选同样以自身字形渲染", async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  await page.locator('[data-testid="body-font-h1"]').focus();
  await expect(
    page.locator('[data-testid="body-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);

  const styles = await candidateStyles(page, "body-font");
  expectGlyphMatchesFamily(styles, fonts);
  expect(styles.map((s) => s.text)).toEqual(fonts.map((f) => f.localized));

  await shot(page, "body-candidate-glyph", "body-candidate-glyph");
});

test("选中候选写盘为原始族名，取消后候选列表无残留", async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  const input = page.locator('[data-testid="heading-font-h1"]');
  const target = fonts[0];

  await input.focus();
  await page
    .locator('[data-testid="heading-font-options"] [role="option"]')
    .first()
    .click();
  await expect(input).toHaveValue(target.localized);
  await expect
    .poll(
      async () =>
        (await storedConfig(page))?.headingFonts as Record<string, string>,
    )
    .toEqual({ h1: target.family });

  // 选中后重新打开面板：候选 span 仍各自等于自身族名，不残留上一次选中字体。
  // 选中后 input 仍聚焦、面板已关；先点别的字段失焦，再点回才会重新触发 onFocus。
  await page.locator('[data-testid="heading-font-h2"]').click();
  await input.click();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);
  expectGlyphMatchesFamily(await candidateStyles(page, "heading-font"), fonts);

  // 清空提交：写盘移除该级，重新打开面板同样无残留。
  await input.fill("");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  const cleared = await storedConfig(page);
  expect((cleared?.headingFonts as Record<string, string>) ?? {}).toEqual({});

  await page.locator('[data-testid="heading-font-h2"]').click();
  await input.click();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);
  expectGlyphMatchesFamily(await candidateStyles(page, "heading-font"), fonts);

  // hover 末项以高亮态截图，与第 1 例的无高亮面板态区分。
  await page
    .locator('[data-testid="heading-font-options"] [role="option"]')
    .last()
    .hover();
  await shot(page, "no-residual-after-clear", "no-residual-after-clear");
});
