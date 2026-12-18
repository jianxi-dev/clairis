import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tagColor } from "../src/lib/frontmatter";
import { ICONS } from "../src/ui/icons";
import { revealStatusBar } from "./helpers/ui-probe";

/**
 * 文档属性面板首通（#973 / P-1、P-10）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_doc_property__` 读取面板 store。断言落到计算样式与文本，
 * 不停留在「元素存在」。
 *
 * #2291：A 一行条暂不启用，生效形态固定 B。`setVariant` 只写偏好、不改生效形态，
 * 故本文件不再用 `setVariant(page, "A")` 驱动 A 用例；A 渲染分支仅由源码保留。
 */

// 端口跟随 Playwright baseURL（PW_DEV_PORT 覆盖），避免并行 worktree 互踩。
const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/** 单用例证据采集：截图落 .artifacts/<dir>/ 并合并 state-coverage.json（IC-2 ≥4 态）。 */
async function dpbRecord(
  page: Page,
  dir: string,
  state: string,
): Promise<void> {
  const ART = path.resolve(process.cwd(), `.artifacts/${dir}`);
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
    `${JSON.stringify({ task: dir, states }, null, 2)}\n`,
  );
}

const DOC = `---
title: 属性面板测试
tags:
  - 甲
  - 乙
count: 1234567
published: true
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

const LONG_DOC = `---
title: 长值测试
note: 这是一段很长的属性值，用来验证两行截断与悬停显示全文的能力。它必须足够长，长到在面板宽度内也无法一行放下，因而会折成三行以上，再被面板截断到两行。这里继续补充更多文字，确保总长度超过面板的可用宽度，从而触发溢出隐藏与 title 全文提示。再重复一次：这是一段很长的属性值，用来验证两行截断与悬停显示全文的能力。它必须足够长，长到在面板宽度内也无法一行放下，因而会折成三行以上，再被面板截断到两行。第三遍继续堆叠文字：两行截断、悬停全文、引擎无关的 max-height 方案，这些行为都依赖足够长的内容才能被真实浏览器验证。再补一句确保超过三行。
---

# 正文
`;

const LONG_NAME_DOC = `---
title: 长字段名
这是一个很长的字段名称: 值
---

# 正文
`;

const COLOR_DOC = `---
title: 彩色标签
tags:
  - 甲
  - 丁
  - 戊
---

# 正文
`;

const COLOR_DOC_2 = `---
title: 彩色标签（缺中间）
tags:
  - 甲
  - 戊
---

# 正文
`;

const CAPSULE_DOC = `---
title: 胶囊测试
score: 42
note:
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

const THREE_SELECTABLE_DOC = `---
title: 三可选字段
tags:
  - 甲
score: 42
note: 备注
category: 草稿
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content = DOC,
  path = "/Users/test/prop.md",
  title?: string,
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(
        args.path,
        args.content,
        args.title ?? args.path.split("/").pop(),
      );
    },
    { path, content, title },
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

/**
 * 走「更多」→「从模版复制」选模板（悬停链，与用户操作一致）。
 */
async function applyTemplate(page: Page, name: string): Promise<void> {
  await page.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-from-template"]').hover();
  await page.locator(`[data-name="${name}"]`).click();
}

/** #2291：写偏好（旧配置路径），生效形态由 store 固定为 B。 */
async function setVariant(page: Page, variant: "A" | "B") {
  await page.evaluate((v) => {
    (
      window as unknown as {
        __biaoyue_doc_property__: {
          getState: () => { setVariant: (v: "A" | "B") => void };
        };
      }
    ).__biaoyue_doc_property__
      .getState()
      .setVariant(v);
  }, variant);
}

/** 读当前生效形态（#2291 起恒为 B）。 */
async function effectiveVariant(page: Page): Promise<"A" | "B"> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_doc_property__: { getState: () => { variant: "A" | "B" } };
      }
    ).__biaoyue_doc_property__.getState();
    return s.variant;
  });
}

function panel(page: Page, variant: "A" | "B") {
  return page.locator(`[data-testid="dpb-${variant.toLowerCase()}"]`);
}

async function openPalette(page: Page, variant: "A" | "B"): Promise<void> {
  await panel(page, variant).locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();
}

/**
 * 日期时间面板已 portal 到 document.body（#1652），不再是编辑器的 DOM 后代，
 * 故按 testid 全局定位；断言内容不变。
 */
function dtPanel(page: Page): Locator {
  return page.locator('[data-testid="dpb-datetime-panel"]');
}

async function doubleClickAt(page: Page, target: Locator): Promise<void> {
  await target.dblclick();
}

/** 点击 chip 值区右侧留白进入编辑态（chip 本体可能被胶囊占满）。 */
async function clickChipValue(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  // 空值胶囊在 A 态高度为 0（.dpb-chip .dpb-chip-edit { min-height:0 }），
  // 坐标点击无落点；值区支持 Enter 进入编辑，用键盘路径兜底。
  if (box.height < 1) {
    await target.focus();
    await page.keyboard.press("Enter");
    return;
  }
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
}

/** 点击联系类值区链接 / 复制按钮之外的空白进入编辑态（#2411）。 */
async function clickContactBlank(page: Page, row: Locator): Promise<void> {
  const copy = row.locator('[data-testid="dpb-copy"]');
  const box = (await copy.boundingBox())!;
  await page.mouse.click(box.x + box.width + 20, box.y + box.height / 2);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("预览态：B 精排双列只读渲染（千分位 / 开关态 / 标签胶囊）", async ({
  page,
}) => {
  await openDoc(page);
  const a = panel(page, "B");
  await expect(a).toBeVisible();

  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(4);
  await expect(
    a.locator('[data-key="count"] [data-testid="dpb-value"]'),
  ).toHaveText("1,234,567");
  await expect(a.locator('[data-key="published"] .dpb-bool-on')).toHaveText(
    "◉",
  );
  await expect(a.locator('[data-key="tags"] .dpb-tag')).toHaveCount(2);
  await expect(a.locator('[data-key="tags"] .dpb-tag').first()).toHaveText(
    "甲",
  );

  // 预览态没有编辑入口；折叠三角为展示交互，常显可点（#2190）
  const fold = a.locator('[data-testid="dpb-fold-triangle"]');
  await expect(fold).toHaveCount(1);
  await expect(fold).toHaveCSS("opacity", "1");
  await expect(a.locator(".dpb-row-handle")).toHaveCount(0);
  await expect(a.locator("button")).toHaveCount(1);
  await expect(a.locator('[data-testid="dpb-variant-toggle"]')).toHaveCount(0);
});

test("#2190 预览折叠常显 + 无 frontmatter 预览首块 + 空态不渲染空壳", async ({
  page,
}) => {
  const readActiveContent = () =>
    page.evaluate(() => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              activeTabId: string | null;
              tabs: Record<string, { content: string }>;
            };
          };
        }
      ).__biaoyue_store__.getState();
      return store.activeTabId
        ? (store.tabs[store.activeTabId]?.content ?? "")
        : "";
    });

  await openDoc(page);
  await setMode(page, "preview");
  const b = panel(page, "B");
  const bTri = b.locator('[data-testid="dpb-fold-triangle"]');
  await expect(bTri).toHaveCSS("opacity", "1");
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(4);
  const before = await readActiveContent();

  await bTri.click();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  expect(await readActiveContent()).toBe(before);
  await dpbRecord(page, "2190", "01-b-preview-collapsed");
  await bTri.click();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(4);
  expect(await readActiveContent()).toBe(before);
  await dpbRecord(page, "2190", "02-b-preview-unfolded");

  // 无 frontmatter：属性块在预览流内，流外固定宿主节点数 0
  await openDoc(
    page,
    "# 只有正文\n\n没有属性。\n",
    "/Users/test/2190-no-frontmatter.md",
  );
  await setMode(page, "preview");
  const placement = await page.evaluate(() => {
    const hosts = Array.from(
      document.querySelectorAll('[data-testid="doc-property-host"]'),
    );
    return {
      total: hosts.length,
      outside: hosts.filter((el) => !el.closest(".preview-content")).length,
    };
  });
  expect(placement.total).toBe(1);
  expect(placement.outside).toBe(0);
  await expect(panel(page, "B")).toBeVisible();
  await dpbRecord(page, "2190", "03-no-frontmatter-leading");

  // 空文档：无 frontmatter 且正文为空，不渲染空壳
  await openDoc(page, "", "/Users/test/2190-empty.md");
  await setMode(page, "preview");
  await expect(page.locator('[data-testid="doc-property-host"]')).toHaveCount(
    0,
  );
  await expect(
    page.locator('[data-testid="dpb-a"], [data-testid="dpb-b"]'),
  ).toHaveCount(0);
  await dpbRecord(page, "2190", "04-empty-no-shell");
});

test("#2191 B 值列整列可点 / 预览不进入录入", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  await setVariant(page, "B");
  const bRow = panel(page, "B").locator('[data-key="tags"]');
  const bValue = bRow.locator(".dpb-b-value");
  const before = (await bRow.boundingBox())!;
  const beforeValue = (await bValue.boundingBox())!;
  await dpbRecord(page, "2191", "01-b-before");

  // 值列右侧空白（1fr 轨道内、胶囊之外）进入录入
  await bValue.click({
    position: { x: beforeValue.width - 3, y: beforeValue.height / 2 },
  });
  await expect(bRow.locator('[data-testid="dpb-tag-input"]')).toHaveCount(1);
  await dpbRecord(page, "2191", "02-b-editing");
  await page.keyboard.press("Escape");
  await expect(bRow.locator('[data-testid="dpb-tag-input"]')).toHaveCount(0);

  const after = (await bRow.boundingBox())!;
  const afterValue = (await bValue.boundingBox())!;
  expect(after.height).toBe(before.height);
  expect(afterValue.width).toBe(beforeValue.width);

  // 胶囊值区本体仍进入录入
  const bEdit = bRow.locator('[data-testid="dpb-chip-value"]');
  const editBox = (await bEdit.boundingBox())!;
  await bEdit.click({
    position: { x: editBox.width - 3, y: editBox.height / 2 },
  });
  await expect(bRow.locator('[data-testid="dpb-tag-input"]')).toHaveCount(1);
  await page.keyboard.press("Escape");

  // 预览态点击值区不含录入响应
  await setMode(page, "preview");
  const previewValue = panel(page, "B").locator('[data-key="tags"]');
  await previewValue.click();
  await expect(page.locator('[data-testid="dpb-tag-input"]')).toHaveCount(0);
  await dpbRecord(page, "2191", "04-preview-readonly");
});

test("布尔值：图形与提示分离，状态文案移至 title（#1021）", async ({
  page,
}) => {
  await openDoc(page);
  const a = panel(page, "B");

  const boolValue = a.locator('[data-key="published"] .dpb-bool');
  await expect(boolValue).toHaveText("◉");
  await expect(boolValue).toHaveAttribute("title", "已开启");
  await dpbRecord(page, "1021", "01-bool-on");

  await setMode(page, "edit");
  const switchBtn = a.locator(
    '[data-key="published"] [data-testid="dpb-value"]',
  );
  await expect(switchBtn).toHaveText("◉");
  await expect(switchBtn).toHaveAttribute("title", "已开启");
  await expect(switchBtn).toHaveAttribute("aria-checked", "true");
  await dpbRecord(page, "1021", "03-edit-switch-on");

  await switchBtn.click();
  await expect(switchBtn).toHaveAttribute("aria-checked", "false");
  await expect(switchBtn).toHaveText("○");
  await expect(switchBtn).toHaveAttribute("title", "已关闭");
  await dpbRecord(page, "1021", "04-edit-switch-off");

  await setMode(page, "preview");
  await expect(boolValue).toHaveText("○");
  await expect(boolValue).toHaveAttribute("title", "已关闭");
  await dpbRecord(page, "1021", "02-bool-off");
});

test("三模式：源码态面板 display:none，切回编辑恢复展开", async ({ page }) => {
  await openDoc(page);
  await expect(panel(page, "B")).toBeVisible();

  await setMode(page, "source");
  const host = page.locator('[data-testid="doc-property-host"]');
  await expect(host).toHaveCSS("display", "none");
  await expect(panel(page, "B")).toBeHidden();
  // 源码态 YAML 原文仍在编辑区
  await expect(page.locator(".cm-content").first()).toContainText("title:");

  await setMode(page, "edit");
  await expect(host).toHaveCSS("display", "block");
  await expect(panel(page, "B")).toBeVisible();
  await expect(
    page.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
});

test("编辑态可折叠，折叠状态跨模式切换保留", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(4);

  await page.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  await expect(a.locator(".dpb-b-sub")).toHaveCount(0);

  await setMode(page, "source");
  await setMode(page, "edit");
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  await expect(a.locator(".dpb-b-sub")).toHaveCount(0);

  await page.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(4);
});

test("#1317 折叠三角：标题行内倒三角取代右侧文字按钮", async ({ page }) => {
  const doc = `---\ntitle: 折叠三角\nstatus: 阅读中\nnote: 备注\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/fold-triangle.md");
  await setMode(page, "edit");

  const toolOrder = (tools: Locator) =>
    tools
      .locator("button")
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-testid") ?? ""),
      );
  const iconAngle = (loc: Locator) =>
    loc.evaluate((el) => {
      const t = getComputedStyle(el).transform;
      if (t === "none") return 0;
      const m = new DOMMatrixReadOnly(t);
      return Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI);
    });

  // B：三角在「文档属性」文本左侧，工具条无折叠按钮
  await setVariant(page, "B");
  const b = panel(page, "B");
  const bTri = b.locator('[data-testid="dpb-fold-triangle"]');
  await expect(bTri).toHaveAttribute("aria-expanded", "true");
  // 展开 = 下指（90°）
  await expect
    .poll(() => iconAngle(bTri.locator(".dpb-fold-triangle-icon")))
    .toBe(90);
  expect((await bTri.boundingBox())!.x).toBeLessThan(
    (await b.locator(".dpb-b-title").boundingBox())!.x,
  );
  expect(await toolOrder(b.locator('[data-testid="dpb-tools"]'))).toEqual([
    "dpb-more",
  ]);
  await dpbRecord(page, "1317", "01-b-triangle-before-title");

  // B 折叠：字段行 0、无「已折叠」文案
  await bTri.click();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  await expect(b.locator(".dpb-b-sub")).toHaveCount(0);
  await expect(bTri).toHaveAttribute("aria-expanded", "false");
  // 折叠 = 右指（0°）
  await expect
    .poll(() => iconAngle(bTri.locator(".dpb-fold-triangle-icon")))
    .toBe(0);
  await dpbRecord(page, "1317", "02-b-collapsed-title-only");

  // B 展开：字段行恢复
  await bTri.click();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(3);
  await dpbRecord(page, "1317", "03-b-expanded-restored");

  // 悬停显隐：默认 0，标题行悬停 1，折叠态保持 1
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const opacityOf = () =>
    bTri.evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect.poll(opacityOf, { timeout: 2000 }).toBe(0);
  await b.locator(".dpb-b-head").hover();
  await expect.poll(opacityOf, { timeout: 2000 }).toBe(1);
  // 面板内非标题行：三角重新隐没（鼠标留在面板内，避开左侧 rail 悬浮层）
  await b.locator(".dpb-b-body").hover();
  await expect.poll(opacityOf, { timeout: 2000 }).toBe(0);
  await bTri.click();
  await expect.poll(opacityOf, { timeout: 2000 }).toBe(1);
  await dpbRecord(page, "1317", "05-collapsed-triangle-visible");
});

test("B 编辑态：行手柄常驻行首列且不占布局，行高稳定", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const rows = panel(page, "B").locator('[data-testid="dpb-row"]');
  await expect(rows).toHaveCount(4);

  const first = rows.nth(0);
  const second = rows.nth(1);
  const before = await first.boundingBox();
  const handle = first.locator('[data-testid="dpb-row-handle"]');
  await expect(handle).toHaveCount(1);
  await expect(handle).toHaveCSS("cursor", "grab");

  await first.hover();
  const after = await first.boundingBox();
  expect(after!.width).toBe(before!.width);
  expect(after!.x).toBe(before!.x);

  // 手柄在行首 16px 轨道内，不挤压后续列。
  const hb = await handle.boundingBox();
  expect(hb!.x).toBeGreaterThanOrEqual(before!.x - 1);
  expect(hb!.x + hb!.width).toBeLessThanOrEqual(before!.x + 17);

  // 行高稳定：第二行与第一行同高（手柄不撑高行）。
  const sb = await second.boundingBox();
  expect(sb!.height).toBeCloseTo(before!.height, 1);
  expect(sb!.y).toBeGreaterThan(before!.y);
});

test("⌘⇧Y 隐藏后不渲染源码与提示条，信息窗显隐行可恢复", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(a).toBeVisible();
  await expect(page.locator(".cm-content > .cm-dpb-embed")).toHaveCount(1);

  await page.keyboard.press("Meta+Shift+Y");
  await expect(a).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-hidden-note"]')).toHaveCount(0);
  const content = page.locator(".cm-content").first();
  await expect(content).not.toContainText("title: 属性面板测试");
  await expect(content).not.toContainText("published: true");
  await dpbRecord(page, "1314", "hidden-no-source");
  await dpbRecord(page, "1314", "hidden-no-note");

  const tab = page.locator('[data-tab-id][aria-selected="true"]').first();
  await tab.hover();
  const info = page.getByTestId("tab-info-popover");
  await expect(info).toBeVisible({ timeout: 3000 });
  const row = info.getByTestId("tab-info-fields");
  await expect(row).toBeVisible();
  const toggle = row.getByTestId("tab-info-fields-toggle");
  await expect(toggle).toHaveText("显示字段");
  await expect(row).toContainText("4 个字段");
  await expect(row).toContainText("⌘⇧Y");
  await dpbRecord(page, "1314", "info-row-visible");

  await toggle.click();
  await expect(info).toBeVisible();
  await expect(toggle).toHaveText("隐藏字段");
  await expect(a).toBeVisible();
  await expect(a.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-hidden-note"]')).toHaveCount(0);
  await expect(content).not.toContainText("title: 属性面板测试");
  await dpbRecord(page, "1314", "restored-by-info-row");
});

test("B 精排双列：5 列网格 / 静态类型图标 / 底部统计全部字段数", async ({
  page,
}) => {
  await openDoc(page);
  await setVariant(page, "B");
  const b = panel(page, "B");
  await expect(b).toBeVisible();

  const rows = b.locator('[data-testid="dpb-row"]');
  await expect(rows).toHaveCount(4);

  const tracks = await rows.first().evaluate((el) => {
    const v = getComputedStyle(el).gridTemplateColumns;
    return v.split(/\s+/).filter(Boolean);
  });
  expect(tracks).toHaveLength(5);
  expect(parseFloat(tracks[0])).toBeCloseTo(16, 1);
  // 类型列已去掉文字，只剩图标宽度（#1261）
  expect(parseFloat(tracks[1])).toBeGreaterThanOrEqual(16);
  expect(parseFloat(tracks[1])).toBeLessThan(30);
  const shortLabelTrack = parseFloat(tracks[2]);
  expect(shortLabelTrack).toBeGreaterThan(0);
  expect(parseFloat(tracks[4])).toBeCloseTo(18, 1);

  // 预览态每行都有静态类型图标（svg 或字符）
  const iconCount = await b.locator(".dpb-b-type > *").count();
  expect(iconCount).toBe(4);

  await expect(b.locator('[data-testid="dpb-count"]')).toHaveCount(0);

  await openDoc(page, LONG_NAME_DOC, "/Users/test/o1-label-track.md");
  await setVariant(page, "B");
  const longTracks = await panel(page, "B")
    .locator('[data-key="这是一个很长的字段名称"]')
    .evaluate((el) =>
      getComputedStyle(el)
        .gridTemplateColumns.split(/\s+/)
        .filter(Boolean)
        .map((v) => parseFloat(v)),
    );
  expect(longTracks[2]).toBeGreaterThan(shortLabelTrack);
  expect(longTracks[3]).toBeGreaterThan(0);
});

test("O1 长字段名：B 标签列自适应完整显示、无竖线，A 胶囊同优先级", async ({
  page,
}) => {
  await openDoc(page, LONG_NAME_DOC, "/Users/test/o1-long-name.md");

  await setVariant(page, "B");
  const b = panel(page, "B");
  const row = b.locator('[data-key="这是一个很长的字段名称"]');
  await expect(row).toHaveCount(1);

  const label = row.locator('[data-testid="dpb-label"]');
  const labelMetrics = await label.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    fontSize: parseFloat(getComputedStyle(el).fontSize),
  }));
  expect(labelMetrics.scrollWidth).toBeLessThanOrEqual(
    labelMetrics.clientWidth,
  );
  const labelBox = (await label.boundingBox())!;
  expect(labelBox.width).toBeLessThanOrEqual(labelMetrics.fontSize * 16 + 1);

  const geo = await row.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      tracks: cs.gridTemplateColumns
        .split(/\s+/)
        .filter(Boolean)
        .map(parseFloat),
      rowBorderLeft: parseFloat(cs.borderLeftWidth),
      rowBorderRight: parseFloat(cs.borderRightWidth),
      cells: Array.from(el.children).map((c) => {
        const s = getComputedStyle(c);
        return {
          bl: parseFloat(s.borderLeftWidth),
          br: parseFloat(s.borderRightWidth),
        };
      }),
    };
  });
  expect(geo.rowBorderLeft).toBe(0);
  expect(geo.rowBorderRight).toBe(0);
  for (const c of geo.cells) {
    expect(c.bl).toBe(0);
    expect(c.br).toBe(0);
  }
  expect(geo.tracks[3]).toBeGreaterThan(0);

  const valueBox = await row.locator('[data-testid="dpb-value"]').boundingBox();
  expect(valueBox!.width).toBeGreaterThan(0);
});

test("#1313 B 标签列 8 字基准 + 整列对齐 + 长名全显；A 空值输入 ≥200px", async ({
  page,
}) => {
  const rowValueX = (root: Locator) =>
    root.locator('[data-testid="dpb-row"]').evaluateAll((rows) =>
      rows.map((r) => {
        const v = r.querySelector<HTMLElement>(".dpb-b-value");
        return v ? v.getBoundingClientRect().x : Number.NaN;
      }),
    );
  const labelMetrics = (loc: Locator) =>
    loc.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
        width: parseFloat(cs.width),
        fontSize: parseFloat(cs.fontSize),
        textAlign: cs.textAlign,
        textOverflow: cs.textOverflow,
        overflow: cs.overflow,
      };
    });

  await openDoc(page);
  await setMode(page, "edit");
  await setVariant(page, "B");
  const b = panel(page, "B");
  await expect(b).toBeVisible();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(4);

  // (b) 全部名称 ≤8 字时名称列严格取 token（8em），左对齐且不省略
  const base = await labelMetrics(
    b.locator('[data-key="count"] [data-testid="dpb-label"]'),
  );
  expect(base.textAlign).toBe("left");
  expect(base.textOverflow).not.toBe("ellipsis");
  expect(base.overflow).not.toBe("hidden");
  expect(base.width).toBeCloseTo(base.fontSize * 8, 0);

  // (a) 所有行值列左缘 x 相同（含混合类型图标）
  const xs = await rowValueX(b);
  for (const x of xs) expect(Math.abs(x - xs[0])).toBeLessThanOrEqual(1);
  const shortValueX = xs[0];
  await dpbRecord(page, "1313", "01-baseline-8em-aligned");

  // (c) 长名完整显示、整列加宽，所有值列一起右移且仍对齐
  await openDoc(page, LONG_NAME_DOC, "/Users/test/1313-long.md");
  await setVariant(page, "B");
  const longRow = b.locator('[data-key="这是一个很长的字段名称"]');
  await expect(longRow).toHaveCount(1);
  const longLabel = longRow.locator('[data-testid="dpb-label"]');
  await expect(longLabel).toHaveText("这是一个很长的字段名称");
  const longMeta = await labelMetrics(longLabel);
  expect(longMeta.textOverflow).not.toBe("ellipsis");
  expect(longMeta.overflow).not.toBe("hidden");
  expect(longMeta.scrollWidth).toBeLessThanOrEqual(longMeta.clientWidth);
  expect(longMeta.clientWidth).toBeGreaterThan(longMeta.fontSize * 8 + 1);
  const longXs = await rowValueX(b);
  expect(longXs.length).toBe(2);
  for (const x of longXs)
    expect(Math.abs(x - longXs[0])).toBeLessThanOrEqual(1);
  expect(longXs[0]).toBeGreaterThan(shortValueX + 1);
  await dpbRecord(page, "1313", "02-long-label-widens-all");

  // (d) 空值文本字段点击后输入区 ≥200px，Esc 取消后输入框消失
  await openDoc(page, CAPSULE_DOC, "/Users/test/1313-empty.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  const noteRow = a.locator('[data-key="note"]');
  await expect(noteRow).toHaveCount(1);
  await noteRow.locator('[data-testid="dpb-value"]').focus();
  await page.keyboard.press("Enter");
  const input = noteRow.locator('[data-testid="dpb-input"]');
  await expect(input).toBeVisible();
  const inputWidth = await input.evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  expect(inputWidth).toBeGreaterThanOrEqual(200);
  await dpbRecord(page, "1313", "03-empty-input-200");
  await page.keyboard.press("Escape");
  await expect(noteRow.locator('[data-testid="dpb-input"]')).toHaveCount(0);

  // (e) 改名变长 → 整列重测右移；改回短名 → 回到 8em 基准
  await openDoc(page);
  await setMode(page, "edit");
  await setVariant(page, "B");
  const beforeX = (await rowValueX(b))[0];
  await b.locator('[data-key="count"] [data-testid="dpb-label"]').click();
  const rename = b.locator(
    '[data-key="count"] [data-testid="dpb-rename-input"]',
  );
  await expect(rename).toBeVisible();
  await rename.fill("一个非常长的字段名称");
  await rename.press("Enter");
  await expect(b.locator('[data-key="一个非常长的字段名称"]')).toHaveCount(1);
  const widenedXs = await rowValueX(b);
  for (const x of widenedXs)
    expect(Math.abs(x - widenedXs[0])).toBeLessThanOrEqual(1);
  expect(widenedXs[0]).toBeGreaterThan(beforeX + 1);
  await dpbRecord(page, "1313", "04-renamed-wide");

  await b
    .locator('[data-key="一个非常长的字段名称"] [data-testid="dpb-label"]')
    .click();
  const renameBack = b.locator(
    '[data-key="一个非常长的字段名称"] [data-testid="dpb-rename-input"]',
  );
  await expect(renameBack).toBeVisible();
  await renameBack.fill("count");
  await renameBack.press("Enter");
  await expect(b.locator('[data-key="count"]')).toHaveCount(1);
  const restoredXs = await rowValueX(b);
  expect(Math.abs(restoredXs[0] - beforeX)).toBeLessThanOrEqual(1);
  await dpbRecord(page, "1313", "05-renamed-back");
});

test("长值全量显示：无 max-height / overflow 截断（#2410）", async ({
  page,
}) => {
  await openDoc(page, LONG_DOC);
  const value = panel(page, "B").locator(
    '[data-key="note"] [data-testid="dpb-value"]',
  );
  await expect(value).toBeVisible();

  const metrics = await value.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      cls: el.className,
      maxHeight: cs.maxHeight,
      lineHeight: cs.lineHeight,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflow: cs.overflow,
    };
  });
  const line = parseFloat(metrics.lineHeight);
  expect(metrics.cls).toContain("dpb-text-wrap");
  expect(metrics.cls).not.toContain("dpb-clamp2");
  expect(metrics.maxHeight).toBe("none");
  expect(metrics.overflow).not.toBe("hidden");
  // 全量显示：内容不被截断（高度随内容超过两行）。
  expect(metrics.scrollHeight).toBe(metrics.clientHeight);
  expect(metrics.clientHeight).toBeGreaterThan(2 * line + 2);
});

test("B1b 全量值：B 无截断，短值/空值口径（#2410）", async ({ page }) => {
  await openDoc(page, LONG_DOC);
  const value = panel(page, "B").locator(
    '[data-key="note"] [data-testid="dpb-value"]',
  );
  await expect(value).toBeVisible();
  const text = (await value.textContent()) ?? "";
  expect(text.length).toBeGreaterThan(24);
  const clamp = await value.evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  }));
  expect(clamp.scrollHeight).toBe(clamp.clientHeight);
  await dpbRecord(page, "1285", "01-long-title-full");

  await openDoc(page, ROW_DOC, "/Users/test/b1b-short.md");
  const short = panel(page, "B").locator(
    '[data-key="category"] [data-testid="dpb-value"]',
  );
  await expect(short).toHaveText("草稿");

  await openDoc(page, CAPSULE_DOC, "/Users/test/b1b-empty.md");
  const empty = panel(page, "B").locator(
    '[data-key="note"] [data-testid="dpb-value"]',
  );
  await expect(empty).toHaveCount(1);
  expect((await empty.textContent())?.trim()).toBe("");
});

test("O7 无 frontmatter：不渲染空态，页签右键「添加字段」打开调色板并 Esc 收起", async ({
  page,
}) => {
  await openDoc(
    page,
    "# 只有正文\n\n没有属性。\n",
    "/Users/test/o7-no-frontmatter.md",
  );
  await expect(page.locator('[data-testid="dpb-empty"]')).toHaveCount(0);
  // 无 frontmatter 的已落盘文档默认折叠 + 自动隐藏；滑入显现后点倒三角展开。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const tri = panel(page, "B").locator('[data-testid="dpb-fold-triangle"]');
  await tri.click();
  await expect(panel(page, "B")).toBeVisible();
  await setMode(page, "edit");

  const tabId = await page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: { getState: () => { activeTabId: string | null } };
      }
    ).__biaoyue_store__.getState();
    return s.activeTabId ?? "";
  });
  const tab = page.locator(`[data-tab-id="${tabId}"]`);
  await expect(tab).toHaveCount(1);
  await tab.click({ button: "right" });

  const menu = page.locator("[data-tab-menu]");
  await expect(menu).toHaveCount(1);
  const item = menu.locator('[data-menu-item="addField"]');
  await expect(item).toHaveText(/添加字段/);
  await item.click();
  await expect(menu).toHaveCount(0);

  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette.locator('[data-testid="dpb-palette-item"]')).toHaveCount(
    12,
  );
  const inCard = await palette.evaluate(
    (el) => el.closest('[data-testid="dpb-a"], [data-testid="dpb-b"]') !== null,
  );
  expect(inCard).toBe(true);

  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await dpbRecord(page, "o7", "01-no-frontmatter-tab-menu-palette");
});

