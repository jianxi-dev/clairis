import { test, expect, type Page } from "@playwright/test";

const ARTIFACTS = ".artifacts/217";
const ARTIFACTS_1049 = ".artifacts/1049";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOTKEY = `${MOD}+Shift+Space`;

const EDIT_DOC = "这是编辑态的正文段落，用来验证选区胶囊的改写翻译润色动作。";
const PREVIEW_DOC =
  "# 标题\n\n这是阅读态的正文段落，用来验证选区胶囊的复制解释翻译动作。";

async function bootstrap(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  path: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    ({ p, c }) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        c,
        p.split("/").pop(),
      );
    },
    { p: path, c: content },
  );
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode(m);
    w.__biaoyue_editor_store__.getState().setConfig({
      selectionToolbar: "roulette",
    });
  }, mode);
}

/** 确定性选区：在容器内取一个足够长的文本节点，按字符偏移选中一段。 */
async function selectRange(
  page: Page,
  selector: string,
  start: number,
  end: number,
): Promise<void> {
  await page.evaluate(
    ({ sel, s, e }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`容器不存在：${sel}`);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text | null;
      while (node && (node.textContent?.length ?? 0) < e) {
        node = walker.nextNode() as Text | null;
      }
      if (!node) throw new Error("没有足够长的文本节点");
      const range = document.createRange();
      range.setStart(node, s);
      range.setEnd(node, e);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    },
    { sel: selector, s: start, e: end },
  );
}

/** 真实指针拖拽选区，返回释放点坐标。 */
async function dragSelect(
  page: Page,
  selector: string,
): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`找不到可测量的元素：${selector}`);
  const y = box.y + box.height / 2;
  const endX = box.x + Math.min(box.width - 4, 140);
  await page.mouse.move(box.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(endX, y, { steps: 12 });
  await page.mouse.up();
  return { x: endX, y };
}

/** 沿段落第一行拖到右缘，返回释放点坐标（用于右缘钳制）。 */
async function dragFirstLineToRightEdge(
  page: Page,
  selector: string,
): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`找不到可测量的元素：${selector}`);
  const y = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`容器不存在：${sel}`);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode() as Text | null;
    if (!node) throw new Error("没有文本节点");
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = Array.from(range.getClientRects());
    if (rects.length === 0) throw new Error("没有行矩形");
    const first = rects[0];
    return first.top + first.height / 2;
  }, selector);
  const endX = box.x + box.width - 4;
  await page.mouse.move(box.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(endX, y, { steps: 12 });
  await page.mouse.up();
  return { x: endX, y };
}

function pill(page: Page) {
  return page.locator("[data-selection-pill]");
}

/** 选中文字后按开关快捷键召唤轮盘；hub 形态双击圆心切整盘。 */
async function openMdWheel(page: Page, selector: string, start = 0, end = 6) {
  await selectRange(page, selector, start, end);
  await page.keyboard.press(HOTKEY);
  const wheel = page.locator('[data-testid="selection-roulette"]');
  await expect(wheel).toBeVisible({ timeout: 3000 });
  if ((await wheel.getAttribute("data-form")) === "hub") {
    await wheel.locator('[data-testid="roulette-center"]').dblclick();
  }
  return wheel;
}

async function pillLabels(page: Page): Promise<string[]> {
  return (await pill(page).locator("button").allInnerTexts()).map((t) =>
    t.trim(),
  );
}

