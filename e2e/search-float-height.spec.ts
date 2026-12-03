import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * #1992 搜索浮窗内容驱动高度（change editor-surface-batch26 / 2.2，S-1 / S-3）。
 *
 * 验收（票面）：
 * - 空查询：结果区节点数严格 0，面板高度 < 有结果时（无 460px 空壳）。
 * - 命中 1 → 5 行：面板高度随行数增大。
 * - 命中 > 9 行：结果容器内容盒 ≈ 9 × 行高（±2px），面板不再撑高。
 * - sessionHeight（手动拖拽）优先；重开回内容驱动（#1118 语义保持）。
 *
 * 断言一律走真实渲染的 boundingBox / 计算样式，不停留在「元素存在」。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1992");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 高度自适应",
  "",
  "甲属性一",
  "",
  "乙属性二",
  "",
  "丙属性三",
  "",
  "丁属性四",
  "",
  "戊属性五",
  "",
  ...Array.from({ length: 12 }, (_, i) => `命中 ${i + 1}`),
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/height1992.md", body, "height1992.md");
  }, DOC);
  await page.locator(".cm-content").waitFor({ state: "attached", timeout: 10000 });
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "edit" | "preview");
  }, mode);
}

function resultCount(page: Page) {
  return page.locator('[data-testid="search-float-results"]').count();
}

async function floatBox(page: Page) {
  const box = await page.locator('[data-testid="search-float"]').boundingBox();
  if (!box) throw new Error("浮窗未布局");
  return box;
}

async function resultsGeom(page: Page) {
  return page
    .locator('[data-testid="search-float-results"]')
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      const first = el.querySelector<HTMLElement>(".search-float-hit");
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      return {
        rowH: first ? first.getBoundingClientRect().height : 0,
        clientHeight: el.clientHeight,
        contentBox: el.clientHeight - pad,
        scrollHeight: el.scrollHeight,
      };
    });
}

async function dragBy(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const handle = page.locator(`[data-testid="${testId}"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`${testId} 未布局`);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 6 });
  await page.mouse.up();
}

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

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#1992 空查询：结果区节点 0，面板收缩为输入行高度（无 460 空壳）", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();

  // 空查询：结果区节点不存在。
  expect(await resultCount(page)).toBe(0);
  const empty = await floatBox(page);
  await shot(page, "01-empty-collapsed", "empty-collapsed");

  // 输入关键词后面板变高（内容驱动）。
  await page.locator('[data-testid="search-float-input"]').fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(5);
  const withHits = await floatBox(page);
  expect(withHits.height).toBeGreaterThan(empty.height + 20);
  expect(empty.height).toBeLessThan(460);
});

test("#1992 命中 1 → 5 行：面板高度随行数增大", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
  const input = page.locator('[data-testid="search-float-input"]');

  // 1 行：只命中「甲」一处（文档中仅「属性甲」含「甲」）。
  await input.fill("甲");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(1);
  const one = await floatBox(page);
  await shot(page, "02-one-row", "one-row");

  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(5);
  const five = await floatBox(page);
  expect(five.height).toBeGreaterThan(one.height + 10);
  await shot(page, "02-five-rows", "five-rows");

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(12);
  const twelve = await floatBox(page);
  expect(twelve.height).toBeGreaterThan(five.height + 10);
  await shot(page, "03-twelve-rows", "twelve-rows");
});

test("#1992 命中 >9 行：结果容器 ≈ 9 行封顶，面板不再撑高", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
  const input = page.locator('[data-testid="search-float-input"]');

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(12);

  const geom = await resultsGeom(page);
  expect(geom.rowH).toBeGreaterThan(0);
  expect(Math.abs(geom.contentBox - 9 * geom.rowH)).toBeLessThanOrEqual(2);
  expect(geom.scrollHeight).toBeGreaterThan(geom.clientHeight);

  const capped = await floatBox(page);
  await shot(page, "04-many-cap", "many-cap");

  await input.fill("属");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(5);
  const fewer = await floatBox(page);
  expect(fewer.height).toBeLessThan(capped.height);

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(12);
  const recapped = await floatBox(page);
  expect(Math.abs(recapped.height - capped.height)).toBeLessThanOrEqual(2);
});

test("#1992 手动拖拽高度优先，重开回内容驱动（#1118 语义保持）", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
  const input = page.locator('[data-testid="search-float-input"]');

  // 空态高度：⌘F 刚打开、关键词为空时的高度，作为「内容驱动」的基准。
  // （#1994 重开即清空关键词，故重开后必然回到此空态高度。）
  const empty = await floatBox(page);
  expect(await resultCount(page)).toBe(0);

  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(5);

  const before = await floatBox(page);
  await dragBy(page, "search-float-resize-s", 0, 80);
  await dragBy(page, "search-float-resize-s", 0, 80);
  const dragged = await floatBox(page);
  expect(dragged.height).toBeGreaterThan(before.height + 40);
  await shot(page, "05-session-height", "session-height");

  // 重开：sessionHeight 重置 + 关键词清空（#1994）→ 回空态内容驱动高度。
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
  const reopened = await floatBox(page);
  await expect(input).toHaveValue("");
  expect(await resultCount(page)).toBe(0);
  expect(Math.abs(reopened.height - empty.height)).toBeLessThanOrEqual(2);
  // 宽度是会话内优先（placement.width），重开保持。
  expect(Math.abs(reopened.width - dragged.width)).toBeLessThanOrEqual(1);
});

test("#2017 拖大后双击标题栏能收起：高度回内容驱动，再双击恢复拖后尺寸", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const float = page.locator('[data-testid="search-float"]');
  await expect(float).toBeVisible();
  const input = page.locator('[data-testid="search-float-input"]');
  const handle = page.locator('[data-testid="search-float-handle"]');

  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(5);

  // 拖大浮窗：写入 sessionHeight（px）。
  const before = await floatBox(page);
  await dragBy(page, "search-float-resize-s", 0, 80);
  await dragBy(page, "search-float-resize-s", 0, 80);
  const dragged = await floatBox(page);
  expect(dragged.height).toBeGreaterThan(before.height + 40);

  // 双击标题栏收起：结果区 unmount，浮窗高度必须收缩到「标题栏 + 输入行」
  // 的内容驱动高度，而不是停在拖大后的 px（#2017 回归点）。
  const box = await handle.boundingBox();
  if (!box) throw new Error("标题栏未布局");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => resultCount(page)).toBe(0);

  const collapsed = await floatBox(page);
  expect(collapsed.height).toBeLessThan(dragged.height - 40);
  // 宽度保持用户拖的值（收起只收高度，宽度语义不变）。
  expect(Math.abs(collapsed.width - dragged.width)).toBeLessThanOrEqual(1);
  await shot(page, "06-resize-collapse", "resize-collapse");

  // 再双击展开：恢复拖后尺寸（sessionHeight 保留）。
  const collapsedHandle = await handle.boundingBox();
  if (!collapsedHandle) throw new Error("标题栏未布局");
  await page.mouse.move(
    collapsedHandle.x + collapsedHandle.width / 2,
    collapsedHandle.y + collapsedHandle.height / 2,
  );
  await page.mouse.dblclick(
    collapsedHandle.x + collapsedHandle.width / 2,
    collapsedHandle.y + collapsedHandle.height / 2,
  );
  await expect
    .poll(async () => page.locator('[data-testid="search-float-hit"]').count())
    .toBe(5);

  const expanded = await floatBox(page);
  expect(Math.abs(expanded.height - dragged.height)).toBeLessThanOrEqual(2);
  await shot(page, "07-resize-expand-restore", "resize-expand-restore");
});