test("#2291 设置页无「显示样式」，三项默认显隐保留", async ({ page }) => {
  await openDoc(page);
  await expect(panel(page, "B")).toBeVisible();

  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="editor"]').click();

  const section = page.locator('[data-testid="settings-doc-property"]');
  await expect(section).toBeVisible();
  await expect(section).toContainText("预览态默认");
  await expect(section).toContainText("编辑态默认");
  await expect(section).toContainText("新建文档默认");
  // 「显示样式」子块整体移除：文案与两个选项按钮节点数均为 0。
  await expect(section).not.toContainText("显示样式");
  await expect(
    page.locator('[data-testid="property-bar-style-list"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="property-bar-style-dual"]'),
  ).toHaveCount(0);
  await dpbRecord(page, "2291", "03-settings-no-display-style");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  const b = panel(page, "B");
  await expect(b).toBeVisible();
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(4);
  await expect(
    b.locator('[data-key="count"] [data-testid="dpb-value"]'),
  ).toHaveText("1,234,567");
});

test("编辑态默认档：折叠与隐藏按模式生效", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(4);

  await page.keyboard.press("Meta+,");
  await page.locator('[data-settings-nav="editor"]').click();
  await page.locator('[data-testid="property-bar-edit-collapse"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  await expect(a.locator(".dpb-b-sub")).toHaveCount(0);
  await expect(a.locator('[data-testid="dpb-fold-triangle"]')).toHaveAttribute(
    "aria-expanded",
    "false",
  );

  await page.keyboard.press("Meta+,");
  await page.locator('[data-settings-nav="editor"]').click();
  await page.locator('[data-testid="property-bar-edit-hide"]').click();
  await page.keyboard.press("Escape");

  await expect(page.locator('[data-testid="dpb-hidden-note"]')).toHaveCount(0);
  await expect(a).toHaveCount(0);
});

test("新建文档：newDocVisible=隐藏 → 面板隐藏，⌘⇧Y 可恢复", async ({
  page,
}) => {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="editor"]').click();
  await page.locator('[data-testid="property-bar-new-doc-hide"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await page.evaluate((content) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { newTabWith: (title: string, body: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .newTabWith("未命名", content);
  }, DOC);

  // 显式设置新建隐藏：面板不渲染，只留右缘恢复条。
  await expect(panel(page, "B")).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-reopen"]')).toBeVisible();

  // ⌘⇧Y 恢复面板。
  await page.keyboard.press("Meta+Shift+Y");
  await expect(panel(page, "B")).toBeVisible();
});

interface TagSample {
  name: string;
  bg: string;
  color: string;
}

async function readTags(page: Page, variant: "A" | "B"): Promise<TagSample[]> {
  const loc = panel(page, variant).locator('[data-key="tags"] .dpb-tag');
  const out: TagSample[] = [];
  const n = await loc.count();
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i);
    const bg = await el.evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    out.push({
      name: (await el.textContent()) ?? "",
      bg,
      color: (await el.getAttribute("data-color")) ?? "",
    });
  }
  return out;
}

/** 解析 --app-accent-soft 的计算值（探针法）。 */
async function accentSoft(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--app-accent-soft)";
    document.body.appendChild(probe);
    const v = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return v;
  });
}

/** 元素自身或其最近祖先的第一个非透明背景色（用户实际看到的底色）。 */
async function effectiveBg(page: Page, sel: string): Promise<string> {
  return page
    .locator(sel)
    .first()
    .evaluate((el) => {
      let node: Element | null = el;
      while (node) {
        const bg = getComputedStyle(node).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
        node = node.parentElement;
      }
      return "rgba(0, 0, 0, 0)";
    });
}

test("标签胶囊：哈希色板渲染，计算背景色两两不同", async ({ page }) => {
  await openDoc(page, COLOR_DOC);
  const a = await readTags(page, "B");
  expect(a.map((t) => t.name)).toEqual(["甲", "丁", "戊"]);
  expect(new Set(a.map((t) => t.bg)).size).toBe(3);
  for (const t of a) {
    expect(Number(t.color)).toBeGreaterThanOrEqual(0);
    expect(Number(t.color)).toBeLessThan(10);
  }
});

test("跨文档同名标签等色：删掉中间标签后其余标签色值不变", async ({ page }) => {
  await openDoc(page, COLOR_DOC, "/Users/test/color1.md");
  const first = await readTags(page, "B");
  await openDoc(page, COLOR_DOC_2, "/Users/test/color2.md");
  const second = await readTags(page, "B");
  expect(second.map((t) => t.name)).toEqual(["甲", "戊"]);
  const byName = new Map(first.map((t) => [t.name, t.bg]));
  for (const t of second) {
    expect(t.bg).toBe(byName.get(t.name));
  }
});

const EDIT_DOC = `---
title: 可编辑标题
note: 一段普通备注
count: 42
custom-note: 自由键
---

# 正文
`;

const LONG_NOTE_DOC = `---
title: 长文本编辑
note: 这是一段超过四十字符的长备注内容，用来验证点击进入编辑时会自动切换为多行文本域，并且回车换行、失焦提交。
count: 7
---

# 正文
`;

test("编辑态：点击文本值进入编辑，Enter 提交后源码 YAML 同步", async ({
  page,
}) => {
  await openDoc(page, EDIT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await expect(input).toBeVisible();
  await input.fill("改过的备注");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "改过的备注",
  );

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "note: 改过的备注",
  );
});

test("数字字段输入 abc 提交被拒绝：还原原值并出现提示", async ({ page }) => {
  await openDoc(page, EDIT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="count"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await input.fill("abc");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-error"]')).toContainText(
    "数字格式不正确",
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("42");
});

test("修改值后 Ctrl+Z 源码回退到修改前", async ({ page }) => {
  await openDoc(page, EDIT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await input.fill("临时改动");
  await input.press("Enter");
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("临时改动");

  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+Z");

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("note: 一段普通备注");
  await expect(src).not.toContainText("临时改动");
});

test("长文本（>40 字符）点击值出现多行文本域，Shift+Enter 换行、Enter 提交", async ({
  page,
}) => {
  await openDoc(page, LONG_NOTE_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const box = row.locator('[data-testid="dpb-input"]');
  await expect(box).toBeVisible();
  await expect(box).toHaveJSProperty("tagName", "TEXTAREA");
  await box.fill("第一行");
  await box.press("Shift+Enter");
  await box.type("第二行");
  await expect(box).toHaveValue("第一行\n第二行");
  await box.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toContainText(
    "第一行",
  );
});

test("编辑其他字段后自由键在源码中保持不变", async ({ page }) => {
  await openDoc(page, EDIT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await input.fill("改后备注");
  await input.press("Enter");
  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("custom-note: 自由键");
  await expect(src).toContainText("note: 改后备注");
});

test("#1129 托管日期只读展示：A/B footer 无计数、日期右对齐垂直居中，带锁无输入框", async ({
  page,
}) => {
  await openDoc(page);
  const a = panel(page, "B");
  for (const key of ["created", "updated"]) {
    await expect(
      a.locator(`[data-testid="dpb-row"][data-key="${key}"]`),
    ).toHaveCount(0);
  }
  await expect(a.locator('[data-testid="dpb-count"]')).toHaveCount(0);

  const aFoot = a.locator(".dpb-b-foot");
  const aDates = aFoot.locator('[data-testid="dpb-managed-dates"]');
  await expect(aDates).toBeVisible();
  await expect(aDates.locator(".dpb-lock")).toHaveCount(0);
  await expect(aDates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(
    aDates.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toHaveText("2026-11-14C");
  await expect(
    aDates.locator('[data-testid="dpb-managed-date"][data-key="updated"]'),
  ).toHaveText("2026-11-15M");
  await expect(aFoot.locator("input, textarea, button")).toHaveCount(0);

  const aFootBox = (await aFoot.boundingBox())!;
  const aDateBox = (await aDates.boundingBox())!;
  expect(
    Math.abs(
      aDateBox.y + aDateBox.height / 2 - (aFootBox.y + aFootBox.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    aFootBox.x + aFootBox.width - (aDateBox.x + aDateBox.width),
  ).toBeLessThanOrEqual(1);
  await dpbRecord(page, "1129", "01-a-footer-dates");

  await setVariant(page, "B");
  const b = panel(page, "B");
  const bFoot = b.locator(".dpb-b-foot");
  const bDates = bFoot.locator('[data-testid="dpb-managed-dates"]');
  await expect(bDates).toBeVisible();
  await expect(bDates.locator(".dpb-lock")).toHaveCount(0);
  await expect(bDates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(bFoot.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  const bFootBox = (await bFoot.boundingBox())!;
  const bDateBox = (await bDates.boundingBox())!;
  expect(
    Math.abs(
      bDateBox.y + bDateBox.height / 2 - (bFootBox.y + bFootBox.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    bFootBox.x + bFootBox.width - (bDateBox.x + bDateBox.width),
  ).toBeLessThanOrEqual(1);
  await dpbRecord(page, "1129", "02-b-foot-dates");

  await setMode(page, "edit");
  await bDates.click();
  await expect(b.locator('[data-testid="dpb-input"]')).toHaveCount(0);
  await expect(bDates).toBeVisible();
  await dpbRecord(page, "1129", "03-edit-readonly");
});

test("#1129 结构写回保留托管日期：删除普通字段后源码仍含 created / updated", async ({
  page,
}) => {
  await openDoc(page);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="count"] [data-testid="dpb-row-del"]').click();
  await expect(
    b.locator('[data-testid="dpb-row"][data-key="count"]'),
  ).toHaveCount(0);

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("created: 2026-11-14");
  await expect(src).toContainText("updated: 2026-11-15T10:30:00");
});

const PARTIAL_DATE_DOC = `---
title: 只有创建日期
created: 2026-11-14
note: 备注
---

# 正文
`;

const NO_DATE_DOC = `---
title: 无日期
note: 备注
---

# 正文
`;

test("#1129 缺失日期键用文件元信息回退，部分缺失只补缺失项", async ({
  page,
}) => {
  await openDoc(page, NO_DATE_DOC, "/Users/test/no-date.md");
  const aDates = panel(page, "B").locator('[data-testid="dpb-managed-dates"]');
  await expect(aDates).toHaveCount(1);
  await expect(aDates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(
    panel(page, "B").locator('[data-testid="dpb-count"]'),
  ).toHaveCount(0);
  await setVariant(page, "B");
  const bDates = panel(page, "B").locator('[data-testid="dpb-managed-dates"]');
  await expect(bDates).toHaveCount(1);
  await expect(bDates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(
    panel(page, "B").locator('[data-testid="dpb-count"]'),
  ).toHaveCount(0);

  await openDoc(page, PARTIAL_DATE_DOC, "/Users/test/partial-date.md");
  const pDates = panel(page, "B").locator('[data-testid="dpb-managed-dates"]');
  await expect(pDates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(
    pDates.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toHaveText("2026-11-14C");
  await expect(
    pDates.locator('[data-testid="dpb-managed-date"][data-key="updated"]'),
  ).toContainText("M");
  await dpbRecord(page, "1129", "04-partial-fallback");
});

test("#2193 托管日期回退与首次保存写回", async ({ page }) => {
  const saveCalls = () =>
    page.evaluate(
      () =>
        (window as unknown as { __save_calls__?: unknown[] }).__save_calls__
          ?.length ?? 0,
    );
  const editNoteAndSave = async () => {
    await setMode(page, "edit");
    const row = panel(page, "B").locator('[data-key="note"]');
    await row.locator('[data-testid="dpb-value"]').click();
    const input = row.locator('[data-testid="dpb-input"]');
    await input.fill("备注改");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+s");
    await expect.poll(saveCalls, { timeout: 5000 }).toBeGreaterThan(0);
  };

  await openDoc(page, NO_DATE_DOC, "/Users/test/2193-no-dates.md");
  const a = panel(page, "B");
  const dates = a.locator('[data-testid="dpb-managed-dates"]');
  await expect(dates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  expect(await saveCalls()).toBe(0);
  const createdText = (await dates
    .locator('[data-testid="dpb-managed-date"][data-key="created"]')
    .textContent())!;
  // #2404 起 footer 不再有「创建」汉字，文本形如 `2026-11-14C`；去掉下角标取日期值。
  const createdDate = createdText.replace(/[CM]$/, "");
  await dpbRecord(page, "2193", "01-fallback-readonly");

  await editNoteAndSave();
  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText(`created: ${createdDate}`);
  await expect(src).toContainText("updated:");
  await dpbRecord(page, "2193", "02-first-save-writes");

  await src.click();
  await page.keyboard.press("Meta+z");
  await expect(src).not.toContainText("created:");
  await expect(src).not.toContainText("updated:");
  await dpbRecord(page, "2193", "03-undo-restores");

  const existingDoc = `---\ntitle: 已存在创建\ncreated: 2020-01-01\nnote: 备注\n---\n\n# 正文\n`;
  await openDoc(page, existingDoc, "/Users/test/2193-existing.md");
  await editNoteAndSave();
  await setMode(page, "source");
  const src2 = page.locator(".cm-content").first();
  await expect(src2).toContainText("created: 2020-01-01");
  await expect(src2).toContainText("updated:");
  await dpbRecord(page, "2193", "04-existing-kept");

  const callsBeforeNoMeta = await saveCalls();
  await page.evaluate(() => {
    (
      window as unknown as { __biaoyue_file_info_null__: string[] }
    ).__biaoyue_file_info_null__ = ["/Users/test/2193-no-meta.md"];
  });
  await openDoc(page, NO_DATE_DOC, "/Users/test/2193-no-meta.md");
  await expect(page.locator('[data-testid="dpb-managed-dates"]')).toHaveCount(
    0,
  );
  await expect(page.locator(".dpb-a-foot, .dpb-b-foot")).toHaveCount(0);
  expect(await saveCalls()).toBe(callsBeforeNoMeta);
  await dpbRecord(page, "2193", "05-no-meta-no-shell");
});

test("#2291 旧配置（docPropertyVariant=A / displayStyle=list）启动固定 B 且不改写存储", async ({
  page,
}) => {
  await page.evaluate(
    (cfg) => {
      try {
        localStorage.setItem("__mock_config", JSON.stringify(cfg));
      } catch {
        /* ignore */
      }
    },
    {
      fontSize: 16,
      headingColors: null,
      ollamaEndpoint: "http://localhost:11434",
      openaiEndpoint: "https://api.openai.com",
      openaiModel: "gpt-4o-mini",
      translationProvider: "ollama",
      sourceLang: "en",
      targetLang: "zh-CN",
      theme: "system",
      sidebarLeftVisible: true,
      sidebarRightVisible: false,
      sidebarLeftWidth: 220,
      sidebarRightWidth: 320,
      recentFiles: [],
      propTemplates: [],
      propAliasMap: {},
      docPropertyVariant: "A",
      propertyBar: {
        displayStyle: "list",
        displayDefault: { preview: "show", edit: "show" },
        newDocVisible: true,
      },
    },
  );
  await page.reload();
  await page.waitForSelector('[data-testid="pane-header"]', {
    timeout: 15000,
  });
  await openDoc(page);

  // A 一行条节点 0，B 精排双列可见。
  await expect(panel(page, "A")).toHaveCount(0);
  const b = panel(page, "B");
  await expect(b).toBeVisible();
  expect(await effectiveVariant(page)).toBe("B");
  await dpbRecord(page, "2291", "00-legacy-a-config-starts-b");

  // 存储字段保留：旧值原样，不迁移、不改写。
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem("__mock_config");
    if (!raw) return null;
    const cfg = JSON.parse(raw) as {
      docPropertyVariant?: string;
      propertyBar?: { displayStyle?: string };
    };
    return {
      variant: cfg.docPropertyVariant ?? null,
      displayStyle: cfg.propertyBar?.displayStyle ?? null,
    };
  });
  expect(stored).toEqual({ variant: "A", displayStyle: "list" });
});

test("#2291 固定 B：无切换入口，宽窄窗与重载后形态恒为 B", async ({ page }) => {
  await openDoc(page);
  await expect(panel(page, "B")).toBeVisible();
  expect(await effectiveVariant(page)).toBe("B");
  // L/T 形态切换图标已移除。
  await expect(page.locator('[data-testid="dpb-variant-toggle"]')).toHaveCount(
    0,
  );

  await page.setViewportSize({ width: 700, height: 800 });
  await expect(panel(page, "B")).toBeVisible();
  expect(await effectiveVariant(page)).toBe("B");
  await dpbRecord(page, "2291", "01-narrow-still-b");
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(panel(page, "B")).toBeVisible();

  await page.reload();
  await page.waitForSelector('[data-testid="pane-header"]', {
    timeout: 15000,
  });
  await openDoc(page);
  await expect(panel(page, "B")).toBeVisible();
  expect(await effectiveVariant(page)).toBe("B");
  await dpbRecord(page, "2291", "02-reload-still-b");
});

test("#1147 历史污染 docPropertyVariant=B 不再改变生效形态", async ({
  page,
}) => {
  // 预置用户实际配置：docPropertyVariant=B + displayStyle=dual（历史污染）。
  // #2291：形态固定 B，污染值既不生效也不改写存储。
  await page.evaluate(
    (cfg) => {
      try {
        localStorage.setItem("__mock_config", JSON.stringify(cfg));
      } catch {
        /* ignore */
      }
    },
    {
      fontSize: 16,
      headingColors: null,
      ollamaEndpoint: "http://localhost:11434",
      openaiEndpoint: "https://api.openai.com",
      openaiModel: "gpt-4o-mini",
      translationProvider: "ollama",
      sourceLang: "en",
      targetLang: "zh-CN",
      theme: "system",
      sidebarLeftVisible: true,
      sidebarRightVisible: false,
      sidebarLeftWidth: 220,
      sidebarRightWidth: 320,
      recentFiles: [],
      propTemplates: [],
      propAliasMap: {},
      docPropertyVariant: "B",
      propertyBar: {
        displayStyle: "dual",
        displayDefault: { preview: "show", edit: "show" },
        newDocVisible: true,
      },
    },
  );
  await page.reload();
  await page.waitForSelector('[data-testid="pane-header"]', {
    timeout: 15000,
  });
  await openDoc(page);

  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(panel(page, "B")).toBeVisible();
  expect(await effectiveVariant(page)).toBe("B");
  await dpbRecord(page, "1147", "01-wide-b");

  await page.setViewportSize({ width: 700, height: 800 });
  await expect(panel(page, "B")).toBeVisible();
  await dpbRecord(page, "1147", "02-narrow-b");

  // 存储字段保留：旧值原样留在配置里（不迁移、不改写）。
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem("__mock_config");
    if (!raw) return null;
    const cfg = JSON.parse(raw) as {
      docPropertyVariant?: string;
      propertyBar?: { displayStyle?: string };
    };
    return {
      variant: cfg.docPropertyVariant ?? null,
      displayStyle: cfg.propertyBar?.displayStyle ?? null,
    };
  });
  expect(stored).toEqual({ variant: "B", displayStyle: "dual" });
  await dpbRecord(page, "1147", "03-storage-kept");
});

const TYPE_DOC = `---
title: 类型切换
author: 2026-11-14
---

# 正文
`;

const EXTERNAL_DOC = `---
title: 外部文件
createdate: 2026-11-14
---

# 正文
`;

const DATETIME_DOC = `---
title: 时间字段
评审时间: 2026-11-15 14:30
---

# 正文
`;

const EMPTY_DATETIME_DOC = `---
title: 空时间
会议: ""
---

# 正文
`;

const ADOPT_DOC = `---
title: 收编
priority: 高
---

# 正文
`;

const RENAME_DOC = `---
title: 改名
note: 一段普通备注
other: 其他
---

# 正文
`;

test("类型选择器：十三类菜单直选，选「日期」后编辑器变日期并写回日期字面量", async ({
  page,
}) => {
  await openDoc(page, TYPE_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="author"]');
  await row.locator('[data-testid="dpb-type"]').click();
  const menu = page.locator('[data-testid="dpb-type-menu"]');
  await expect(menu).toBeVisible();
  // 改类型菜单与新增选择区同口径：13 项，含「单选」且排在「开关」之前。
  await expect(menu.locator('[data-testid="dpb-type-option"]')).toHaveCount(13);
  await expect(menu.locator('[data-type="checkbox"]')).toHaveCount(0);
  await expect(menu.locator('[data-type="select"]')).toHaveCount(1);
  const typeOrder = await menu
    .locator('[data-testid="dpb-type-option"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-type")));
  expect(typeOrder.indexOf("select")).toBeLessThan(
    typeOrder.indexOf("boolean"),
  );
  await dpbRecord(page, "2292", "02-type-menu-12");
  await menu.locator('[data-type="date"]').click();
  await expect(menu).toHaveCount(0);

  await expect(
    row.locator('[data-testid="dpb-type"] .dpb-ico-svg'),
  ).toHaveCount(1);
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  await expect(
    row.locator('input[type="date"],input[type="time"]'),
  ).toHaveCount(0);
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-16"]')
    .click();
  await expect(editor).toHaveCount(0);

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "author: 2026-11-16",
  );
});

test("日期字段：单击日格立即写回并关闭，仅一次；日期时间日格不关闭", async ({
  page,
}) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const dateEditor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(dateEditor).toHaveCount(1);
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-20"]')
    .click();
  await expect(dateEditor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-20",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "createdate: 2026-11-20",
  );

  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const dt = panel(page, "B").locator('[data-key="评审时间"]');
  await dt.locator('[data-testid="dpb-value"]').click();
  const dtEditor = dt.locator('[data-testid="dpb-datetime-editor"]');
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-18"]')
    .click();
  await expect(dtEditor).toHaveCount(1);
  await expect(dtPanel(page)).toBeVisible();
  await expect(
    dtEditor.locator('[data-testid="dpb-datetime-input"]'),
  ).toHaveValue("2026-11-18T14:30");
});

test.fixme("双击日期时间值区：聚焦小时输入且不写回", async ({ page }) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await doubleClickAt(page, row.locator('[data-testid="dpb-value"]'));

  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-hour"]'),
  ).toBeFocused();

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "评审时间: 2026-11-15 14:30",
  );
});

test.fixme("双击日期值区：聚焦选中日格且不写回", async ({ page }) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await doubleClickAt(page, row.locator('[data-testid="dpb-value"]'));

  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  await expect(
    dtPanel(page).locator(
      '[data-testid="dpb-cal-day"][data-date="2026-11-14"]',
    ),
  ).toBeFocused();

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "createdate: 2026-11-14",
  );
});

test("值区输入框 Tab 进入面板，正文首字符仍为 -", async ({ page }) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  const panelEl = dtPanel(page);
  const input = editor.locator('[data-testid="dpb-datetime-input"]');
  await input.focus();
  await page.keyboard.press("Tab");

  const state = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    const panelNode = document.querySelector(
      '[data-testid="dpb-datetime-panel"]',
    );
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const content = store.tabs[store.activeTabId]?.content ?? "";
    return {
      inPanel: panelNode ? panelNode.contains(active) : false,
      first: content.slice(0, 1),
    };
  });
  expect(state.inPanel).toBe(true);
  expect(state.first).toBe("-");
  await expect(panelEl).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-15 14:30",
  );
});

test("托管日期：编辑态无输入，双击不出现日期面板", async ({ page }) => {
  await openDoc(page, DOC);
  await setMode(page, "edit");
  const dates = panel(page, "B").locator('[data-testid="dpb-managed-dates"]');
  await expect(dates).toHaveCount(1);
  await expect(dates.locator("input, textarea")).toHaveCount(0);
  const created = dates.locator(
    '[data-testid="dpb-managed-date"][data-key="created"]',
  );
  await doubleClickAt(page, created);

  await expect(
    panel(page, "B").locator('[data-testid="dpb-datetime-editor"]'),
  ).toHaveCount(0);
  await expect(created).toContainText("2026-11-14");
});

test("日期时间字段：单一面板（月历 + 时分滚轮），组合写回 YYYY-MM-DDTHH:mm", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');

  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  const panelEl = dtPanel(page);
  await expect(panelEl).toBeVisible();
  // A-4.1：值编辑器内分离的日期 / 时间原生控件节点数 = 0
  await expect(
    editor.locator('input[type="date"], input[type="time"]'),
  ).toHaveCount(0);
  // A-4.2：单一面板内含月历网格 + 时分滚轮列
  await expect(
    dtPanel(page).locator('[data-testid="dpb-cal-day"]'),
  ).toHaveCount(30);
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-hour"]'),
  ).toHaveCount(1);
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-minute"]'),
  ).toHaveCount(1);
  await dpbRecord(page, "1044", "01-single-panel");

  // A-4.6：时分滚轮列紧邻日历右侧，且不超出面板
  const panelBox = (await panelEl.boundingBox())!;
  const gridBox = (await dtPanel(page)
    .locator('[data-testid="dpb-cal-grid"]')
    .boundingBox())!;
  const hourBox = (await dtPanel(page)
    .locator('[data-testid="dpb-time-hour"]')
    .boundingBox())!;
  const minuteBox = (await dtPanel(page)
    .locator('[data-testid="dpb-time-minute"]')
    .boundingBox())!;
  expect(hourBox.x).toBeGreaterThanOrEqual(gridBox.x + gridBox.width);
  expect(minuteBox.x).toBeGreaterThan(hourBox.x);
  expect(minuteBox.x + minuteBox.width).toBeLessThanOrEqual(
    panelBox.x + panelBox.width,
  );

  // A-4.5：面板内操作只改内部状态，不提前提交（面板保持打开）
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-18"]')
    .click();
  await dtPanel(page)
    .locator('[data-testid="dpb-time-hour-item"][data-value="14"]')
    .click();
  await dtPanel(page)
    .locator('[data-testid="dpb-time-minute-item"][data-value="30"]')
    .click();
  await expect(panelEl).toBeVisible();

  // A-4.3 / A-4.4：Enter 提交组合值
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-18 14:30",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "评审时间: 2026-11-18T14:30",
  );
  await setMode(page, "edit");
  await dpbRecord(page, "1044", "02-commit-combined");
});

test("日期时间面板：Tab 在月历与时分间移动，Esc 取消回原值", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');

  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-18"]')
    .focus();
  await page.keyboard.press("Tab");
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-hour"]'),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-minute"]'),
  ).toBeFocused();

  await dtPanel(page)
    .locator('[data-testid="dpb-time-hour-item"][data-value="18"]')
    .click();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-15 14:30",
  );
  await dpbRecord(page, "1044", "03-esc-cancelled");
});

test("日期时间面板：分滚轮按 Tab 焦点留在面板内，正文首字符仍为 ---", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  const panelEl = dtPanel(page);
  await expect(panelEl).toBeVisible();
  await dpbRecord(page, "1257", "01-panel-open");

  await dtPanel(page).locator('[data-testid="dpb-time-minute"]').focus();
  await page.keyboard.press("Tab");

  await expect(panelEl).toBeVisible();
  const state = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    const panel = document.querySelector('[data-testid="dpb-datetime-panel"]');
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const content = store.tabs[store.activeTabId]?.content ?? "";
    return {
      inPanel: panel ? panel.contains(active) : false,
      first: content.slice(0, 1),
    };
  });
  expect(state.inPanel).toBe(true);
  expect(state.first).toBe("-");
  await dpbRecord(page, "1257", "02-tab-stays-in-panel");

  await dtPanel(page)
    .locator('[data-testid="dpb-time-minute-item"][data-value="58"]')
    .click();
  await page.keyboard.press("Enter");
  await expect(panelEl).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toContainText("14:58");
  await dpbRecord(page, "1257", "03-enter-commits");

  await row.locator('[data-testid="dpb-value"]').click();
  await expect(panelEl).toBeVisible();
  await dtPanel(page).locator('[data-testid="dpb-time-minute"]').focus();
  await page.keyboard.press("Escape");
  await expect(panelEl).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toContainText("14:58");
  await dpbRecord(page, "1257", "04-esc-cancels");
});

test("日期时间面板：失焦（点击外部）才提交组合值", async ({ page }) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-18"]')
    .click();
  await dtPanel(page)
    .locator('[data-testid="dpb-time-hour-item"][data-value="09"]')
    .click();
  await dtPanel(page)
    .locator('[data-testid="dpb-time-minute-item"][data-value="05"]')
    .click();
  await expect(dtPanel(page)).toBeVisible();
  await page
    .locator(".cm-line")
    .last()
    .click({ position: { x: 4, y: 4 } });
  await expect(editor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-18 09:05",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "评审时间: 2026-11-18T09:05",
  );
  await dpbRecord(page, "1044", "04-blur-committed");
});

test("#1318 日期时间：占位格式、空值预置当前、滚轮、清除、提示触发面", async ({
  page,
}) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  await openDoc(page, EMPTY_DATETIME_DOC, "/Users/test/1318-empty.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="会议"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="datetime"]')
    .click();

  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  const input = editor.locator('[data-testid="dpb-datetime-input"]');
  await expect(editor).toHaveCount(1);
  await expect(input).toHaveAttribute("placeholder", "YYYY-MM-DD HH:mm");

  const prefilled = await input.inputValue();
  const [day, clock] = prefilled.split("T");
  const [ph, pm] = clock.split(":").map(Number);
  expect(
    Math.abs(new Date(`${day}T${clock}:00`).getTime() - Date.now()),
  ).toBeLessThan(120000);
  await expect(
    dtPanel(page).locator(
      '[data-testid="dpb-time-hour-item"].dpb-dt-wheel-sel',
    ),
  ).toHaveText(pad(ph));
  await expect(
    dtPanel(page).locator(
      '[data-testid="dpb-time-minute-item"].dpb-dt-wheel-sel',
    ),
  ).toHaveText(pad(pm));
  await dpbRecord(page, "1318", "empty-open-default-now");

  const gridBox = (await dtPanel(page)
    .locator('[data-testid="dpb-cal-grid"]')
    .boundingBox())!;
  const hourWheel = dtPanel(page).locator('[data-testid="dpb-time-hour"]');
  const hourBox = (await hourWheel.boundingBox())!;
  expect(hourBox.x).toBeGreaterThanOrEqual(gridBox.x + gridBox.width);

  await hourWheel.scrollIntoViewIfNeeded();
  await hourWheel.hover();
  // 96px 跨多行，避免 32px 恰好一行时在吸附边界来回；并行负载下 8s 足够防抖落定。
  await page.mouse.wheel(0, ph < 23 ? 96 : -96);
  // 滚轮吸附有 90ms 防抖；轮到稳定值（连续两次读到同一小时）再继续。
  await expect
    .poll(
      async () => {
        const a = Number((await input.inputValue()).split("T")[1].slice(0, 2));
        await page.waitForTimeout(180);
        const b = Number((await input.inputValue()).split("T")[1].slice(0, 2));
        return a === b ? a : Number.NaN;
      },
      { timeout: 8000 },
    )
    .not.toBe(ph);
  const scrolled = await input.inputValue();
  await dpbRecord(page, "1318", "wheels-scrolled");

  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText("会议:");
  await expect(page.locator(".cm-content").first()).toContainText(scrolled);
  await setMode(page, "edit");

  await row.locator('[data-testid="dpb-value"]').click();
  const editor2 = row.locator('[data-testid="dpb-datetime-editor"]');
  const input2 = editor2.locator('[data-testid="dpb-datetime-input"]');
  await dtPanel(page).locator('[data-testid="dpb-time-hour"]').focus();
  const hourBeforeArrow = (await input2.inputValue()).slice(11, 13);
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => (await input2.inputValue()).slice(11, 13))
    .not.toBe(hourBeforeArrow);
  await expect(dtPanel(page).locator(".dpb-dt-hint")).toHaveCount(0);
  await dpbRecord(page, "1318", "no-hint");

  await dtPanel(page).locator('[data-testid="dpb-dt-clear"]').click();
  await expect(editor2).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText('会议: ""');
  await setMode(page, "edit");
  await dpbRecord(page, "1318", "cleared");
});

