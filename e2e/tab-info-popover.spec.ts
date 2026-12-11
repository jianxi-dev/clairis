import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * editor-surface-batch19 B7 / R-14（#845）：页签名下拉信息窗。
 *
 * 锚点：A-14.1 信息窗行数 = 3；A-14.2 可点击路径层数 ≥ 1（点击在文件管理器定位）；
 *       A-14.3 最近保存时间文案非空。
 * tab-title-info-surface 1.1 / #1104 起：外壳为 8px 圆角矩形、宽度取 token
 * `--tab-info-width`（#1138 起 256px），完整文件名换行显示（A-2.1…A-2.4）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = ".artifacts/1104";
const ART_1181 = ".artifacts/1181";
const INFO = '[data-testid="tab-info-popover"]';

const FILE_A = "/Users/mason/Documents/TJProject/HSYH/费用/招待明细.md";
const FILE_B =
  "/Users/mason/ToHighs/clairis/docs/delivery/softcopyright/very/long/nested/path/deep/文件名.md";
const DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");

async function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  await page.screenshot({ path: `${ART}/${name}.png` });
}

async function shot1181(page: Page, name: string) {
  mkdirSync(ART_1181, { recursive: true });
  await page.screenshot({ path: `${ART_1181}/${name}.png` });
}

/** #1329 证据采集：截图落 .artifacts/1329/ 并合并 state-coverage.json。 */
async function recordState(page: Page, state: string): Promise<void> {
  const ART = path.resolve(process.cwd(), ".artifacts/1329");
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
    `${JSON.stringify({ task: "1329", states }, null, 2)}\n`,
  );
}

async function activeTab(page: Page): Promise<Locator> {
  const tab = page.locator('[data-tab-id][aria-selected="true"]').first();
  await expect(tab).toBeVisible();
  return tab;
}

async function boot(page: Page, path: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        p.split("/").pop() ?? p,
      );
    },
    [path, DOC],
  );
}

test("页签名信息窗：三行 + 可点击路径层 + 最近保存时间 + 8px 圆角固定宽度", async ({
  page,
}) => {
  await boot(page, FILE_A);
  const tab = await activeTab(page);
  await tab.hover();

  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });

  // A-14.1 + P-11：四行——文件名 / 路径 / 字段显隐 / 时间
  await expect(info.locator(".tab-info__row")).toHaveCount(4);
  await expect(info.getByTestId("tab-info-name")).toContainText("招待明细.md");

  // A-14.2：文件夹链每层可点击，层数 = 路径目录层数
  const layers = info.locator("[data-path-layer]");
  expect(await layers.count()).toBeGreaterThanOrEqual(1);
  expect(await layers.count()).toBe(6);

  // A-14.3：最近保存时间文案非空
  const time = (await info.getByTestId("tab-info-time").innerText()).trim();
  expect(time).toMatch(/^最近保存: .+$/);

  // A-2.1/A-2.4：外壳为 8px 圆角矩形、宽度取 token --tab-info-width（设计系统 §5 浮层档）
  const shell = await info.evaluate((el) => {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return { radius: cs.borderRadius, width: rect.width };
  });
  const tokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      radius: cs.getPropertyValue("--radius-8").trim(),
      width: parseFloat(cs.getPropertyValue("--tab-info-width")),
    };
  });
  expect(shell.radius).toBe(tokens.radius);
  expect(Math.abs(shell.width - tokens.width)).toBeLessThanOrEqual(1);

  await shot(page, "popover-open");

  // 指针移入信息窗不关闭；悬停某层出现可点击 affordance
  const documentsLayer = info.locator(
    '[data-path-layer="/Users/mason/Documents"]',
  );
  await documentsLayer.hover();
  await shot(page, "path-layer-hover");

  // 点击该层在文件管理器定位该层目录
  const before = await page.evaluate(
    () =>
      (window as unknown as { __reveal_calls__?: string[] }).__reveal_calls__ ??
      [],
  );
  await documentsLayer.click();
  await expect(info).toHaveCount(0, { timeout: 3000 });
  const after = await page.evaluate(
    () =>
      (window as unknown as { __reveal_calls__?: string[] }).__reveal_calls__ ??
      [],
  );
  expect(after.length).toBe(before.length + 1);
  expect(after[after.length - 1]).toBe("/Users/mason/Documents");
});

