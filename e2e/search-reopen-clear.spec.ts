import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * #1994 重开搜索浮窗清空关键词（S-1 / D5）。
 *
 * 关闭后 ⌘F 再开：输入框值为空、结果区节点 0、正文 `.cm-search-hit` 0、
 * 选中/悬停残留重置；位置与尺寸会话内保留语义不变（只清关键词）。
 * 再输入关键词后一切正常工作（无状态残废）。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 切模式。断言落到输入框 value、结果区节点数与正文
 * 高亮节点数，不停留在「元素存在」。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1994");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 属性面板",
  "",
  "这是属性面板的正文。",
  "",
  "## 第二段",
  "",
  "属性面板可以配置。",
].join("\n");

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
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "search.md");
    },
    { path: "/Users/test/search.md", content },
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

/** 正文 `.cm-search-hit` 节点数（#1841 持久高亮）。 */
function hitCount(page: Page) {
  return page.locator(".cm-search-hit").count();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#1994 关闭后 ⌘F 重开：关键词清空、结果区 0、正文高亮清除、选中重置", async ({
  page,
}) => {
  const float = page.locator('[data-testid="search-float"]');
  const input = page.locator('[data-testid="search-float-input"]');

  await page.keyboard.press("Meta+f");
  await expect(float).toBeVisible();
  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(3);
  await expect.poll(async () => hitCount(page)).toBe(3);

  // 选中残留：↓ 换选到第 2 行，重开后选中必须回到 0。
  await page.keyboard.press("ArrowDown");
  await expect(float.locator('[data-testid="search-float-hit"]').nth(1)).toHaveClass(
    /search-float-hit-cur/,
  );
  await shot(page, "01-with-query", "with-query");

  // Esc 关闭：浮窗隐藏，正文高亮随关闭清除。
  await page.keyboard.press("Escape");
  await expect(float).toBeHidden();
  await expect.poll(async () => hitCount(page)).toBe(0);
  await shot(page, "02-closed", "closed");

  // ⌘F 重开：关键词清空 → 输入框空、结果区节点 0、正文高亮 0、选中 0。
  await page.keyboard.press("Meta+f");
  await expect(float).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "",
  );
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="search-float-results"]')).toHaveCount(
    0,
  );
  await expect.poll(async () => hitCount(page)).toBe(0);
  await expect(float.locator('[data-testid="search-float-hit-cur"]')).toHaveCount(
    0,
  );
  await shot(page, "03-reopened-cleared", "reopened-cleared");

  // 重新输入：一切正常工作，无状态残废。
  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(3);
  await expect.poll(async () => hitCount(page)).toBe(3);
  await expect(float.locator('[data-testid="search-float-hit"]').nth(0)).toHaveClass(
    /search-float-hit-cur/,
  );
  await shot(page, "04-refilled", "refilled");
});

test("#1994 位置与尺寸会话内保留：拖后位置重开不动，仅清关键词", async ({
  page,
}) => {
  const float = page.locator('[data-testid="search-float"]');
  const input = page.locator('[data-testid="search-float-input"]');

  await page.keyboard.press("Meta+f");
  await expect(float).toBeVisible();
  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(3);

  const handle = page.locator('[data-testid="search-float-handle"]');
  const box = await handle.boundingBox();
  if (!box) throw new Error("标题栏未布局");
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 90, startY + 60, { steps: 6 });
  await page.mouse.up();

  const moved = await float.boundingBox();
  if (!moved) throw new Error("浮窗未布局");

  await page.keyboard.press("Escape");
  await expect(float).toBeHidden();
  await page.keyboard.press("Meta+f");
  await expect(float).toBeVisible();

  // 只清关键词：位置保持拖后坐标，输入框为空。
  await expect(input).toHaveValue("");
  const reopened = await float.boundingBox();
  if (!reopened) throw new Error("浮窗未布局");
  expect(Math.abs(reopened.x - moved.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(reopened.y - moved.y)).toBeLessThanOrEqual(2);
});