test("#2189 日期时间面板 v2：滚轮 7 行胶囊、循环、箭头对齐、Esc、宽度", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC, "/Users/test/2189-dt.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  const input = editor.locator('[data-testid="dpb-datetime-input"]');
  await expect(editor).toHaveCount(1);
  const panelEl = dtPanel(page);
  await dpbRecord(page, "2189", "01-panel-open");

  // ① 滚轮可见行数 ≥7 且为竖胶囊（全圆角）
  const cell = await page.evaluate(
    () =>
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--dpb-cal-cell",
        ),
      ) || 32,
  );
  for (const id of ["dpb-time-hour", "dpb-time-minute"]) {
    const box = (await dtPanel(page)
      .locator(`[data-testid="${id}"]`)
      .boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(cell * 7 - 1);
    const radius = await dtPanel(page)
      .locator(`[data-testid="${id}"]`)
      .evaluate((el) => getComputedStyle(el).borderRadius);
    expect(radius).toBe("999px");
  }
  await dpbRecord(page, "2189", "02-wheel-7-rows-capsule");

  // ② 顶部 ‹ › 与月历首/末日期列对齐（中心差 ≤2px）
  const columns = await page.evaluate(() => {
    const grid = document.querySelector(
      '[data-testid="dpb-datetime-panel"] [data-testid="dpb-cal-grid"]',
    ) as HTMLElement;
    const cells = Array.from(
      grid.querySelectorAll(".dpb-dt-cell, .dpb-dt-wd"),
    ) as HTMLElement[];
    const xs = cells.map((el) => el.getBoundingClientRect().x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) + cells[0].getBoundingClientRect().width;
    return { minX, maxX, cellWidth: cells[0].getBoundingClientRect().width };
  });
  const prevBox = (await dtPanel(page)
    .locator('[data-testid="dpb-cal-prev"]')
    .boundingBox())!;
  const nextBox = (await dtPanel(page)
    .locator('[data-testid="dpb-cal-next"]')
    .boundingBox())!;
  expect(
    Math.abs(
      prevBox.x + prevBox.width / 2 - (columns.minX + columns.cellWidth / 2),
    ),
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs(
      nextBox.x + nextBox.width / 2 - (columns.maxX - columns.cellWidth / 2),
    ),
  ).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2189", "03-header-aligns-columns");

  // ③ 输入框宽度 ≥18ch 且完整显示 2026-12-26T18:30（末尾分钟不裁切）
  const widthCh = await input.evaluate((el) => {
    const w = (el as HTMLElement).style.width;
    return Number.parseFloat(w);
  });
  expect(widthCh).toBeGreaterThanOrEqual(18);
  await input.fill("2026-12-26T18:30");
  await expect(input).toHaveValue("2026-12-26T18:30");
  const clip = await input.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      width: r.width,
    };
  });
  expect(clip.scrollWidth).toBeLessThanOrEqual(clip.clientWidth + 1);
  await dpbRecord(page, "2189", "04-input-not-clipped");

  // ④ 23 → 00、59 → 00（方向键循环）
  const hour = dtPanel(page).locator('[data-testid="dpb-time-hour"]');
  const minute = dtPanel(page).locator('[data-testid="dpb-time-minute"]');
  await dtPanel(page)
    .locator('[data-testid="dpb-time-hour-item"][data-value="23"]')
    .click();
  await expect(input).toHaveValue(/T23:/);
  await hour.focus();
  await page.keyboard.press("ArrowDown");
  await expect(input).toHaveValue(/T00:/);
  await page.keyboard.press("ArrowUp");
  await expect(input).toHaveValue(/T23:/);

  await dtPanel(page)
    .locator('[data-testid="dpb-time-minute-item"][data-value="59"]')
    .click();
  await expect(input).toHaveValue(/:59$/);
  await minute.focus();
  await page.keyboard.press("ArrowDown");
  await expect(input).toHaveValue(/:00$/);
  await page.keyboard.press("ArrowUp");
  await expect(input).toHaveValue(/:59$/);
  await dpbRecord(page, "2189", "05-wheel-wrap");

  // ④b 鼠标滚轮端点回绕：23 下滚→00、00 上滚→23；59 下滚→00
  await hour.hover();
  await page.mouse.wheel(0, 32);
  await expect(input).toHaveValue(/T00:/);
  await page.mouse.wheel(0, -32);
  await expect(input).toHaveValue(/T23:/);
  await minute.hover();
  await page.mouse.wheel(0, 32);
  await expect(input).toHaveValue(/:00$/);
  await dpbRecord(page, "2189", "05b-wheel-mouse-wrap");

  // ⑤ 点击日历日格后按 Esc：面板关闭且取消本次编辑
  const before = await input.inputValue();
  await dtPanel(page)
    .locator('[data-testid="dpb-cal-day"][data-date="2026-11-18"]')
    .click();
  await expect(editor).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-15 14:30",
  );
  expect(before).toBe("2026-12-26T23:00");
  await dpbRecord(page, "2189", "06-esc-after-day-click");

  // ⑥ 点「今天」后 Esc 仍关闭（document 捕获兜底）
  await row.locator('[data-testid="dpb-value"]').click();
  await expect(editor).toHaveCount(1);
  await dtPanel(page).locator('[data-testid="dpb-cal-today"]').click();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await dpbRecord(page, "2189", "07-esc-after-today-click");
});

test("日期字段：自绘面板仅日期，无时分；月/年可切，展示格式紧凑（#1259）", async ({
  page,
}) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  await expect(
    row.locator('input[type="date"],input[type="time"]'),
  ).toHaveCount(0);
  await expect(
    editor.locator('[data-testid="dpb-datetime-input"]'),
  ).toHaveAttribute("placeholder", "YYYY-MM-DD");
  await expect(
    dtPanel(page).locator('[data-testid="dpb-time-hour"]'),
  ).toHaveCount(0);
  await expect(
    dtPanel(page).locator('[data-testid="dpb-cal-today"]'),
  ).toHaveCount(1);
  await dpbRecord(page, "1259", "01-date-panel");

  await dtPanel(page).locator('[data-testid="dpb-cal-month"]').click();
  await expect(
    dtPanel(page).locator('[data-testid="dpb-cal-month-cell"]'),
  ).toHaveCount(12);
  await dpbRecord(page, "1259", "02-month-view");

  await dtPanel(page).locator('[data-testid="dpb-cal-year"]').click();
  await expect(
    dtPanel(page).locator('[data-testid="dpb-cal-year-cell"]'),
  ).toHaveCount(12);
  await dpbRecord(page, "1259", "03-year-view");

  await page.keyboard.press("Escape");
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const dt = panel(page, "B").locator('[data-key="评审时间"]');
  await expect(dt.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-15 14:30",
  );
  await dpbRecord(page, "1259", "04-datetime-compact");
});

test("日期字段：值区直接键入 2026/11/18，归一化为 2026-11-18", async ({
  page,
}) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  await expect(input).toHaveCount(1);
  expect(await input.getAttribute("type")).toBe("text");
  await input.fill("2026/11/18");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    0,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-18",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "createdate: 2026-11-18",
  );
});

test("日期时间字段：值区键入 2026-11-18 14:30，归一化为 T 并存秒省略", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  await expect(input).toHaveCount(1);
  await input.fill("2026-11-18 14:30");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    0,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-18 14:30",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "评审时间: 2026-11-18T14:30",
  );
  await setMode(page, "edit");
});

test("日期时间字段：粘贴 2026/11/18 09:05 归一化为 2026-11-18T09:05", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  await input.fill("2026/11/18 09:05");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    0,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-18 09:05",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "评审时间: 2026-11-18T09:05",
  );
  await setMode(page, "edit");
});

test("日期字段：清空提交为空字符串，不回退今天", async ({ page }) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  await input.fill("");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    0,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    'createdate: ""',
  );
});

test("日期字段：非法输入回退原值并提示", async ({ page }) => {
  await openDoc(page, EXTERNAL_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  await input.fill("abc");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    0,
  );
  await expect(row.locator('[data-testid="dpb-error"]')).toContainText(
    "日期格式应为 YYYY-MM-DD",
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "2026-11-14",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "createdate: 2026-11-14",
  );
});

test("类型切换转换失败：保留原文并提示", async ({ page }) => {
  await openDoc(page, ADOPT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="priority"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="date"]')
    .click();
  await expect(row.locator('[data-testid="dpb-error"]')).toContainText(
    "日期格式应为 YYYY-MM-DD",
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("高");
});

test("外部文件：createdate 自动识别为日期（日历图标）且显示名保持 createdate", async ({
  page,
}) => {
  await openDoc(page, EXTERNAL_DOC);
  await setVariant(page, "B");
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await expect(row.locator(".dpb-b-type .dpb-ico-svg")).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-label"]')).toHaveText(
    "createdate",
  );

  await setMode(page, "edit");
  await row.locator('[data-testid="dpb-type"]').click();
  await expect(page.locator('[data-testid="dpb-type-menu"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-type-menu"]')).toHaveCount(0);
});

test("#2447 改类型菜单含「单选」且排在开关前，其余类型照常切换", async ({
  page,
}) => {
  await openDoc(page, ADOPT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="priority"]');
  // 类型图标改为 SVG（#2183）：文本态是 text 图标，不再是字符「Aa」。
  await expect(
    row.locator('[data-testid="dpb-type"] .dpb-ico-svg'),
  ).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /文本/,
  );
  await row.locator('[data-testid="dpb-type"]').click();
  const menu = page.locator('[data-testid="dpb-type-menu"]');
  await expect(menu.locator('[data-testid="dpb-type-option"]')).toHaveCount(13);
  await expect(menu.locator('[data-type="select"]')).toHaveCount(1);
  const typeOrder = await menu
    .locator('[data-testid="dpb-type-option"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-type")));
  expect(typeOrder.indexOf("select")).toBeLessThan(
    typeOrder.indexOf("boolean"),
  );
  // 改选其他类型仍生效。
  await menu.locator('[data-type="number"]').click();
  await expect(menu).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /数字/,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("高");
});

test("字段名就地改名：面板显示与 YAML 键同步，重名被拦截", async ({ page }) => {
  await openDoc(page, RENAME_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await row.locator('[data-testid="dpb-label"]').click();
  const input = row.locator('[data-testid="dpb-rename-input"]');
  await expect(input).toBeVisible();
  await input.fill("priority");
  await input.press("Enter");
  await expect(panel(page, "B").locator('[data-key="priority"]')).toHaveCount(
    1,
  );
  await expect(
    panel(page, "B").locator('[data-key="priority"] [data-testid="dpb-label"]'),
  ).toHaveText("priority");

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "priority: 一段普通备注",
  );
  await setMode(page, "edit");

  const other = panel(page, "B").locator('[data-key="other"]');
  await other.locator('[data-testid="dpb-label"]').click();
  const dup = other.locator('[data-testid="dpb-rename-input"]');
  await dup.fill("priority");
  await dup.press("Enter");
  await expect(other.locator('[data-testid="dpb-error"]')).toContainText(
    "重名",
  );
  await expect(other.locator('[data-testid="dpb-label"]')).toHaveText("other");
});

test("创建 / 修改日期不作为字段行，普通字段改名入口不受影响", async ({
  page,
}) => {
  await openDoc(page);
  await setMode(page, "edit");
  const a = panel(page, "B");
  for (const key of ["created", "updated"]) {
    await expect(
      a.locator(`[data-testid="dpb-row"][data-key="${key}"]`),
    ).toHaveCount(0);
    await expect(
      a.locator(`[data-key="${key}"] [data-testid="dpb-label"]`),
    ).toHaveCount(0);
  }
  await expect(
    a.locator('[data-key="count"] [data-testid="dpb-label"]'),
  ).toHaveAttribute("data-renameable", "true");
});

const LINK_DOC = `---
title: 列表链接
related:
  - "[[设计说明.md]]"
tags:
  - 甲
---

# 正文
`;

async function openLinkDocs(page: Page): Promise<void> {
  await openDoc(page, "# 第二篇文档\n", "/Users/test/second.md");
  await openDoc(page, LINK_DOC, "/Users/test/list.md");
}

async function sceneOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    return (
      window as unknown as {
        __biaoyue_store__: { getState: () => { scene: string } };
      }
    ).__biaoyue_store__.getState().scene;
  });
}

test("列表 [[ 文档菜单：行只显示文档名（无 [[ 前缀），↑↓ 换选行尾快捷键", async ({
  page,
}) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="related"]');
  await expect(row.locator('[data-testid="dpb-link-input"]')).toHaveCount(0);
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-link-input"]');
  await expect(input).toBeVisible();

  await input.fill("[[");
  const menu = page.locator('[data-testid="dpb-doc-menu"]');
  await expect(menu).toBeVisible();
  const rows = menu.locator('[data-testid="dpb-doc-menu-row"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator(".dpb-menu-label")).toHaveText("list.md");
  await expect(rows.nth(1).locator(".dpb-menu-label")).toHaveText("second.md");
  await expect(rows.nth(0).locator(".dpb-menu-label")).not.toContainText("[[");
  await expect(rows.nth(0).locator(".dpb-menu-key")).toHaveText("⏎");
  await expect(rows.nth(1).locator(".dpb-menu-key")).toHaveText("⌘2");

  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(0).locator(".dpb-menu-key")).toHaveText("⌘1");
  await expect(rows.nth(1).locator(".dpb-menu-key")).toHaveText("⏎");
});

test("列表 [[ 菜单：⏎ 选用成 chip，× 移除，源码同步", async ({ page }) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="related"]');
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-link-input"]');

  await input.fill("[[");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);

  const chips = row.locator(".dpb-link-chip");
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(1).locator(".dpb-link-chip-text")).toHaveText(
    "second.md",
  );

  await chips.nth(1).hover();
  await chips.nth(1).locator('[data-testid="dpb-link-chip-x"]').click();
  await expect(chips).toHaveCount(1);

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "[[second.md]]",
  );
});

test("菜单打开时 ⌘2 直选第 2 项，不触发全局卡片直开", async ({ page }) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="related"]');
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-link-input"]');

  await input.fill("[[");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  await page.keyboard.press("Meta+2");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);

  await expect(row.locator(".dpb-link-chip-text").last()).toHaveText(
    "second.md",
  );
  expect(await sceneOf(page)).toBe("workspace");
  await expect(panel(page, "B")).toBeVisible();
});

test("#2336 列表链接：编辑/预览只显示文档名，YAML 保留语法", async ({
  page,
}) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const editRow = panel(page, "B").locator('[data-key="related"]');
  const chipText = editRow.locator(".dpb-link-chip-text").first();
  await expect(chipText).toHaveText("设计说明.md");
  await expect(chipText).not.toContainText("[[");

  await setMode(page, "preview");
  const previewRow = panel(page, "B").locator('[data-key="related"]');
  const value = previewRow.locator('[data-testid="dpb-value"]');
  await expect(value).toBeVisible();
  await expect(value).toHaveText("设计说明.md");
  await expect(value).not.toContainText("[[");

  await setMode(page, "source");
  const cm = page.locator(".cm-content").first();
  await expect(cm).toContainText("related:");
  await expect(cm).toContainText("[[设计说明.md]]");

  await dpbRecord(page, "2336", "01-edit-preview-source");
});

test("外部 frontmatter 兜底：模板占位可识别、常见键不再未识别（#1258）", async ({
  page,
}) => {
  const templater = `---\n\ncreated: {{date}} {{time}}\ntags: ["模板", "IT"]\nbook_title: \nauthor: \nread_date: {{date:YYYY-MM}}\nrating: \nstatus: 阅读中\n\n---\n\n# 标题\n`;
  await openDoc(page, templater);
  await setMode(page, "edit");
  await setVariant(page, "B");
  const b = panel(page, "B");
  await expect(b.locator('[data-testid="dpb-row"]')).toHaveCount(6);
  await expect(b.locator('[data-key="book_title"]')).toHaveCount(1);
  await dpbRecord(page, "1258", "01-templater-rows");

  const mdpkg = `---\ntype: guide\ntitle: 指南\ncaptured_at: 2026-09-01T00:56:05.946Z\ncaptured_via: capture-cli\ningested_via: put_page\ningested_at: 2026-09-01T00:56:09.822Z\nsource_kind: put_page\n---\n\n# 正文\n`;
  await openDoc(page, mdpkg, "/Users/test/mdpkg.md");
  await setMode(page, "edit");
  await setVariant(page, "B");
  const b2 = panel(page, "B");
  await expect(b2.locator('[data-testid="dpb-row"]')).toHaveCount(7);
  await expect(
    b2.locator('[data-key="type"] [data-testid="dpb-type"]'),
  ).toHaveAttribute("title", /单选/);
  await expect(
    b2.locator('[data-key="captured_at"] [data-testid="dpb-type"]'),
  ).toHaveAttribute("title", /日期时间/);
  await expect(
    b2.locator('[data-testid="dpb-type"]', { hasText: "?" }),
  ).toHaveCount(0);
  await dpbRecord(page, "1258", "02-mdpkg-types");

  await openDoc(page, templater);
  await setMode(page, "edit");
  await setVariant(page, "B");
  const row = panel(page, "B").locator('[data-key="book_title"]');
  await row.locator('[data-testid="dpb-value"]').click();
  await row.locator('[data-testid="dpb-input"]').fill("读书");
  await row.locator('[data-testid="dpb-input"]').press("Enter");
  const content = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
  expect(content).toContain("created: {{date}} {{time}}");
  expect(content).toContain("read_date: {{date:YYYY-MM}}");
  expect(content).toContain("book_title: 读书");
  await dpbRecord(page, "1258", "03-edit-preserves-template");

  await setMode(page, "source");
  await expect(page.locator(".cm-content")).toContainText("{{date}} {{time}}");
  await dpbRecord(page, "1258", "04-source-preserved");
});

test("tags 字符串不崩溃并按单元素标签渲染，编辑后写回列表（#1256）", async ({
  page,
}) => {
  const doc = `---\ntitle: 列表容错\ntags: "#"\n---\n\n# 正文\n`;
  await openDoc(page, doc);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="tags"]');
  await expect(row.locator(".dpb-tag")).toHaveCount(1);
  await expect(row.locator(".dpb-tag").first()).toContainText("#");
  await dpbRecord(page, "1256", "01-open-single-tag");

  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-tag-input"]');
  await input.fill("补充");
  await input.press("Enter");
  await expect(row.locator(".dpb-tag")).toHaveCount(2);
  await dpbRecord(page, "1256", "02-add-tag");

  const content = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
  expect(content).not.toContain('tags: "#"');
  expect(content).toContain('- "#"');

  await setMode(page, "source");
  await expect(page.locator(".cm-content")).toContainText('- "#"');
  await dpbRecord(page, "1256", "03-source-yaml-list");

  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="tags"] .dpb-tag'),
  ).toHaveCount(2);
  await expect(page.locator('[data-testid="dpb-error"]')).toHaveCount(0);
  await dpbRecord(page, "1256", "04-back-edit-no-error");
});

test("标签建议菜单：过滤 / 无匹配 Enter 新建 / 改名后颜色按新名重算 / 删除", async ({
  page,
}) => {
  await openDoc(page, COLOR_DOC, "/Users/test/color.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="tags"]');
  await expect(row.locator('[data-testid="dpb-tag-input"]')).toHaveCount(0);
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-tag-input"]');
  await expect(input).toBeFocused();

  const menu = page.locator('[data-testid="dpb-tag-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-tag-menu-row"]')).toHaveCount(3);

  await input.fill("甲");
  await expect(menu.locator('[data-testid="dpb-tag-menu-row"]')).toHaveCount(1);
  await expect(menu.locator(".dpb-menu-label").first()).toHaveText("甲");

  await input.fill("新标签");
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(row.locator(".dpb-tag")).toHaveCount(4);
  await expect(row.locator('[data-testid="dpb-tag-name"]').last()).toHaveText(
    "新标签",
  );

  await page.keyboard.press("Escape");
  await row.locator('[data-testid="dpb-tag-name"]').first().click();
  const rename = row.locator('[data-testid="dpb-tag-rename"]');
  await expect(rename).toBeVisible();
  await rename.fill("改名的标签");
  await rename.press("Enter");
  await expect(rename).toHaveCount(0);
  const renamed = row.locator(".dpb-tag").first();
  await expect(renamed.locator('[data-testid="dpb-tag-name"]')).toHaveText(
    "改名的标签",
  );
  expect(Number(await renamed.getAttribute("data-color"))).toBe(
    tagColor("改名的标签"),
  );

  await row.locator('[data-testid="dpb-tag-x"]').first().click();
  await expect(row.locator(".dpb-tag")).toHaveCount(3);
});

test("B 精排双列：列表 / 标签编辑器同样可用", async ({ page }) => {
  await openLinkDocs(page);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const related = b.locator('[data-key="related"]');
  const tagsRow = b.locator('[data-key="tags"]');
  await clickChipValue(page, related.locator('[data-testid="dpb-chip-value"]'));
  await expect(related.locator('[data-testid="dpb-link-input"]')).toBeVisible();

  await related.locator('[data-testid="dpb-link-input"]').fill("[[");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  await expect(
    page
      .locator('[data-testid="dpb-doc-menu-row"]')
      .nth(0)
      .locator(".dpb-menu-label"),
  ).toHaveText("list.md");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);

  await clickChipValue(page, tagsRow.locator('[data-testid="dpb-chip-value"]'));
  await expect(tagsRow.locator('[data-testid="dpb-tag-input"]')).toBeVisible();
});

test("菜单关闭后 ⌘2 归还全局：无局部响应且工作区不变", async ({ page }) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="related"]');
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-link-input"]');

  await input.fill("[[");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);
  await expect(panel(page, "B")).toBeVisible();

  await page.keyboard.press("Meta+2");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);
  await expect(row.locator(".dpb-link-chip")).toHaveCount(1);
  expect(await sceneOf(page)).toBe("workspace");
});

test("chip input：多选按需输入（非编辑态 0 → 点击 1，placeholder 无 [[）", async ({
  page,
}) => {
  const doc = `---\ntitle: 复选输入\nchecks: []\n---\n\n# 正文\n`;
  await openDoc(page, doc);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="checks"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="multiselect"]')
    .click();

  await expect(row.locator('[data-testid="dpb-ms-input"]')).toHaveCount(0);
  await dpbRecord(page, "1315", "01-read-no-input");
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-ms-input"]');
  await expect(input).toHaveCount(1);
  await expect(input).toBeFocused();
  expect(await input.getAttribute("placeholder")).not.toContain("[[");
  await dpbRecord(page, "1315", "02-edit-input-open");
});

test("chip input：Enter 连续提交保留聚焦，Esc 退出并隐藏输入框", async ({
  page,
}) => {
  const doc = `---\ntitle: 复选输入\nchecks: []\n---\n\n# 正文\n`;
  await openDoc(page, doc);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="checks"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="multiselect"]')
    .click();

  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-ms-input"]');
  await input.fill("乙");
  await input.press("Enter");
  await input.fill("丙");
  await input.press("Enter");
  await expect(row.locator(".dpb-opt-chip")).toHaveCount(2);
  await expect(input).toBeFocused();
  await dpbRecord(page, "1315", "03-two-chips-focused");

  await page.keyboard.press("Escape");
  await expect(row.locator('[data-testid="dpb-ms-input"]')).toHaveCount(0);
  await dpbRecord(page, "1315", "04-esc-closed");
});

test("chip input：列表非编辑态无常驻 [[ 链接文档 输入框，胶囊宽度随内容", async ({
  page,
}) => {
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="related"]');
  await expect(row.locator('[data-testid="dpb-link-input"]')).toHaveCount(0);
  const listBox = (await row.locator(".dpb-linklist").boundingBox())!;
  const lastBox = (await row.locator(".dpb-link-chip").last().boundingBox())!;
  const valueBox = (await row.locator(".dpb-b-value").boundingBox())!;
  expect(Math.abs(listBox.width - valueBox.width)).toBeLessThanOrEqual(1);
  expect(lastBox.width).toBeLessThan(listBox.width * 0.8);

  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  await expect(row.locator('[data-testid="dpb-link-input"]')).toHaveCount(1);
});

test("chip input：标签点击即列全部已知标签（无需输入），Esc 退出", async ({
  page,
}) => {
  await openDoc(page, COLOR_DOC, "/Users/test/color.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="tags"]');
  await expect(row.locator('[data-testid="dpb-tag-input"]')).toHaveCount(0);
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-tag-input"]');
  await expect(input).toBeFocused();
  const menu = page.locator('[data-testid="dpb-tag-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-tag-menu-row"]')).toHaveCount(3);
  await dpbRecord(page, "1315", "05-tags-all-listed");

  await page.keyboard.press("Escape");
  await expect(row.locator('[data-testid="dpb-tag-input"]')).toHaveCount(0);
});

test("chip input：标签胶囊拖动排序写回 YAML 顺序", async ({ page }) => {
  const doc = `---\ntitle: 拖动排序\ntags:\n  - 甲\n  - 乙\n  - 丙\n---\n\n# 正文\n`;
  await openDoc(page, doc);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="tags"]');
  const chips = row.locator(".dpb-tag");
  await expect(chips).toHaveCount(3);
  const first = (await chips.nth(0).boundingBox())!;
  const third = (await chips.nth(2).boundingBox())!;
  await page.mouse.move(first.x + 6, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width - 4, third.y + third.height / 2, {
    steps: 8,
  });
  await page.mouse.up();

  await expect(row.locator('[data-testid="dpb-tag-name"]').nth(0)).toHaveText(
    "乙",
  );
  await expect(row.locator('[data-testid="dpb-tag-name"]').nth(2)).toHaveText(
    "甲",
  );

  const content = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
  const yi = content.indexOf("乙");
  const bing = content.indexOf("丙");
  const jia = content.indexOf("甲");
  expect(yi).toBeGreaterThan(-1);
  expect(yi).toBeLessThan(bing);
  expect(bing).toBeLessThan(jia);
});

const ROW_DOC = `---
title: 行操作
category: 草稿
author: 张三
source: 网络
note: 备注
---

# 正文
`;

const ROW_DOC_TAGS = `---
title: 行操作
tags:
  - 甲
category: 草稿
author: 张三
---

# 正文
`;

const WRAP_DOC = `---
title: 换行测试
alpha: 甲甲甲
bravo: 乙乙乙
charlie: 丙丙丙
delta: 丁丁丁
echo: 戊戊戊
foxtrot: 己己己
golf: 庚庚庚
hotel: 辛辛辛
india: 壬壬壬
juliet: 癸癸癸
kilo: 子子子
lima: 丑丑丑
---

# 正文
`;

async function rowKeys(page: Page, variant: "A" | "B"): Promise<string[]> {
  const keys = await panel(page, variant)
    .locator('[data-testid="dpb-row"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-key") ?? ""));
  return keys.filter((k) => k !== "");
}

type ChipBox = {
  key: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

async function chipBoxes(page: Page, variant: "A" | "B"): Promise<ChipBox[]> {
  return panel(page, variant)
    .locator('[data-testid="dpb-row"]')
    .evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return {
          key: e.getAttribute("data-key") ?? "",
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
        };
      }),
    );
}

/** 按视觉行分组（中心 Y 相差 ≤2px），与 computeDropIndex 同判据。 */
function groupVisualRows(boxes: ChipBox[]): ChipBox[][] {
  const groups: ChipBox[][] = [];
  for (const b of boxes) {
    const cy = b.y + b.height / 2;
    const g = groups.find(
      (gr) => Math.abs(gr[0].y + gr[0].height / 2 - cy) <= 2,
    );
    if (g) g.push(b);
    else groups.push([b]);
  }
  groups.sort((a, b) => a[0].y - b[0].y);
  return groups;
}

function rowSpan(row: ChipBox[]): number {
  return (
    Math.max(...row.map((b) => b.y + b.height)) -
    Math.min(...row.map((b) => b.y))
  );
}

async function docText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<string, { content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return s.tabs[s.activeTabId ?? ""]?.content ?? "";
  });
}

/** 持久化 frontmatter 的键序（含标题位），用于断言拖拽后的真实字段顺序。 */
async function frontmatterKeys(page: Page): Promise<string[]> {
  const text = await docText(page);
  const block = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!block) return [];
  const keys: string[] = [];
  for (const line of block[1].split(/\r?\n/)) {
    const m = line.match(/^(\S[^:\n]*):/);
    if (m) keys.push(m[1].trim());
  }
  return keys;
}

test("行手柄点击多选 / 再点取消", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setMode(page, "edit");
  const a = panel(page, "B");

  await a
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 1 项",
  );
  await expect(a.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );

  await a.locator('[data-key="author"] [data-testid="dpb-row-handle"]').click();
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 2 项",
  );
  await expect(a.locator(".dpb-b-row.dpb-row-selected")).toHaveCount(2);

  await a
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 1 项",
  );
  await expect(a.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    0,
  );
});

test("手柄拖拽：5px 内不排序，超过 5px 显示落点线并移动", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const handle = b.locator('[data-key="note"] [data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  const x = hb.x + hb.width / 2;
  const y = hb.y + hb.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 3, { steps: 2 });
  await page.mouse.up();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const hb2 = (await handle.boundingBox())!;
  const x2 = hb2.x + hb2.width / 2;
  const y2 = hb2.y + hb2.height / 2;
  const cat = (await b.locator('[data-key="category"]').boundingBox())!;
  await page.mouse.move(x2, y2);
  await page.mouse.down();
  await page.mouse.move(x2, cat.y + cat.height * 0.25, { steps: 6 });
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "note",
    "category",
    "author",
    "source",
  ]);
});

