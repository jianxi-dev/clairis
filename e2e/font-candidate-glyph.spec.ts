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
 * 断言一律读真实计算样式（getComputedStyle），字体原始族名从 mock 提供的
 * 枚举列表读取（不硬编码）。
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

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("http://localhost:1424", { waitUntil: "networkidle" });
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

/** mock 枚举的字体列表（family/localized 顺序与 tauri-mock.js 一致）。 */
async function systemFonts(
  page: Page,
): Promise<{ family: string; localized: string }[]> {
  return page.evaluate(() => {
    const fonts = (
      window as unknown as {
        __biaoyue_system_fonts__?: { family: string; localized: string }[];
      }
    ).__biaoyue_system_fonts__;
    if (Array.isArray(fonts)) return fonts;
    // mock 未暴露时回退到与 DEFAULT_SYSTEM_FONTS 同序的常量。
    return [
      { family: "PingFang SC", localized: "苹方-简" },
      { family: "Hiragino Sans GB", localized: "冬青黑体-简" },
      { family: "Songti SC", localized: "宋体-简" },
      { family: "Heiti SC", localized: "黑体-简" },
      { family: "STHeiti", localized: "华文黑体" },
      { family: "Kaiti SC", localized: "楷体-简" },
      { family: "Arial", localized: "Arial" },
      { family: "Helvetica", localized: "Helvetica" },
      { family: "Times New Roman", localized: "Times New Roman" },
      { family: "Georgia", localized: "Georgia" },
      { family: "Menlo", localized: "Menlo" },
      { family: "SF Mono", localized: "SF Mono" },
      { family: "Noto Sans CJK SC", localized: "思源黑体 SC" },
      { family: "Source Han Sans SC", localized: "思源黑体 SC" },
      { family: "Noto Sans", localized: "Noto Sans" },
      { family: "Noto Serif CJK SC", localized: "思源宋体 SC" },
      { family: "Source Han Serif SC", localized: "思源宋体 SC" },
      { family: "Inter", localized: "Inter" },
      { family: "JetBrains Mono", localized: "JetBrains Mono" },
      { family: "Fira Code", localized: "Fira Code" },
      { family: "IBM Plex Sans", localized: "IBM Plex Sans" },
      { family: "Microsoft YaHei", localized: "微软雅黑" },
      { family: "SimSun", localized: "宋体" },
      { family: "SimHei", localized: "黑体" },
    ];
  });
}

/** 打开某选择器面板，返回候选 span（每项的显示名节点）。 */
async function openOptions(
  page: Page,
  prefix: string,
): Promise<ReturnType<Page["locator"]>> {
  const input = page.locator(`[data-testid="${prefix}-h1"]`);
  await input.focus();
  const options = page.locator(
    `[data-testid="${prefix}-options"] [role="option"] span`,
  );
  await expect(options.first()).toBeVisible();
  return options;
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
  await openOptions(page, "heading-font");
  const styles = await candidateStyles(page, "heading-font");

  expect(styles).toHaveLength(fonts.length);
  for (let i = 0; i < fonts.length; i++) {
    const expected = fonts[i].family;
    // 计算值可能带引号（如 "Times New Roman"），比较时归一化引号与空白。
    const actual = styles[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    expect(actual).toBe(
      expected
        .split(",")
        .map((part) => part.trim().replace(/^["']|["']$/g, ""))
        .join(","),
    );
    expect(actual.toLowerCase()).not.toBe("inherit");
    expect(actual.toLowerCase()).not.toBe("");
  }

  await shot(page, "heading-candidate-glyph", "heading-candidate-glyph");
});

test("候选显示名仍为本地化名，与原始族名分离", async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  await openOptions(page, "heading-font");
  const styles = await candidateStyles(page, "heading-font");

  expect(styles.map((s) => s.text)).toEqual(fonts.map((f) => f.localized));
  // 显示名不等于原始族名（本地化名与族名不同者）。
  const localizedOnly = fonts.filter((f) => f.localized !== f.family);
  expect(localizedOnly.length).toBeGreaterThan(0);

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
  await openOptions(page, "body-font");
  const styles = await candidateStyles(page, "body-font");

  expect(styles).toHaveLength(fonts.length);
  for (let i = 0; i < fonts.length; i++) {
    const expected = fonts[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    const actual = styles[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    expect(actual).toBe(expected);
    expect(actual.toLowerCase()).not.toBe("inherit");
  }
  expect(styles.map((s) => s.text)).toEqual(fonts.map((f) => f.localized));

  await shot(page, "body-candidate-glyph", "body-candidate-glyph");
});

test("取消选择后候选列表不残留上一次选中字体的 font-family", async ({
  page,
}) => {
  await boot(page);
  await openSettings(page);
  await openAppearance(page);

  const fonts = await systemFonts(page);
  const input = page.locator('[data-testid="heading-font-h1"]');

  // 选中一个字体（模拟点击候选项）。
  await input.focus();
  const firstOption = page
    .locator('[data-testid="heading-font-options"] [role="option"]')
    .first();
  await firstOption.click();
  await expect(input).toHaveValue(fonts[0].localized);

  // 重新打开面板：候选 span 的 font-family 仍各自等于自身族名，
  // 不残留上一次选中字体的族名。
  // 选中后 input 仍聚焦、面板已关；先点别的字段失焦，再点回才会重新触发 onFocus。
  await page.locator('[data-testid="heading-font-h2"]').click();
  await input.click();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);
  const styles = await candidateStyles(page, "heading-font");
  for (let i = 0; i < fonts.length; i++) {
    const expected = fonts[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    const actual = styles[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    expect(actual).toBe(expected);
  }

  // 取消选择（清空）后再开面板，同样无残留。
  await input.fill("");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await page.locator('[data-testid="heading-font-h2"]').click();
  await input.click();
  await expect(
    page.locator('[data-testid="heading-font-options"] [role="option"]'),
  ).toHaveCount(fonts.length);
  const afterClear = await candidateStyles(page, "heading-font");
  for (let i = 0; i < fonts.length; i++) {
    const expected = fonts[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    const actual = afterClear[i].family
      .split(",")
      .map((part) => part.trim().replace(/^["']|["']$/g, ""))
      .join(",");
    expect(actual).toBe(expected);
  }

  await shot(page, "no-residual-after-clear", "no-residual-after-clear");
});
