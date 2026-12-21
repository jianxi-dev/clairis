import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 左栏默认钉住 / 窄窗折叠 / 隐藏记忆（data-sources-local-index 4.4 / #2936）。
 *
 * 走 e2e/mocks/tauri-mock.js：window.__biaoyue_sources__ 预置源；
 * railPinHidden 经 localStorage.__mock_config 预置（mock 的 load_config 回灌）。
 * 每态截图 + 收尾 state-coverage.json（ui-surface 证据 manifest）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1468"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2936");
mkdirSync(ART, { recursive: true });

interface StateRow {
  state: string;
  screenshot: string;
  assertion: "passed" | "failed" | "untested";
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

async function record(page: Page, state: string): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "2936-data-sources-rail-pin", states: [...byState.values()] }, null, 2)}\n`,
  );
});

const ALPHA = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/甲"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};

interface BootOpts {
  sources?: unknown[];
  width?: number;
  railPinHidden?: boolean;
  railHidden?: boolean;
}

async function boot(page: Page, opts: BootOpts = {}): Promise<void> {
  await page.setViewportSize({
    width: opts.width ?? 1440,
    height: 900,
  });
  // config 必须在 tauri-mock 之前落盘：mock 脚本执行时读 localStorage.__mock_config
  // 作为初始 aiState.config，之后 load_config 不会再覆盖已存在的值。
  await page.addInitScript((o) => {
    const cfg = {
      fontSize: 16,
      paneMode: "standard",
      paneScale: "medium",
      ...(o.railPinHidden ? { railPinHidden: true } : {}),
    };
    localStorage.setItem("__mock_config", JSON.stringify(cfg));
    if (o.railHidden) localStorage.setItem("biaoyue.railHidden", "1");
  }, opts);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((o) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(o.sources)) w.__biaoyue_sources__ = o.sources;
  }, opts);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
}

function railState(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { railState: string } };
        }
      ).__biaoyue_store__.getState().railState,
  );
}

test("≥960px + 有源 → railState = pinned 且面板可见", async ({ page }) => {
  await boot(page, { sources: [ALPHA], width: 1440 });
  await expect.poll(() => railState(page)).toBe("pinned");
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveAttribute(
    "data-rail-state",
    "pinned",
  );
  await record(page, "wide-with-source-pinned");
});

test("<960px → railState = collapsed 且面板不渲染", async ({ page }) => {
  await boot(page, { sources: [ALPHA], width: 800 });
  await expect.poll(() => railState(page)).toBe("collapsed");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await record(page, "narrow-collapsed");
});

test("手动隐藏 → 写 railHidden=1；重启后仍隐藏；手动展开清键并 pinned", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], width: 1440 });
  await expect.poll(() => railState(page)).toBe("pinned");

  await page.getByTestId("rail-collapse").click();
  await expect.poll(() => railState(page)).toBe("collapsed");
  await expect(page.evaluate(() => localStorage.getItem("biaoyue.railHidden"))).resolves.toBe(
    "1",
  );
  await record(page, "manual-hide-writes-flag");

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  await expect.poll(() => railState(page)).toBe("collapsed");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await record(page, "reload-stays-hidden");

  await page.keyboard.press("Control+\\");
  await expect.poll(() => railState(page)).toBe("pinned");
  await expect(page.evaluate(() => localStorage.getItem("biaoyue.railHidden"))).resolves.toBeNull();
  await record(page, "manual-expand-clears-flag");
});

test("railPinHidden=true：≥960px + 有源仍隐藏（固定隐藏优先）", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], width: 1440, railPinHidden: true });
  await page.waitForTimeout(300);
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await record(page, "rail-pin-hidden-priority");
});

test("resize 跨 960 阈值实时跟随（宽→窄折叠，窄→宽展开）", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], width: 1440 });
  await expect.poll(() => railState(page)).toBe("pinned");

  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(() => railState(page)).toBe("collapsed");
  await record(page, "resize-wide-to-narrow");

  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(() => railState(page)).toBe("pinned");
  await record(page, "resize-narrow-to-wide");
});