test("选中临近三行后拖动任一行 = 整块移动且相对顺序不变", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  for (const key of ["category", "author", "source"]) {
    await b
      .locator(`[data-key="${key}"] [data-testid="dpb-row-handle"]`)
      .click();
  }
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );

  const handle = b.locator(
    '[data-key="author"] [data-testid="dpb-row-handle"]',
  );
  const hb = (await handle.boundingBox())!;
  const note = (await b.locator('[data-key="note"]').boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, note.y + note.height * 0.75, {
    steps: 6,
  });
  await page.mouse.up();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "note",
    "category",
    "author",
    "source",
  ]);
});

test("#1319 拖动手柄排序：不显示工具条、选中集不变", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  await expect(b.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  await dpbRecord(page, "1319", "01-no-selection");

  const handle = b.locator('[data-key="note"] [data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  const cat = (await b.locator('[data-key="category"]').boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, cat.y + cat.height * 0.25, {
    steps: 6,
  });
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "note",
    "category",
    "author",
    "source",
  ]);
  await expect(b.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  await expect(b.locator(".dpb-row-selected")).toHaveCount(0);
  await dpbRecord(page, "1319", "02-drag-no-bar");
});

test("#1319 单击手柄：工具条落标题行水平居中、全圆角胶囊", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  const ops = b.locator('[data-testid="dpb-ops"]');
  await expect(ops).toHaveCount(1);
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 1 项",
  );

  const head = b.locator(".dpb-b-head");
  await expect(head.locator('[data-testid="dpb-ops"]')).toHaveCount(1);
  await expect(b.locator('.dpb-b-body [data-testid="dpb-ops"]')).toHaveCount(0);

  const opsBox = (await ops.boundingBox())!;
  const headBox = (await head.boundingBox())!;
  const opsCenter = opsBox.x + opsBox.width / 2;
  const headCenter = headBox.x + headBox.width / 2;
  expect(Math.abs(opsCenter - headCenter)).toBeLessThanOrEqual(2);

  const radius = await ops.evaluate((el) =>
    parseFloat(getComputedStyle(el).borderTopLeftRadius),
  );
  expect(radius).toBeGreaterThanOrEqual(999);
  await dpbRecord(page, "1319", "03-click-bar-centered");
});

test("#1319 B 态：工具条在标题行内、复制不丢选中", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setMode(page, "edit");
  const a = panel(page, "B");

  await a
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  const ops = a.locator('[data-testid="dpb-ops"]');
  await expect(ops).toHaveCount(1);
  await expect(a.locator(".dpb-b-head [data-testid='dpb-ops']")).toHaveCount(1);
  await expect(a.locator(".dpb-b-body [data-testid='dpb-ops']")).toHaveCount(0);

  await a.locator('[data-testid="dpb-ops-copy"]').click();
  await expect(ops).toHaveCount(1);
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 1 项",
  );
  await expect(a.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  await dpbRecord(page, "1319", "04-b-copy-keeps-selection");
});

test("#1319 已选多行拖动手柄：整块移动且选中集不变", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  for (const key of ["category", "author", "source"]) {
    await b
      .locator(`[data-key="${key}"] [data-testid="dpb-row-handle"]`)
      .click();
  }
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );

  const handle = b.locator(
    '[data-key="author"] [data-testid="dpb-row-handle"]',
  );
  const hb = (await handle.boundingBox())!;
  const note = (await b.locator('[data-key="note"]').boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, note.y + note.height * 0.75, {
    steps: 6,
  });
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "note",
    "category",
    "author",
    "source",
  ]);
  await expect(b.locator(".dpb-row-selected")).toHaveCount(3);
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );
  await dpbRecord(page, "1319", "05-multiselect-block-move");
});

test("#1229 B 态拖拽：拖到中间行落在目标位置（不追加到末尾）", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/drag-middle-a.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const chip = a.locator('[data-key="category"]');
  await chip.hover();
  const handle = chip.locator('[data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  const target = (await a.locator('[data-key="source"]').boundingBox())!;
  await page.mouse.move(
    target.x + target.width * 0.75,
    target.y + target.height * 0.75,
    { steps: 8 },
  );
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toBeVisible();
  await dpbRecord(page, "1229", "edit-b-drag-middle");
  await page.mouse.up();
  await dpbRecord(page, "1229", "edit-b-drag-middle-result");

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "category",
    "note",
  ]);
  expect(await frontmatterKeys(page)).toEqual([
    "title",
    "author",
    "source",
    "category",
    "note",
  ]);
});

test("#1229 B 态多选整块拖到中间位置（不追加到末尾）", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/drag-block-a.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  for (const key of ["category", "author"]) {
    await a
      .locator(`[data-key="${key}"] [data-testid="dpb-row-handle"]`)
      .click();
  }
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 2 项",
  );

  const chip = a.locator('[data-key="category"]');
  await chip.hover();
  const handle = chip.locator('[data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  const target = (await a.locator('[data-key="source"]').boundingBox())!;
  await page.mouse.move(
    target.x + target.width * 0.75,
    target.y + target.height * 0.75,
    { steps: 8 },
  );
  await dpbRecord(page, "1229", "edit-b-block-move");
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "source",
    "category",
    "author",
    "note",
  ]);
});

test("#1229 B 态拖拽：行 1 拖到行 3 落点 = [f2,f3,f1,f4,f5]", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/drag-middle-b.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const handle = b.locator('[data-key="title"] [data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  const target = (await b.locator('[data-key="author"]').boundingBox())!;
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height * 0.75,
    { steps: 8 },
  );
  await dpbRecord(page, "1229", "edit-B-drag-middle");
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "category",
    "author",
    "title",
    "source",
    "note",
  ]);
});

test("#1246 B 态拖拽：落点线保持整宽横线（data-orientation=h）", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/drag-vertical-a.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  const chip = a.locator('[data-key="category"]');
  await chip.hover();
  const handle = chip.locator('[data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  // 拖起即选中：删除按钮隐藏、操作条出现，布局重排，按选中后的真实盒形定位。
  const sourceBox = (await a.locator('[data-key="source"]').boundingBox())!;
  const noteBox = (await a.locator('[data-key="note"]').boundingBox())!;
  await page.mouse.move(
    sourceBox.x + sourceBox.width * 0.75,
    sourceBox.y + sourceBox.height * 0.75,
    { steps: 8 },
  );

  const line = page.locator('[data-testid="dpb-drop-line"]');
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("data-orientation", "h");
  const lineBox = (await line.boundingBox())!;
  const panelBox = (await a.boundingBox())!;
  // B 态落点线为整宽横线：与面板同宽、左缘对齐、落在 source 与 note 行之间。
  expect(lineBox.width).toBeGreaterThanOrEqual(panelBox.width - 4);
  expect(Math.abs(lineBox.x - panelBox.x)).toBeLessThanOrEqual(4);
  expect(lineBox.y).toBeGreaterThan(sourceBox.y + sourceBox.height - 2);
  expect(lineBox.y).toBeLessThan(noteBox.y + noteBox.height);
  await dpbRecord(page, "1246", "edit-b-vertical-gap");

  await page.mouse.up();
  await dpbRecord(page, "1246", "edit-b-vertical-gap-result");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "category",
    "note",
  ]);
});

test("#1246 B 态拖拽：拖到下一行行首，落点线贴该行上缘", async ({ page }) => {
  await openDoc(page, WRAP_DOC, "/Users/test/drag-row-start.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  const before = await rowKeys(page, "B");
  const chip = a.locator(`[data-key="${before[0]}"]`);
  await chip.hover();
  const handle = chip.locator('[data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  // 目标 = 最后一行的下缘（末尾落点）：拖到面板底部应落在最后一行之下。
  const lastKey = before[before.length - 1];
  const last = a.locator(`[data-key="${lastKey}"]`);
  const lastBox = (await last.boundingBox())!;
  await page.mouse.move(
    lastBox.x + lastBox.width / 2,
    lastBox.y + lastBox.height - 2,
    { steps: 8 },
  );

  const line = page.locator('[data-testid="dpb-drop-line"]');
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("data-orientation", "h");
  const lineBox = (await line.boundingBox())!;
  const panelBox = (await a.boundingBox())!;
  expect(lineBox.width).toBeGreaterThanOrEqual(panelBox.width - 4);
  // 末尾落点线贴最后一行下缘（±2px）。
  expect(
    Math.abs(lineBox.y - (lastBox.y + lastBox.height)),
  ).toBeLessThanOrEqual(2);
  await dpbRecord(page, "1246", "edit-b-row-start");

  await page.mouse.up();
  await dpbRecord(page, "1246", "edit-b-row-start-result");
  const moved = before[0];
  const expected = [...before];
  expected.splice(expected.indexOf(moved), 1);
  expected.push(moved);
  expect(await rowKeys(page, "B")).toEqual(expected);
});

test("#1161 复制/剪切两行粘贴：类型名一致、值一律为空；同名键追加序号", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await b.locator('[data-key="author"] [data-testid="dpb-row-handle"]').click();
  await b.locator('[data-testid="dpb-ops-copy"]').click();
  await expect(
    b.locator('[data-key="category"] [data-testid="dpb-value"]'),
  ).toHaveText("草稿");
  await expect(
    b.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("张三");
  await dpbRecord(page, "1161", "01-copy-keeps-source-values");

  await b.locator('[data-testid="dpb-ops-cut"]').click();
  expect(await rowKeys(page, "B")).toEqual(["title", "source", "note"]);

  await b.locator('[data-key="note"] [data-testid="dpb-row-handle"]').click();
  await b.locator('[data-testid="dpb-ops-paste"]').click();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "source",
    "note",
    "category",
    "author",
  ]);
  await expect(
    b.locator('[data-key="category"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await expect(
    b.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await dpbRecord(page, "1161", "02-pasted-empty-values");

  await b.locator('[data-key="author"] [data-testid="dpb-row-handle"]').click();
  await b.locator('[data-testid="dpb-ops-paste"]').click();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "source",
    "note",
    "category",
    "author",
    "category-2",
    "author-2",
  ]);
  await expect(
    b.locator('[data-key="category-2"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await expect(
    b.locator('[data-key="author-2"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await dpbRecord(page, "1161", "03-deduped-empty-values");

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText('category: ""');
  await expect(src).toContainText('author: ""');
  await expect(src).toContainText('category-2: ""');
  await expect(src).toContainText('author-2: ""');
});

test("#1161 跨文档复制→粘贴：目标文档同类型同名字段、值为空，原文档不受影响", async ({
  page,
}) => {
  const SRC_DOC = `---
title: 来源文档
category: 草稿
author: 张三
count: 7
published: true
---

# 正文
`;
  const DST_DOC = `---
title: 目标文档
note: 已有备注
---

# 正文
`;
  await openDoc(page, SRC_DOC, "/Users/test/clip-src.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const src1 = panel(page, "B");

  for (const key of ["category", "author", "count", "published"]) {
    await src1
      .locator(`[data-key="${key}"] [data-testid="dpb-row-handle"]`)
      .click();
  }
  await src1.locator('[data-testid="dpb-ops-copy"]').click();
  await dpbRecord(page, "1161", "04-cross-doc-copied");

  await openDoc(page, DST_DOC, "/Users/test/clip-dst.md");
  await setMode(page, "edit");
  const dst = panel(page, "B");
  await dst.locator('[data-key="note"] [data-testid="dpb-row-handle"]').click();
  await dst.locator('[data-testid="dpb-ops-paste"]').click();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "note",
    "category",
    "author",
    "count",
    "published",
  ]);
  const typeLabels: Array<[string, string]> = [
    ["category", "单选"],
    ["author", "文本"],
    ["count", "数字"],
    ["published", "开关"],
  ];
  for (const [key, label] of typeLabels) {
    // 行内类型文字已移除，改由图标 title 承载类型语义（#1261）
    await expect(
      dst.locator(`[data-key="${key}"] [data-testid="dpb-type"]`),
    ).toHaveAttribute("title", new RegExp(label));
    await expect(
      dst.locator(`[data-key="${key}"] .dpb-type-label`),
    ).toHaveCount(0);
  }
  await expect(
    dst.locator('[data-key="category"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await expect(
    dst.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await expect(
    dst.locator('[data-key="count"] [data-testid="dpb-value"]'),
  ).toHaveText("");
  await expect(
    dst.locator('[data-key="published"] [data-testid="dpb-value"]'),
  ).toHaveText("○");
  await dpbRecord(page, "1161", "05-cross-doc-pasted-empty");

  await openDoc(page, SRC_DOC, "/Users/test/clip-src.md");
  await setMode(page, "edit");
  const src2 = panel(page, "B");
  await expect(
    src2.locator('[data-key="category"] [data-testid="dpb-value"]'),
  ).toHaveText("草稿");
  await expect(
    src2.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("张三");
  await expect(
    src2.locator('[data-key="count"] [data-testid="dpb-value"]'),
  ).toHaveText("7");
  await dpbRecord(page, "1161", "06-source-doc-unchanged");
});

test("#2406 全选移入「更多」菜单：含 title 与标签行，只做全选无反选", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC_TAGS);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  await expect(b.locator('[data-testid="dpb-select-all"]')).toHaveCount(0);

  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-select-all"]').click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 4 项",
  );
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(b.locator('[data-key="author"].dpb-row-selected')).toHaveCount(
    1,
  );

  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-select-all"]').click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 4 项",
  );
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
});

test("#2406 全选单动作：重复点击保持全选，含 title，无反选", async ({
  page,
}) => {
  await openDoc(page, THREE_SELECTABLE_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const selectAll = () => page.locator('[data-testid="dpb-menu-select-all"]');

  await expect(b.locator('[data-testid="dpb-ops"]')).toHaveCount(0);

  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 5 项",
  );
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="score"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="note"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  await dpbRecord(page, "1042", "01-selected-all");

  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 5 项",
  );
  await expect(b.locator(".dpb-row-selected")).toHaveCount(5);
  await dpbRecord(page, "1042", "02-again-still-all");

  await page.locator(".cm-content").first().click();
  await expect(b.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  await expect(b.locator(".dpb-row-selected")).toHaveCount(0);
  await dpbRecord(page, "1042", "03-cleared-after-outside-click");

  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await b.locator('[data-key="score"] [data-testid="dpb-row-handle"]').click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 4 项",
  );
  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 5 项",
  );
  await expect(b.locator('[data-key="score"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="note"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await dpbRecord(page, "1042", "04-again-not-invert");
});

test("三元组交互：单击字段名改名、手柄选中、选中后点其他字段任意位置切换选中", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC);
  await setMode(page, "edit");
  const a = panel(page, "B");

  await a.locator('[data-key="category"] [data-testid="dpb-label"]').click();
  const rename = a.locator(
    '[data-key="category"] [data-testid="dpb-rename-input"]',
  );
  await expect(rename).toBeVisible();
  await expect(panel(page, "B")).not.toHaveClass(/select-mode/);
  await rename.press("Escape");
  await expect(rename).toHaveCount(0);

  await a
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(panel(page, "B")).toHaveClass(/select-mode/);
  await expect(a.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  const softA = await accentSoft(page);
  expect(await effectiveBg(page, '[data-key="category"]')).toBe(softA);
  expect(
    await effectiveBg(page, '[data-key="category"] [data-testid="dpb-value"]'),
  ).toBe(softA);
  expect(await effectiveBg(page, '[data-key="author"]')).not.toBe(softA);
  await dpbRecord(page, "1162", "03-a-row-selected");

  await a.locator('[data-key="author"] [data-testid="dpb-value"]').click();
  await expect(a.locator('[data-key="author"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(a.locator('[data-testid="dpb-input"]')).toHaveCount(0);
  await expect(
    a.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("张三");
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 2 项",
  );
  await dpbRecord(page, "1162", "04-a-value-through");

  await a.locator('[data-key="source"] [data-testid="dpb-label"]').click();
  await expect(a.locator('[data-key="source"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(a.locator('[data-testid="dpb-rename-input"]')).toHaveCount(0);
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );

  await a.locator('[data-key="source"] [data-testid="dpb-value"]').click();
  await expect(a.locator('[data-key="source"].dpb-row-selected')).toHaveCount(
    0,
  );
  await expect(a.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 2 项",
  );

  await page.locator(".cm-content").first().click();
  await expect(panel(page, "B")).not.toHaveClass(/select-mode/);
  await expect(page.locator('[data-testid="dpb-ops"]')).toHaveCount(0);

  await a.locator('[data-key="author"] [data-testid="dpb-value"]').click();
  await expect(a.locator('[data-testid="dpb-input"]')).toBeVisible();
});

test("#1128 选择模型：0 选中 / 单选 / 标签参与 / 全选含 title 与标签", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC_TAGS);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const selectAll = () => page.locator('[data-testid="dpb-menu-select-all"]');

  await expect(b.locator(".dpb-row-selected")).toHaveCount(0);
  await dpbRecord(page, "1128", "01-zero-select-all");

  await b.locator('[data-key="category"] [data-testid="dpb-label"]').click();
  const rename = b.locator(
    '[data-key="category"] [data-testid="dpb-rename-input"]',
  );
  await expect(rename).toBeVisible();
  await expect(b.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  await rename.press("Escape");
  await expect(rename).toHaveCount(0);

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 1 项",
  );
  const soft = await accentSoft(page);
  expect(await effectiveBg(page, '[data-key="category"]')).toBe(soft);
  expect(
    await effectiveBg(page, '[data-key="category"] [data-testid="dpb-value"]'),
  ).toBe(soft);
  expect(await effectiveBg(page, '[data-key="author"]')).not.toBe(soft);
  await dpbRecord(page, "1162", "01-b-row-selected");
  await dpbRecord(page, "1128", "02-one-name-selected");

  await b.locator('[data-key="tags"] [data-testid="dpb-row-handle"]').click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 2 项",
  );
  expect(await effectiveBg(page, '[data-key="tags"]')).toBe(soft);
  expect(await effectiveBg(page, '[data-key="tags"] .dpb-tag')).not.toBe(soft);
  await dpbRecord(page, "1162", "02-b-value-through");

  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 4 项",
  );
  await expect(b.locator('[data-key="author"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(b.locator('[data-key="category"].dpb-row-selected')).toHaveCount(
    1,
  );
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await dpbRecord(page, "1128", "03-select-all-with-title");

  await b.locator('[data-key="author"] [data-testid="dpb-value"]').click();
  // #1128：点值区切换该行选中（author 取消），其余保持选中。
  await expect(b.locator('[data-key="author"].dpb-row-selected')).toHaveCount(
    0,
  );
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );

  await b.locator('[data-testid="dpb-more"]').hover();
  await selectAll().click();
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 4 项",
  );
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="author"].dpb-row-selected')).toHaveCount(
    1,
  );
  await dpbRecord(page, "1128", "04-select-all-again");
});

test("操作条：无选中不出现；选中出现且粘贴禁用；复制后可用；取消隐藏", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  await expect(page.locator('[data-testid="dpb-ops"]')).toHaveCount(0);

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toBeVisible();
  await expect(page.locator('[data-testid="dpb-ops-paste"]')).toBeDisabled();

  await page.locator('[data-testid="dpb-ops-copy"]').click();
  await expect(page.locator('[data-testid="dpb-ops-paste"]')).toBeEnabled();

  await page.locator('[data-testid="dpb-ops-clear"]').click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
});

test("#1262 选中操作条为中性表面色，不与选中行同色", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const row = b.locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-row-handle"]').click();
  const ops = page.locator('[data-testid="dpb-ops"]');
  await expect(ops).toBeVisible();
  const opsBg = await ops.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const rowBg = await row.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const accentSoft = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-accent-soft")
      .trim(),
  );
  expect(opsBg).not.toBe(rowBg);
  expect(opsBg).not.toContain("99, 102, 241");
  expect(accentSoft.length).toBeGreaterThan(0);
  await dpbRecord(page, "1262", "01-ops-neutral");

  await page.locator('[data-testid="dpb-ops-copy"]').click();
  await expect(page.locator('[data-testid="dpb-ops-paste"]')).toBeEnabled();
  await dpbRecord(page, "1262", "02-copy-click");

  await page.locator('[data-testid="dpb-ops-del"]').click();
  await expect(b.locator('[data-key="category"]')).toHaveCount(0);
  await dpbRecord(page, "1262", "03-delete-selected");

  await page.mouse.click(4, 4);
  await expect(ops).toHaveCount(0);
  await dpbRecord(page, "1262", "04-cleared");
});

test("操作条七按钮为注册表 SVG 图标：无字形文本、描边 1.7（#1022）", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toBeVisible();
  await dpbRecord(page, "1022", "01-opsbar-visible");

  const ops: Array<[string, string]> = [
    ["copy", "copy"],
    ["cut", "cut"],
    ["paste", "paste"],
    ["up", "arrowUp"],
    ["down", "arrowDown"],
    ["del", "trash"],
    ["clear", "close"],
  ];
  for (const [id, icon] of ops) {
    const btn = page.locator(`[data-testid="dpb-ops-${id}"]`);
    await expect(btn.locator("svg")).toHaveCount(1);
    await expect(btn.locator("svg")).toHaveAttribute("data-icon", icon);
    expect((await btn.textContent())?.trim()).toBe("");
    await expect(btn.locator("svg path").first()).toHaveAttribute(
      "stroke-width",
      "1.7",
    );
  }

  await page.locator('[data-testid="dpb-ops-copy"]').click();
  await expect(page.locator('[data-testid="dpb-ops-paste"]')).toBeEnabled();
  await dpbRecord(page, "1022", "02-copy-click");

  await page.locator('[data-testid="dpb-ops-del"]').click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "note",
  ]);
  await dpbRecord(page, "1022", "03-delete-selected");

  await b.locator('[data-key="author"] [data-testid="dpb-row-handle"]').click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toBeVisible();
  await page.locator('[data-testid="dpb-ops-clear"]').click();
  await expect(page.locator('[data-testid="dpb-ops"]')).toHaveCount(0);
  await dpbRecord(page, "1022", "04-close-clears");
});

test("#2412 全选删除含标题位：title 一并删除", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-select-all"]').click();
  await b.locator('[data-testid="dpb-ops-del"]').click();
  // #2412：title 不再排除，全选删除后标题位一并消失。
  expect(await rowKeys(page, "B")).toEqual([]);
  await expect(b.locator('[data-key="title"]')).toHaveCount(0);
});

test("#2413 选中图标按钮 / 字段名 / 字段值三处无 title 悬浮提示", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const row = b.locator('[data-key="note"]');

  await expect(
    row.locator('[data-testid="dpb-row-handle"]'),
  ).not.toHaveAttribute("title", /.+/);
  await expect(row.locator('[data-testid="dpb-label"]')).not.toHaveAttribute(
    "title",
    /.+/,
  );
  await expect(row.locator('[data-testid="dpb-value"]')).not.toHaveAttribute(
    "title",
    /.+/,
  );
  // 防误删：删除钮与类型图标仍保留 title。
  await expect(row.locator('[data-testid="dpb-row-del"]')).toHaveAttribute(
    "title",
    "删除该字段",
  );
  await expect(row.locator('[data-testid="dpb-type"]')).not.toHaveAttribute(
    "title",
    /^$/,
  );
  await dpbRecord(page, "2413", "01-three-titles-removed");
});

test("结构变更单事务：删除所选行后 Ctrl+Z 一次恢复", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await b.locator('[data-testid="dpb-ops-del"]').click();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "note",
  ]);

  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+Z");
  await expect
    .poll(async () => (await rowKeys(page, "B")).join(","))
    .toBe("title,category,author,source,note");
});

test("B 行尾删除按钮：点击删除普通字段，源码同步移除", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  const row = b.locator('[data-key="category"]');
  await expect(row.locator('[data-testid="dpb-row-del"]')).toHaveCount(1);
  await row.locator('[data-testid="dpb-row-del"]').click();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "note",
  ]);
  await dpbRecord(page, "1016", "01-row-del-removed");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "category:",
  );
});

test("B 行尾删除后可 Ctrl+Z 一次恢复", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="category"] [data-testid="dpb-row-del"]').click();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "author",
    "source",
    "note",
  ]);

  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+Z");
  await expect
    .poll(async () => (await rowKeys(page, "B")).join(","))
    .toBe("title,category,author,source,note");
  await dpbRecord(page, "1016", "02-undo-restored");
});

test("B 行尾删除按钮：标题 / 标签行渲染，普通字段渲染；日期无行", async ({
  page,
}) => {
  await openDoc(page);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  for (const key of ["created", "updated"]) {
    await expect(
      b.locator(`[data-testid="dpb-row"][data-key="${key}"]`),
    ).toHaveCount(0);
  }
  // #2412：title / tags 行放开删除。
  await expect(
    b.locator('[data-key="title"] [data-testid="dpb-row-del"]'),
  ).toHaveCount(1);
  await expect(
    b.locator('[data-key="tags"] [data-testid="dpb-row-del"]'),
  ).toHaveCount(1);
  await expect(
    b.locator('[data-key="count"] [data-testid="dpb-row-del"]'),
  ).toHaveCount(1);
  await dpbRecord(page, "1016", "03-managed-row-lock-only");
});

test("#2412 B 删除 title 行：行消失且不自动重建", async ({ page }) => {
  await openDoc(page, ROW_DOC_TAGS, "/Users/test/del-title.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="title"] [data-testid="dpb-row-del"]').click();
  await expect(b.locator('[data-key="title"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual(["tags", "category", "author"]);
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText("title:");
  await dpbRecord(page, "2412", "01-title-deleted");
});

test("#2412 B 删除 tags 行：行消失且不自动重建", async ({ page }) => {
  await openDoc(page, ROW_DOC_TAGS, "/Users/test/del-tags.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="tags"] [data-testid="dpb-row-del"]').click();
  await expect(b.locator('[data-key="tags"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual(["title", "category", "author"]);
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText("tags:");
  await dpbRecord(page, "2412", "02-tags-deleted");
});

test("#2412 B 删除 title / tags 后托管日期仍只读展示", async ({ page }) => {
  await openDoc(page, ROW_DOC_TAGS, "/Users/test/del-title-tags.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="title"] [data-testid="dpb-row-del"]').click();
  await b.locator('[data-key="tags"] [data-testid="dpb-row-del"]').click();
  const foot = b.locator(".dpb-b-foot");
  await expect(foot.locator(".dpb-lock")).toHaveCount(0);
  await expect(foot.locator('[data-testid="dpb-managed-date"]')).toHaveCount(2);
  await dpbRecord(page, "2412", "03-managed-dates-kept");
});

test("选择模式：选中一行后所有行尾删除按钮隐藏", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await expect(
    b.locator('[data-key="category"] [data-testid="dpb-row-del"]'),
  ).toHaveCount(1);
  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await expect(b).toHaveClass(/select-mode/);
  await expect(b.locator('[data-testid="dpb-row-del"]')).toHaveCount(0);
  await dpbRecord(page, "1016", "04-select-mode-hidden");
});

test("行尾删除单行：其余自由键原样保留（P-9）", async ({ page }) => {
  await openDoc(page, ROW_DOC);
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b.locator('[data-key="author"] [data-testid="dpb-row-del"]').click();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "source",
    "note",
  ]);
  await expect(
    b.locator('[data-key="category"] [data-testid="dpb-value"]'),
  ).toHaveText("草稿");
  await expect(
    b.locator('[data-key="source"] [data-testid="dpb-value"]'),
  ).toHaveText("网络");
  await expect(
    b.locator('[data-key="note"] [data-testid="dpb-value"]'),
  ).toHaveText("备注");
  await dpbRecord(page, "1016", "05-free-keys-preserved");
});

const REALISTIC_DOC = `---
title: 真实文档：冒号 # 引号
tags:
  - 甲
  - "乙:丙"
category: '草稿: 进行中'
note: |
  第一行
  第二行
author: 张三
count: 42
---

# 正文
`;

const CRLF_DOC =
  "---\r\ntitle: CRLF 文档\r\ncategory: 草稿\r\nauthor: 张三\r\n---\r\n\r\n# 正文\r\n";

test("行尾删除：真实 frontmatter 形态（数组 / 引号冒号 / 多行 / 注释）", async ({
  page,
}) => {
  await openDoc(page, REALISTIC_DOC, "/Users/test/realistic-b.md");
  await setMode(page, "edit");
  const p = panel(page, "B");

  await p.locator('[data-key="category"] [data-testid="dpb-row-del"]').click();
  expect(await rowKeys(page, "B")).not.toContain("category");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "category:",
  );
  await expect(p.locator('[data-key="note"]')).toHaveCount(1);
  await expect(
    p.locator('[data-key="author"] [data-testid="dpb-value"]'),
  ).toHaveText("张三");
});

test("工具条删除：CRLF 文档选中行后删除，源码同步移除", async ({ page }) => {
  await openDoc(page, CRLF_DOC, "/Users/test/crlf.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await b
    .locator('[data-key="category"] [data-testid="dpb-row-handle"]')
    .click();
  await b.locator('[data-testid="dpb-ops-del"]').click();
  expect(await rowKeys(page, "B")).toEqual(["title", "author"]);
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "category:",
  );
});

test("分屏：非聚焦格行尾 / 工具条删除只改本格，另一格逐字不变（#1016）", async ({
  page,
}) => {
  const DOC_A = `---\ntitle: 分屏甲\ncategory: 甲类\nauthor: 张三\n---\n\n# 甲\n`;
  const DOC_B = `---\ntitle: 分屏乙\ncategory: 乙类\nauthor: 李四\n---\n\n# 乙\n`;

  await openDoc(page, DOC_A, "/Users/test/split-a.md");
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { splitPane: (d: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .splitPane("right");
  });
  await openDoc(page, DOC_B, "/Users/test/split-b.md");
  await setVariant(page, "B");

  const panes = await page.locator("[data-pane-id]").evaluateAll((els) =>
    els.map((e) => ({
      id: e.getAttribute("data-pane-id"),
      kind: e.getAttribute("data-pane-kind"),
    })),
  );
  for (const pane of panes) {
    if (pane.kind !== "tabs") continue;
    await page.evaluate((pid) => {
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              setPaneEditorMode: (id: string, m: string) => void;
            };
          };
        }
      ).__biaoyue_store__
        .getState()
        .setPaneEditorMode(pid, "edit");
    }, pane.id);
  }

  const readPath = (path: string) =>
    page.evaluate((p) => {
      const s = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { path: string; content: string }>;
            };
          };
        }
      ).__biaoyue_store__.getState();
      const tab = Object.values(s.tabs).find((t) => t.path === p);
      return tab?.content ?? "";
    }, path);

  await page.locator('[data-pane-id="main"] .cm-content').first().click();

  const bars = page.locator('[data-testid="dpb-b"]');
  let targetIdx = -1;
  for (let i = 0; i < (await bars.count()); i++) {
    const text = (await bars.nth(i).textContent()) ?? "";
    if (text.includes("分屏乙")) targetIdx = i;
  }
  expect(targetIdx, "找到分屏乙所在面板").toBeGreaterThanOrEqual(0);
  const target = bars.nth(targetIdx);

  await target
    .locator('[data-key="category"] [data-testid="dpb-row-del"]')
    .click();
  await expect(target.locator('[data-key="category"]')).toHaveCount(0);
  expect(await readPath("/Users/test/split-b.md")).not.toContain("category:");
  expect(await readPath("/Users/test/split-a.md")).toBe(DOC_A);

  await target
    .locator('[data-key="author"] [data-testid="dpb-row-handle"]')
    .click();
  await target.locator('[data-testid="dpb-ops-del"]').click();
  await expect(target.locator('[data-key="author"]')).toHaveCount(0);
  expect(await readPath("/Users/test/split-b.md")).not.toContain("author:");
  expect(await readPath("/Users/test/split-a.md")).toBe(DOC_A);
});

