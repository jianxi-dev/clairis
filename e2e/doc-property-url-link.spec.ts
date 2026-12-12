import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2411 网址值链接化。
 *
 * http/https 网址值渲染为可点链接，点击经系统默认浏览器打开（Tauri
 * open_file_external）；非 http/https 按纯文本不可点；点击值区空白进入编辑。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档与 open_file_external 桩，断言落到真实渲染。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const URL_DOC = `---
title: 网址属性
site: https://example.com/docs
---

# 正文
`;

const URL_SKIP_INK_DOC = `---
title: 网址下划线
site: https://example.com/path
---

# 正文
`;

const NON_HTTP_DOC = `---
title: 非网址协议
site: ftp://example.com/file
---

# 正文
`;

interface BridgeWindow {
  __open_external_calls__: string[];
  __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
  __biaoyue_store__: {
    getState: () => { setEditorMode: (m: string) => void };
  };
  __biaoyue_editor_store__: {
    getState: () => {
      setConfig: (c: { propAliasMap?: Record<string, string> }) => void;
      configLoaded: boolean;
    };
  };
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    (window as unknown as BridgeWindow).__open_external_calls__ = [];
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content: string,
  path = "/Users/test/url-link.md",
): Promise<void> {
  await page.evaluate(
    (args) => {
      const w = window as unknown as BridgeWindow;
      w.__biaoyue_openFile__(args.path, args.content, "url-link.md");
    },
    { path, content },
  );
  // load_config 异步落地会覆盖 propAliasMap，等配置加载完再注入别名。
  await page.waitForFunction(
    () =>
      (window as unknown as BridgeWindow).__biaoyue_editor_store__.getState()
        .configLoaded,
    null,
    { timeout: 10000 },
  );
  await page.evaluate(() => {
    const w = window as unknown as BridgeWindow;
    w.__biaoyue_editor_store__.getState().setConfig({
      propAliasMap: { site: "url" },
    });
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

function panel(page: Page): Locator {
  return page.locator('[data-testid="dpb-b"]');
}

test("#2411 http/https 网址渲染为可点链接，href 正确", async ({ page }) => {
  await boot(page);
  await openDoc(page, URL_DOC);
  const link = panel(page).locator(
    '[data-key="site"] [data-testid="dpb-url-link"]',
  );
  await expect(link).toBeVisible();
  await expect(link).toHaveJSProperty("tagName", "A");
  await expect(link).toHaveAttribute("href", "https://example.com/docs");
  await expect(link).toHaveText("https://example.com/docs");
});

test("#2411 点击链接调起系统打开，不进入编辑态", async ({ page }) => {
  await boot(page);
  await openDoc(page, URL_DOC);
  const link = panel(page).locator(
    '[data-key="site"] [data-testid="dpb-url-link"]',
  );
  await link.click();
  const calls = await page.evaluate(
    () => (window as unknown as BridgeWindow).__open_external_calls__,
  );
  expect(calls).toEqual(["https://example.com/docs"]);
  await expect(
    panel(page).locator('[data-key="site"] [data-testid="dpb-input"]'),
  ).toHaveCount(0);
});

test("#2411 点击值区空白进入编辑态", async ({ page }) => {
  await boot(page);
  await openDoc(page, URL_DOC);
  const row = panel(page).locator('[data-key="site"]');
  const copyBtn = row.locator('[data-testid="dpb-copy"]');
  const copyBox = await copyBtn.boundingBox();
  expect(copyBox).not.toBeNull();
  await page.mouse.click(copyBox!.x + copyBox!.width + 20, copyBox!.y + copyBox!.height / 2);
  await expect(row.locator('[data-testid="dpb-input"]')).toBeVisible();
});

test("#2411 非 http/https 按纯文本渲染，不出链接且仍可编辑", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, NON_HTTP_DOC, "/Users/test/url-nonhttp.md");
  await expect(
    panel(page).locator('[data-key="site"] [data-testid="dpb-url-link"]'),
  ).toHaveCount(0);
  const value = panel(page).locator(
    '[data-key="site"] [data-testid="dpb-value"]',
  );
  await expect(value).toBeVisible();
  await expect(value).toHaveJSProperty("tagName", "SPAN");
  await expect(value).toHaveText("ftp://example.com/file");
  await value.click();
  await expect(
    panel(page).locator('[data-key="site"] [data-testid="dpb-input"]'),
  ).toBeVisible();
});

test("#2460 网址下划线不跳过降部与斜杠（skip-ink:none）", async ({ page }) => {
  await boot(page);
  await openDoc(page, URL_SKIP_INK_DOC, "/Users/test/url-skip-ink.md");
  const link = panel(page).locator(
    '[data-key="site"] [data-testid="dpb-url-link"]',
  );
  await expect(link).toHaveText("https://example.com/path");
  await expect(link).toHaveCSS("text-decoration-line", /underline/);
  expect(
    await link.evaluate(
      (el) => getComputedStyle(el).textDecorationSkipInk,
    ),
  ).toBe("none");

  await link.hover();
  await expect(link).toHaveCSS("text-decoration-line", /underline/);
  expect(
    await link.evaluate(
      (el) => getComputedStyle(el).textDecorationSkipInk,
    ),
  ).toBe("none");
});

test("#2460 预览态网址下划线同样不跳过降部与斜杠", async ({ page }) => {
  await boot(page);
  await openDoc(page, URL_SKIP_INK_DOC, "/Users/test/url-skip-ink-preview.md");
  await page.evaluate(() => {
    const w = window as unknown as BridgeWindow;
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const link = page
    .locator('[data-testid="doc-property-host"]')
    .locator('[data-key="site"] [data-testid="dpb-url-link"]');
  await expect(link).toHaveText("https://example.com/path");
  await expect(link).toHaveCSS("text-decoration-line", /underline/);
  expect(
    await link.evaluate(
      (el) => getComputedStyle(el).textDecorationSkipInk,
    ),
  ).toBe("none");
});
