import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2410 文本值换行与展示。
 *
 * 缺陷：文本值录入时第一次超宽不换行，必须先按回车才换行。
 * 修法：文本类值编辑态一律多行文本域（white-space: pre-wrap + 自动增高）；
 * 展示态去掉两行截断（.dpb-clamp2），改为 .dpb-text-wrap 全量显示。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档；断言落到真实渲染的换行与截断。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 文本换行
note: 短备注
---

# 正文
`;

const LONG_DOC = `---
title: 长文本展示
note: 这是一段很长的属性值，用来验证展示态不再两行截断。它必须足够长，长到在面板宽度内也无法一行放下，因而会折成多行；修复后应全量显示，而不是被截断到两行。再补充更多文字确保超过三行，验证 scrollHeight 与 clientHeight 相等（无溢出隐藏）。
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC, path = "/Users/test/text-wrap.md"): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "text-wrap.md");
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

function panel(page: Page): Locator {
  return page.locator('[data-testid="dpb-b"]');
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#2410 编辑态：短文本值进入编辑即多行文本域，首次超宽即换行（无需先回车）", async ({
  page,
}) => {
  const row = panel(page).locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await expect(input).toBeVisible();
  await expect(input).toHaveJSProperty("tagName", "TEXTAREA");

  const singleLine = await input.evaluate((el) => el.getBoundingClientRect().height);

  // 输入超长无空格文本，不按回车：应自动换行、高度增长。
  await input.fill("一".repeat(240));
  const wrapped = await input.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      height: el.getBoundingClientRect().height,
      whiteSpace: cs.whiteSpace,
      wordBreak: cs.wordBreak,
      overflowWrap: cs.overflowWrap,
      scrollHeight: el.scrollHeight,
    };
  });

  expect(wrapped.whiteSpace).toBe("pre-wrap");
  expect(wrapped.wordBreak).toBe("break-word");
  expect(wrapped.overflowWrap).toBe("break-word");
  expect(wrapped.height).toBeGreaterThan(singleLine + 1);
  expect(wrapped.scrollHeight).toBeGreaterThan(singleLine);
});

test("#2410 展示态：长文本值全量显示，无两行截断", async ({ page }) => {
  await openDoc(page, LONG_DOC, "/Users/test/text-wrap-long.md");
  const value = panel(page).locator('[data-key="note"] [data-testid="dpb-value"]');
  await expect(value).toBeVisible();

  const metrics = await value.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      cls: el.className,
      maxHeight: cs.maxHeight,
      overflow: cs.overflow,
      whiteSpace: cs.whiteSpace,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    };
  });

  expect(metrics.cls).toContain("dpb-text-wrap");
  expect(metrics.cls).not.toContain("dpb-clamp2");
  expect(metrics.maxHeight).toBe("none");
  expect(metrics.overflow).not.toBe("hidden");
  expect(metrics.whiteSpace).toBe("pre-wrap");
  // 全量显示：内容不被截断。
  expect(metrics.scrollHeight).toBe(metrics.clientHeight);
  expect(metrics.clientHeight).toBeGreaterThan(0);
});

test("#2410 编辑态输入长文本后提交，展示态全量显示且内容不丢", async ({ page }) => {
  const row = panel(page).locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  const long = "这是一段很长的属性值用来验证提交后展示态全量显示".repeat(3);
  await input.fill(long);
  await input.press("Enter");

  const value = row.locator('[data-testid="dpb-value"]');
  await expect(value).toHaveCount(1);
  expect(await value.textContent()).toBe(long);
  const metrics = await value.evaluate((el) => ({
    cls: el.className,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  expect(metrics.cls).toContain("dpb-text-wrap");
  expect(metrics.scrollHeight).toBe(metrics.clientHeight);
});