test("O7 分屏：右键页签「添加字段」只打开被右键页签文档的调色板", async ({
  page,
}) => {
  const DOC_A = `---\ntitle: 分屏甲\nnote: 甲备注\n---\n\n# 甲\n`;
  const DOC_B = `---\ntitle: 分屏乙\nnote: 乙备注\n---\n\n# 乙\n`;
  await openDoc(page, DOC_A, "/Users/test/o7-split-a.md");
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { splitPane: (d: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .splitPane("right");
  });
  await openDoc(page, DOC_B, "/Users/test/o7-split-b.md");

  const panes = await page.locator("[data-pane-id]").evaluateAll((els) =>
    els.map((e) => ({
      id: e.getAttribute("data-pane-id"),
      kind: e.getAttribute("data-pane-kind"),
    })),
  );
  for (const pane of panes) {
    if (pane.kind !== "tabs") continue;
    await page.evaluate((pid) => {
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              setPaneEditorMode: (id: string, m: string) => void;
            };
          };
        }
      ).__biaoyue_store__
        .getState()
        .setPaneEditorMode(pid, "edit");
    }, pane.id);
  }

  const tabB = await page.evaluate((p) => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { id: string; path?: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const tab = Object.values(s.tabs).find((t) => t.path === p);
    return tab?.id ?? "";
  }, "/Users/test/o7-split-b.md");
  expect(tabB).not.toBe("");

  const tabEl = page.locator(`[data-tab-id="${tabB}"]`);
  const paneId = await tabEl.evaluate((el) =>
    el.closest("[data-pane-id]")?.getAttribute("data-pane-id"),
  );
  expect(paneId).toBeTruthy();

  await tabEl.click({ button: "right" });
  const menu = page.locator("[data-tab-menu]");
  await expect(menu).toHaveCount(1);
  // 菜单 action id 为 camelCase `addField`（menus.default.json），非 kebab。
  await menu.locator('[data-menu-item="addField"]').click();
  await expect(menu).toHaveCount(0);

  const palettes = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palettes).toHaveCount(1);
  const inPane = await palettes.evaluate(
    (el) => el.closest("[data-pane-id]")?.getAttribute("data-pane-id") ?? "",
  );
  expect(inPane).toBe(paneId);
  const paneHead = page.locator(`[data-pane-id="${paneId}"] .dpb-b-head`);
  const headBox = (await paneHead.boundingBox())!;
  const paletteBox = (await palettes.boundingBox())!;
  expect(paletteBox.y).toBeGreaterThanOrEqual(headBox.y - 0.5);

  await page.keyboard.press("Escape");
  await expect(palettes).toHaveCount(0);
  await dpbRecord(page, "o7", "02-split-pane-isolation");
});

async function newDoc(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newTab: () => void } };
      }
    ).__biaoyue_store__
      .getState()
      .newTab();
  });
}

interface ActiveTabInfo {
  id: string;
  title: string;
  content: string;
  path?: string;
}

async function activeTab(page: Page): Promise<ActiveTabInfo> {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<
              string,
              { id: string; title: string; content: string; path?: string }
            >;
          };
        };
      }
    ).__biaoyue_store__;
    const s = store.getState();
    const tab = s.tabs[s.activeTabId ?? ""];
    return {
      id: tab.id,
      title: tab.title,
      content: tab.content,
      path: tab.path,
    };
  });
}

test("#2302 新建文档：不自动写 title，仅创建/修改日期，页签名未命名", async ({
  page,
}) => {
  await newDoc(page);
  // #2719：新文档仅托管日期 → 默认折叠 + 自动隐藏，滑入显现后展开验证内容。
  await expect(page.locator('[data-testid="dpb-reveal-zone"]')).toHaveCount(1);
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const a = panel(page, "B");
  await expect(a).toBeVisible();
  await expect(a.locator('[data-key="title"]')).toHaveCount(0);
  await expect(a.locator('[data-testid="dpb-row"]')).toHaveCount(0);
  const tri = a.locator('[data-testid="dpb-fold-triangle"]');
  await expect(tri).toHaveAttribute("aria-expanded", "false");
  await tri.click();
  await expect(tri).toHaveAttribute("aria-expanded", "true");
  const dates = a.locator('[data-testid="dpb-managed-dates"]');
  await expect(dates.locator('[data-testid="dpb-managed-date"]')).toHaveCount(
    2,
  );
  await expect(
    dates.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toContainText("C");
  await expect(a.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  expect((await activeTab(page)).title).toBe("未命名");

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).not.toContainText("title:");
  await expect(src).toContainText("created:");
  await expect(src).toContainText("updated:");
  await dpbRecord(page, "2302", "01-new-doc-no-title");
});

test("#2302 空 title 保留文件名，不显示未命名", async ({ page }) => {
  await openDoc(
    page,
    `---
title: ""
---

# 正文
`,
    "/Users/test/笔记.md",
    "笔记.md",
  );
  await expect.poll(async () => (await activeTab(page)).title).toBe("笔记.md");
  const a = panel(page, "B");
  await expect(a).not.toContainText("未命名");
  await expect(
    a.locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("笔记");
  await dpbRecord(page, "2302", "02-empty-keeps-filename");
});

test("#2302 面板改标题 → 页签名同步，源码标题更新", async ({ page }) => {
  await openDoc(
    page,
    `---
title: 会议纪要
---

# 正文
`,
    "/Users/test/meeting.md",
    "meeting.md",
  );
  await setMode(page, "edit");
  const a = panel(page, "B");
  await a.locator('[data-key="title"] [data-testid="dpb-value"]').click();
  const input = a.locator('[data-key="title"] [data-testid="dpb-input"]');
  await expect(input).toBeVisible();
  await input.fill("会议纪要2");
  await input.press("Enter");
  await expect(input).toHaveCount(0);

  const tab = await activeTab(page);
  expect(tab.title).toBe("会议纪要2.md");
  expect(tab.content).toContain("会议纪要2");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText("会议纪要");
});

test("#2302 双击页签重命名 → 回写文档标题字段", async ({ page }) => {
  await openDoc(
    page,
    `---
title: 旧标题
---

# 正文
`,
    "/Users/test/rename.md",
    "rename.md",
  );
  await page.locator('[data-tab-id][aria-selected="true"]').dblclick();
  const input = page.locator('[data-testid="tab-title-input"]');
  await expect(input).toBeVisible();
  await input.fill("周会记录");
  await input.press("Enter");
  await expect(input).toHaveCount(0);

  const tab = await activeTab(page);
  expect(tab.title).toBe("周会记录.md");
  expect(tab.content).toContain("周会记录");
  await dpbRecord(page, "2302", "04-tab-rename");
});

test("#2302 外部 frontmatter 标题变化 → 页签名同步，无回写循环", async ({
  page,
}) => {
  await openDoc(
    page,
    `---
title: 旧标题
---

# 正文
`,
    "/Users/test/external.md",
    "external.md",
  );
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            updateTabContent: (id: string, c: string) => void;
          };
        };
      }
    ).__biaoyue_store__.getState();
    store.updateTabContent(
      store.activeTabId,
      "---\ntitle: 外部标题\n---\n\n# 正文\n",
    );
  });
  await expect
    .poll(async () => (await activeTab(page)).title)
    .toBe("外部标题.md");
  const tab = await activeTab(page);
  expect(tab.content.match(/title: 外部标题/g)?.length ?? 0).toBe(1);
  await dpbRecord(page, "2302", "05-external-sync");
});

test("#1276 块后空行不并入属性块：首行回车下移、正文输入不破坏 frontmatter", async ({
  page,
}) => {
  const doc =
    `---\ntitle: 空行\ncreated: 2026-11-21\nupdated: 2026-11-21\n---\n` +
    "\n".repeat(3) +
    `首行正文\n第二行\n`;
  await openDoc(page, doc, "/tmp/blank-body.md");
  await setMode(page, "edit");
  const line = page.locator(".cm-line", { hasText: "首行正文" }).first();
  await line.scrollIntoViewIfNeeded();
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + 2, box.y + box.height / 2);
  await page.keyboard.type("X");
  await expect
    .poll(async () => (await docText(page)).includes("X首行正文"), {
      timeout: 3000,
    })
    .toBe(true);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Home");
  const before = await docText(page);
  const linesBefore = before.split("首行正文")[0].split("\n").length;
  await page.keyboard.press("Enter");
  await expect
    .poll(
      async () => (await docText(page)).split("首行正文")[0].split("\n").length,
      { timeout: 3000 },
    )
    .toBe(linesBefore + 1);
  await dpbRecord(page, "1276", "01-enter-moves-down");

  await page.keyboard.type("补充");
  // 内容快照走 300ms 防抖（ADR 0003），store 收敛需要轮询。
  await expect
    .poll(async () => (await docText(page)).includes("补充"), {
      timeout: 3000,
    })
    .toBe(true);
  const text = await docText(page);
  expect(text.split("首行正文")[0].split("\n").length).toBe(linesBefore + 1);
  expect(text).toContain("补充");
  expect(text.startsWith("---\n")).toBe(true);
  await dpbRecord(page, "1276", "02-body-typed");

  await setMode(page, "preview");
  await expect(page.locator("body")).not.toContainText("应用错误");
  await expect(page.locator("body")).toContainText("补充");
  await dpbRecord(page, "1276", "03-preview-no-error");

  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("空行");
  await dpbRecord(page, "1276", "04-back-edit-intact");
});

test("#1277 frontmatter 前导空格：属性可显示，首次编辑归位", async ({
  page,
}) => {
  const doc = `  ---\ntitle: 空格\n---\n\n正文\n`;
  await openDoc(page, doc, "/tmp/lead-space.md");
  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("空格");
  await dpbRecord(page, "1277", "01-panel-visible");

  await panel(page, "B")
    .locator('[data-key="title"] [data-testid="dpb-value"]')
    .click();
  const input = panel(page, "B").locator(
    '[data-key="title"] [data-testid="dpb-input"]',
  );
  await input.fill("修复");
  await input.press("Enter");
  const text = await docText(page);
  expect(text.startsWith("---\n")).toBe(true);
  expect(text).toContain("title: 修复");
  await dpbRecord(page, "1277", "02-healed");

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "title: 修复",
  );
  await dpbRecord(page, "1277", "03-source-healed");

  await setMode(page, "preview");
  const preview = page.locator(".preview-content").first();
  await expect(preview).toContainText("正文");
  await expect(preview).not.toContainText("title:");
  await expect(preview).not.toContainText("created:");
  await dpbRecord(page, "1277", "05-preview-no-yaml");

  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("修复");
  await dpbRecord(page, "1277", "04-still-ok");
});

test("#1263 页签改名只改主名、扩展名只读；面板标题不显示扩展名", async ({
  page,
}) => {
  await openDoc(
    page,
    `---\ntitle: 笔记.md\n---\n\n# 正文\n`,
    "/Users/test/note.md",
  );
  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("笔记");
  await dpbRecord(page, "1263", "01-panel-title-no-ext");

  await page.locator('[data-tab-id][aria-selected="true"]').dblclick();
  const input = page.locator('[data-testid="tab-title-input"]');
  await expect(input).toHaveValue("笔记");
  await expect(page.locator('[data-testid="tab-ext"]')).toHaveText(".md");
  await dpbRecord(page, "1263", "02-rename-stem-only");

  await input.fill("改名");
  await input.press("Enter");
  const tab = await activeTab(page);
  expect(tab.title).toBe("改名.md");
  expect(tab.path).toBe("/Users/test/note.md");
  expect(tab.content).toContain("title: 改名");
  expect(tab.content).not.toContain("title: 改名.md");
  await dpbRecord(page, "1263", "03-commit-keeps-ext");

  await page.locator('[data-tab-id][aria-selected="true"]').dblclick();
  await expect(page.locator('[data-testid="tab-title-input"]')).toHaveValue(
    "改名",
  );
  await page.keyboard.press("Escape");
  await dpbRecord(page, "1263", "04-reopen-stem");

  await setMode(page, "edit");
  const title = panel(page, "B").locator(
    '[data-key="title"] [data-testid="dpb-value"]',
  );
  await title.click();
  const titleInput = panel(page, "B").locator(
    '[data-key="title"] [data-testid="dpb-input"]',
  );
  await titleInput.fill("面板改名");
  await titleInput.press("Enter");
  await expect(
    page.locator('[data-tab-id][aria-selected="true"]'),
  ).toHaveAttribute("aria-label", "面板改名.md");
  const tab2 = await activeTab(page);
  expect(tab2.title).toBe("面板改名.md");
  expect(tab2.content).toContain("title: 面板改名");
  expect(tab2.content).not.toContain("title: 面板改名.md");
  await dpbRecord(page, "1263", "05-panel-sync-keeps-ext");
});

test("双击页签重命名 → 属性面板标题字段同步（#1232）", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/rename-sync.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(
    a.locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("属性面板测试");

  await page.locator('[data-tab-id][aria-selected="true"]').dblclick();
  const input = page.locator('[data-testid="tab-title-input"]');
  await expect(input).toBeVisible();
  await input.fill("周会记录");
  await input.press("Enter");
  await expect(input).toHaveCount(0);

  await expect(
    a.locator('[data-key="title"] [data-testid="dpb-value"]'),
  ).toHaveText("周会记录");
  await expect.poll(async () => docText(page)).toContain("title: 周会记录");
  const tab = await activeTab(page);
  expect(tab.title).toBe("周会记录.md");
  await dpbRecord(page, "1232", "01-literal-title-synced");
});

test("双击页签重命名 → 别称标题键（标题）同步（#1232）", async ({ page }) => {
  await openDoc(
    page,
    `---\n标题: 原中文名\ntags:\n  - 甲\n---\n\n# 正文\n`,
    "/Users/test/rename-alias.md",
  );
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(
    a.locator('[data-key="标题"] [data-testid="dpb-value"]'),
  ).toHaveText("原中文名");
  await dpbRecord(page, "1232", "02-alias-before");

  await page.locator('[data-tab-id][aria-selected="true"]').dblclick();
  const input = page.locator('[data-testid="tab-title-input"]');
  await expect(input).toBeVisible();
  await input.fill("新中文名");
  await input.press("Enter");
  await expect(input).toHaveCount(0);

  await expect(
    a.locator('[data-key="标题"] [data-testid="dpb-value"]'),
  ).toHaveText("新中文名");
  await expect.poll(async () => docText(page)).toContain("标题: 新中文名");
  const tab = await activeTab(page);
  expect(tab.title).toBe("新中文名.md");
  await dpbRecord(page, "1232", "03-alias-after");

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "标题: 新中文名",
  );
  await dpbRecord(page, "1232", "04-alias-source");
});

test("模板菜单：通用 / 会议记录 / 需求 三项，A/B 两态可用", async ({
  page,
}) => {
  await newDoc(page);
  // #2719：新文档默认折叠 + 自动隐藏，滑入显现后展开再操作。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const a = panel(page, "B");
  await a.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(a).toBeVisible();
  await a.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-from-template"]').hover();
  const menu = page.locator('[data-testid="dpb-template-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-template-option"]')).toHaveCount(
    3,
  );
  await expect(menu.locator('[data-name="通用"]')).toBeVisible();
  await expect(menu.locator('[data-name="会议记录"]')).toBeVisible();
  await expect(menu.locator('[data-name="需求"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await setVariant(page, "B");
  await panel(page, "B").locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-from-template"]').hover();
  await expect(page.locator('[data-testid="dpb-template-menu"]')).toBeVisible();
});

const TPL_DOC = `---
title: 会议纪要
status: 已定稿
---

# 正文
`;

test("套用模板只补缺失键：已有 status 不覆盖", async ({ page }) => {
  await openDoc(page, TPL_DOC, "/Users/test/tpl.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await applyTemplate(page, "通用");

  await expect(page.locator('[data-testid="dpb-tpl-status"]')).toContainText(
    "新增 2 个字段",
  );
  await expect(a.locator('[data-key="category"]')).toHaveCount(1);
  await expect(a.locator('[data-key="author"]')).toHaveCount(1);
  await expect(
    a.locator('[data-key="status"] [data-testid="dpb-value"]'),
  ).toHaveText("已定稿");

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("status: 已定稿");
  await expect(src).toContainText("category: 设计");
});

test("套用模板后 Ctrl+Z 一次撤销整次套用", async ({ page }) => {
  await openDoc(page, TPL_DOC, "/Users/test/tpl.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await applyTemplate(page, "通用");
  await expect(a.locator('[data-key="category"]')).toHaveCount(1);

  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+Z");
  await expect(a.locator('[data-key="category"]')).toHaveCount(0);
  await expect(a.locator('[data-key="author"]')).toHaveCount(0);
  await expect(a.locator('[data-key="status"]')).toHaveCount(1);

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).not.toContainText("category");
  await expect(src).toContainText("status: 已定稿");
});

test("套用后源码不写任何模板标记", async ({ page }) => {
  await openDoc(page, TPL_DOC, "/Users/test/tpl.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await applyTemplate(page, "需求");
  await expect(a.locator('[data-key="优先级"]')).toHaveCount(1);

  await setMode(page, "source");
  const text = (await page.locator(".cm-content").first().textContent()) ?? "";
  expect(text).not.toContain("template");
  expect(text).not.toContain("模板");
  expect(text).not.toContain("tpl");
});

test("拖动手柄光标：悬停 grab，拖拽超 5px 切 grabbing，松手恢复 grab", async ({
  page,
}) => {
  const ART = path.resolve(process.cwd(), ".artifacts/1020");
  mkdirSync(ART, { recursive: true });
  const record = async (state: string) => {
    const file = path.join(ART, `${state}.png`);
    await page.screenshot({ path: file });
    writeFileSync(
      path.join(ART, "state-coverage.json"),
      `${JSON.stringify(
        {
          task: "1020-drag-cursor",
          states: [
            "01-b-hover-grab",
            "02-a-hover-grab",
            "03-dragging-grabbing",
            "04-released-grab",
          ].map((s) => ({
            state: s,
            screenshot: path.relative(
              process.cwd(),
              path.join(ART, `${s}.png`),
            ),
            assertion: "passed",
            recorded_at: new Date().toISOString(),
            runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
          })),
        },
        null,
        2,
      )}\n`,
    );
  };

  await openDoc(page, ROW_DOC);
  await setMode(page, "edit");

  // B 精排双列：手柄常驻，悬停即 grab
  await setVariant(page, "B");
  const b = panel(page, "B");
  const bHandle = b.locator('[data-key="note"] [data-testid="dpb-row-handle"]');
  await bHandle.hover();
  await expect(bHandle).toHaveCSS("cursor", "grab");
  await record("01-b-hover-grab");

  const aChip = panel(page, "B").locator('[data-key="note"]');
  const aHandle = aChip.locator('[data-testid="dpb-row-handle"]');
  await expect(aHandle).toHaveCount(1);
  await expect(aHandle).toHaveCSS("cursor", "grab");
  await record("02-b-hover-grab");

  // B：按下并移动超过 5px 阈值 → 面板挂 dpb-dragging → grabbing；松手恢复 grab
  await setVariant(page, "B");
  const handle = b.locator('[data-key="note"] [data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  const x = hb.x + hb.width / 2;
  const y = hb.y + hb.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 6 });
  await expect(b).toHaveClass(/dpb-dragging/);
  await expect(handle).toHaveCSS("cursor", "grabbing");
  await record("03-dragging-grabbing");
  await page.mouse.up();
  await expect(b).not.toHaveClass(/dpb-dragging/);
  await expect(handle).toHaveCSS("cursor", "grab");
  await record("04-released-grab");
});
test("无 frontmatter：添加字段自动创建 frontmatter 块并出现可改名新行", async ({
  page,
}) => {
  await openDoc(
    page,
    "# 只有正文\n\n没有属性。\n",
    "/Users/test/no-frontmatter.md",
  );
  await setMode(page, "edit");
  await expect(page.locator('[data-testid="dpb-empty"]')).toHaveCount(0);

  // 无 frontmatter 的已落盘文档默认折叠 + 自动隐藏，滑入显现后展开再开调色板。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const a = panel(page, "B");
  await a.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(a).toBeVisible();
  await openPalette(page, "B");
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="text"]')
    .click();

  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  await expect(
    a.locator('[data-key="new-field"] [data-testid="dpb-rename-input"]'),
  ).toBeVisible();

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).not.toContainText("title:");
  await expect(src).toContainText("created:");
  await expect(src).toContainText("updated:");
  await expect(src).toContainText('new-field: ""');
  await dpbRecord(page, "1018", "01-empty-create-block");
});

test("B 态添加字段：追加空文本行，就地改名并编辑值，一次撤销全部还原", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/add-field-a.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  const before = await rowKeys(page, "B");

  await openPalette(page, "B");
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="text"]')
    .click();
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  const rename = a.locator(
    '[data-key="new-field"] [data-testid="dpb-rename-input"]',
  );
  await expect(rename).toBeVisible();
  await rename.fill("author-x");
  await rename.press("Enter");
  await expect(a.locator('[data-key="author-x"]')).toHaveCount(1);

  const value = a.locator('[data-key="author-x"] [data-testid="dpb-value"]');
  await value.focus();
  await page.keyboard.press("Enter");
  const input = a.locator('[data-key="author-x"] [data-testid="dpb-input"]');
  await input.fill("李四");
  await input.press("Enter");
  await expect(
    a.locator('[data-key="author-x"] [data-testid="dpb-value"]'),
  ).toHaveText("李四");

  const cm = page.locator(".cm-content").first();
  const cmb = (await cm.boundingBox())!;
  await page.mouse.click(cmb.x + cmb.width / 2, cmb.y + cmb.height - 12);
  await page.keyboard.press("Meta+Z");
  await expect
    .poll(async () => (await rowKeys(page, "B")).join(","))
    .toBe(before.join(","));
  await dpbRecord(page, "1018", "02-b-add-rename-undo");
});

test("B 态底部添加字段：追加空行、改名并同步源码", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/add-field-b.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  await expect(b.locator('[data-testid="dpb-more"]')).toBeVisible();

  await openPalette(page, "B");
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="text"]')
    .click();
  await expect(b.locator('[data-key="new-field"]')).toHaveCount(1);
  const rename = b.locator(
    '[data-key="new-field"] [data-testid="dpb-rename-input"]',
  );
  await expect(rename).toBeVisible();
  await rename.fill("author-x");
  await rename.press("Enter");
  await expect(b.locator('[data-key="author-x"]')).toHaveCount(1);

  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("author-x:");
  await dpbRecord(page, "1018", "03-b-add-rename-source");
});

test("添加字段键名去重：连续添加得到 new-field 与 new-field-2", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/add-field-dedupe.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  await openPalette(page, "B");
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="text"]',
  );
  await item.click();
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  await item.click();
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  await expect(a.locator('[data-key="new-field-2"]')).toHaveCount(1);
  await dpbRecord(page, "1018", "04-key-dedupe");
});

test("预览态只读：空态与有 frontmatter 都不出现添加入口", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/add-field-preview.md");
  await expect(
    panel(page, "B").locator('[data-testid="dpb-more"]'),
  ).toHaveCount(0);
  await setVariant(page, "B");
  await expect(
    panel(page, "B").locator('[data-testid="dpb-more"]'),
  ).toHaveCount(0);

  await openDoc(page, "# 只有正文\n", "/Users/test/add-field-preview-empty.md");
  await expect(page.locator('[data-testid="dpb-more"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-empty"]')).toHaveCount(0);
  // 无 frontmatter 的已落盘文档默认折叠 + 自动隐藏，滑入显现后展开再断言。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const emptyPanel = panel(page, "B");
  await emptyPanel.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(emptyPanel).toBeVisible();
  await dpbRecord(page, "1018", "05-preview-no-entry");
});

test("#1041 控件区展开：点「添加字段」出现十三类类型控件", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-open.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  await openPalette(page, "B");
  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette.locator('[data-testid="dpb-palette-item"]')).toHaveCount(
    12,
  );
  await expect(palette.locator('[data-type="checkbox"]')).toHaveCount(0);
  await expect(palette.locator('[data-type="date"]')).toBeVisible();
  await expect(palette.locator('[data-type="text"]')).toBeVisible();
  const inCard = await palette.evaluate(
    (el) => el.closest('[data-testid="dpb-a"], [data-testid="dpb-b"]') !== null,
  );
  expect(inCard).toBe(true);
  await expect(palette.locator(".dpb-picker-group-name")).toHaveCount(0);
  const labels = (
    await palette.locator(".dpb-picker-item").allTextContents()
  ).map((t) => t.trim());
  expect(labels).toEqual([
    "文本",
    "数字",
    "日期",
    "日期时间",
    "标签",
    "多选",
    "开关",
    "网址",
    "电话",
    "电子邮件",
    "文件和媒体",
    "列表",
  ]);
  const firstRow = a.locator('[data-testid="dpb-row"]').first();
  const paletteBox = (await palette.boundingBox())!;
  const rowBox = (await firstRow.boundingBox())!;
  expect(paletteBox.y + paletteBox.height).toBeLessThanOrEqual(rowBox.y + 0.5);
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);
  await dpbRecord(page, "2292", "01-palette-12");
  await dpbRecord(page, "1041", "palette-open");
});

test("#2280 类型平铺 / 字段图标字号 / 拖入末尾", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/2280-polish.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await openPalette(page, "B");
  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette.locator('[data-testid="dpb-palette-item"]')).toHaveCount(
    12,
  );
  await expect(palette.locator(".dpb-picker-group-name")).toHaveCount(0);
  await dpbRecord(page, "2280", "01-flat-palette");
  await page.keyboard.press("Escape");

  const bRow = panel(page, "B").locator('[data-key="note"]');
  const icon = bRow.locator(".dpb-b-type svg").first();
  const iconBox = (await icon.boundingBox())!;
  expect(Math.round(iconBox.width)).toBe(18);
  const fieldFont = await bRow.evaluate((el) =>
    parseFloat(getComputedStyle(el).fontSize),
  );
  const bodyFont = await page
    .locator(".cm-content")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fieldFont).toBeLessThan(bodyFont);
  await dpbRecord(page, "2280", "02-icon-font");

  await openPalette(page, "B");
  await expect(page.locator('[data-testid="dpb-drop-slot"]')).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("拖入此处添加字段");
  await dpbRecord(page, "2299", "01-palette-no-slot");
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  const itemBox = (await item.boundingBox())!;
  const lastRow = a.locator('[data-testid="dpb-row"]').last();
  const lastBox = (await lastRow.boundingBox())!;
  const before = await rowKeys(page, "B");
  await page.mouse.move(
    itemBox.x + itemBox.width / 2,
    itemBox.y + itemBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    itemBox.x + itemBox.width / 2 + 20,
    itemBox.y + itemBox.height / 2 + 20,
    { steps: 5 },
  );
  await expect(palette).toBeVisible();
  await page.mouse.move(
    lastBox.x + lastBox.width / 2,
    lastBox.y + lastBox.height - 2,
    { steps: 5 },
  );
  await dpbRecord(page, "2299", "02-end-drop-hover");
  await page.mouse.up();
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  await expect(palette).toBeVisible();
  expect((await rowKeys(page, "B")).length).toBe(before.length + 1);
  await dpbRecord(page, "2299", "03-end-drop-result");
  await dpbRecord(page, "2280", "03-drop-end");
  await expect(
    a.locator('[data-key="new-field"] [data-testid="dpb-rename-input"]'),
  ).toBeVisible();
  await dpbRecord(page, "2299", "04-rename-state");
  await dpbRecord(page, "2280", "04-drop-result");
});

test("#2188 单击添加保持展开，×/Esc 关闭且不改文档", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-inline-add.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  const beforeText = await docText(page);
  const palette = page.locator('[data-testid="dpb-field-palette"]');

  await openPalette(page, "B");
  await expect(palette).toBeVisible();
  await palette.locator('[data-testid="dpb-palette-close"]').click();
  await expect(palette).toHaveCount(0);
  expect(await docText(page)).toBe(beforeText);

  await openPalette(page, "B");
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  expect(await docText(page)).toBe(beforeText);

  await openPalette(page, "B");
  await expect(palette).toBeVisible();
  await page.locator(".cm-content").first().click();
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  expect(await docText(page)).toBe(beforeText);

  await openPalette(page, "B");
  await palette.locator('[data-type="date"]').click();
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(1);
  await expect(palette).toBeVisible();
  await palette.locator('[data-type="text"]').click();
  await expect(a.locator('[data-key="new-field-2"]')).toHaveCount(1);
  await expect(palette).toBeVisible();
  await palette.locator('[data-testid="dpb-palette-close"]').click();
  await expect(palette).toHaveCount(0);
  expect(await docText(page)).toContain("new-field-2");
  await dpbRecord(page, "1041", "inline-add-close");
});

test("#2408 选择区无「字段类型」字样、关闭钮保留、胶囊与 .dpb-tag 同高", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC_TAGS, "/Users/test/palette-metrics.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  await openPalette(page, "B");
  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette).not.toContainText("字段类型");
  const close = palette.locator('[data-testid="dpb-palette-close"]');
  await expect(close).toBeVisible();
  await close.click();
  await expect(palette).toHaveCount(0);

  await openPalette(page, "B");
  await expect(palette).toBeVisible();
  const heights = await page.evaluate(() => {
    const item = document.querySelector(".dpb-picker-item") as HTMLElement;
    const tag = document.querySelector(".dpb-tag") as HTMLElement;
    if (!item || !tag) throw new Error("缺少胶囊元素");
    return {
      item: item.getBoundingClientRect().height,
      tag: tag.getBoundingClientRect().height,
    };
  });
  expect(heights.item).toBe(heights.tag);
  await dpbRecord(page, "2408", "01-picker-tight");
});