test("字段显隐行仅活动页签渲染，点击不关闭信息窗（#1314 / P-11）", async ({
  page,
}) => {
  await boot(page, FILE_A);
  const info = page.locator(INFO);
  const firstTab = page.locator("[data-tab-id]").filter({
    hasText: "招待明细",
  });
  await (await activeTab(page)).hover();
  await expect(info).toBeVisible({ timeout: 3000 });

  const row = info.getByTestId("tab-info-fields");
  await expect(row).toBeVisible();
  const toggle = row.getByTestId("tab-info-fields-toggle");
  await expect(toggle).toHaveText("隐藏字段");
  await expect(row).toContainText("0 个字段");
  await expect(row).toContainText("⌘⇧Y");
  await shot(page, "tab-info-fields-row");

  // 打开第二个文件使其成为活动页签；悬停非活动的第一个页签 → 不渲染显隐行
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        "文件名.md",
      );
    },
    [FILE_B, DOC],
  );
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });

  await firstTab.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(0);

  // 活动页签（第二个）显示显隐行；点击只切换标签文案，不关闭信息窗
  const secondTab = page.locator("[data-tab-id]").filter({ hasText: "文件名" });
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  await secondTab.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(toggle).toHaveText("隐藏字段");
  await toggle.click();
  await expect(info).toBeVisible();
  await expect(toggle).toHaveText("显示字段");
});

test("非 markdown 活动页签不渲染字段行，markdown 活动页签渲染，切换无残留（#2444 / P-11）", async ({
  page,
}) => {
  const TXT = "/Users/mason/Documents/TJProject/HSYH/费用/招待明细.txt";
  const MD = "/Users/mason/Documents/TJProject/HSYH/费用/招待明细.md";
  const MD2 = "/Users/mason/Documents/TJProject/HSYH/费用/第二篇.md";
  await boot(page, TXT);
  const info = page.locator(INFO);

  // A-1.1：非 markdown 活动页签 → 字段行节点数 0（信息窗其余行仍在）
  const txtTab = await activeTab(page);
  await txtTab.hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.locator(".tab-info__row")).toHaveCount(3);
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(0);
  await expect(info.getByTestId("tab-info-name")).toContainText(
    "招待明细.txt",
  );
  await shot(page, "2444-non-md-no-fields-row");

  // A-1.2：切到 markdown 活动页签 → 字段行恢复（节点数 1）
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        "招待明细.md",
      );
    },
    [MD, DOC],
  );
  const mdTab = page.locator("[data-tab-id]").filter({
    hasText: "招待明细.md",
  });
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  await mdTab.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(1);
  await expect(info.getByTestId("tab-info-fields-toggle")).toHaveText(
    "隐藏字段",
  );
  await shot(page, "2444-md-active-fields-row");

  // A-1.3：非活动 markdown 页签 → 字段行节点数 0（活动页签条件不被移除）
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        "第二篇.md",
      );
    },
    [MD2, DOC],
  );
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  await mdTab.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(0);
  await shot(page, "2444-inactive-md-no-fields-row");

  // A-1.4：markdown ↔ 非 markdown 活动页签往返，字段行随活动页签类型出现/消失，无残留
  const txtTab2 = page.locator("[data-tab-id]").filter({
    hasText: "招待明细.txt",
  });
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  await txtTab2.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(0);
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  const activeMd = page.locator('[data-tab-id][aria-selected="true"]');
  await expect(activeMd).toContainText("第二篇.md");
  await activeMd.hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(1);
  await shot(page, "2444-switch-no-residue");
});

