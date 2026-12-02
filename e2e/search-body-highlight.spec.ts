import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 正文搜索命中持久高亮（#1841 / D6）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 切模式。断言落到 CM6 正文的 `.cm-search-hit` 装饰
 * 节点数与计算样式，不停留在「元素存在」。
 *
 * 范围：只覆盖 CM6 正文（编辑态 / 源码态）。阅读 / 预览态由 PreviewView
 * （HTML）渲染，不在本票范围。
 */

/** 含 3 处重复词的文档：正文里「命中」出现 3 次。 */
const DOC = ["# 标题", "", "正文命中一", "", "正文命中二", "", "结尾命中"].join(
  "\n",
);

const ART_1841 = path.resolve(process.cwd(), ".artifacts/1841");

async function recordState1841(page: Page, state: string): Promise<void> {
  mkdirSync(ART_1841, { recursive: true });
  const file = path.join(ART_1841, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART_1841, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "1841-search-body-highlight", states }, null, 2)}\n`,
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string): Promise<void> {
  await page.evaluate((c) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/highlight.md", c, "highlight.md");
  }, content);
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

/** 正文 `.cm-search-hit` 节点数。 */
async function hitCount(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelectorAll(".cm-search-hit").length,
  );
}

/** 正文 `.cm-search-hit` 的计算背景色（无节点时为 null）。 */
async function hitBackground(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".cm-search-hit");
    return el ? getComputedStyle(el).backgroundColor : null;
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);
  await setMode(page, "edit");
});

test("#1841 编辑态：⌘F 输入重复词后正文全部命中持久高亮，清空 / 关闭即清除", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );

  // 正文 3 处命中全部高亮，且背景非透明（真实可见）。
  await expect.poll(async () => hitCount(page)).toBe(3);
  expect(await hitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");
  await recordState1841(page, "01-edit-all-hits");

  // 清空查询 → 正文高亮清除。
  await page.locator('[data-testid="search-float-clear"]').click();
  await expect.poll(async () => hitCount(page)).toBe(0);
  await recordState1841(page, "03-clear-query");

  // 再输入后关闭浮窗（Esc）→ 正文高亮清除。
  await input.fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await expect.poll(async () => hitCount(page)).toBe(0);
  await recordState1841(page, "04-close-cleared");
});

test("#1841 源码态：同一浮窗在源码态也高亮正文全部命中", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  await page.locator('[data-testid="search-float-input"]').fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);

  await setMode(page, "source");
  await expect.poll(async () => hitCount(page)).toBe(3);
  expect(await hitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");
  await recordState1841(page, "02-source-all-hits");
});