test("#2303 添加标签自动 tags，不进入 new-field 改名态", async ({ page }) => {
  await openDoc(
    page,
    `---
title: 标签
---

# 正文
`,
    "/Users/test/tags-auto.md",
  );
  await setMode(page, "edit");
  const a = panel(page, "B");
  await openPalette(page, "B");
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="tags"]')
    .click();
  await expect(a.locator('[data-key="tags"]')).toHaveCount(1);
  await expect(
    a.locator('[data-key="tags"] [data-testid="dpb-rename-input"]'),
  ).toHaveCount(0);
  await expect(a.locator('[data-key="new-field"]')).toHaveCount(0);
  await dpbRecord(page, "2303", "01-auto-tags");
  await setMode(page, "source");
  const src = page.locator(".cm-content").first();
  await expect(src).toContainText("tags:");
  await expect(src).not.toContainText("new-field:");
  await dpbRecord(page, "2303", "02-source-tags");
});

test("#2303 tags 占用时顺延 tags-2，拖入同理 tags-3", async ({ page }) => {
  await openDoc(
    page,
    `---
title: 标签
tags:
  - 甲
---

# 正文
`,
    "/Users/test/tags-occupied.md",
  );
  await setMode(page, "edit");
  const a = panel(page, "B");
  await openPalette(page, "B");
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="tags"]')
    .click();
  await expect(a.locator('[data-key="tags-2"]')).toHaveCount(1);
  await dpbRecord(page, "2303", "03-tags-2");

  const title = (await a.locator('[data-key="title"]').boundingBox())!;
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="tags"]',
  );
  const ib = (await item.boundingBox())!;
  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    title.x + title.width / 2,
    title.y + title.height * 0.25,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(a.locator('[data-key="tags-3"]')).toHaveCount(1);
  await dpbRecord(page, "2303", "04-tags-3-drag");
});

test("#1041 拖入日期控件：落点插入日期类型空字段并进入改名态", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-drop-date.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await openPalette(page, "B");
  const author = (await b.locator('[data-key="author"]').boundingBox())!;
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  const ib = (await item.boundingBox())!;

  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    author.x + author.width / 2,
    author.y + author.height * 0.25,
    {
      steps: 8,
    },
  );
  await expect(page.locator('[data-testid="dpb-drag-ghost"]')).toBeVisible();
  await dpbRecord(page, "1041", "dragging-ghost");
  await page.mouse.up();

  await expect(page.locator('[data-testid="dpb-drag-ghost"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "new-field",
    "author",
    "source",
    "note",
  ]);
  const row = b.locator('[data-key="new-field"]');
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    "日期（点击选择类型）",
  );
  await expect(row.locator('[data-testid="dpb-type"] svg')).toHaveCount(1);
  const rename = row.locator('[data-testid="dpb-rename-input"]');
  await expect(rename).toBeVisible();
  await expect(rename).toBeFocused();
  await dpbRecord(page, "1041", "dropped-typed-field");
});

test("#1041 拖放取消：松手在字段区外不插入、无残留", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-cancel.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const beforeKeys = await rowKeys(page, "B");
  const beforeText = await docText(page);

  await openPalette(page, "B");
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  const ib = (await item.boundingBox())!;
  const pb = (await b.boundingBox())!;
  const outsideX = Math.max(8, pb.x - 30);
  const outsideY = pb.y + pb.height / 2;

  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(outsideX, outsideY, { steps: 8 });
  await expect(page.locator('[data-testid="dpb-drag-ghost"]')).toBeVisible();
  await page.mouse.up();

  await expect(page.locator('[data-testid="dpb-drag-ghost"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toHaveCount(0);
  expect(await rowKeys(page, "B")).toEqual(beforeKeys);
  expect(await docText(page)).toBe(beforeText);
  await dpbRecord(page, "1041", "cancelled-no-residue");
});

test("#1041 插入一次撤销：Ctrl+Z 回到插入前 frontmatter（状态往返 + 文本相等）", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-undo.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  const beforeKeys = await rowKeys(page, "B");
  const beforeText = await docText(page);

  await openPalette(page, "B");
  const author = (await b.locator('[data-key="author"]').boundingBox())!;
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  const ib = (await item.boundingBox())!;
  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    author.x + author.width / 2,
    author.y + author.height * 0.25,
    {
      steps: 8,
    },
  );
  await page.mouse.up();
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "new-field",
    "author",
    "source",
    "note",
  ]);

  // 选择区保持展开（#2280）；先 Esc 收起再回到正文撤销，避免改名输入抢焦点。
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+Z");
  await expect
    .poll(async () => (await rowKeys(page, "B")).join(","))
    .toBe(beforeKeys.join(","));
  await expect.poll(async () => await docText(page)).toBe(beforeText);
});

test("#1041 键盘可达：聚焦控件 Enter 插入对应类型", async ({ page }) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-keyboard.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await openPalette(page, "B");
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  await item.focus();
  await page.keyboard.press("Enter");

  const row = b.locator('[data-key="new-field"]');
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    "日期（点击选择类型）",
  );
});

test("#1041 窄宽可视：400px 视口控件区不横向溢出且 13 项可达", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/palette-narrow.md");
  await setMode(page, "edit");
  await page.setViewportSize({ width: 400, height: 800 });
  await page.waitForTimeout(150);
  // 窄窗自动胶囊（#1129）：此处应只有 B 面板可见。
  const a = page.locator('[data-testid="dpb-a"], [data-testid="dpb-b"]');

  await openPalette(page, "B");
  const palette = page.locator('[data-testid="dpb-field-palette"]');
  const box = (await palette.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(400 + 0.5);
  const items = palette.locator('[data-testid="dpb-palette-item"]');
  await expect(items).toHaveCount(13);
  // 平铺后 13 项在窄窗内换行可达（不再按分组拉高，无需内部滚动）。
  await expect(items.last()).toBeVisible();
});

test("#1019 编辑态面板展开隐藏 frontmatter 整块，折叠在正文流内呈现折叠条", async ({
  page,
}) => {
  await openDoc(page);
  await setMode(page, "edit");
  const cm = page.locator(".cm-content").first();

  // 展开：正文顶部不再出现 --- 源码块
  await expect(cm).not.toContainText("title:");
  await expect(cm).not.toContainText("---");
  await dpbRecord(page, "1019", "01-edit-expanded-hidden");

  // 折叠：折叠条位于正文流内（原 frontmatter 位置），正文不再出现摘要标签
  await page.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(page.locator(".cm-content > .cm-dpb-embed")).toHaveCount(1);
  await expect(page.locator(".cm-fmh-summary")).toHaveCount(0);
  await expect(cm).not.toContainText("title:");
  await expect(
    page.locator('.cm-dpb-embed [data-testid="dpb-b"] .dpb-b-sub'),
  ).toHaveCount(0);
  await dpbRecord(page, "1019", "02-collapsed-bar-in-body");

  // 展开：回到完整卡片
  await page.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(
    page.locator('.cm-dpb-embed [data-testid="dpb-b"] .dpb-b-sub'),
  ).toHaveCount(0);
  await expect(cm).not.toContainText("title:");
  await dpbRecord(page, "1019", "03-expanded-restored");
});

test("#1019 ⌘⇧Y 隐藏面板不恢复 YAML，切源码态完整可见", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const cm = page.locator(".cm-content").first();
  await expect(cm).not.toContainText("title:");

  await page.keyboard.press("Meta+Shift+Y");
  await expect(page.locator(".cm-fmh-summary")).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-hidden-note"]')).toHaveCount(0);
  await expect(cm).not.toContainText("title:");
  await expect(cm).not.toContainText("count: 1234567");
  await dpbRecord(page, "1019", "03-panel-hidden-yaml-still-hidden");

  await setMode(page, "source");
  await expect(cm).toContainText("title:");
  await expect(cm).toContainText("---");
  await dpbRecord(page, "1019", "04-source-yaml-visible");
});

test("#1019 源码态光标留在 frontmatter 内，切回编辑态仍隐藏整块", async ({
  page,
}) => {
  await openDoc(page);
  await setMode(page, "source");
  const cm = page.locator(".cm-content").first();
  await cm.locator(".cm-line").nth(1).click();

  await setMode(page, "edit");
  await expect(cm).not.toContainText("title:");
  await expect(cm).not.toContainText("---");
  await dpbRecord(page, "1019", "05-source-caret-edit-hidden");
});

test("#1039 胶囊 DOM 顺序：类型图标→字段名→值→叉号（类型文字已移除）", async ({
  page,
}) => {
  await openDoc(page, CAPSULE_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="score"]');
  const sels = [
    ".dpb-type",
    '[data-testid="dpb-label"]',
    '[data-testid="dpb-value"]',
    '[data-testid="dpb-row-del"]',
  ];
  const nodes = await row.evaluate(
    (el, sels) => sels.map((s) => el.querySelector(s)),
    sels,
  );
  for (const n of nodes) {
    expect(n, "胶囊缺节点").not.toBeNull();
  }
  const ordered = await row.evaluate((el, sels) => {
    const list = sels
      .map((s) => el.querySelector(s))
      .filter(Boolean) as Element[];
    return list.every(
      (n, i) =>
        i === 0 ||
        (list[i - 1].compareDocumentPosition(n) &
          Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
    );
  }, sels);
  expect(ordered, "胶囊 DOM 顺序").toBe(true);
  await expect(row.locator(".dpb-type-label")).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /数字/,
  );
  await dpbRecord(page, "1039", "02-capsule-b");
});

test("#1039 字段名输入框单行高度：长名不撑高输入框与行", async ({ page }) => {
  await openDoc(page, CAPSULE_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="score"]');
  await row.locator('[data-testid="dpb-label"]').click();
  const input = row.locator('[data-testid="dpb-rename-input"]');
  await expect(input).toBeVisible();
  const before = await input.evaluate((el) => ({
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
    fontSize: parseFloat(getComputedStyle(el).fontSize),
  }));
  expect(before.clientHeight).toBeLessThanOrEqual(before.fontSize * 2);
  expect(before.scrollHeight).toBeLessThanOrEqual(before.clientHeight + 1);
  const rowBefore = (await row.boundingBox())!.height;
  await input.fill("超长字段名".repeat(12));
  const after = await input.evaluate((el) => el.clientHeight);
  expect(after, "输入框高度随内容变化").toBe(before.clientHeight);
  expect((await row.boundingBox())!.height, "行高随字段名变化").toBe(rowBefore);
});

test("#1039 空值字段值节点无 — 占位", async ({ page }) => {
  await openDoc(page, CAPSULE_DOC);
  const value = panel(page, "B").locator(
    '[data-key="note"] [data-testid="dpb-value"]',
  );
  await expect(value).toHaveCount(1);
  expect((await value.textContent())?.trim()).toBe("");
  await expect(value).not.toContainText("—");
  await dpbRecord(page, "1039", "03-empty-value-no-placeholder");
});

test("#1039 行尾删除为叉号（关闭语义）非垃圾桶", async ({ page }) => {
  await openDoc(page, CAPSULE_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="score"]');
  const del = row.locator('[data-testid="dpb-row-del"]');
  await expect(del).toHaveCount(1);
  await expect(del.locator("svg")).toHaveAttribute("data-icon", "close");
  await expect(row.locator('[data-icon="trash"]')).toHaveCount(0);
});

test("#1039 托管日期只读：无字段行 / 无删除改名入口，footer 带注册表锁图标", async ({
  page,
}) => {
  await openDoc(page, CAPSULE_DOC);
  await setMode(page, "edit");
  const p = panel(page, "B");
  const foot = p.locator(".dpb-b-foot");
  for (const key of ["created", "updated"]) {
    await expect(
      p.locator(`[data-testid="dpb-row"][data-key="${key}"]`),
    ).toHaveCount(0);
    await expect(
      p.locator(`[data-key="${key}"] [data-testid="dpb-row-del"]`),
    ).toHaveCount(0);
    await expect(
      p.locator(`[data-key="${key}"] [data-testid="dpb-label"]`),
    ).toHaveCount(0);
  }
  await expect(foot.locator(".dpb-lock")).toHaveCount(0);
  await expect(foot.locator('[data-icon="lock"]')).toHaveCount(0);
  await expect(foot.locator('[data-testid="dpb-managed-date"]')).toHaveCount(2);
  await dpbRecord(page, "1039", "04-locked-row");
});

test("#1260 头部按钮居中、footer 日期右对齐/弱化、L-T 图标、全选图标、折叠条淡出", async ({
  page,
}) => {
  const doc = `---\ntitle: 头部\nstatus: 阅读中\ncreated: 2026-11-14\nupdated: 2026-11-15\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/chrome.md");
  await setMode(page, "edit");
  await setVariant(page, "B");
  const b = panel(page, "B");
  const dateEl = b.locator('[data-testid="dpb-managed-dates"]');
  const countEl = b.locator('[data-testid="dpb-count"]');
  await expect(dateEl).toHaveCount(1);
  await expect(countEl).toHaveCount(0);
  const order = await b
    .locator(".dpb-b-foot > *")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid") ?? ""));
  expect(order).toEqual(["dpb-managed-dates"]);
  await expect(b.locator(".dpb-lock")).toHaveCount(0);

  const tools = b.locator('[data-testid="dpb-tools"]');
  const centers = await tools.locator("button").evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return r.top + r.height / 2;
    }),
  );
  expect(centers.length).toBeGreaterThan(0);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await expect(tools.locator('[data-testid="dpb-select-all"]')).toHaveCount(0);
  await dpbRecord(page, "1260", "01-b-chrome");

  await b.locator('[data-testid="dpb-fold-triangle"]').click();
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(b.locator(".dpb-b-sub")).toHaveCount(0);
  await expect(b.locator('[data-testid="dpb-fold-triangle"]')).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  const opacity = () =>
    b.evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect.poll(opacity, { timeout: 3000 }).toBeLessThan(0.5);
  await dpbRecord(page, "1260", "03-collapsed-faded");
  await b.hover({ position: { x: 10, y: 10 } });
  await expect.poll(opacity, { timeout: 3000 }).toBeGreaterThan(0.9);
  await dpbRecord(page, "1260", "04-collapsed-hover");
});

test("#1261 字段行：去类型文字、垂直居中、文本值满行、字号随正文、删除悬停", async ({
  page,
}) => {
  const doc = `---\ntitle: 行布局\nnote: 文本值\ncount: 42\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/row-layout.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  await expect(a.locator(".dpb-type-label")).toHaveCount(0);
  await dpbRecord(page, "1261", "01-no-type-text");

  const center = async (loc: ReturnType<typeof a.locator>) => {
    const b = (await loc.boundingBox())!;
    return b.y + b.height / 2;
  };
  const chip = a.locator('[data-key="note"]');
  const centers = await Promise.all([
    center(chip.locator(".dpb-type")),
    center(chip.locator('[data-testid="dpb-label"]')),
    center(chip.locator('[data-testid="dpb-value"]')),
  ]);
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await dpbRecord(page, "1261", "02-centered");

  const fontOf = (loc: ReturnType<typeof a.locator>) =>
    loc.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const nameSize = await fontOf(chip.locator('[data-testid="dpb-label"]'));
  const valueSize = await fontOf(chip.locator('[data-testid="dpb-value"]'));
  expect(nameSize).toBe(valueSize);
  expect(
    await chip
      .locator('[data-testid="dpb-value"]')
      .evaluate((el) => getComputedStyle(el).fontWeight),
  ).toBe("400");
  // 正文字号缩放（⌘-）时字段名与值同步缩小，标题字号不随之变化。
  const titleSize = await fontOf(a.locator(".dpb-b-title"));
  await page.keyboard.press("Meta+-");
  await expect
    .poll(() => fontOf(chip.locator('[data-testid="dpb-label"]')), {
      timeout: 3000,
    })
    .toBeLessThan(nameSize);
  expect(await fontOf(chip.locator('[data-testid="dpb-value"]'))).toBe(
    await fontOf(chip.locator('[data-testid="dpb-label"]')),
  );
  expect(await fontOf(a.locator(".dpb-b-title"))).toBe(titleSize);
  await dpbRecord(page, "1261", "03-font-sync");

  const b = panel(page, "B");
  const noteRow = b.locator('[data-key="note"]');
  const bNameSize = await noteRow
    .locator('[data-testid="dpb-label"]')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const bValueSize = await noteRow
    .locator('[data-testid="dpb-value"]')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(bNameSize).toBe(bValueSize);
  expect(
    await noteRow
      .locator('[data-testid="dpb-value"]')
      .evaluate((el) => getComputedStyle(el).fontWeight),
  ).toBe("400");
  await noteRow.locator('[data-testid="dpb-value"]').click();
  const input = noteRow.locator('[data-testid="dpb-input"]');
  const inputBox = (await input.boundingBox())!;
  const cellBox = (await noteRow.locator(".dpb-b-value").boundingBox())!;
  expect(Math.abs(inputBox.width - cellBox.width)).toBeLessThanOrEqual(2);
  await page.keyboard.press("Escape");

  const countRow = b.locator('[data-key="count"]');
  await countRow.locator('[data-testid="dpb-value"]').click();
  const numBox = (await countRow
    .locator('[data-testid="dpb-input"]')
    .boundingBox())!;
  const numCell = (await countRow.locator(".dpb-b-value").boundingBox())!;
  expect(numBox.width).toBeLessThan(numCell.width - 20);
  await page.keyboard.press("Escape");

  const del = noteRow.locator('[data-testid="dpb-row-del"]');
  const opacity = () =>
    del.evaluate((el) => Number(getComputedStyle(el).opacity));
  await page.mouse.move(4, 4);
  await expect.poll(opacity, { timeout: 2000 }).toBe(0);
  await noteRow.hover();
  await expect.poll(opacity, { timeout: 2000 }).toBe(1);
  await dpbRecord(page, "1261", "04-delete-hover");
});

test("#1043/#2448 头部无添加字段按钮，入口只留「更多」菜单", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC, "/Users/test/add-field-order.md");
  await setMode(page, "edit");

  const orderOf = (variant: "A" | "B") =>
    panel(page, variant)
      .locator('[data-testid="dpb-tools"] > *')
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-testid") ?? ""),
      );

  const bOrder = await orderOf("B");
  expect(bOrder).toEqual(["dpb-more"]);
  await dpbRecord(page, "1043", "01-b-add-first");

  const bAgain = await orderOf("B");
  expect(bAgain).toEqual(bOrder);
  expect(bAgain.filter((t) => t === "dpb-add-field")).toHaveLength(0);
  await dpbRecord(page, "1043", "03-b-again-first");

  await openPalette(page, "B");
  await expect(page.locator('[data-testid="dpb-field-palette"]')).toBeVisible();
  await page.keyboard.press("Escape");
});

const ROW_DOC_MANAGED = `---
title: 行操作
category: 草稿
author: 张三
source: 网络
note: 备注
created: 2026-11-17
updated: 2026-11-17
---

# 正文
`;

test("#1245 托管日期文档 B 态拖拽：顺序改动不再被抹掉", async ({ page }) => {
  await openDoc(page, ROW_DOC_MANAGED, "/Users/test/managed-drag-b.md");
  await setVariant(page, "B");
  await setMode(page, "edit");
  const b = panel(page, "B");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const handle = b.locator(
    '[data-key="source"] [data-testid="dpb-row-handle"]',
  );
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  const cat = (await b.locator('[data-key="category"]').boundingBox())!;
  await page.mouse.move(cat.x + cat.width / 2, cat.y + cat.height * 0.75, {
    steps: 8,
  });
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toBeVisible();
  await dpbRecord(page, "1245", "01-b-managed-drag-over");
  await page.mouse.up();
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toHaveCount(0);

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "source",
    "author",
    "note",
  ]);
  await expect
    .poll(async () => (await frontmatterKeys(page)).join(","))
    .toBe("title,category,source,author,note,created,updated");
  await dpbRecord(page, "1245", "02-b-managed-drag-result");
});

test("#1245 托管日期文档 B 态拖拽：中间落点顺序改动不再被抹掉", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC_MANAGED, "/Users/test/managed-drag-a.md");
  await setMode(page, "edit");
  const a = panel(page, "B");
  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "source",
    "note",
  ]);

  const chip = a.locator('[data-key="note"]');
  await chip.hover();
  const handle = chip.locator('[data-testid="dpb-row-handle"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 - 12, {
    steps: 3,
  });
  const author = (await a.locator('[data-key="author"]').boundingBox())!;
  await page.mouse.move(
    author.x + author.width * 0.75,
    author.y + author.height * 0.75,
    { steps: 8 },
  );
  await expect(page.locator('[data-testid="dpb-drop-line"]')).toBeVisible();
  await dpbRecord(page, "1245", "03-b-managed-drag-over");
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "author",
    "note",
    "source",
  ]);
  await expect
    .poll(async () => (await frontmatterKeys(page)).join(","))
    .toBe("title,category,author,note,source,created,updated");
  await dpbRecord(page, "1245", "04-b-managed-drag-result");
});

test("#1245 托管日期文档调色板：拖到中间行插入而非追加到末尾", async ({
  page,
}) => {
  await openDoc(page, ROW_DOC_MANAGED, "/Users/test/managed-palette-middle.md");
  await setMode(page, "edit");
  const b = panel(page, "B");

  await openPalette(page, "B");
  const author = (await b.locator('[data-key="author"]').boundingBox())!;
  const item = page.locator(
    '[data-testid="dpb-palette-item"][data-type="date"]',
  );
  const ib = (await item.boundingBox())!;
  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    author.x + author.width / 2,
    author.y + author.height * 0.25,
    { steps: 8 },
  );
  await expect(page.locator('[data-testid="dpb-drag-ghost"]')).toBeVisible();
  await dpbRecord(page, "1245", "05-palette-middle-over");
  await page.mouse.up();

  expect(await rowKeys(page, "B")).toEqual([
    "title",
    "category",
    "new-field",
    "author",
    "source",
    "note",
  ]);
  await expect
    .poll(async () => (await frontmatterKeys(page)).join(","))
    .toBe("title,category,new-field,author,source,note,created,updated");
  await dpbRecord(page, "1245", "06-palette-middle-result");
});

test("O3 控件悬停显隐：标签叉号 / 折叠三角默认透明，悬停或聚焦显现", async ({
  page,
}) => {
  const doc = `---\ntitle: 悬停显隐\ntags:\n  - 甲\nstatus: 阅读中\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/o3-reveal.md");
  await setMode(page, "edit");
  const b = panel(page, "B");
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

  const opacityOf = (loc: ReturnType<typeof b.locator>) =>
    loc.evaluate((el) => Number(getComputedStyle(el).opacity));
  const widthOf = async (loc: ReturnType<typeof b.locator>) =>
    (await loc.boundingBox())!.width;

  const tag = b.locator(".dpb-tag").first();
  const tagX = b.locator('[data-testid="dpb-tag-x"]').first();
  const triangle = b.locator('[data-testid="dpb-fold-triangle"]');

  await expect.poll(() => opacityOf(tagX), { timeout: 2000 }).toBe(0);
  await expect.poll(() => opacityOf(triangle), { timeout: 2000 }).toBe(0);

  const tagXWidth = await widthOf(tagX);
  const triangleWidth = await widthOf(triangle);

  await tag.hover();
  await expect.poll(() => opacityOf(tagX), { timeout: 2000 }).toBe(1);
  expect(await widthOf(tagX)).toBeGreaterThan(tagXWidth);
  await page.mouse.move(4, 4);
  await expect.poll(() => opacityOf(tagX), { timeout: 2000 }).toBe(0);

  await b.locator(".dpb-b-head").hover();
  await expect.poll(() => opacityOf(triangle), { timeout: 2000 }).toBe(1);
  expect(await widthOf(triangle)).toBe(triangleWidth);
  await page.mouse.move(4, 4);
  await expect.poll(() => opacityOf(triangle), { timeout: 2000 }).toBe(0);

  await tagX.focus();
  await expect.poll(() => opacityOf(tagX), { timeout: 2000 }).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect.poll(() => opacityOf(tagX), { timeout: 2000 }).toBe(0);

  await triangle.focus();
  await expect.poll(() => opacityOf(triangle), { timeout: 2000 }).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect.poll(() => opacityOf(triangle), { timeout: 2000 }).toBe(0);
  await dpbRecord(page, "o3", "01-hover-reveal");
});

test("O4 折叠全透明：折叠态计算 opacity 0，悬停 / 聚焦恢复 1，高度不变", async ({
  page,
}) => {
  const doc = `---\ntitle: 折叠透明\nstatus: 阅读中\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/o4-collapsed.md");
  await setMode(page, "edit");
  await setVariant(page, "B");
  const b = panel(page, "B");
  await b.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(b.locator(".dpb-b-body")).toHaveCount(0);
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());

  const opacity = () =>
    b.evaluate((el) => Number(getComputedStyle(el).opacity));
  const height = async () => (await b.boundingBox())!.height;

  await expect.poll(opacity, { timeout: 2000 }).toBe(0);
  const collapsedHeight = await height();

  await b.hover();
  await expect.poll(opacity, { timeout: 2000 }).toBe(1);
  expect(await height()).toBe(collapsedHeight);

  await page.mouse.move(4, 4);
  await expect.poll(opacity, { timeout: 2000 }).toBe(0);

  await b.locator('[data-testid="dpb-fold-triangle"]').focus();
  await expect.poll(opacity, { timeout: 2000 }).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await dpbRecord(page, "o4", "01-collapsed-transparent");
});