test.describe("选区胶囊双模式", () => {
  test.beforeEach(async ({ page }) => {
    await bootstrap(page);
  });

  test("编辑态不出胶囊：AI 三动作归轮盘", async ({ page }) => {
    await openDoc(page, "/tmp/pill-edit.md", EDIT_DOC);
    await setMode(page, "edit");
    await page.locator(".cm-content").waitFor({ state: "visible" });

    await openMdWheel(page, ".cm-content");
    await expect(pill(page)).toHaveCount(0);
    expect(await pillLabels(page)).toEqual([]);
  });

  test("阅读态选区出胶囊：复制/解释/翻译", async ({ page }) => {
    await openDoc(page, "/tmp/pill-preview.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible({ timeout: 5000 });
    expect(await pill(page).getAttribute("data-selection-pill-mode")).toBe(
      "preview",
    );
    expect(await pillLabels(page)).toEqual(["复制", "解释", "翻译"]);
  });

  test("真实拖拽也能唤出胶囊", async ({ page }) => {
    await openDoc(page, "/tmp/pill-drag.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await dragSelect(page, ".preview-content p");
    await expect(pill(page)).toBeVisible({ timeout: 5000 });
    expect(await pill(page).getAttribute("data-selection-pill-mode")).toBe(
      "preview",
    );
  });

  test("阅读态复制写剪贴板并关闭胶囊", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openDoc(page, "/tmp/pill-copy.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    const selected = await page.evaluate(
      () => window.getSelection()?.toString() ?? "",
    );
    expect(selected.length).toBeGreaterThan(0);

    await pill(page).getByRole("button", { name: "复制" }).click();
    await expect(pill(page)).toHaveCount(0);

    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(selected);
  });

  test("阅读态解释打开 AI 浮层并预填选区文本", async ({ page }) => {
    await openDoc(page, "/tmp/pill-explain.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    const selected = await page.evaluate(
      () => window.getSelection()?.toString() ?? "",
    );

    await pill(page).getByRole("button", { name: "解释" }).click();
    await expect(pill(page)).toHaveCount(0);
    await expect(page.locator("[data-ai-overlay]")).toBeVisible();
    await expect(page.locator("[data-ai-input]")).toHaveValue(
      new RegExp(selected.slice(0, 4)),
    );
  });

  test("阅读态翻译打开 AI 浮层并预填选区文本", async ({ page }) => {
    await openDoc(page, "/tmp/pill-translate.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();

    await pill(page).getByRole("button", { name: "翻译" }).click();
    await expect(pill(page)).toHaveCount(0);
    await expect(page.locator("[data-ai-overlay]")).toBeVisible();
    await expect(page.locator("[data-ai-input]")).not.toHaveValue("");
  });

  test("胶囊形状统一：选区胶囊、文件类型 chip、活跃页签圆角一致", async ({
    page,
  }) => {
    await openDoc(page, "/tmp/pill-shape.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await page.locator('[data-testid="rail-edge"]').click();
    await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();

    const radii = await page.evaluate(() => {
      const pillEl = document.querySelector<HTMLElement>(
        "[data-selection-pill]",
      );
      const chip = document.querySelector<HTMLElement>(
        "[data-testid='rail-chip']",
      );
      const tab = document.querySelector<HTMLElement>("[data-tab-id]");
      return {
        pill: pillEl ? getComputedStyle(pillEl).borderRadius : null,
        chip: chip ? getComputedStyle(chip).borderRadius : null,
        tab: tab ? getComputedStyle(tab).borderRadius : null,
      };
    });

    expect(radii.pill).not.toBeNull();
    expect(radii.chip).not.toBeNull();
    expect(radii.tab).not.toBeNull();
    expect(radii.pill).toBe(radii.chip);
    expect(radii.pill).toBe(radii.tab);
    await page.screenshot({ path: `${ARTIFACTS}/03-capsule-unification.png` });
  });

  test("取消选区后无残留：Escape / 点击 / 滚动", async ({ page }) => {
    const longDoc =
      "# 标题\n\n" +
      "这是阅读态的正文段落，用来验证选区胶囊的无残留行为。".repeat(150);
    await openDoc(page, "/tmp/pill-residue.md", longDoc);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pill(page)).toHaveCount(0);
    await page.screenshot({ path: `${ARTIFACTS}/04-no-residue.png` });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    await page.locator("[data-tab-id]").first().click();
    await expect(pill(page)).toHaveCount(0);

    await page.evaluate(() => {
      const w = window as unknown as Record<string, number>;
      w.__selSeen = 0;
      document.addEventListener("selectionchange", () => {
        w.__selSeen += 1;
      });
    });
    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    // 等待原生 selectionchange 落定：它可能在滚动之后才派发，把刚被滚动
    // 隐藏的胶囊重新唤出（串跑偶发超时的根因）。
    await page.waitForFunction(
      () => (window as unknown as Record<string, number>).__selSeen >= 2,
      null,
      { timeout: 5000 },
    );
    // 滚动发生在 .preview-content 的外层 overflow-y:auto 容器（自身不滚动），
    // 用 scrollTop 制造真实位移触发 scroll 事件；无可滚动祖先时显式跳过，
    // 避免静默 no-op（断言语义不变：滚动仍须触发胶囊隐藏）。
    const scrolled = await page.evaluate(() => {
      let node: HTMLElement | null = document.querySelector(".preview-content");
      while (node) {
        if (node.scrollHeight > node.clientHeight + 1) {
          const max = node.scrollHeight - node.clientHeight;
          const start = node.scrollTop;
          node.scrollTop = start === 0 ? max : 0;
          return node.scrollTop !== start;
        }
        node = node.parentElement;
      }
      return false;
    });
    test.skip(!scrolled, "预览区没有可滚动祖先，无法触发真实滚动");
    await expect(pill(page)).toHaveCount(0, { timeout: 5000 });
  });

  test("深浅色主题下分别截图", async ({ page }) => {
    await openDoc(page, "/tmp/pill-theme.md", EDIT_DOC);
    await setMode(page, "edit");
    await page.locator(".cm-content").waitFor({ state: "visible" });
    await openMdWheel(page, ".cm-content");
    await expect(pill(page)).toHaveCount(0);
    await page.screenshot({
      path: `${ARTIFACTS}/01-editor-roulette-light.png`,
    });

    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: `${ARTIFACTS}/05-editor-roulette-dark.png` });
    await page.evaluate(() =>
      document.documentElement.classList.remove("dark"),
    );

    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });
    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible();
    await page.screenshot({ path: `${ARTIFACTS}/02-reading-pill-light.png` });

    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: `${ARTIFACTS}/06-reading-pill-dark.png` });
  });
});

