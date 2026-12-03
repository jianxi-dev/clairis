import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #1986 搜索浮窗收起→展开后行尾 ⌘1~⌘9 快捷键列恢复常驻（S-3）。
 *
 * 收起时结果区整块 unmount（SearchReplacePanel 的 `!collapsed` 门禁）；
 * 展开后若 `firstVisibleIndex` 未重算 / 滚动监听未重挂，键位列会停滞在收起前的
 * 绑定（行 0~8 仍显示 ⌘1~⌘9，或整列空），不随可视行重绑。
 * 这里走真实双击标题栏收起 / 展开，断言每可视行 `.search-float-key` 存在、
 * `position: sticky; right: 0`，且滚动后键位随可视前 9 行重绑。
 *
 * 断言镜像 #1117（e2e/search-float.spec.ts）与 #1057 的键位列契约。
 */

const LONG_DOC = Array.from(
  { length: 21 },
  (_, i) => `第 ${i + 1} 段命中`,
).join("\n\n");

const ART = path.resolve(process.cwd(), ".artifacts/1986");

async function recordState(page: Page, state: string): Promise<void> {
  mkdirSync(ART, { recursive: true });
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART, "state-coverage.json");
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
    `${JSON.stringify({ task: "1986-search-key-persist", states }, null, 2)}\n`,
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "search.md");
    },
    { path: "/Users/test/key-persist.md", content: LONG_DOC },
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

async function nextFrames(page: Page, count = 2): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = () => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

interface KeyBindingReport {
  firstVisible: number;
  selected: number;
  rows: Array<{ index: number; key: string }>;
}

async function keyBindingReport(float: Locator): Promise<KeyBindingReport> {
  return float
    .locator('[data-testid="search-float-results"]')
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const top = rect.top + parseFloat(cs.paddingTop);
      const bottom = rect.bottom - parseFloat(cs.paddingBottom);
      const rowEls = Array.from(
        el.querySelectorAll<HTMLElement>('[data-testid="search-float-hit"]'),
      );
      let firstVisible = 0;
      for (let i = 0; i < rowEls.length; i++) {
        const b = rowEls[i].getBoundingClientRect();
        if (b.top >= top - 1 && b.bottom <= bottom + 1) {
          firstVisible = i;
          break;
        }
      }
      const cur = el.querySelector<HTMLElement>(".search-float-hit-cur");
      return {
        firstVisible,
        selected: cur ? Number(cur.dataset.index) : -1,
        rows: rowEls.map((row) => ({
          index: Number(row.dataset.index),
          key:
            row.querySelector<HTMLElement>(".search-float-key")?.textContent ??
            "",
        })),
      };
    });
}

/** 每个可视行的键位列：存在 + computed sticky/right。 */
async function visibleKeyStyles(
  float: Locator,
): Promise<Array<{ index: number; position: string; right: string }>> {
  return float
    .locator('[data-testid="search-float-results"]')
    .evaluate((el) => {
      const rr = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const top = rr.top + parseFloat(cs.paddingTop);
      const bottom = rr.bottom - parseFloat(cs.paddingBottom);
      const rows = Array.from(
        el.querySelectorAll<HTMLElement>('[data-testid="search-float-hit"]'),
      );
      const out: Array<{ index: number; position: string; right: string }> = [];
      rows.forEach((row) => {
        const b = row.getBoundingClientRect();
        const visible = b.top >= top - 1 && b.bottom <= bottom + 1;
        if (!visible) return;
        const key = row.querySelector<HTMLElement>(".search-float-key");
        if (!key) {
          out.push({ index: Number(row.dataset.index), position: "MISSING", right: "MISSING" });
          return;
        }
        const kcs = getComputedStyle(key);
        out.push({
          index: Number(row.dataset.index),
          position: kcs.position,
          right: kcs.right,
        });
      });
      return out;
    });
}

async function handleBox(page: Page) {
  const box = await page
    .locator('[data-testid="search-float-handle"]')
    .boundingBox();
  if (!box) throw new Error("标题栏未布局");
  return box;
}