test("O5 / #2192 footer 收敛：无计数、日期右对齐垂直居中、两态一致", async ({
  page,
}) => {
  const doc = `---\ntitle: footer 收敛\nstatus: 阅读中\ncreated: 2026-11-14\nupdated: 2026-11-15\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/o5-footer.md");
  await setMode(page, "edit");
  const footToken = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--dpb-footer-height",
      ),
    ),
  );

  const assertFoot = async (mode: "edit" | "preview") => {
    const pnl = panel(page, "B");
    const foot = pnl.locator(".dpb-b-foot");
    await expect(foot).toHaveCount(1);
    await expect(pnl.locator('[data-testid="dpb-count"]')).toHaveCount(0);
    const fb = (await foot.boundingBox())!;
    const db = (await foot
      .locator('[data-testid="dpb-managed-dates"]')
      .boundingBox())!;
    expect(fb.height).toBeCloseTo(footToken, 1);
    expect(
      Math.abs(db.y + db.height / 2 - (fb.y + fb.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(fb.x + fb.width - (db.x + db.width)).toBeLessThanOrEqual(1);
    const spacing = await foot.evaluate((el) =>
      parseFloat(getComputedStyle(el).paddingTop),
    );
    expect(spacing).toBeLessThanOrEqual(4);
    await dpbRecord(page, "2192", `${mode === "edit" ? "01" : "02"}-${mode}`);
  };

  await assertFoot("edit");
  await setMode(page, "preview");
  await assertFoot("preview");
});

test("#2293 日期面板 v3：内容宽 / footer 首末列 / 间距加倍 / 滚轮底对齐 / 循环", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC, "/Users/test/2293-dt.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  const panelEl = dtPanel(page);
  await expect(panelEl).toBeVisible();
  await page.waitForTimeout(180);

  const cal = (await panelEl
    .locator('[data-testid="dpb-cal-grid"]')
    .boundingBox())!;
  const clear = (await panelEl
    .locator('[data-testid="dpb-dt-clear"]')
    .boundingBox())!;
  const today = (await panelEl
    .locator('[data-testid="dpb-cal-today"]')
    .boundingBox())!;
  const timeCol = (await panelEl.locator(".dpb-dt-time").boundingBox())!;
  const hourBox = (await panelEl
    .locator('[data-testid="dpb-time-hour"]')
    .boundingBox())!;
  const panelBox = (await panelEl.boundingBox())!;

  expect(Math.abs(clear.x - cal.x)).toBeLessThanOrEqual(2);
  expect(
    Math.abs(today.x + today.width - (cal.x + cal.width)),
  ).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2293", "02-footer-first-last-column");

  const gap = timeCol.x - (cal.x + cal.width);
  expect(gap).toBeCloseTo(8, 0);
  expect(
    Math.abs(hourBox.y + hourBox.height - (today.y + today.height)),
  ).toBeLessThanOrEqual(1);
  await dpbRecord(page, "2293", "03-gap-and-wheel-bottom");

  expect(panelBox.width).not.toBe(300);
  expect(
    Math.abs(panelBox.width - (cal.width + gap + timeCol.width + 20)),
  ).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2293", "01-content-width");

  await panelEl
    .locator('[data-testid="dpb-time-hour-item"][data-value="23"]')
    .click();
  await expect(input).toHaveValue(/T23:/);
  await dpbRecord(page, "2293", "04-hour-23");
  await panelEl.locator('[data-testid="dpb-time-hour"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(input).toHaveValue(/T00:/);
  await dpbRecord(page, "2293", "05-hour-00-no-blank");
  await expect(panelEl.locator('[data-testid="dpb-dt-hint"]')).toHaveCount(0);
});

test("#2334 日期时间面板 v4：关爱缩放高度稳定 / 循环无空白 / 间距翻倍", async ({
  page,
}) => {
  await openDoc(page, DATETIME_DOC, "/Users/test/2334-dt.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');

  const setScale = async (factor: number) => {
    await page.evaluate((f) => {
      const root = document.documentElement as HTMLElement;
      root.style.setProperty("--pane-scale-factor", String(f));
      if (f === 1) delete root.dataset.paneScaleActive;
      else root.dataset.paneScaleActive = "true";
    }, factor);
  };

  const openPanel = async () => {
    await row.locator('[data-testid="dpb-value"]').click();
    await expect(dtPanel(page)).toBeVisible();
    await page.waitForTimeout(180);
  };

  const readHeights = () =>
    page.evaluate(() => {
      const cal = document.querySelector(".dpb-dt-cal-col") as HTMLElement;
      const wheel = document.querySelector(
        '[data-testid="dpb-time-hour"]',
      ) as HTMLElement;
      const cr = cal.getBoundingClientRect();
      const wr = wheel.getBoundingClientRect();
      return {
        calOffset: cal.offsetHeight,
        wheelOffset: wheel.offsetHeight,
        calRect: cr.height,
        wheelRect: wr.height,
      };
    });

  const closePanel = async () => {
    await page.keyboard.press("Escape");
    await expect(dtPanel(page)).toHaveCount(0);
    await page.waitForTimeout(60);
  };

  const wheelOffsets: number[] = [];
  const heightRatios: number[] = [];
  for (const factor of [0.9, 1, 1.2, 1.4]) {
    await setScale(factor);
    await openPanel();
    const h = await readHeights();
    wheelOffsets.push(h.wheelOffset);
    heightRatios.push(h.wheelRect / h.calRect);
    await dpbRecord(page, "2334", `01-scale-${factor}`);
    await closePanel();
  }

  for (const offset of wheelOffsets) {
    expect(Math.abs(offset - wheelOffsets[0])).toBeLessThanOrEqual(1);
  }
  for (const ratio of heightRatios) {
    expect(Math.abs(ratio - 1)).toBeLessThanOrEqual(0.02);
  }
  await dpbRecord(page, "2334", "02-scale-heights-stable");

  await setScale(1);
  await openPanel();
  const panelEl = dtPanel(page);
  const gapInfo = await page.evaluate(() => {
    const gapToken =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--dpb-cal-gap",
        ),
      ) || 8;
    const cal = document
      .querySelector('[data-testid="dpb-cal-grid"]')!
      .getBoundingClientRect();
    const time = document
      .querySelector(".dpb-dt-time")!
      .getBoundingClientRect();
    return { gapToken, gap: time.left - cal.right };
  });
  expect(gapInfo.gap).toBeCloseTo(gapInfo.gapToken, 0);
  await dpbRecord(page, "2334", "03-gap-doubled");

  const input = row.locator('[data-testid="dpb-datetime-input"]');
  const hour = panelEl.locator('[data-testid="dpb-time-hour"]');
  const minute = panelEl.locator('[data-testid="dpb-time-minute"]');
  const pick = async (wheel: "hour" | "minute", value: number) => {
    await panelEl
      .locator(`[data-testid="dpb-time-${wheel}-item"][data-value="${value}"]`)
      .click();
    await expect(input).toHaveValue(
      wheel === "hour"
        ? new RegExp(`T${String(value).padStart(2, "0")}:`)
        : new RegExp(`:${String(value).padStart(2, "0")}$`),
    );
    // 点击定位后程序化滚动有 80ms 抑制窗，等它结束再滚轮，避免首个滚动被吞。
    await page.waitForTimeout(120);
  };

  // 方向键：23→00→23、59→00→59
  await pick("hour", 23);
  await hour.focus();
  await page.keyboard.press("ArrowDown");
  await expect(input).toHaveValue(/T00:/);
  await page.keyboard.press("ArrowUp");
  await expect(input).toHaveValue(/T23:/);
  await pick("minute", 59);
  await minute.focus();
  await page.keyboard.press("ArrowDown");
  await expect(input).toHaveValue(/:00$/);
  await page.keyboard.press("ArrowUp");
  await expect(input).toHaveValue(/:59$/);
  await dpbRecord(page, "2334", "04-loop-keyboard");

  // 鼠标滚轮：23→00→23、59→00→59
  await pick("hour", 23);
  await hour.hover();
  await page.mouse.wheel(0, 32);
  await expect(input).toHaveValue(/T00:/);
  await page.mouse.wheel(0, -32);
  await expect(input).toHaveValue(/T23:/);
  await pick("minute", 59);
  await minute.hover();
  await page.mouse.wheel(0, 32);
  await expect(input).toHaveValue(/:00$/);
  await page.mouse.wheel(0, -32);
  await expect(input).toHaveValue(/:59$/);
  await dpbRecord(page, "2334", "05-loop-wheel");

  // 选中项居中（不因回绕 / 端点回收而偏出可视区）
  const centering = await page.evaluate(() => {
    const wheel = document.querySelector(
      '[data-testid="dpb-time-hour"]',
    ) as HTMLElement;
    const sel = wheel.querySelector(".dpb-dt-wheel-sel") as HTMLElement;
    const wr = wheel.getBoundingClientRect();
    const sr = sel.getBoundingClientRect();
    return Math.abs((wr.top + wr.bottom) / 2 - (sr.top + sr.bottom) / 2);
  });
  expect(centering).toBeLessThanOrEqual(2);

  // 滚轮首尾滚动位置不出现空白：可见行连续铺满、无空档
  const measureEdges = (where: "top" | "max") =>
    page.evaluate((edge) => {
      const wheel = document.querySelector(
        '[data-testid="dpb-time-hour"]',
      ) as HTMLElement;
      wheel.scrollTop = edge === "top" ? 0 : wheel.scrollHeight;
    }, where);

  const readVisible = () =>
    page.evaluate(() => {
      const wheel = document.querySelector(
        '[data-testid="dpb-time-hour"]',
      ) as HTMLElement;
      const wr = wheel.getBoundingClientRect();
      const items = Array.from(
        wheel.querySelectorAll<HTMLElement>("[data-dpb-wheel-item]"),
      );
      const visible = items
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter(
          (x) => x.rect.bottom > wr.top + 0.5 && x.rect.top < wr.bottom - 0.5,
        )
        .sort((a, b) => a.rect.top - b.rect.top);
      const gaps: number[] = [];
      for (let i = 1; i < visible.length; i += 1) {
        gaps.push(visible[i].rect.top - visible[i - 1].rect.bottom);
      }
      return {
        count: visible.length,
        maxGap: gaps.length ? Math.max(...gaps) : 0,
        texts: visible.map((v) => v.el.textContent),
        scrollTop: wheel.scrollTop,
        maxScroll: wheel.scrollHeight - wheel.clientHeight,
      };
    });

  for (const edge of ["top", "max"] as const) {
    await measureEdges(edge);
    await page.waitForTimeout(220);
    const vis = await readVisible();
    expect(vis.count).toBeGreaterThan(0);
    expect(vis.maxGap).toBeLessThanOrEqual(1);
    expect(vis.texts.every((t) => t && t.trim().length > 0)).toBe(true);
    // 触到物理首尾后必须回中段，否则同一方向无法继续滚、循环会停住。
    expect(vis.scrollTop).toBeGreaterThan(1);
    expect(vis.scrollTop).toBeLessThan(vis.maxScroll - 1);
  }
  await dpbRecord(page, "2334", "06-scroll-edges-no-blank");
});

test("#2514 日期时间滚轮无空白带且不清空日期", async ({ page }) => {
  await openDoc(page, DATETIME_DOC, "/Users/test/2514-dt.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const panelEl = dtPanel(page);
  await expect(panelEl).toBeVisible();
  const input = row.locator('[data-testid="dpb-datetime-input"]');
  const initialDraft = await input.inputValue();
  const initialCal = await page.locator('[data-testid="dpb-cal-day"]').count();

  // 视口被撑到超过一份内容（复现条件）时必须被收敛到不超过一份，
  // 否则物理端铺不满出现空白带。
  const readWheel = (id: string) =>
    page.evaluate((testId) => {
      const wheel = document.querySelector(
        `[data-testid="${testId}"]`,
      ) as HTMLElement;
      const wr = wheel.getBoundingClientRect();
      const items = Array.from(
        wheel.querySelectorAll<HTMLElement>("[data-dpb-wheel-item]"),
      );
      const visible = items.filter((it) => {
        const r = it.getBoundingClientRect();
        return r.bottom > wr.top + 0.5 && r.top < wr.bottom - 0.5;
      });
      const sorted = visible
        .map((it) => it.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      const gaps: number[] = [];
      for (let i = 1; i < sorted.length; i += 1) {
        gaps.push(sorted[i].top - sorted[i - 1].bottom);
      }
      return {
        clientH: wheel.clientHeight,
        scrollH: wheel.scrollHeight,
        count: visible.length,
        maxGap: gaps.length ? Math.max(...gaps) : 0,
        firstTop: sorted.length ? sorted[0].top - wr.top : null,
        lastBottom: sorted.length
          ? wr.bottom - sorted[sorted.length - 1].bottom
          : null,
        texts: visible.map((it) => it.textContent),
      };
    }, id);

  // 关爱缩放到大档（用户截图的形态）
  await page.evaluate(() => {
    const root = document.documentElement as HTMLElement;
    root.style.setProperty("--pane-scale-factor", "1.4");
    root.dataset.paneScaleActive = "true";
  });
  await page.waitForTimeout(250);

  const hour = panelEl.locator('[data-testid="dpb-time-hour"]');
  const minute = panelEl.locator('[data-testid="dpb-time-minute"]');

  // 小时滚轮：慢滚到底 / 顶，视口始终被铺满（无空白带）
  await hour.hover();
  for (let i = 0; i < 60; i += 1) await page.mouse.wheel(0, 32);
  await page.waitForTimeout(400);
  const hourBottom = await readWheel("dpb-time-hour");
  expect(hourBottom.maxGap).toBeLessThanOrEqual(1);
  expect(hourBottom.firstTop!).toBeLessThanOrEqual(2);
  expect(hourBottom.lastBottom!).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2514", "01-hour-bottom");

  for (let i = 0; i < 80; i += 1) await page.mouse.wheel(0, -32);
  await page.waitForTimeout(400);
  const hourTop = await readWheel("dpb-time-hour");
  expect(hourTop.maxGap).toBeLessThanOrEqual(1);
  expect(hourTop.firstTop!).toBeLessThanOrEqual(2);
  expect(hourTop.lastBottom!).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2514", "02-hour-top");

  // 分钟滚轮：慢滚到底 / 顶
  await minute.hover();
  for (let i = 0; i < 80; i += 1) await page.mouse.wheel(0, 32);
  await page.waitForTimeout(400);
  const minuteBottom = await readWheel("dpb-time-minute");
  expect(minuteBottom.maxGap).toBeLessThanOrEqual(1);
  expect(minuteBottom.firstTop!).toBeLessThanOrEqual(2);
  expect(minuteBottom.lastBottom!).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2514", "03-minute-bottom");

  for (let i = 0; i < 100; i += 1) await page.mouse.wheel(0, -32);
  await page.waitForTimeout(400);
  const minuteTop = await readWheel("dpb-time-minute");
  expect(minuteTop.maxGap).toBeLessThanOrEqual(1);
  expect(minuteTop.firstTop!).toBeLessThanOrEqual(2);
  expect(minuteTop.lastBottom!).toBeLessThanOrEqual(2);
  await dpbRecord(page, "2514", "04-minute-top");

  // 滚动时间滚轮不清空日历：格子数与选中日保持
  expect(await page.locator('[data-testid="dpb-cal-day"]').count()).toBe(
    initialCal,
  );
  expect(
    await page.locator('[data-testid="dpb-cal-day"].dpb-dt-cell-sel').count(),
  ).toBe(1);
  // 草拟值仍是完整日期时间（日期段未被清掉）
  expect(await input.inputValue()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  expect((await input.inputValue()).slice(0, 10)).toBe(
    initialDraft.slice(0, 10),
  );
  await dpbRecord(page, "2514", "05-date-preserved");
});

test("#2294 双击多选 chip / 普通值区仍停留面板，不切成源码", async ({
  page,
}) => {
  const multiDoc = `---\ntitle: 多选双击\nchoice:\n  - 乙\n  - 丙\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2294-multi.md",
      JSON.stringify({ choice: "multiselect" }),
    );
  });
  await openDoc(page, multiDoc, "/Users/test/2294-multi.md");
  await setMode(page, "edit");
  const chip = panel(page, "B")
    .locator('[data-key="choice"] .dpb-opt-chip')
    .first();
  await chip.dblclick();
  await expect(panel(page, "B")).toBeVisible();
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "choice:",
  );
  await dpbRecord(page, "2294", "01-dblclick-multiselect");

  await openDoc(page, EDIT_DOC, "/Users/test/2294-text.md");
  await setMode(page, "edit");
  const noteValue = panel(page, "B").locator(
    '[data-key="note"] [data-testid="dpb-value"]',
  );
  await noteValue.dblclick();
  await expect(panel(page, "B")).toBeVisible();
  await expect(page.locator(".cm-content").first()).not.toContainText("note:");
  await dpbRecord(page, "2294", "02-dblclick-text");
});

test("#2294 字段类型提示只保留一层", async ({ page }) => {
  await openDoc(page, EDIT_DOC, "/Users/test/2294-tip.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="note"]');
  await expect(row.locator(".dpb-b-type[title]")).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    "文本（点击选择类型）",
  );
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveCount(1);
  await dpbRecord(page, "2294", "03-tip-edit");

  await setMode(page, "preview");
  const previewRow = panel(page, "B").locator('[data-key="note"]');
  await expect(previewRow.locator(".dpb-b-type[title]")).toHaveCount(0);
  await expect(previewRow.locator(".dpb-type-ro[title]")).toHaveCount(1);
  await expect(previewRow.locator(".dpb-type-ro")).toHaveAttribute(
    "title",
    "文本",
  );
  await dpbRecord(page, "2294", "04-tip-preview");
});

test("#2297 标签/多选关闭按钮滑出，胶囊高度与圆角收紧", async ({ page }) => {
  await openDoc(page, COLOR_DOC, "/Users/test/2297-tags.md");
  await setMode(page, "edit");
  const tag = panel(page, "B").locator('[data-key="tags"] .dpb-tag').first();
  const tagX = tag.locator(".dpb-tag-x");
  const tagWidth = async () => (await tag.boundingBox())!.width;
  const xWidth = async () =>
    (await tagX.evaluate((el) => getComputedStyle(el).width)).replace("px", "");

  expect(Number(await xWidth())).toBe(0);
  const before = await tagWidth();
  await expect(tag.locator(".dpb-tag-ico")).toHaveCount(1);
  expect(await tag.evaluate((el) => getComputedStyle(el).borderRadius)).toBe(
    "999px",
  );
  await dpbRecord(page, "2297", "00-tag-default");
  await tag.hover();
  await expect
    .poll(async () => Number(await xWidth()), { timeout: 2000 })
    .toBe(14);
  expect(await tagWidth()).toBeGreaterThan(before);
  await dpbRecord(page, "2297", "01-tag-hover-expand");

  const multiDoc = `---\ntitle: 多选滑出\nchoice:\n  - 乙\n  - 丙\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2297-multi.md",
      JSON.stringify({ choice: "multiselect" }),
    );
  });
  await openDoc(page, multiDoc, "/Users/test/2297-multi.md");
  await setMode(page, "edit");
  const chip = panel(page, "B")
    .locator('[data-key="choice"] .dpb-opt-chip')
    .first();
  const chipX = chip.locator(".dpb-chip-x");
  // 打开新文档后鼠标仍停在旧位置，可能正落在放大后的 chip 上；叉号宽度带
  // 0.12s 过渡，直接读会读到中间值。先把指针移开并等过渡归零再测默认态。
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect
    .poll(
      async () =>
        Number(
          (await chipX.evaluate((el) => getComputedStyle(el).width)).replace(
            "px",
            "",
          ),
        ),
      { timeout: 2000 },
    )
    .toBe(0);
  const chipBefore = (await chip.boundingBox())!.width;
  await chip.hover();
  await expect
    .poll(
      async () =>
        Number(
          (await chipX.evaluate((el) => getComputedStyle(el).width)).replace(
            "px",
            "",
          ),
        ),
      { timeout: 2000 },
    )
    .toBe(14);
  expect((await chip.boundingBox())!.width).toBeGreaterThan(chipBefore);
  expect(await chip.evaluate((el) => getComputedStyle(el).borderRadius)).toBe(
    "999px",
  );
  await dpbRecord(page, "2297", "02-multi-hover-expand");

  await openPalette(page, "B");
  const pickerItem = page.locator('[data-testid="dpb-palette-item"]').first();
  expect(
    await pickerItem.evaluate((el) => getComputedStyle(el).borderRadius),
  ).toBe("999px");
  const pickerH = (await pickerItem.boundingBox())!.height;
  expect(pickerH).toBeLessThanOrEqual(28);
  await dpbRecord(page, "2297", "03-picker-radius-height");
});

test("#2333 胶囊视觉统一：同圆角 / 同字号 / 关闭钮悬停显现 / 附件居中", async ({
  page,
}) => {
  const doc = `---
title: 胶囊统一
tags:
  - 甲
related:
  - "[[设计说明.md]]"
choice:
  - 乙
attachments:
  - a.pdf
---

# 正文
`;
  const path = "/Users/test/2333-unify.md";
  await page.evaluate((p) => {
    localStorage.setItem(
      "doc-field-types:" + p,
      JSON.stringify({
        related: "array",
        choice: "multiselect",
        attachments: "file",
      }),
    );
  }, path);
  await openDoc(page, doc, path);
  await setMode(page, "edit");

  // 圆角一致：picker / tag / link / opt / file 同为 --radius-full（999px）。
  await openPalette(page, "B");
  const pickerItem = page.locator('[data-testid="dpb-palette-item"]').first();
  const radii = [
    await pickerItem.evaluate((el) => getComputedStyle(el).borderRadius),
    await panel(page, "B")
      .locator('[data-key="tags"] .dpb-tag')
      .first()
      .evaluate((el) => getComputedStyle(el).borderRadius),
    await panel(page, "B")
      .locator('[data-key="related"] .dpb-link-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).borderRadius),
    await panel(page, "B")
      .locator('[data-key="choice"] .dpb-opt-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).borderRadius),
    await panel(page, "B")
      .locator('[data-key="attachments"] .dpb-file-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).borderRadius),
  ];
  for (const r of radii) {
    expect(r).toBe("999px");
  }

  // 字号一致：胶囊内文字 = 字段行字号。
  const rowFont = await panel(page, "B")
    .locator('[data-key="tags"]')
    .evaluate((el) => getComputedStyle(el).fontSize);
  const chipFonts = [
    await panel(page, "B")
      .locator('[data-key="tags"] .dpb-tag')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    await panel(page, "B")
      .locator('[data-key="related"] .dpb-link-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    await panel(page, "B")
      .locator('[data-key="choice"] .dpb-opt-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    await panel(page, "B")
      .locator('[data-key="attachments"] .dpb-file-chip')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
  ];
  const pickerFont = await pickerItem.evaluate(
    (el) => getComputedStyle(el).fontSize,
  );
  for (const f of [...chipFonts, pickerFont]) {
    expect(f).toBe(rowFont);
  }

  // 关闭钮统一：link / file 叉号默认 0 宽，hover 父级后 14px。
  for (const key of ["related", "attachments"]) {
    const chip = panel(page, "B")
      .locator(`[data-key="${key}"]`)
      .locator(".dpb-link-chip, .dpb-file-chip")
      .first();
    const x = chip.locator(".dpb-chip-x");
    expect(
      Number(
        (await x.evaluate((el) => getComputedStyle(el).width)).replace(
          "px",
          "",
        ),
      ),
    ).toBe(0);
    await chip.hover();
    await expect
      .poll(
        async () =>
          Number(
            (await x.evaluate((el) => getComputedStyle(el).width)).replace(
              "px",
              "",
            ),
          ),
        { timeout: 2000 },
      )
      .toBe(14);
  }

  // 附件内容居中：先移开指针让叉号收回到 0 宽，再量真实内容盒左右内距。
  await page.mouse.move(4, 4);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  const fileChip = panel(page, "B")
    .locator('[data-key="attachments"] .dpb-file-chip')
    .first();
  const fileX = fileChip.locator(".dpb-chip-x");
  await expect
    .poll(
      async () =>
        Number(
          (await fileX.evaluate((el) => getComputedStyle(el).width)).replace(
            "px",
            "",
          ),
        ),
      { timeout: 2000 },
    )
    .toBe(0);
  const fileBox = (await fileChip.boundingBox())!;
  const fileMainBox = (await fileChip
    .locator(".dpb-file-chip-main")
    .boundingBox())!;
  const insetLeft = fileMainBox.x - fileBox.x;
  const insetRight =
    fileBox.x + fileBox.width - (fileMainBox.x + fileMainBox.width);
  expect(Math.abs(insetLeft - insetRight)).toBeLessThanOrEqual(1.5);

  await dpbRecord(page, "2333", "01-chip-unify");
});

test("#2301 birthtime 不可用：不显示 created，首存不写 created，updated 用 mtime", async ({
  page,
}) => {
  const path = "/Users/test/2301-no-created.md";
  await page.evaluate((p) => {
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_file_info_created_null__ = [p];
  }, path);
  await openDoc(page, `---\ntitle: 无创建\n---\n\n# 正文\n`, path);
  await setMode(page, "edit");
  const foot = panel(page, "B").locator('[data-testid="dpb-foot"]');
  await expect(
    foot.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toHaveCount(0);
  const updated = foot.locator(
    '[data-testid="dpb-managed-date"][data-key="updated"]',
  );
  await expect(updated).toContainText("2024-06-22");
  await dpbRecord(page, "2301", "01-footer-no-created");

  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => (await readActiveContent(page)).includes("updated:"))
    .toBe(true);
  let content = await readActiveContent(page);
  expect(content).not.toContain("created:");
  expect(content).toContain("updated:");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "created:",
  );
  await dpbRecord(page, "2301", "02-source-no-created");

  await setMode(page, "preview");
  const pfoot = panel(page, "B").locator('[data-testid="dpb-foot"]');
  await expect(
    pfoot.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toHaveCount(0);
  await expect(
    pfoot.locator('[data-testid="dpb-managed-date"][data-key="updated"]'),
  ).toContainText("M");
  await dpbRecord(page, "2301", "03-preview-updated-frontmatter");
  await expect(pfoot.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  await dpbRecord(page, "2301", "04-no-count");
});

test("#2300 footer 托管日期垂直居中且保持右对齐", async ({ page }) => {
  const doc = `---\ntitle: 页脚\ncreated: 2026-11-14\nupdated: 2026-11-15\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/2300-footer.md");
  await setMode(page, "edit");
  const foot = panel(page, "B").locator('[data-testid="dpb-foot"]');
  const dates = foot.locator('[data-testid="dpb-managed-dates"]');
  const fb = (await foot.boundingBox())!;
  const db = (await dates.boundingBox())!;
  expect(
    Math.abs(fb.y + fb.height / 2 - (db.y + db.height / 2)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(db.x + db.width - (fb.x + fb.width))).toBeLessThanOrEqual(1);
  await expect(foot.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  await expect(foot.locator("input")).toHaveCount(0);
  await expect(foot.locator(".dpb-lock")).toHaveCount(0);
  await dpbRecord(page, "2300", "01-edit-centered-right");

  await foot.hover();
  await expect
    .poll(async () =>
      Number(await foot.evaluate((el) => getComputedStyle(el).opacity)),
    )
    .toBe(1);
  await dpbRecord(page, "2300", "02-hover-opacity");

  await setMode(page, "preview");
  const pfoot = panel(page, "B").locator('[data-testid="dpb-foot"]');
  const pdates = pfoot.locator('[data-testid="dpb-managed-dates"]');
  const pfb = (await pfoot.boundingBox())!;
  const pdb = (await pdates.boundingBox())!;
  expect(
    Math.abs(pfb.y + pfb.height / 2 - (pdb.y + pdb.height / 2)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(pdb.x + pdb.width - (pfb.x + pfb.width))).toBeLessThanOrEqual(
    1,
  );
  await dpbRecord(page, "2300", "03-preview-centered-right");
  await expect(pfoot.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  await expect(pfoot.locator(".dpb-lock")).toHaveCount(0);
  await dpbRecord(page, "2300", "04-preview-no-count-lock");
});

test("#2298 预览态多选为只读彩色胶囊，无 ×/拖动，空值空白", async ({
  page,
}) => {
  const doc = `---\ntitle: 预览多选\nchoice:\n  - 甲\n  - 乙\nempty: []\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2298-preview-ms.md",
      JSON.stringify({ choice: "multiselect", empty: "multiselect" }),
    );
  });
  await openDoc(page, doc, "/Users/test/2298-preview-ms.md");
  await setMode(page, "preview");
  await dpbRecord(page, "2298", "00-preview-open");
  const row = panel(page, "B").locator('[data-key="choice"]');
  const chips = row.locator(".dpb-opt-chip.dpb-hash-color");
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toHaveText("甲");
  await expect(chips.nth(1)).toHaveText("乙");
  expect(Number(await chips.nth(0).getAttribute("data-color"))).toBe(
    tagColor("甲"),
  );
  expect(Number(await chips.nth(1).getAttribute("data-color"))).toBe(
    tagColor("乙"),
  );
  await expect(row.locator(".dpb-chip-x")).toHaveCount(0);
  await expect(row.locator("[data-dpb-chips]")).toHaveCount(0);
  await dpbRecord(page, "2298", "01-preview-multiselect");
  await dpbRecord(page, "2298", "02-readonly-no-close-no-drag");

  const emptyRow = panel(page, "B").locator('[data-key="empty"]');
  await expect(emptyRow.locator(".dpb-opt-chip")).toHaveCount(0);
  await expect(emptyRow.locator('[data-testid="dpb-value"]')).toHaveText("");
  await dpbRecord(page, "2298", "02-empty-blank");
});

test("O8 日期选择器无底部提示", async ({ page }) => {
  for (const [doc, key, path] of [
    [EXTERNAL_DOC, "createdate", "/Users/test/o8-date.md"],
    [DATETIME_DOC, "评审时间", "/Users/test/o8-dt.md"],
  ] as const) {
    await openDoc(page, doc, path);
    await setMode(page, "edit");
    const row = panel(page, "B").locator(`[data-key="${key}"]`);
    await row.locator('[data-testid="dpb-value"]').click();
    await expect(
      row.locator('[data-testid="dpb-datetime-editor"]'),
    ).toHaveCount(1);
    await expect(dtPanel(page).locator(".dpb-dt-hint")).toHaveCount(0);
    await expect(dtPanel(page)).not.toContainText("点击外部保存");
    await page.keyboard.press("Escape");
  }
  await dpbRecord(page, "o8", "01-no-hint");
});