test("字段显隐行前置状态图标随面板同步切换，无内联 SVG（#1329 / D11）", async ({
  page,
}) => {
  await boot(page, FILE_A);
  const info = page.locator(INFO);
  await (await activeTab(page)).hover();
  await expect(info).toBeVisible({ timeout: 3000 });

  const row = info.getByTestId("tab-info-fields");
  const toggle = row.getByTestId("tab-info-fields-toggle");
  const icon = row.getByTestId("tab-info-fields-icon");

  // A-9.1：面板可见 → 按钮「隐藏字段」+ eyeOff；计数与快捷键说明仍在
  await expect(toggle).toHaveText("隐藏字段");
  await expect(icon.locator("svg[data-icon]")).toHaveAttribute(
    "data-icon",
    "eyeOff",
  );
  await expect(row).toContainText("0 个字段");
  await expect(row).toContainText("⌘⇧Y");
  await expect(row.locator("svg:not([data-icon])")).toHaveCount(0);
  await recordState(page, "visible-row");

  // A-9.2/A-9.3：点击后文案变「显示字段」、图标同步切到 eye
  await toggle.click();
  await expect(toggle).toHaveText("显示字段");
  await expect(icon.locator("svg[data-icon]")).toHaveAttribute(
    "data-icon",
    "eye",
  );
  await expect(row.locator("svg:not([data-icon])")).toHaveCount(0);
  await recordState(page, "hidden-state-eye");

  // A-9.3：再次点击回到 eyeOff，切换不含残留旧图标
  await toggle.click();
  await expect(toggle).toHaveText("隐藏字段");
  await expect(icon.locator("svg[data-icon]")).toHaveAttribute(
    "data-icon",
    "eyeOff",
  );
  await expect(row.locator("svg:not([data-icon])")).toHaveCount(0);
  await recordState(page, "restored-row");

  // 第四态：非活动页签不渲染显隐行（P-11 活动页签限定）
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        "第二篇.md",
      );
    },
    [FILE_B, DOC],
  );
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });
  const firstTab = page.locator("[data-tab-id]").filter({
    hasText: "招待明细",
  });
  await firstTab.first().hover();
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.getByTestId("tab-info-fields")).toHaveCount(0);
  await recordState(page, "inactive-tab-row-absent");
});

test("信息窗提供复制路径与复制文件两个动作（A-3.1/A-3.2/A-3.3）", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: APP_URL,
  });
  await boot(page, FILE_A);
  const tab = await activeTab(page);
  await tab.hover();

  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });

  // A-3.1：最近保存时间行右侧两个复制动作，文件名行不再有
  const timeRow = info.getByTestId("tab-info-time");
  const copyPathBtn = timeRow.getByTestId("tab-copy-path");
  const copyFileBtn = timeRow.getByTestId("tab-copy-file");
  await expect(copyPathBtn).toHaveCount(1);
  await expect(copyFileBtn).toHaveCount(1);
  await expect(
    info.getByTestId("tab-info-name").locator(".tab-info__copy"),
  ).toHaveCount(0);
  await shot1181(page, "copy-buttons-time-row");

  // A-3.2：复制路径 = 绝对路径；成功提示为锚定触发按钮的悬浮 toast
  const toast = page.getByTestId("tab-copy-toast");
  await copyPathBtn.click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe(FILE_A);
  await expect(toast).toHaveText("已复制路径");
  await expect(toast).toBeVisible();
  await shot1181(page, "toast-appear");

  // A-3.3：复制文件走原生命令，携带同一路径
  await copyFileBtn.click();
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __copy_file_calls__?: string[] })
        .__copy_file_calls__ ?? [],
  );
  expect(calls).toEqual([FILE_A]);
  await expect(toast).toHaveText("已复制文件");

  await shot(page, "copy-actions");
});

test.describe("非 macOS 平台", () => {
  test.use({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
  });

  test("不渲染「复制文件」动作，只保留复制路径", async ({ page }) => {
    await boot(page, FILE_A);
    const tab = await activeTab(page);
    await tab.hover();
    const info = page.locator(INFO);
    await expect(info).toBeVisible({ timeout: 3000 });
    await expect(info.getByTestId("tab-copy-path")).toHaveCount(1);
    await expect(info.getByTestId("tab-copy-file")).toHaveCount(0);
    mkdirSync(".artifacts/1105", { recursive: true });
    await page.screenshot({ path: ".artifacts/1105/non-mac.png" });
  });
});

test("超长文件名换行且不溢出（A-2.2/A-2.3）", async ({ page }) => {
  const longName =
    "/Users/mason/Documents/tab-title-info-surface/very-long-filename-abcdefghijklmnopqrstuvwxyz.md";
  await boot(page, longName);
  const tab = await activeTab(page);
  await tab.hover();
  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });

  const nameRow = info.getByTestId("tab-info-name");
  const metrics = await nameRow.evaluate((row) => {
    const name = row.querySelector<HTMLElement>(".tab-info__name")!;
    const cs = getComputedStyle(name);
    return {
      whiteSpace: cs.whiteSpace,
      rowScrollWidth: row.scrollWidth,
      rowClientWidth: row.clientWidth,
      nameOverflowing: name.scrollWidth > name.clientWidth + 1,
    };
  });
  expect(metrics.whiteSpace).toBe("normal");
  expect(metrics.rowScrollWidth).toBeLessThanOrEqual(
    metrics.rowClientWidth + 1,
  );
  expect(metrics.nameOverflowing).toBe(false);
  await shot(page, "popover-long-filename-wrap");
});