async function toggleCollapse(page: Page): Promise<void> {
  const box = await handleBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.dblclick(cx, cy);
  await nextFrames(page);
}

/** 指针移出结果行，避免悬停选中干扰键位断言。 */
async function movePointerAway(page: Page): Promise<void> {
  await page.mouse.move(8, 8);
  await nextFrames(page);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#1986 收起→展开后键位列恢复常驻：每可视行 sticky right:0 且滚动重绑", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const float = page.locator('[data-testid="search-float"]');
  await expect(float).toBeVisible();
  await page.locator('[data-testid="search-float-input"]').fill("命中");
  const results = float.locator('[data-testid="search-float-results"]');
  const rows = float.locator('[data-testid="search-float-hit"]');
  await expect(rows).toHaveCount(21);

  // 态 0 初始：可视前 9 行有键位，键位列 sticky。
  let report = await keyBindingReport(float);
  expect(report.firstVisible).toBe(0);
  expect(report.rows[0].key).toBe("↵");
  for (let i = 1; i < 9; i++) {
    expect(report.rows[i].key).toBe(`⌘${i + 1}`);
  }
  await recordState(page, "00-initial-keys");

  // 收起：结果区整块 unmount。
  await toggleCollapse(page);
  await expect(
    float.locator('[data-testid="search-float-results"]'),
  ).toHaveCount(0);
  await recordState(page, "01-collapsed");

  // 展开：结果区恢复，21 行重挂。
  await toggleCollapse(page);
  await expect(
    float.locator('[data-testid="search-float-results"]'),
  ).toBeVisible();
  await expect(rows).toHaveCount(21);
  await nextFrames(page, 4);
  await movePointerAway(page);

  // 展开后键位列必须恢复：每个可视行都有 .search-float-key 且 sticky right:0。
  const sticky = await visibleKeyStyles(float);
  expect(sticky.length).toBeGreaterThan(0);
  for (const row of sticky) {
    expect(row.position, `可视行 ${row.index} 键位列 position`).toBe("sticky");
    expect(row.right, `可视行 ${row.index} 键位列 right`).toBe("0px");
  }
  await recordState(page, "02-expanded-keys-sticky");

  // 展开后键位重绑到可视前 9 行（firstVisible 回到 0）。
  // 选中行可能是展开瞬间指针悬停的那一行（hover 选中），断言相对于
  // firstVisible 的 ⌘N 绑定与「选中行 ↵」契约，不钉死选中行号。
  report = await keyBindingReport(float);
  expect(report.firstVisible).toBe(0);
  expect(report.rows[report.selected].key).toBe("↵");
  for (let k = 0; k < 9; k++) {
    const index = report.firstVisible + k;
    if (index === report.selected) continue;
    expect(report.rows[index].key, `可视行 ${index} 键位`).toBe(`⌘${k + 1}`);
  }
  for (let i = 9; i < 21; i++) {
    expect(report.rows[i].key).toBe("");
  }

  // 展开后滚动：键位随可视前 9 行重绑（滚到底部 → 可视 12~20）。
  await results.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await nextFrames(page);
  report = await keyBindingReport(float);
  expect(report.firstVisible).toBe(12);
  for (let k = 0; k < 9; k++) {
    const index = report.firstVisible + k;
    if (index === report.selected) continue;
    expect(report.rows[index].key, `滚动后可视行 ${index} 键位`).toBe(
      `⌘${k + 1}`,
    );
  }
  for (let i = 0; i < 12; i++) {
    expect(report.rows[i].key).not.toContain("⌘");
  }
  await recordState(page, "03-rebound-after-scroll");

  // 滚动后键位列仍 sticky 常驻。
  const stickyAfterScroll = await visibleKeyStyles(float);
  expect(stickyAfterScroll.length).toBeGreaterThan(0);
  for (const row of stickyAfterScroll) {
    expect(row.position, `滚动后可视行 ${row.index} 键位列 position`).toBe(
      "sticky",
    );
    expect(row.right, `滚动后可视行 ${row.index} 键位列 right`).toBe("0px");
  }
});