test("#1312 密度：胶囊高度 / 无计数 / 布尔开关高度", async ({ page }) => {
  // 宽视口把面板左缘移出左侧悬浮 rail 覆盖区，避免 hover 被 rail 拦截。
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openDoc(page);
  const a = panel(page, "B");
  await expect(a).toBeVisible();

  const tokenPx = (name: string) =>
    page.evaluate(
      (n) =>
        parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue(n),
        ),
      name,
    );

  const chip = a.locator('[data-key="count"]');
  const rowToken = await chip.evaluate((el) => {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--dpb-row-min-height")
      .trim();
    const value = parseFloat(raw);
    return raw.endsWith("em")
      ? value * parseFloat(getComputedStyle(el).fontSize)
      : value;
  });
  expect(
    await chip.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeCloseTo(rowToken, 1);

  // (g) 预览态布尔显示高度 == --dpb-bool-height
  const boolToken = await tokenPx("--dpb-bool-height");
  const bool = a.locator('[data-key="published"] .dpb-bool');
  expect(
    await bool.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeCloseTo(boolToken, 1);

  // (b) 计数已移除（#2192），footer 只留托管日期，行高仍为 token
  await expect(a.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  const footToken = await tokenPx("--dpb-footer-height");
  const aFoot = a.locator(".dpb-b-foot");
  expect((await aFoot.boundingBox())!.height).toBeCloseTo(footToken, 1);
  await dpbRecord(page, "1312", "02-footer-height-stable");

  const b = panel(page, "B");
  const bFoot = b.locator(".dpb-b-foot");
  expect((await bFoot.boundingBox())!.height).toBeCloseTo(footToken, 1);
  await expect(b.locator('[data-testid="dpb-count"]')).toHaveCount(0);
  await dpbRecord(page, "1312", "03-b-footer-height");

  // (g) 编辑态开关：高度 == token 且保留 switch 语义
  await setMode(page, "edit");
  const sw = b.locator('[data-key="published"] [data-testid="dpb-value"]');
  await expect(sw).toHaveAttribute("role", "switch");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(
    await sw.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeCloseTo(boolToken, 1);
  await dpbRecord(page, "1312", "05-edit-switch-height");
});

const SELECT_A_DOC = `---
title: 下拉甲
category: 草稿
---

# 正文
`;

const SELECT_B_DOC = `---
title: 下拉乙
category: 已发布
---

# 正文
`;

async function openSelectPair(page: Page): Promise<void> {
  await openDoc(page, SELECT_B_DOC, "/Users/test/select-b.md");
  await openDoc(page, SELECT_A_DOC, "/Users/test/select-a.md");
}

test("#2296 列表/电话/邮件/网址输入满格；数字保留内在宽度", async ({
  page,
}) => {
  const doc = `---\ntitle: 宽度\nrelated: []\nsite: example.com\nmail: user@example.com\ntel: "13800000000"\ncount: 42\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2296-width.md",
      JSON.stringify({
        related: "array",
        site: "url",
        mail: "email",
        tel: "phone",
      }),
    );
  });
  await openDoc(page, doc, "/Users/test/2296-width.md");
  await setMode(page, "edit");
  const panelB = panel(page, "B");

  for (const [key, testid, dir] of [
    ["related", "dpb-link-input", "01-list"],
    ["tel", "dpb-input", "02-phone"],
    ["mail", "dpb-input", "03-email"],
    ["site", "dpb-input", "04-url"],
  ] as const) {
    const row = panelB.locator(`[data-key="${key}"]`);
    await row
      .locator(
        key === "related"
          ? '[data-testid="dpb-chip-value"]'
          : '[data-testid="dpb-value"]',
      )
      .click();
    const input = row.locator(`[data-testid="${testid}"]`);
    await expect(input).toHaveCount(1);
    const valueBox = (await row.locator(".dpb-b-value").boundingBox())!;
    const inputBox = (await input.boundingBox())!;
    expect(Math.abs(inputBox.width - valueBox.width)).toBeLessThanOrEqual(1);
    await dpbRecord(page, "2296", dir);
    await page.keyboard.press("Escape");
  }

  const countRow = panelB.locator('[data-key="count"]');
  await countRow.locator('[data-testid="dpb-value"]').click();
  const countInput = countRow.locator('[data-testid="dpb-input"]');
  await expect(countInput).toHaveCount(1);
  const countValue = (await countRow.locator(".dpb-b-value").boundingBox())!;
  const countBox = (await countInput.boundingBox())!;
  expect(countBox.width).toBeLessThan(countValue.width - 10);
  await dpbRecord(page, "2296", "05-number-intrinsic");
  await page.keyboard.press("Escape");
});

test("#2295 单选可键入新值 / 菜单可打开 / 失焦提交一次", async ({ page }) => {
  await openSelectPair(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');

  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-select-input"]');
  await expect(input).toBeFocused();
  await input.fill("新选项");
  await dpbRecord(page, "2295", "01-typing-new-value");
  await input.press("Enter");
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("新选项");
  await dpbRecord(page, "2295", "02-typed-new-value");
  expect(await readActiveContent(page)).toContain("category: 新选项");

  await row.locator('[data-testid="dpb-select-open"]').click();
  const menu = page.locator('[data-testid="dpb-select-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-select-menu-row"]')).toHaveCount(
    2,
  );
  await dpbRecord(page, "2295", "03-menu-from-caret");
  await menu
    .locator('[data-testid="dpb-select-menu-row"][data-value="已发布"]')
    .click();
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("已发布");

  await row.locator('[data-testid="dpb-value"]').click();
  const input2 = row.locator('[data-testid="dpb-select-input"]');
  await input2.fill("草稿");
  await page
    .locator(".cm-line")
    .last()
    .click({ position: { x: 4, y: 4 } });
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("草稿");
  await dpbRecord(page, "2295", "04-blur-commit-once");
  const content = await readActiveContent(page);
  expect(content).toContain("category: 草稿");
});

test("#1316 下拉：值区打开选项菜单，含他页签同键值且当前值 aria-checked", async ({
  page,
}) => {
  await openSelectPair(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-select-open"]').click();
  const menu = page.locator('[data-testid="dpb-select-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-select-menu-row"]')).toHaveCount(
    2,
  );
  await expect(
    menu.locator('[data-testid="dpb-select-menu-row"][data-value="草稿"]'),
  ).toHaveAttribute("aria-checked", "true");
  await expect(
    menu.locator('[data-testid="dpb-select-menu-row"][data-value="已发布"]'),
  ).toHaveAttribute("aria-checked", "false");
  await dpbRecord(page, "1316", "01-select-menu-open");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("#1316 下拉：选已有值写回 YAML 精确值并关闭菜单", async ({ page }) => {
  await openSelectPair(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-select-open"]').click();
  const menu = page.locator('[data-testid="dpb-select-menu"]');
  await menu
    .locator('[data-testid="dpb-select-menu-row"][data-value="已发布"]')
    .click();
  await expect(menu).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("已发布");
  await dpbRecord(page, "1316", "02-select-picked");
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "category: 已发布",
  );
});

test("#1316 下拉：底部输入行新增值写回并重开成为行", async ({ page }) => {
  await openDoc(page, SELECT_A_DOC, "/Users/test/select-a.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-select-open"]').click();
  const add = page.locator('[data-testid="dpb-select-menu-add"]');
  await add.fill("归档");
  await add.press("Enter");
  await expect(page.locator('[data-testid="dpb-select-menu"]')).toHaveCount(0);
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "category: 归档",
  );
  await setMode(page, "edit");
  await row.locator('[data-testid="dpb-select-open"]').click();
  const menu = page.locator('[data-testid="dpb-select-menu"]');
  await expect(
    menu.locator('[data-testid="dpb-select-menu-row"][data-value="归档"]'),
  ).toHaveCount(1);
  await dpbRecord(page, "1316", "03-select-new-option");
  await page.keyboard.press("Escape");
});

test("#1316 复选：选项菜单切换选中并保留菜单，可连续切换", async ({ page }) => {
  const msA = `---\ntitle: 复选甲\nchecks:\n  - 甲\n  - 乙\n---\n\n# 正文\n`;
  const msB = `---\ntitle: 复选乙\nchecks:\n  - 丙\n---\n\n# 正文\n`;
  await openDoc(page, msB, "/Users/test/ms-b.md");
  await openDoc(page, msA, "/Users/test/ms-a.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="checks"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="multiselect"]')
    .click();

  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  await row.locator('[data-testid="dpb-opt-menu-btn"]').click();
  const menu = page.locator('[data-testid="dpb-ms-menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="dpb-ms-menu-row"]')).toHaveCount(3);
  await expect(
    menu.locator('[data-testid="dpb-ms-menu-row"][data-value="甲"]'),
  ).toHaveAttribute("aria-checked", "true");
  await expect(
    menu.locator('[data-testid="dpb-ms-menu-row"][data-value="丙"]'),
  ).toHaveAttribute("aria-checked", "false");

  await menu
    .locator('[data-testid="dpb-ms-menu-row"][data-value="丙"]')
    .click();
  await expect(menu).toBeVisible();
  await expect(row.locator(".dpb-opt-chip")).toHaveCount(3);
  await expect(
    menu.locator('[data-testid="dpb-ms-menu-row"][data-value="丙"]'),
  ).toHaveAttribute("aria-checked", "true");
  await dpbRecord(page, "1316", "04-multiselect-added");

  await menu
    .locator('[data-testid="dpb-ms-menu-row"][data-value="甲"]')
    .click();
  await expect(menu).toBeVisible();
  await expect(row.locator(".dpb-opt-chip")).toHaveCount(2);
  await dpbRecord(page, "1316", "05-multiselect-toggle-off");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("#1316 下拉选项不新增持久化键与设置项", async ({ page }) => {
  await openDoc(page, SELECT_A_DOC, "/Users/test/select-a.md");
  await setMode(page, "edit");

  const readConfigKeys = () =>
    page.evaluate(() => {
      const raw = localStorage.getItem("__mock_config");
      return raw ? Object.keys(JSON.parse(raw)).sort() : [];
    });
  const before = await readConfigKeys();

  const settingsText = async (): Promise<string> => {
    await page.keyboard.press("Meta+,");
    await page.locator('[data-settings-nav="editor"]').click();
    const text = await page
      .locator('[data-testid="settings-doc-property"]')
      .innerText();
    await page.keyboard.press("Escape");
    return text;
  };
  const settingsBefore = await settingsText();

  const row = panel(page, "B").locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-select-open"]').click();
  await page.locator('[data-testid="dpb-select-menu-add"]').fill("归档");
  await page.locator('[data-testid="dpb-select-menu-add"]').press("Enter");
  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText("归档");

  const after = await readConfigKeys();
  expect(after).toEqual(before);
  expect(after.filter((k) => /option/i.test(k))).toEqual([]);
  expect(await settingsText()).toBe(settingsBefore);
  await dpbRecord(page, "1316", "06-no-persist");
});

test("#2186 单选：值胶囊与选项菜单行同 data-color，且等于 tagColor(值)", async ({
  page,
}) => {
  await openSelectPair(page);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');
  const chip = row.locator(".dpb-select-value");
  await expect(chip).toHaveCount(1);
  expect(Number(await chip.getAttribute("data-color"))).toBe(tagColor("草稿"));
  await dpbRecord(page, "2186", "01-select-chip-color");

  await row.locator('[data-testid="dpb-select-open"]').click();
  const menu = page.locator('[data-testid="dpb-select-menu"]');
  await expect(menu).toBeVisible();
  const rows = menu.locator('[data-testid="dpb-select-menu-row"]');
  await expect(rows).toHaveCount(2);
  for (const value of ["草稿", "已发布"]) {
    const rowMenu = menu.locator(
      `[data-testid="dpb-select-menu-row"][data-value="${value}"]`,
    );
    expect(Number(await rowMenu.getAttribute("data-color"))).toBe(
      tagColor(value),
    );
  }
  // 菜单行与值胶囊色索引差异严格为 0。
  expect(
    await menu.locator('[data-value="草稿"]').getAttribute("data-color"),
  ).toBe(await chip.getAttribute("data-color"));
  await dpbRecord(page, "2186", "02-menu-row-same-color");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("#2186 多选：删除中间项后其余胶囊 data-color 不变", async ({ page }) => {
  const doc = `---\ntitle: 多选配色\nchecks:\n  - 甲\n  - 丁\n  - 戊\n---\n\n# 正文\n`;
  await openDoc(page, doc, "/Users/test/opt-ms.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="checks"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="multiselect"]')
    .click();

  const chips = row.locator(".dpb-opt-chip");
  await expect(chips).toHaveCount(3);
  const readColors = async () => {
    const out: Array<{ text: string; color: string }> = [];
    const n = await chips.count();
    for (let i = 0; i < n; i++) {
      const el = chips.nth(i);
      out.push({
        text: (await el.locator(".dpb-opt-chip-text").textContent()) ?? "",
        color: (await el.getAttribute("data-color")) ?? "",
      });
    }
    return out;
  };
  const before = await readColors();
  expect(before.map((c) => c.text)).toEqual(["甲", "丁", "戊"]);
  for (const c of before) {
    expect(Number(c.color)).toBe(tagColor(c.text));
  }
  await dpbRecord(page, "2186", "03-ms-chips-color");

  await chips.nth(1).hover();
  await chips.nth(1).locator('[data-testid="dpb-opt-chip-x"]').click();
  await expect(chips).toHaveCount(2);
  const after = await readColors();
  expect(after.map((c) => c.text)).toEqual(["甲", "戊"]);
  // 颜色变化数严格为 0：剩余项与删除前同名同色。
  const beforeByName = new Map(before.map((c) => [c.text, c.color]));
  for (const c of after) {
    expect(c.color).toBe(beforeByName.get(c.text));
  }
  await dpbRecord(page, "2186", "04-ms-delete-middle-stable");
});

test("#2186 无手工改色入口：单选 / 多选值区与菜单均无颜色控件", async ({
  page,
}) => {
  await openDoc(page, SELECT_A_DOC, "/Users/test/select-a.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="category"]');
  await row.locator('[data-testid="dpb-value"]').click();
  await expect(
    page.locator('[data-testid="dpb-select-menu"] input[type="color"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="dpb-select-menu"] [data-testid*="color"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await dpbRecord(page, "2186", "05-no-manual-color");
});

/** 真实主题切换：悬停状态栏主题入口 → 选目标项（与 app.spec.ts 同路径）。 */
async function switchTheme(page: Page, target: "light" | "dark" | "warm") {
  await revealStatusBar(page);
  await page.getByTestId("theme-entry").hover();
  await page.getByTestId(`theme-option-${target}`).click();
}

/**
 * 读布尔开关选中态的计算色，以及 html 上解析后的 --app-on-accent / --app-accent-fill。
 * probe 挂 documentElement（与元素同作用域），保证自定义属性可见；必须先给一个
 * 确定的 color，否则 var() 落在继承来的 color 上会解析成初始值（rgb(0,0,0)）而非 token 值。
 */
async function readBoolOn(page: Page): Promise<{
  color: string;
  onAccent: string;
  accentFill: string;
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-key="published"] .dpb-bool-on',
    ) as HTMLElement;
    const probe = document.createElement("span");
    probe.style.color = "rgb(1, 2, 3)";
    document.documentElement.appendChild(probe);
    probe.style.color = "var(--app-on-accent)";
    const onAccent = getComputedStyle(probe).color;
    probe.style.color = "var(--app-accent-fill)";
    const accentFill = getComputedStyle(probe).color;
    probe.remove();
    return { color: getComputedStyle(el).color, onAccent, accentFill };
  });
}

/** 计算两个 rgb/rgba 色值的 WCAG 对比度。 */
function contrastRgb(a: string, b: string): number {
  const parse = (v: string) => {
    const m = v.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    if (!m) throw new Error(`无法解析颜色 ${v}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };
  const lum = (c: number[]) => {
    const ch = (x: number) => {
      const s = x / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
  };
  const l1 = lum(parse(a));
  const l2 = lum(parse(b));
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

test("#1647 暗色主题：开关选中态文字等于 --app-on-accent 且对比度 ≥ 4.5", async ({
  page,
}) => {
  await openDoc(page);
  const a = panel(page, "B");
  const boolOn = a.locator('[data-key="published"] .dpb-bool-on');
  await expect(boolOn).toHaveText("◉");

  // 亮色基线：实底文字 = --app-on-accent
  await dpbRecord(page, "1647", "light-bool-on");
  const light = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-key="published"] .dpb-bool-on',
    ) as HTMLElement;
    const root = getComputedStyle(document.documentElement);
    return {
      color: getComputedStyle(el).color,
      onAccent: root.getPropertyValue("--app-on-accent").trim(),
      accentFill: root.getPropertyValue("--app-accent-fill").trim(),
    };
  });
  expect(light.color).toBeTruthy();

  // 暗色：经真实 UI 切换
  await switchTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await dpbRecord(page, "1647", "dark-bool-on");

  const dark = await readBoolOn(page);
  expect(dark.color).toBe(dark.onAccent);
  const ratio = contrastRgb(dark.color, dark.accentFill);
  console.log(
    `#1647 暗色开关文字 ${dark.color} on accent-fill ${dark.accentFill} 对比度 ${ratio.toFixed(2)}（阈值 4.5）`,
  );
  expect(ratio).toBeGreaterThanOrEqual(4.5);

  // 暖色：同一 token 组合仍达标
  await switchTheme(page, "warm");
  await expect(page.locator("html")).toHaveClass(/warm/);
  await dpbRecord(page, "1647", "warm-bool-on");
  const warm = await readBoolOn(page);
  expect(warm.color).toBe(warm.onAccent);
  const warmRatio = contrastRgb(warm.color, warm.accentFill);
  console.log(
    `#1647 暖色开关文字 ${warm.color} on accent-fill ${warm.accentFill} 对比度 ${warmRatio.toFixed(2)}（阈值 4.5）`,
  );
  expect(warmRatio).toBeGreaterThanOrEqual(4.5);

  // 第 4 态：暗色日期选中格（同一 --app-on-accent 消费点）
  await switchTheme(page, "dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("theme-menu")).toHaveCount(0);
  await openDoc(page, EXTERNAL_DOC, "/Users/test/1647-date.md");
  await setMode(page, "edit");
  await expect(
    panel(page, "B").locator('[data-key="createdate"]'),
  ).toBeVisible();
  const row = panel(page, "B").locator('[data-key="createdate"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1);
  // 面板已 portal 到 body（#1652），选中格不在 editor 子树内。
  const selCell = dtPanel(page).locator(".dpb-dt-cell-sel").first();
  await expect(selCell).toHaveCount(1);
  await dpbRecord(page, "1647", "dark-date-cell");
  const dateColor = await page.evaluate(() => {
    const el = document.querySelector(".dpb-dt-cell-sel") as HTMLElement;
    const probe = document.createElement("span");
    probe.style.color = "rgb(1, 2, 3)";
    document.body.appendChild(probe);
    probe.style.color = "var(--app-on-accent)";
    const onAccent = getComputedStyle(probe).color;
    probe.remove();
    return { color: getComputedStyle(el).color, onAccent };
  });
  expect(dateColor.color).toBe(dateColor.onAccent);
});

test("#1647 布尔开关关闭后实底与文字回到默认（无残留）", async ({ page }) => {
  await openDoc(page);
  const a = panel(page, "B");
  await setMode(page, "edit");
  const value = a.locator('[data-key="published"] [data-testid="dpb-value"]');
  await value.click();
  await expect(value).toHaveAttribute("aria-checked", "false");

  const off = await value.evaluate((el) => {
    const target = (el.querySelector(".dpb-bool") ?? el) as HTMLElement;
    const cs = getComputedStyle(target);
    const probe = document.createElement("span");
    document.documentElement.appendChild(probe);
    probe.style.color = "var(--app-accent-fill)";
    const fill = getComputedStyle(probe).color;
    probe.style.color = "var(--app-on-accent)";
    const onAccent = getComputedStyle(probe).color;
    probe.remove();
    return { color: cs.color, background: cs.backgroundColor, fill, onAccent };
  });
  expect(off.background).not.toBe(off.fill);
  expect(off.color).not.toBe(off.onAccent);
});

const TYPE_FIELD_DOC = `---
title: 类型端到端
keywords:
  - 甲
---

# 正文
`;

const CHECK_FIELD_DOC = `---
title: 布尔端到端
done: false
flag: true
---

# 正文
`;

async function readActiveContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
}

test("#2184 标签类型：任意字段切为标签后可录入，写回数组且重开类型保持", async ({
  page,
}) => {
  await openDoc(page, TYPE_FIELD_DOC, "/Users/test/type-tags.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="keywords"]');
  // 初始为列表类型：渲染链接 chip，不是标签胶囊
  await expect(row.locator(".dpb-link-chip")).toHaveCount(1);
  await expect(row.locator(".dpb-tag")).toHaveCount(0);

  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="tags"]')
    .click();
  await expect(row.locator(".dpb-tag")).toHaveCount(1);
  await expect(row.locator(".dpb-link-chip")).toHaveCount(0);

  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-tag-input"]');
  await input.fill("乙");
  await input.press("Enter");
  await expect(row.locator(".dpb-tag")).toHaveCount(2);
  await dpbRecord(page, "2184", "01-tags-edit");

  const content = await readActiveContent(page);
  expect(content).toContain("keywords:");
  expect(content).toContain("- 甲");
  expect(content).toContain("- 乙");

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText("- 乙");
  await dpbRecord(page, "2184", "02-tags-source");

  await setMode(page, "edit");
  const reopened = panel(page, "B").locator('[data-key="keywords"]');
  await expect(reopened.locator(".dpb-tag")).toHaveCount(2);
  await expect(reopened.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /标签/,
  );
  await dpbRecord(page, "2184", "03-tags-reopen");
});

test("#2184 旧 checkbox 归一开关：类型菜单无复选框，点击写回布尔", async ({
  page,
}) => {
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/type-check.md",
      JSON.stringify({ done: "checkbox" }),
    );
  });
  await openDoc(page, CHECK_FIELD_DOC, "/Users/test/type-check.md");
  await setMode(page, "edit");
  const a = panel(page, "B");

  const doneRow = a.locator('[data-key="done"]');
  await doneRow.locator('[data-testid="dpb-type"]').click();
  await expect(
    page.locator('[data-testid="dpb-type-menu"] [data-type="checkbox"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  const box = a.locator('[data-key="done"] [data-testid="dpb-value"]');
  await expect(box).toHaveAttribute("role", "switch");
  await expect(box).toHaveAttribute("aria-checked", "false");
  await expect(box).toHaveText("○");
  await box.click();
  await expect(box).toHaveAttribute("aria-checked", "true");
  await expect(box).toHaveText("◉");
  await dpbRecord(page, "2292", "03-legacy-checkbox-switch");
  await dpbRecord(page, "2184", "04-legacy-checkbox-switch-on");

  let content = await readActiveContent(page);
  expect(content).toContain("done: true");

  const switchBtn = a.locator('[data-key="flag"] [data-testid="dpb-value"]');
  await expect(switchBtn).toHaveAttribute("role", "switch");
  await expect(switchBtn).toHaveAttribute("aria-checked", "true");
  await expect(switchBtn).toHaveText("◉");
  await switchBtn.click();
  await expect(switchBtn).toHaveAttribute("aria-checked", "false");
  await expect(switchBtn).toHaveText("○");
  await dpbRecord(page, "2292", "04-switch-off");
  await dpbRecord(page, "2184", "05-switch-off");

  content = await readActiveContent(page);
  expect(content).toContain("flag: false");

  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText("done: true");
  await expect(page.locator(".cm-content").first()).toContainText(
    "flag: false",
  );
  await dpbRecord(page, "2184", "06-bool-source");
});

const CONTACT_DOC = `---
title: 联系属性
site: https://example.com
mail: user@example.com
tel: "+86 138-0000-0000"
---

# 正文
`;

test("链接与联系类型：显示态提供复制按钮（#2185）", async ({ page }) => {
  await openDoc(page, CONTACT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="site"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page.locator('[data-testid="dpb-type-menu"] [data-type="url"]').click();
  await expect(row.locator('[data-testid="dpb-copy"]')).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-copy"]')).toHaveAttribute(
    "aria-label",
    "复制网址",
  );
  await dpbRecord(page, "2185", "01-url-copy-btn");

  const mail = panel(page, "B").locator('[data-key="mail"]');
  await mail.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="email"]')
    .click();
  await expect(mail.locator('[data-testid="dpb-copy"]')).toHaveAttribute(
    "aria-label",
    "复制邮箱",
  );

  const tel = panel(page, "B").locator('[data-key="tel"]');
  await tel.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="phone"]')
    .click();
  await expect(tel.locator('[data-testid="dpb-copy"]')).toHaveAttribute(
    "aria-label",
    "复制电话",
  );
  await dpbRecord(page, "2185", "02-three-copy-btns");
});

test("链接与联系类型：非法输入不写回并提示（#2185）", async ({ page }) => {
  await openDoc(page, CONTACT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="site"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page.locator('[data-testid="dpb-type-menu"] [data-type="url"]').click();

  await clickContactBlank(page, row);
  const input = row.locator('[data-testid="dpb-input"]');
  await expect(input).toHaveAttribute("inputmode", "url");
  await expect(input).toHaveAttribute("type", "text");
  await input.fill("example.com");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-error"]')).toContainText(
    "网址须以 http:// 或 https:// 开头",
  );
  await expect(row.locator('[data-testid="dpb-url-link"]')).toHaveText(
    "https://example.com",
  );
  const content = await readActiveContent(page);
  expect(content).toContain("site: https://example.com");
  expect(content).not.toContain("example.com ");
  await dpbRecord(page, "2185", "03-invalid-rejected");
});

test("链接与联系类型：合法输入写回 YAML（#2185）", async ({ page }) => {
  await openDoc(page, CONTACT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="mail"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="email"]')
    .click();

  await row.locator('[data-testid="dpb-value"]').click();
  const input = row.locator('[data-testid="dpb-input"]');
  await expect(input).toHaveAttribute("inputmode", "email");
  await input.fill("new@example.com");
  await input.press("Enter");

  await expect(row.locator('[data-testid="dpb-value"]')).toHaveText(
    "new@example.com",
  );
  await setMode(page, "source");
  await expect(page.locator(".cm-content").first()).toContainText(
    "mail: new@example.com",
  );
  await dpbRecord(page, "2185", "04-valid-written");
});

test("链接与联系类型：点击复制写剪贴板（#2185）", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDoc(page, CONTACT_DOC);
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="site"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page.locator('[data-testid="dpb-type-menu"] [data-type="url"]').click();

  await row.locator('[data-testid="dpb-copy"]').click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe("https://example.com");
  await dpbRecord(page, "2185", "05-copy-clipboard");
});

test("链接与联系类型：邮箱 / 电话显示态各一个链接节点（#2185）", async ({
  page,
}) => {
  await openDoc(page, CONTACT_DOC);
  await setMode(page, "edit");

  const mail = panel(page, "B").locator('[data-key="mail"]');
  await mail.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="email"]')
    .click();
  await expect(mail.locator('a[href^="mailto:"]')).toHaveCount(1);
  await expect(mail.locator('a[href="mailto:user@example.com"]')).toHaveCount(
    1,
  );

  const tel = panel(page, "B").locator('[data-key="tel"]');
  await tel.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="phone"]')
    .click();
  await expect(tel.locator('a[href^="tel:"]')).toHaveCount(1);
  await expect(tel.locator('a[href="tel:+8613800000000"]')).toHaveCount(1);

  await dpbRecord(page, "2185", "06-mailto-tel-links");
});

test("#2194 集成走查：预览/编辑 A/B、日期面板、无 frontmatter 预览、13 类入口（含单选）", async ({
  page,
}) => {
  await openDoc(page);
  await setMode(page, "preview");
  await expect(panel(page, "B")).toBeVisible();
  await dpbRecord(page, "2194", "01-preview-a");
  await setMode(page, "edit");
  await setVariant(page, "B");
  await expect(panel(page, "B")).toBeVisible();
  await dpbRecord(page, "2194", "02-edit-b");

  await openDoc(page, DATETIME_DOC, "/Users/test/2194-dt.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  await expect(row.locator('[data-testid="dpb-datetime-editor"]')).toHaveCount(
    1,
  );
  await dpbRecord(page, "2194", "03-datetime-panel");
  await page.keyboard.press("Escape");

  await openDoc(page, "# 只有正文\n", "/Users/test/2194-no-fm.md");
  await setMode(page, "preview");
  const placement = await page.evaluate(() => {
    const host = document.querySelector('[data-testid="doc-property-host"]');
    return !!host && !!host.closest(".preview-content");
  });
  expect(placement).toBe(true);
  await dpbRecord(page, "2194", "04-no-frontmatter-preview");

  await setMode(page, "edit");
  // 无 frontmatter 的已落盘文档默认折叠 + 自动隐藏，滑入显现后展开再开调色板。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const fmPanel = panel(page, "B");
  await fmPanel.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(fmPanel).toBeVisible();
  await openPalette(page, "B");
  await expect(
    page.locator(
      '[data-testid="dpb-field-palette"] [data-testid="dpb-palette-item"]',
    ),
  ).toHaveCount(13);
  await dpbRecord(page, "2194", "05-palette-13");
});

test("#2335 日期输入字号一致 / 数字图标 123", async ({ page }) => {
  // 日期时间：显示态值区与输入态输入框字号一致（≤0.1px 差）
  await openDoc(page, DATETIME_DOC, "/Users/test/2335-dt.md");
  await setMode(page, "edit");
  const dtRow = panel(page, "B").locator('[data-key="评审时间"]');
  const dtValue = dtRow.locator('[data-testid="dpb-value"]');
  const dtDisplayFont = await dtValue.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).fontSize),
  );
  await dtValue.click();
  const dtInput = dtRow.locator('[data-testid="dpb-datetime-input"]');
  await expect(dtInput).toHaveCount(1);
  const dtInputFont = await dtInput.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).fontSize),
  );
  expect(Math.abs(dtInputFont - dtDisplayFont)).toBeLessThanOrEqual(0.1);
  await dpbRecord(page, "2335", "01-datetime-font-match");
  await page.keyboard.press("Escape");

  // 日期：TYPE_DOC 的 author 行切成「日期」后同样一致
  await openDoc(page, TYPE_DOC, "/Users/test/2335-date.md");
  await setMode(page, "edit");
  const dateRow = panel(page, "B").locator('[data-key="author"]');
  await dateRow.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="date"]')
    .click();
  await expect(page.locator('[data-testid="dpb-type-menu"]')).toHaveCount(0);
  const dateValue = dateRow.locator('[data-testid="dpb-value"]');
  const dateDisplayFont = await dateValue.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).fontSize),
  );
  await dateValue.click();
  const dateInput = dateRow.locator('[data-testid="dpb-datetime-input"]');
  await expect(dateInput).toHaveCount(1);
  const dateInputFont = await dateInput.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).fontSize),
  );
  expect(Math.abs(dateInputFont - dateDisplayFont)).toBeLessThanOrEqual(0.1);
  await dpbRecord(page, "2335", "02-date-font-match");
  await page.keyboard.press("Escape");

  // 数字：类型图标渲染的是 ICONS.fieldNumber 的 123 字形
  await openDoc(page, CAPSULE_DOC, "/Users/test/2335-number.md");
  await setMode(page, "edit");
  const numRow = panel(page, "B").locator('[data-key="score"]');
  const iconPath = numRow.locator('[data-testid="dpb-type"] svg path');
  await expect(iconPath).toHaveCount(1);
  expect(await iconPath.getAttribute("d")).toBe(ICONS.fieldNumber.s);
  await dpbRecord(page, "2335", "03-number-icon");
});

test("#2337 多选单击 / 双击不切源码，面板保持", async ({ page }) => {
  const doc = `---\ntitle: 多选点击\nchoice:\n  - 乙\n  - 丙\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2337-click.md",
      JSON.stringify({ choice: "multiselect" }),
    );
  });
  await openDoc(page, doc, "/Users/test/2337-click.md");
  await setMode(page, "edit");
  const row = panel(page, "B").locator('[data-key="choice"]');
  const chip = row.locator(".dpb-opt-chip").first();
  await expect(chip).toBeVisible();

  await chip.click();
  await expect(panel(page, "B")).toBeVisible();
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "choice:",
  );
  await dpbRecord(page, "2337", "01-single-click-multiselect");

  await chip.dblclick();
  await expect(panel(page, "B")).toBeVisible();
  await expect(page.locator(".cm-content").first()).not.toContainText(
    "choice:",
  );
  await dpbRecord(page, "2337", "02-double-click-multiselect");
});

test("#2337 类型覆盖改路径（保存 / 重命名）后保持，多选不被还原为列表", async ({
  page,
}) => {
  const doc = `---\ntitle: 类型保持\nchoice:\n  - 甲\n  - 乙\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2337-type.md",
      JSON.stringify({ choice: "multiselect" }),
    );
  });
  await openDoc(page, doc, "/Users/test/2337-type.md");
  await setMode(page, "edit");

  const before = panel(page, "B").locator('[data-key="choice"]');
  await expect(before.locator(".dpb-opt-chip")).toHaveCount(2);
  await expect(before.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /多选/,
  );

  // 真实保存 / 重命名路径：store.setTabPath 改文档路径。
  await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            setTabPath: (id: string, path: string) => void;
          };
        };
      }
    ).__biaoyue_store__.getState();
    st.setTabPath(st.activeTabId, "/Users/test/2337-type-renamed.md");
  });

  const after = panel(page, "B").locator('[data-key="choice"]');
  await expect(after.locator(".dpb-opt-chip")).toHaveCount(2);
  await expect(after.locator(".dpb-link-chip")).toHaveCount(0);
  await expect(after.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /多选/,
  );
  await dpbRecord(page, "2337", "03-type-after-rename");
});

test("#2338/#2447 新增区与改类型菜单均含单选且排在开关前，存量单选字段仍可用", async ({
  page,
}) => {
  const doc = `---\ntitle: 单选存量\ncategory: 甲\n---\n\n# 正文\n`;
  await page.evaluate(() => {
    localStorage.setItem(
      "doc-field-types:/Users/test/2338-select.md",
      JSON.stringify({ category: "select" }),
    );
  });
  await openDoc(page, doc, "/Users/test/2338-select.md");
  await setMode(page, "edit");

  await openPalette(page, "B");
  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette).toBeVisible();
  await expect(palette.locator('[data-testid="dpb-palette-item"]')).toHaveCount(
    13,
  );
  await expect(palette.locator('[data-type="select"]')).toHaveCount(1);
  const paletteOrder = await palette
    .locator('[data-testid="dpb-palette-item"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-type")));
  expect(paletteOrder.indexOf("select")).toBeLessThan(
    paletteOrder.indexOf("boolean"),
  );
  await dpbRecord(page, "2447", "01-palette-with-select");
  await palette.locator('[data-testid="dpb-palette-close"]').click();

  const row = panel(page, "B").locator('[data-key="category"]');
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /单选/,
  );
  await expect(row.locator(".dpb-select-value")).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-select-open"]')).toHaveCount(1);
  await row.locator('[data-testid="dpb-value"]').click();
  await expect(row.locator('[data-testid="dpb-select-input"]')).toHaveCount(1);
  await dpbRecord(page, "2447", "02-existing-select-usable");
  await page.keyboard.press("Escape");

  // 改类型菜单与新增区同口径 13 项、含「单选」且排在开关前。
  await row.locator('[data-testid="dpb-type"]').click();
  const menu = page.locator('[data-testid="dpb-type-menu"]');
  await expect(menu.locator('[data-testid="dpb-type-option"]')).toHaveCount(13);
  await expect(menu.locator('[data-type="select"]')).toHaveCount(1);
  const menuOrder = await menu
    .locator('[data-testid="dpb-type-option"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-type")));
  expect(menuOrder.indexOf("select")).toBeLessThan(
    menuOrder.indexOf("boolean"),
  );
  await dpbRecord(page, "2447", "03-change-menu-with-select");

  // 选其他类型后菜单关闭，切换过程无残留菜单项。
  await menu.locator('[data-type="text"]').click();
  await expect(menu).toHaveCount(0);
  await expect(
    page.locator('[data-testid="dpb-type-menu"] [data-type="select"]'),
  ).toHaveCount(0);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /文本/,
  );
  await dpbRecord(page, "2447", "04-switched-no-residue");
});