test.describe("选区胶囊定位：鼠标落点 + 视口钳制（#1049）", () => {
  test.beforeEach(async ({ page }) => {
    await bootstrap(page);
  });

  test("01 指针落点：胶囊中心对齐鼠标释放点", async ({ page }) => {
    await openDoc(page, "/tmp/pill-1049-anchor.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    const release = await dragSelect(page, ".preview-content p");
    await expect(pill(page)).toBeVisible({ timeout: 5000 });

    const pillRect = await pill(page).boundingBox();
    expect(pillRect, "胶囊未渲染").toBeTruthy();
    const centerX = pillRect!.x + pillRect!.width / 2;
    expect(Math.abs(centerX - release.x)).toBeLessThanOrEqual(4);
    await page.screenshot({ path: `${ARTIFACTS_1049}/01-pointer-anchored.png` });
  });

  test("02 无指针回落：胶囊中心对齐选区中心", async ({ page }) => {
    await openDoc(page, "/tmp/pill-1049-center.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible({ timeout: 5000 });

    const sel = await page.evaluate(() => {
      const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      return { left: r.left, width: r.width };
    });
    const centerX = sel.left + sel.width / 2;
    const pillRect = await pill(page).boundingBox();
    const pillCenterX = pillRect!.x + pillRect!.width / 2;
    expect(Math.abs(pillCenterX - centerX)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: `${ARTIFACTS_1049}/02-center-fallback.png` });
  });

  test("03 右缘钳制：右缘不越视口、左缘不回穿", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await openDoc(page, "/tmp/pill-1049-clamp.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    const release = await dragFirstLineToRightEdge(page, ".preview-content p");
    await expect(pill(page)).toBeVisible({ timeout: 5000 });

    const vw = await page.evaluate(() => window.innerWidth);
    const pillRect = await pill(page).boundingBox();
    expect(pillRect!.x).toBeGreaterThanOrEqual(-0.5);
    expect(pillRect!.x + pillRect!.width).toBeLessThanOrEqual(vw + 0.5);
    expect(release.x + pillRect!.width / 2).toBeGreaterThan(vw);
    // 锚点落在右缘外：钳制必须真的生效（右缘贴住视口右边界）。
    expect(pillRect!.x + pillRect!.width).toBeGreaterThanOrEqual(vw - 1);
    await page.screenshot({ path: `${ARTIFACTS_1049}/03-right-edge-clamped.png` });
  });

  test("04 纵向：胶囊下缘在选区上缘之上", async ({ page }) => {
    await openDoc(page, "/tmp/pill-1049-vertical.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);
    await expect(pill(page)).toBeVisible({ timeout: 5000 });

    const selTop = await page.evaluate(
      () => window.getSelection()!.getRangeAt(0).getBoundingClientRect().top,
    );
    const pillRect = await pill(page).boundingBox();
    expect(pillRect!.y + pillRect!.height).toBeLessThanOrEqual(selTop + 0.5);
    await page.screenshot({
      path: `${ARTIFACTS_1049}/04-vertical-above-selection.png`,
    });
  });
});

test.describe("选区工具条显示时机：拖选完成后再显示（#1049 / batch23 A-3.1..A-3.3）", () => {
  test.beforeEach(async ({ page }) => {
    await bootstrap(page);
  });

  /** 按下并拖动，不松手；返回计划释放点坐标。 */
  async function pressAndDrag(
    page: Page,
    selector: string,
  ): Promise<{ x: number; y: number }> {
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error(`找不到可测量的元素：${selector}`);
    const y = box.y + box.height / 2;
    const endX = box.x + Math.min(box.width - 4, 140);
    await page.mouse.move(box.x + 4, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps: 12 });
    return { x: endX, y };
  }

  test("A-3.1/A-3.2/A-3.3 拖选中不出现，松开后出现且中心对齐落点", async ({
    page,
  }) => {
    await openDoc(page, "/tmp/pill-1049-timing.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    const release = await pressAndDrag(page, ".preview-content p");
    // 先确认拖选确实已产生非折叠选区（排除时序侥幸），再断言胶囊为 0。
    await page.waitForFunction(
      () => (window.getSelection()?.toString().trim().length ?? 0) > 0,
      null,
      { timeout: 5000 },
    );
    await expect(pill(page)).toHaveCount(0);

    await page.mouse.up();
    await expect(pill(page)).toBeVisible({ timeout: 5000 });
    const pillRect = await pill(page).boundingBox();
    expect(pillRect, "胶囊未渲染").toBeTruthy();
    const centerX = pillRect!.x + pillRect!.width / 2;
    expect(Math.abs(centerX - release.x)).toBeLessThanOrEqual(4);
  });

  test("无指针选区仍出胶囊：键盘/脚本路径回落选区中心", async ({ page }) => {
    await openDoc(page, "/tmp/pill-1049-keyboard.md", PREVIEW_DOC);
    await setMode(page, "preview");
    await page.locator(".preview-content").waitFor({ state: "visible" });

    await selectRange(page, ".preview-content p", 0, 6);

    await expect(pill(page)).toBeVisible({ timeout: 5000 });
    const sel = await page.evaluate(() => {
      const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
      return { left: r.left, width: r.width };
    });
    const centerX = sel.left + sel.width / 2;
    const pillRect = await pill(page).boundingBox();
    const pillCenterX = pillRect!.x + pillRect!.width / 2;
    expect(Math.abs(pillCenterX - centerX)).toBeLessThanOrEqual(2);
  });
});
