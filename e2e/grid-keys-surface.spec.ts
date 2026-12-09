// surface-migration-batch2-v1 / 2.2（#1783）网格键盘读面守护。
// 覆盖：改 nav-vertical / nav-horizontal 后新键移动选中、旧键失效；
// 默认面下卡片直开三组修饰键（⌘N / ⌘⇧N / ⌘⌥N）仍按面生效。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const APP_URL = process.env.GRID_APP_URL ?? `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = resolve(process.cwd(), ".artifacts/1783");

const DEFAULTS = JSON.parse(
  readFileSync(
    resolve(REPO_ROOT, "src-tauri/src/resources/keybindings.default.json"),
    "utf8",
  ),
).items as { id: string; keys: { global?: string; local?: string } }[];

type Assertion = "passed" | "failed" | "untested";
interface StateRow {
  state: string;
  screenshot: string;
  assertion: Assertion;
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

function record(
  page: Page,
  state: string,
  assertion: Assertion = "passed",
): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion,
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  return page.screenshot({ path: file });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "1783-grid-keys-surface", states: [...byState.values()] }, null, 2)}\n`,
  );
});

test.use({ viewport: { width: 1200, height: 500 } });

/** 深拷贝默认面并改一条的 global 键位。 */
function withKey(id: string, key: string): unknown[] {
  return DEFAULTS.map((item) =>
    item.id === id ? { ...item, keys: { global: key } } : item,
  );
}

async function boot(page: Page, keybindings: unknown[] | null = null) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (keybindings !== null) {
    await page.addInitScript((items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
        items;
    }, keybindings);
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function seed(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        setState: (s: Record<string, unknown>) => void;
      };
    };
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const files = [];
    for (let i = 0; i < 16; i += 1) {
      const isSecond = i === 1;
      const ext = isSecond ? "png" : "txt";
      files.push({
        path: `/lib/kb-${String(i).padStart(2, "0")}.${ext}`,
        title: `键盘${String(i).padStart(2, "0")}.${ext}`,
        openedAt: iso(now - i * 1_000),
        excerpt: i === 0 ? "# 键盘导航\n\n第一份文档正文。" : "",
      });
    }
    w.__biaoyue_store__.setState({
      recentFiles: files,
      scrollPositions: {},
      scene: "workspace",
    });
  });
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

async function enterGrid(page: Page): Promise<void> {
  await page.keyboard.press("Control+Shift+Backslash");
  await expect(page.locator('[data-testid="grid"]')).toBeVisible();
}

function selectedPath(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      document
        .querySelector('[data-selected="true"]')
        ?.getAttribute("data-grid-item") ?? null,
  );
}

interface PaneLeaf {
  id: string;
  tabs: (string | null)[];
}

interface PaneState {
  scene: string;
  dir: string | null;
  focusedPaneId: string;
  leaves: PaneLeaf[];
}

function paneState(page: Page): Promise<PaneState> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            scene: string;
            paneRoot: {
              type: string;
              id?: string;
              dir?: string;
              tabs?: string[];
              children?: unknown[];
            };
            focusedPaneId: string;
            tabs: Record<string, { path: string | null }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const leaves: PaneLeaf[] = [];
    const walk = (node: {
      type: string;
      id?: string;
      tabs?: string[];
      children?: unknown[];
    }) => {
      if (node.type === "leaf") {
        leaves.push({
          id: node.id ?? "",
          tabs: (node.tabs ?? []).map((id) => st.tabs[id]?.path ?? null),
        });
      } else if (node.children) {
        for (const child of node.children) {
          walk(child as Parameters<typeof walk>[0]);
        }
      }
    };
    walk(st.paneRoot);
    return {
      scene: st.scene,
      dir: st.paneRoot.type === "node" ? (st.paneRoot.dir ?? null) : null,
      focusedPaneId: st.focusedPaneId,
      leaves,
    };
  });
}

function numberedPath(page: Page, digit: number): Promise<string | null> {
  return page.evaluate((n) => {
    const badge = document.querySelector(`[data-grid-number="${n}"]`);
    return (
      badge?.closest("[data-grid-item]")?.getAttribute("data-grid-item") ?? null
    );
  }, digit);
}

test("改 nav-vertical=n/m：n 下移、m 上移、旧键 j 失效", async ({ page }) => {
  mkdirSync(ART, { recursive: true });
  await boot(page, withKey("nav-vertical", "n/m"));
  await seed(page);
  await enterGrid(page);

  expect(await selectedPath(page)).toBe("/lib/kb-00.txt");

  await page.keyboard.press("n");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-04.txt");
  await record(page, "01-remap-vertical-down");

  await page.keyboard.press("j");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-04.txt");

  await page.keyboard.press("m");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-00.txt");
  await record(page, "02-remap-vertical-up");
});

test("改 nav-horizontal=a/d：d 右移、旧键 l 失效", async ({ page }) => {
  mkdirSync(ART, { recursive: true });
  await boot(page, withKey("nav-horizontal", "a/d"));
  await seed(page);
  await enterGrid(page);

  expect(await selectedPath(page)).toBe("/lib/kb-00.txt");

  await page.keyboard.press("d");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-01.png");
  await record(page, "03-remap-horizontal-right");

  await page.keyboard.press("l");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-01.png");

  await page.keyboard.press("a");
  await expect.poll(() => selectedPath(page)).toBe("/lib/kb-00.txt");
});

test("默认面：⌘2 打开第 2 张、⌘⇧2 右分、⌘⌥2 下分", async ({ page }) => {
  mkdirSync(ART, { recursive: true });
  await boot(page);
  await seed(page);
  await enterGrid(page);

  await page.keyboard.down("Control");
  await expect(page.locator('[data-grid-number="2"]')).toHaveCount(1);
  const secondPath = await numberedPath(page, 2);
  expect(secondPath).toBe("/lib/kb-01.png");

  await page.keyboard.press("2");
  await page.keyboard.up("Control");

  await expect
    .poll(() => paneState(page).then((s) => s.scene))
    .toBe("workspace");
  let state = await paneState(page);
  let focused = state.leaves.find((l) => l.id === state.focusedPaneId);
  expect(focused?.tabs).toContain(secondPath);
  await record(page, "04-card-open");

  await enterGrid(page);
  await page.keyboard.down("Control");
  const splitRightPath = await numberedPath(page, 2);
  await page.keyboard.down("Shift");
  await page.keyboard.press("2");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");

  await expect.poll(() => paneState(page).then((s) => s.dir)).toBe("row");
  state = await paneState(page);
  focused = state.leaves.find((l) => l.id === state.focusedPaneId);
  expect(focused?.tabs).toContain(splitRightPath);
  await record(page, "05-card-split-right");

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seed(page);
  await enterGrid(page);
  await page.keyboard.down("Control");
  const splitDownPath = await numberedPath(page, 2);
  await page.keyboard.down("Alt");
  await page.keyboard.press("2");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Control");

  await expect.poll(() => paneState(page).then((s) => s.dir)).toBe("col");
  state = await paneState(page);
  focused = state.leaves.find((l) => l.id === state.focusedPaneId);
  expect(focused?.tabs).toContain(splitDownPath);
  await record(page, "06-card-split-down");
});