test("长路径换行态与无路径态", async ({ page }) => {
  await boot(page, FILE_B);
  const tab = await activeTab(page);
  await tab.hover();
  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });
  await expect(info.locator(".tab-info__row")).toHaveCount(4);
  // 长路径换行：信息窗高度明显大于单行三行态
  const height = await info.evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(90);
  await shot(page, "popover-wrapped-long-path");

  // 无路径页签（未保存）：不弹信息窗
  await page.evaluate(() =>
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { newTabWith: (t: string, c: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .newTabWith("未保存笔记", "正文"),
  );
  const unsaved = await activeTab(page);
  await expect(unsaved).toContainText("未保存笔记");
  await page.clock.install();
  await unsaved.hover();
  await page.clock.fastForward(600);
  await expect(page.locator(INFO)).toHaveCount(0);
  await shot(page, "no-path-state");
});

test("信息窗宽度取 token 256px，复制图标在时间行右侧且两图形可区分（#1181）", async ({
  page,
}) => {
  await boot(page, FILE_A);
  const tab = await activeTab(page);
  await tab.hover();

  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });

  const tokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return { width: parseFloat(cs.getPropertyValue("--tab-info-width")) };
  });
  expect(tokens.width).toBe(256);

  // A-2.6：计算宽度严格等于 token 当前值，不含硬编码像素
  const width = await info.evaluate((el) => el.getBoundingClientRect().width);
  expect(Math.abs(width - tokens.width)).toBeLessThanOrEqual(1);

  // A-2.7：最近保存时间行右侧恰有两个复制按钮（复制路径 / 复制文件）
  const timeRow = info.getByTestId("tab-info-time");
  const copyBtns = timeRow.locator(".tab-info__copy button");
  await expect(copyBtns).toHaveCount(2);
  const afterTime = await timeRow.evaluate((row) => {
    const time = row.querySelector(".tab-info__time");
    const copy = row.querySelector(".tab-info__copy");
    return !!(
      time &&
      copy &&
      time.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  expect(afterTime).toBe(true);

  const iconNames = await copyBtns.evaluateAll((els) =>
    els.map((el) => el.querySelector("svg")?.getAttribute("data-icon")),
  );
  expect(iconNames).toEqual(["copyPath", "copyFile"]);
  const pathShapes = await copyBtns.evaluateAll((els) =>
    els.map((el) =>
      Array.from(el.querySelectorAll("path"))
        .map((p) => p.getAttribute("d"))
        .join("|"),
    ),
  );
  expect(pathShapes[0]).not.toBe(pathShapes[1]);

  // A-2.8：两个复制图标默认计算颜色严格等于新增弱化档 --app-text-4
  //（spec §6：比 --app-text-3 更淡；#1856 起取代 --app-text-3）
  const expectedColor = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "var(--app-text-4)";
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const colors = await copyBtns.evaluateAll((els) =>
    els.map((el) => getComputedStyle(el).color),
  );
  expect(colors).toEqual([expectedColor, expectedColor]);

  await shot1181(page, "icons-distinguishable");
});

test("复制成功 toast：出现、锚定按钮、约 2000ms 自动消失、不阻挡指针（#1181）", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: APP_URL,
  });
  await boot(page, FILE_A);
  const tab = await activeTab(page);
  await tab.hover();
  const info = page.locator(INFO);
  await expect(info).toBeVisible({ timeout: 3000 });

  await page.clock.install();
  const copyPathBtn = info.getByTestId("tab-copy-path");
  await copyPathBtn.click();
  const toast = page.getByTestId("tab-copy-toast");
  await expect(toast).toHaveText("已复制路径");
  await expect(toast).toBeVisible();

  const metrics = await toast.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { radius: cs.borderRadius, pointerEvents: cs.pointerEvents };
  });
  expect(metrics.radius).toBe("999px");
  expect(metrics.pointerEvents).toBe("none");

  const toastRect = await toast.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width };
  });
  const btnRect = await copyPathBtn.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  expect(toastRect.top).toBeGreaterThan(btnRect.top + btnRect.height - 1);
  expect(
    Math.abs(
      toastRect.left + toastRect.width / 2 - (btnRect.left + btnRect.width / 2),
    ),
  ).toBeLessThanOrEqual(2);

  await shot1181(page, "toast-appear-timed");

  await page.clock.runFor(1500);
  await expect(toast).toBeVisible();
  await page.clock.runFor(600);
  await expect(toast).toHaveCount(0);
  await shot1181(page, "toast-dismissed");
});

