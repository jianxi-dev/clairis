import { test, expect, type Page } from "@playwright/test";

/**
 * #2368（change=editor-surface-batch22/9.1）：页签名硬裁到可用宽度，不用省略号。
 *
 * 断言口径取自 navigation delta 的 Scenario「页签名硬裁无省略号」：
 * 标题容器 overflow: hidden、text-overflow: clip、white-space: nowrap、
 * -webkit-line-clamp: none，且渲染文本不含「…」；完整名由悬停信息窗承载。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const LONG_PATH =
  "/tmp/2368/very-long-tab-title-abcdefghijklmnopqrstuvwxyz-0123456789-abcdefghijklmnopqrstuvwxyz-9876543210.md";
const LONG_TITLE = LONG_PATH.split("/").pop()!;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (path: string, content: string, title: string) => void;
    };
    w.__biaoyue_openFile__(file, `# ${file.split("/").pop()}\n\n内容。`, "doc");
  }, p);
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

type TitleMetrics = {
  overflow: string;
  textOverflow: string;
  whiteSpace: string;
  lineClamp: string;
  clipped: boolean;
  rendered: string;
  lines: number;
};

async function readTitle(page: Page): Promise<TitleMetrics> {
  return page.locator('[data-testid="tab-title"]').last().evaluate((el) => {
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || el.getBoundingClientRect().height;
    return {
      overflow: cs.overflow,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace,
      lineClamp: cs.webkitLineClamp,
      clipped: el.scrollWidth > el.clientWidth + 1,
      rendered: el.textContent ?? "",
      lines: Math.round(el.getBoundingClientRect().height / lineHeight),
    };
  });
}

test("长名页签名硬裁到可用宽度，无省略号；完整名由信息窗承载（#2368）", async ({
  page,
}) => {
  // 收窄视口，让长名确实超过页签分配宽度
  await page.setViewportSize({ width: 900, height: 800 });
  await boot(page);
  await openFile(page, LONG_PATH);

  const m = await readTitle(page);
  expect(m.overflow).toBe("hidden");
  expect(m.textOverflow).toBe("clip");
  expect(m.whiteSpace).toBe("nowrap");
  expect(m.lineClamp).toBe("none");
  expect(m.lines).toBe(1);
  expect(m.clipped).toBe(true);
  expect(m.rendered).not.toContain("…");
  expect(m.rendered).toBe(LONG_TITLE);

  // 完整名仍由页签名信息窗承载：悬停页签，信息窗文件名含完整名且不截断
  const tab = page.locator("[data-tab-id]").last();
  await tab.hover();
  const info = page.locator('[data-testid="tab-info-popover"]');
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-name")).toContainText(LONG_TITLE);
  const name = info.locator(".tab-info__name");
  await expect
    .poll(async () =>
      name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    .toBe(true);
});
