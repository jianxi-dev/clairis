import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const SPLIT_RIGHT = "Control+Alt+ArrowRight";
const ART = path.resolve(process.cwd(), ".artifacts/2457");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

async function shot(page: Page, name: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  return page.screenshot({ path: file }).then(() => {
    execFileSync(
      EVIDENCE,
      [
        "record-state",
        ART,
        "--state",
        name,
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
  await page.addInitScript(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: unknown) => unknown;
        metadata: Record<string, unknown>;
      };
      __dragCalls__: number;
    };
    w.__TAURI_INTERNALS__.metadata = {
      ...w.__TAURI_INTERNALS__.metadata,
      currentWindow: { label: "main" },
    };
    w.__dragCalls__ = 0;
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(
      file,
      `# ${file}\n\n正文段落，用于检查拖拽时的文字选择。`,
      "doc",
    );
  }, p);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
}

function selectionLength(page: Page): Promise<number> {
  return page.evaluate(() => window.getSelection()?.toString().length ?? 0);
}

function dragFlag(page: Page): Promise<string | null> {
  return page.evaluate(() =>
    document.documentElement.getAttribute("data-tab-drag"),
  );
}

function dragCalls(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __dragCalls__: number }).__dragCalls__,
  );
}

/** 页签条空白处：取条右端内侧一点，elementFromPoint 必须命中 .tab-strip 自身。 */
async function blankPoint(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.locator(".tab-strip").first().boundingBox())!;
  const point = { x: box.x + box.width - 10, y: box.y + box.height / 2 };
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.className?.toString() ?? "",
    point,
  );
  expect(hit, "空白取样点必须落在 .tab-strip 自身").toContain("tab-strip");
  return point;
}

test("拖拽页签经过正文不选中文字", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/tds/a.md");
  await page.keyboard.press(SPLIT_RIGHT);
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  await openFile(page, "/tmp/tds/b.md");

  const tab = page.locator('[data-pane-id="main"] [data-tab-id]').first();
  const box = await tab.boundingBox();
  if (!box) throw new Error("页签不可测量");
  const target = page.locator("[data-pane-id]").last();
  const targetBox = await target.boundingBox();
  if (!targetBox) throw new Error("目标栏不可测量");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, {
    steps: 3,
  });
  await expect.poll(() => dragFlag(page)).toBe("true");

  await page.mouse.move(
    targetBox.x + targetBox.width / 2,
    targetBox.y + targetBox.height / 2,
    { steps: 8 },
  );
  expect(await selectionLength(page)).toBe(0);

  await page.mouse.up();
  await expect.poll(() => dragFlag(page)).toBeNull();
  expect(await selectionLength(page)).toBe(0);
});

test("[#2457] 空白拖窗阈值前移动：禁选标记在位、无选区、不触发拖窗", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await boot(page);
  await openFile(page, "/tmp/2457/pre.md");

  const from = await blankPoint(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y, { steps: 3 });

  await expect.poll(() => dragFlag(page)).toBe("true");
  expect(await selectionLength(page)).toBe(0);
  expect(await dragCalls(page)).toBe(0);
  await shot(page, "blank-drag-pre-threshold");

  await page.mouse.up();
  await expect.poll(() => dragFlag(page)).toBeNull();
  expect(await selectionLength(page)).toBe(0);
});

test("[#2457] 空白拖窗越过阈值：startDragging 恰好一次、无选区、标记复位", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await boot(page);
  await openFile(page, "/tmp/2457/post.md");

  const from = await blankPoint(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y, { steps: 2 });
  expect(await dragCalls(page)).toBe(0);
  await page.mouse.move(from.x + 40, from.y, { steps: 6 });

  await expect.poll(() => dragCalls(page)).toBe(1);
  expect(await selectionLength(page)).toBe(0);
  await shot(page, "blank-drag-post-threshold");

  await page.mouse.up();
  await expect.poll(() => dragFlag(page)).toBeNull();
  expect(await dragCalls(page)).toBe(1);
  expect(await selectionLength(page)).toBe(0);
});

test("[#2457] 空白拖窗后文档属性面板文字恢复可选（禁选不残留）", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(
      "/tmp/2457/restore.md",
      `---\ntitle: 恢复探针\nauthor: 张三\n---\n\n# 标题\n\n正文段落文字。`,
      "restore",
    );
  });
  await expect
    .poll(() => page.locator("[data-tab-id]").count(), { timeout: 10000 })
    .toBeGreaterThan(0);
  await expect(page.locator(".dpb-panel").first()).toBeVisible();

  const from = await blankPoint(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y, { steps: 2 });
  await expect.poll(() => dragFlag(page)).toBe("true");
  await page.mouse.up();
  await expect.poll(() => dragFlag(page)).toBeNull();

  const panel = page.locator(".dpb-panel").first();
  await expect(panel).toBeVisible();
  const userSelect = await panel.evaluate(
    (el) => getComputedStyle(el).userSelect,
  );
  expect(userSelect).not.toBe("none");
});

test("只有聚焦栏的活动页签保留类型色，栏目聚焦无蓝框", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/tds/a.md");
  await page.keyboard.press(SPLIT_RIGHT);
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  await openFile(page, "/tmp/tds/b.md");

  const focused = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { focusedPaneId: string } };
        }
      ).__biaoyue_store__.getState().focusedPaneId,
  );
  const panes = page.locator("[data-pane-id]");
  const ids = await panes.evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-pane-id")),
  );

  for (const id of ids) {
    const active = page.locator(`[data-pane-id="${id}"] [data-tab-id]`).first();
    const fill = await active.locator("svg").first().getAttribute("fill");
    if (id === focused) {
      expect(fill).toContain("--type-markdown");
    } else {
      expect(fill).toBe("var(--app-chrome-rest)");
    }
    const shadow = await page
      .locator(`[data-pane-id="${id}"]`)
      .evaluate((el) => getComputedStyle(el).boxShadow);
    expect(shadow).not.toContain("inset");
  }

  const titleColor = await page
    .locator(`[data-pane-id="${focused}"] [data-tab-id]`)
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  const strong = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--app-text-strong)";
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(titleColor).toBe(strong);
});