test.describe("信息窗复制图标弱化色 + hover + 图形（#1856 / batch24 4.3）", () => {
  const ART_1856 = ".artifacts/1856";

  async function shot1856(page: Page, name: string) {
    mkdirSync(ART_1856, { recursive: true });
    const file = path.join(ART_1856, `${name}.png`);
    await page.screenshot({ path: file });
    execFileSync(
      "bash",
      [
        "scripts/cw-evidence.sh",
        "record-state",
        path.resolve(process.cwd(), ART_1856),
        "--state",
        name,
        "--screenshot",
        file,
        "--assertion",
        "passed",
      ],
      { stdio: "ignore" },
    );
  }

  async function resolvedColor(page: Page, variable: string) {
    return page.evaluate((name) => {
      const probe = document.createElement("div");
      probe.style.color = `var(${name})`;
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, variable);
  }

  test("默认色 = 新增弱化档 --app-text-4，且严格比 --app-text-3 更淡", async ({
    page,
  }) => {
    await boot(page, FILE_A);
    await (await activeTab(page)).hover();
    const info = page.locator(INFO);
    await expect(info).toBeVisible({ timeout: 3000 });

    const copyBtns = info
      .getByTestId("tab-info-time")
      .locator(".tab-info__copy button");
    await expect(copyBtns).toHaveCount(2);

    const faint = await resolvedColor(page, "--app-text-4");
    const text3 = await resolvedColor(page, "--app-text-3");
    const colors = await copyBtns.evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).color),
    );
    expect(colors).toEqual([faint, faint]);
    expect(colors[0]).not.toBe(text3);

    const lighter = await page.evaluate(
      ([a, b]) => {
        const toLuminance = (value: string) => {
          const [r, g, blue] = value
            .match(/\d+(\.\d+)?/g)!
            .slice(0, 3)
            .map(Number);
          const f = (c: number) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(blue);
        };
        return toLuminance(a) > toLuminance(b);
      },
      [faint, text3],
    );
    expect(lighter).toBe(true);

    await info.getByTestId("tab-info-name").hover();
    await shot1856(page, "01-default-faint");
  });

  test("真实 hover 复制图标：计算色变亮到 --app-text", async ({ page }) => {
    await boot(page, FILE_A);
    await (await activeTab(page)).hover();
    const info = page.locator(INFO);
    await expect(info).toBeVisible({ timeout: 3000 });

    const timeRow = info.getByTestId("tab-info-time");
    const copyPathBtn = timeRow.getByTestId("tab-copy-path");
    const copyFileBtn = timeRow.getByTestId("tab-copy-file");

    const faint = await resolvedColor(page, "--app-text-4");
    const text = await resolvedColor(page, "--app-text");

    expect(await copyPathBtn.evaluate((el) => getComputedStyle(el).color)).toBe(
      faint,
    );
    expect(await copyFileBtn.evaluate((el) => getComputedStyle(el).color)).toBe(
      faint,
    );

    await copyPathBtn.hover();
    await expect
      .poll(() => copyPathBtn.evaluate((el) => getComputedStyle(el).color))
      .toBe(text);
    expect(await copyFileBtn.evaluate((el) => getComputedStyle(el).color)).toBe(
      faint,
    );
    await shot1856(page, "02-hover-copy-path");

    await copyFileBtn.hover();
    await expect
      .poll(() => copyFileBtn.evaluate((el) => getComputedStyle(el).color))
      .toBe(text);
    await shot1856(page, "03-hover-copy-file");

    await page.mouse.move(900, 620);
    await expect(info).toHaveCount(0, { timeout: 3000 });
    await (await activeTab(page)).hover();
    await expect(info).toBeVisible({ timeout: 3000 });
    await expect
      .poll(() => copyFileBtn.evaluate((el) => getComputedStyle(el).color))
      .toBe(faint);
  });

  test("复制图形为 copyPath / copyFile，与两套图标源逐字一致", async ({
    page,
  }) => {
    await boot(page, FILE_A);
    await (await activeTab(page)).hover();
    const info = page.locator(INFO);
    await expect(info).toBeVisible({ timeout: 3000 });

    const copyBtns = info
      .getByTestId("tab-info-time")
      .locator(".tab-info__copy button");
    const names = await copyBtns.evaluateAll((els) =>
      els.map((el) => el.querySelector("svg")?.getAttribute("data-icon")),
    );
    expect(names).toEqual(["copyPath", "copyFile"]);

    const source = JSON.parse(
      readFileSync("src-tauri/src/resources/icons.default.json", "utf8"),
    ) as {
      items: Array<{
        key: string;
        parts?: Array<{ s?: string; d?: string }>;
        s?: string;
        d?: string;
      }>;
    };
    const sourceShapes = (key: string) => {
      const item = source.items.find((entry) => entry.key === key);
      if (!item) return "";
      if (item.parts) {
        return item.parts.map((part) => part.s ?? part.d ?? "").join("|");
      }
      return item.s ?? item.d ?? "";
    };
    const expectedPath = sourceShapes("copyPath");
    const expectedFile = sourceShapes("copyFile");
    expect(expectedPath.length).toBeGreaterThan(0);
    expect(expectedFile.length).toBeGreaterThan(0);

    const shapes = await copyBtns.evaluateAll((els) =>
      els.map((el) =>
        Array.from(el.querySelectorAll("path"))
          .map((p) => p.getAttribute("d"))
          .join("|"),
      ),
    );
    expect(shapes).toHaveLength(2);
    expect(shapes[0]).toBe(expectedPath);
    expect(shapes[1]).toBe(expectedFile);
    expect(shapes[0]).not.toBe(shapes[1]);

    await info.locator('[data-path-layer="/Users/mason"]').hover();
    await shot1856(page, "04-copy-shapes");
  });

  test("标题与路径保持左对齐（text-align: left）", async ({ page }) => {
    await boot(page, FILE_A);
    await (await activeTab(page)).hover();
    const info = page.locator(INFO);
    await expect(info).toBeVisible({ timeout: 3000 });

    const aligns = await info.evaluate((el) => {
      const name = el.querySelector<HTMLElement>(".tab-info__name");
      const path = el.querySelector<HTMLElement>(".tab-info__path");
      return {
        name: name ? getComputedStyle(name).textAlign : null,
        path: path ? getComputedStyle(path).textAlign : null,
      };
    });
    expect(aligns.name).toBe("left");
    expect(aligns.path).toBe("left");

    await info.locator('[data-path-layer="/Users/mason/Documents"]').hover();
    await shot1856(page, "05-left-aligned");
  });
});

test.describe("横向滑入相邻页签：信息窗保持挂载、锚点平移、内容平滑切换（#2445）", () => {
  const ART_2445 = ".artifacts/2445";

  async function shot2445(page: Page, name: string) {
    mkdirSync(ART_2445, { recursive: true });
    const file = path.join(ART_2445, `${name}.png`);
    await page.screenshot({ path: file });
    execFileSync(
      "bash",
      [
        "scripts/cw-evidence.sh",
        "record-state",
        path.resolve(process.cwd(), ART_2445),
        "--state",
        name,
        "--screenshot",
        file,
        "--assertion",
        "passed",
      ],
      { stdio: "ignore" },
    );
  }

  /** 打开两个页签，返回页签条内相邻两页签的横向中心坐标。 */
  async function twoAdjacentTabs(
    page: Page,
  ): Promise<{ a: { x: number; y: number }; b: { x: number; y: number } }> {
    await boot(page, FILE_A);
    await page.evaluate(
      ([p, c]) => {
        const w = window as unknown as Record<string, unknown>;
        (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
          p,
          c,
          "文件名.md",
        );
      },
      [FILE_B, DOC],
    );
    const tabs = page.locator("[data-tab-id]");
    await expect(tabs).toHaveCount(2);
    const boxA = await tabs.nth(0).boundingBox();
    const boxB = await tabs.nth(1).boundingBox();
    if (!boxA || !boxB) throw new Error("页签矩形不可得");
    return {
      a: { x: boxA.x + boxA.width / 2, y: boxA.y + boxA.height / 2 },
      b: { x: boxB.x + boxB.width / 2, y: boxB.y + boxB.height / 2 },
    };
  }

  test("已开态横向滑入相邻页签：节点不卸载、锚点平移、内容切换、离开仍关闭", async ({
    page,
  }) => {
    const { a, b } = await twoAdjacentTabs(page);
    const info = page.locator(INFO);

    // 首悬停：满 400ms 才弹出（保留首悬停延迟）。
    await page.mouse.move(a.x, a.y, { steps: 4 });
    await expect(info).toBeVisible({ timeout: 3000 });
    await expect(info.getByTestId("tab-info-name")).toContainText(
      "招待明细.md",
    );
    await shot2445(page, "01-open-on-a");

    // 记录信息窗节点，并挂 MutationObserver 统计「移除→重挂」次数。
    // 关键断言：滑入 B 的全过程中节点数恒 ≥ 1，不出现卸载空窗。
    await page.evaluate(() => {
      const w = window as unknown as {
        __info_removals__?: number;
        __info_node__?: HTMLDivElement | null;
      };
      w.__info_removals__ = 0;
      const obs = new MutationObserver(() => {
        const nodes = document.querySelectorAll('[data-testid="tab-info-popover"]');
        if (nodes.length === 0) w.__info_removals__! += 1;
      });
      obs.observe(document.body, { childList: true, subtree: true });
      w.__info_node__ =
        document.querySelector<HTMLDivElement>('[data-testid="tab-info-popover"]');
    });

    // 横向滑入 B（多步移动，模拟真实指针轨迹）。
    await page.mouse.move(b.x, b.y, { steps: 12 });

    // 内容切换为 B。
    await expect(info.getByTestId("tab-info-name")).toContainText("文件名.md");
    await expect(info.getByTestId("tab-info-path")).toContainText("very");
    await expect(info.getByTestId("tab-info-path")).toContainText("deep");

    // 锚点平移：信息窗左缘与页签 B 左缘差 ≤ 2px。
    // 平移有 160ms CSS transition，等它稳定后再测（否则读到动画中间值）。
    const boxB = await page.locator("[data-tab-id]").nth(1).boundingBox();
    expect(boxB).not.toBeNull();
    await expect
      .poll(
        async () => {
          const popBox = await info.boundingBox();
          return popBox ? Math.abs(popBox.x - boxB!.x) : Infinity;
        },
        { timeout: 3000 },
      )
    .toBeLessThanOrEqual(2);

    // 节点从未被移除（无卸载空窗）。
    const removals = await page.evaluate(
      () =>
        (window as unknown as { __info_removals__?: number }).__info_removals__ ??
        0,
    );
    expect(removals).toBe(0);
    // 单实例：始终只有一个 tab-info-popover。
    await expect(info).toHaveCount(1);
    await shot2445(page, "02-moved-to-b");

    // 平移有 CSS transition（非瞬时跳变）：计算样式含 left/top 过渡。
    const transition = await info.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        property: cs.transitionProperty,
        duration: cs.transitionDuration,
      };
    });
    expect(transition.property).toContain("left");
    expect(transition.property).toContain("top");
    expect(parseFloat(transition.duration)).toBeGreaterThan(0);

    // 滑回 A：内容恢复为 A，无 B 残留。
    await page.mouse.move(a.x, a.y, { steps: 12 });
    await expect(info.getByTestId("tab-info-name")).toContainText(
      "招待明细.md",
    );
    await expect(info.getByTestId("tab-info-path")).toContainText("费用");
    await expect(info.getByTestId("tab-info-path")).not.toContainText("very");
    const removalsAfterBack = await page.evaluate(
      () =>
        (window as unknown as { __info_removals__?: number }).__info_removals__ ??
        0,
    );
    expect(removalsAfterBack).toBe(0);
    await shot2445(page, "03-back-to-a");

    // 离开页签条整体：160ms 后关闭。
    await page.mouse.move(900, 620, { steps: 4 });
    await expect(info).toHaveCount(0, { timeout: 3000 });
    await shot2445(page, "04-closed-on-leave");
  });
});
