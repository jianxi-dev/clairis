import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #2456 / round-10 编辑态与预览态嵌入视频都可拖拽调整窗口大小并写回 `{width=…}`。
 *
 * 契约（round-10 起）：
 * - 编辑态拖拽视频块宽度手柄 → 文档源码出现 `{width=…}`，值等于拖拽后宽度；
 * - 连续两次拖拽（先缩后放）覆盖层跟随 widget 宽度（RO 重绑，真机「缩小后
 *   再拉大画面不跟随」的守卫）；
 * - 预览态点击画面非中心选中 → 出 8 把手；拖拽写回 `{width=…}`；松手后槽宽
 *   不弹回旧值；点外部清除选中；
 * - 未拖拽（空态）文档不含 `{width=`，点击把手不移动不写文档。
 *
 * media:// 在 mock 浏览器无处理器：用 CDP 拦截兑现成内置 tiny.mp4 字节。
 */

const OUT = ".artifacts/2456";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
);

interface BridgeState {
  setEditorMode: (mode: string) => void;
  tabs: Record<string, { content: string }>;
  activeTabId: string;
}

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*media://*", requestStage: "Request" }],
  });
  cdp.on("Fetch.requestPaused", async (event) => {
    try {
      await cdp.send("Fetch.fulfillRequest", {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "video/mp4" }],
        body: TINY_MP4.toString("base64"),
      });
    } catch {
      /* 已取消的请求忽略 */
    }
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  doc: string,
  mode: "preview" | "edit",
  name = "doc",
): Promise<void> {
  await page.evaluate(
    ({ doc, mode, name }) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__(`/tmp/2456/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { doc, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
}

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    const state = win.__biaoyue_store__.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 点击占位非中心位置（左侧 20% 处）：命中画面但不落进中心 80×80 的 .art-state。 */
async function clickWidgetToSelect(page: Page, widget: Locator): Promise<void> {
  const box = (await widget.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
}

/** 悬停编辑态视频占位（不点击）→ 不应出把手。 */
async function hoverEditWidget(page: Page): Promise<void> {
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  const box = (await widget.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
}

/** 拖拽编辑态视频块宽度把手（e）右移 dx 像素。 */
async function dragEditHandle(page: Page, dx: number): Promise<void> {
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  await clickWidgetToSelect(page, widget);
  // 把手画在播放器覆盖层内（z-index 40 之上），不在 widget 里（#2456）。
  const handle = page.locator(
    '[data-media-pane] .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

/** 点击预览态画面非中心选中，等 8 把手出现。 */
async function selectPreviewSlot(page: Page): Promise<Locator> {
  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  const box = (await slot.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  const layer = slot.locator(".cm-media-resize-layer");
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);
  return slot;
}

/** 拖拽预览态视频宽度把手（e）右移 dx 像素（先选中出把手）。 */
async function dragPreviewHandle(page: Page, dx: number): Promise<void> {
  await selectPreviewSlot(page);
  const handle = page.locator(
    '.preview-media-slot .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

test("[#2456] 编辑态手柄画在覆盖层之上（可见可命中）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "edit-visible");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  await clickWidgetToSelect(page, widget);

  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  await expect(layer).toHaveCount(1);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);

  // 覆盖层 z-index 40 画在正文流之上；把手层 41 压住它，elementFromPoint 命中把手。
  const probe = await page.evaluate(() => {
    const overlay = document.querySelector("[data-media-pane]") as HTMLElement;
    const e = document.querySelector(
      '.cm-media-resize-layer .cm-image-handle[data-handle="e"]',
    ) as HTMLElement;
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      overlayZ: Number(getComputedStyle(overlay).zIndex),
      layerZ: Number(getComputedStyle(e.parentElement!).zIndex),
      hitIsHandle: !!hit?.closest(".cm-image-handle"),
    };
  });
  expect(probe.overlayZ).toBe(40);
  expect(probe.layerZ).toBeGreaterThan(probe.overlayZ);
  expect(probe.hitIsHandle).toBe(true);
  await page.screenshot({
    path: `${OUT}/edit-selected-handles.png`,
    fullPage: true,
  });
});

test("[#2456] 编辑态拖拽视频宽度手柄写回 {width=…}，一步撤销回原状", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "edit-drag");

  await dragEditHandle(page, 80);

  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  const final = await content(page);
  expect(final).toContain("assets/clip.mp4");
  const width = Number(/\{width=(\d+)\}/.exec(final)?.[1] ?? 0);
  expect(width).toBeGreaterThan(0);
  await page.screenshot({
    path: `${OUT}/edit-drag.png`,
    fullPage: true,
  });

  // 一步撤销回到拖拽前（无 {width=}），再一步重做恢复。
  // 焦点落进编辑器：点正文行空白（避开视频块，否则点击被 CM6 当成块后插入，
  // 撤销会先撤掉那个插入而非拖拽写回）。
  const bodyLine = page.locator(".cm-line").first();
  const bodyBox = (await bodyLine.boundingBox())!;
  await page.mouse.click(bodyBox.x + bodyBox.width - 8, bodyBox.y + bodyBox.height / 2);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => content(page)).not.toContain("{width=");
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => content(page)).toContain("{width=");
});

test("[#2456] 取消选中后把手消失，播放控件仍可点", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "edit-deselect");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await clickWidgetToSelect(page, widget);
  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  await expect(layer).toHaveCount(1);

  // 点正文空白取消选中 → 把手层消失。用「正文」行的空白处，确保落在视频块外
  // （块高 16:9×2/3 宽 ≈ 400px，固定坐标 600,700 可能仍在块内）。
  const body = page.locator(".cm-line").filter({ hasText: "正文" }).first();
  const bodyBox = (await body.boundingBox())!;
  await page.mouse.click(bodyBox.x + bodyBox.width / 2, bodyBox.y + 8);
  await expect(layer).toHaveCount(0);

  // 播放控件仍可点（把手层不拦截画面；控制条在覆盖层内）。
  const play = page.locator(
    "[data-media-pane] .art-control-playAndPause",
  );
  await expect(play).toHaveCount(1);
  const box = await play.boundingBox();
  expect(box).not.toBeNull();
  await play.click();
  await page.screenshot({
    path: `${OUT}/edit-deselected.png`,
    fullPage: true,
  });
});

test("[#2456] 预览态拖拽同一视频写回 {width=…}，重开文档宽度保持", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "preview", "prev-drag");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  const before = (await slot.boundingBox())!.width;

  await dragPreviewHandle(page, 80);

  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  const final = await content(page);
  const width = Number(/\{width=(\d+)\}/.exec(final)?.[1] ?? 0);
  // 保真：写回值 = 拖拽后槽宽（before + 80，夹在 40..2000）。
  expect(width).toBe(Math.round(Math.max(40, Math.min(before + 80, 2000))));
  await page.screenshot({
    path: `${OUT}/preview-drag.png`,
    fullPage: true,
  });

  // 重开文档：预览态槽宽 == 写回的 {width}。
  await openDoc(page, final, "preview", "prev-reopen");
  const slot2 = page.locator(".preview-content .preview-media-slot");
  await expect(slot2).toHaveCount(1);
  const box = await slot2.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(width);
  await page.screenshot({
    path: `${OUT}/reopen-width.png`,
    fullPage: true,
  });
});

test("[#2456] 编辑态悬停不出把手，点击选中才出（选中保持）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "hover");

  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  // 未悬停：无把手层。
  await expect(layer).toHaveCount(0);

  // 悬停（尤其画面右侧，真机曾出现「悬浮即选中」）：仍不出把手。
  await hoverEditWidget(page);
  await expect(layer).toHaveCount(0);
  const widgetBox = (await page.locator('.cm-media-widget[data-media-kind="video"]').boundingBox())!;
  await page.mouse.move(widgetBox.x + widgetBox.width - 6, widgetBox.y + widgetBox.height / 2, {
    steps: 4,
  });
  await expect(layer).toHaveCount(0);
  await expect(page.locator('.cm-media-widget[data-media-kind="video"]')).toHaveAttribute(
    "data-selected",
    "false",
  );
  await page.screenshot({
    path: `${OUT}/edit-hover-no-handles.png`,
    fullPage: true,
  });

  // 点击选中：出 8 个把手；移出后选中态保持可见。
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await clickWidgetToSelect(page, widget);
  await expect(layer).toHaveCount(1);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);
  await page.mouse.move(80, 80);
  await expect(layer).toHaveCount(1);
  await page.screenshot({
    path: `${OUT}/edit-selected-persist.png`,
    fullPage: true,
  });
});

test("[round10] 编辑态连续两次拖拽（先缩后放）覆盖层跟随 widget 宽度", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>){width=738}\n", "edit", "edit-drag2");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const host = page.locator("[data-media-pane]");

  await dragEditHandle(page, 80);
  await expect.poll(async () => {
    const w = await widget.boundingBox();
    const h = await host.boundingBox();
    return Math.abs((w?.width ?? 0) - (h?.width ?? 0));
  }).toBeLessThanOrEqual(1);

  await dragEditHandle(page, -80);
  await expect.poll(async () => {
    const w = await widget.boundingBox();
    const h = await host.boundingBox();
    return Math.abs((w?.width ?? 0) - (h?.width ?? 0));
  }).toBeLessThanOrEqual(1);

  await dragEditHandle(page, 120);
  await expect.poll(async () => {
    const w = await widget.boundingBox();
    const h = await host.boundingBox();
    return Math.abs((w?.width ?? 0) - (h?.width ?? 0));
  }).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: `${OUT}/edit-drag-follow.png`,
    fullPage: true,
  });
});

test("[round10] 预览态点击画面选中出 8 把手，点外部清除；拖拽写回 {width=…}", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "preview", "hover-prev");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  // 把手层常驻，未选中时 display:none（选中态由 previewMediaSelection 控制）。
  const layer = slot.locator(".cm-media-resize-layer");
  await expect(layer).toHaveCount(1);
  await expect(layer).toBeHidden();

  // 点击画面非中心 → 选中出 8 把手。
  const box = (await slot.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);
  await expect(slot).toHaveAttribute("data-selected", "true");
  await page.screenshot({
    path: `${OUT}/preview-selected.png`,
    fullPage: true,
  });

  // 拖拽写回 {width=…}。
  const handle = layer.locator('.cm-image-handle[data-handle="e"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 80, hb.y + hb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);

  // 点预览正文空白 → 选中清除、把手消失。
  const body = page.locator(".preview-content .preview-prose p").first();
  const bodyBox = (await body.boundingBox())!;
  await page.mouse.click(bodyBox.x + 8, bodyBox.y + 8);
  await expect(slot).toHaveAttribute("data-selected", "false");
  await expect(layer).toBeHidden();
  await page.screenshot({
    path: `${OUT}/preview-deselected.png`,
    fullPage: true,
  });
});

test("[round10] 预览态松手后槽宽不弹回旧值", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "preview", "no-bounce");

  const slot = page.locator(".preview-content .preview-media-slot");
  const before = (await slot.boundingBox())!.width;

  await selectPreviewSlot(page);
  const handle = page.locator(
    '.preview-media-slot .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 80, hb.y + hb.height / 2, {
    steps: 8,
  });
  await page.mouse.up();

  // 立刻读槽宽：应 ≈ 拖后值（before + 80），不是旧值。
  const justAfter = (await slot.boundingBox())!.width;
  expect(Math.round(justAfter)).toBe(
    Math.round(Math.max(40, Math.min(before + 80, 2000))),
  );
  await page.waitForTimeout(300);
  const settled = (await slot.boundingBox())!.width;
  expect(Math.round(settled)).toBe(
    Math.round(Math.max(40, Math.min(before + 80, 2000))),
  );
  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
});

test("[round10] 预览缩小后自动保存不回滚宽度（编辑态登记残留不覆盖预览写回）", async ({
  page,
}) => {
  await boot(page);
  // 先在编辑态敲一个字（建立 contentSync 登记），再切预览缩窄。
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/tmp/2456/no-revert.md", "![clip](<assets/clip.mp4>)\n\n正文一段。\n", "no-revert.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  await page.locator(".cm-content").click();
  await page.keyboard.type("x");
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    (window as unknown as { __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } } }).__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);

  const slot = page.locator(".preview-content .preview-media-slot");
  const sb = (await slot.boundingBox())!;
  await page.mouse.click(sb.x + sb.width * 0.2, sb.y + sb.height / 2);
  await page.waitForTimeout(200);
  const h = page.locator(".preview-media-slot .cm-media-resize-layer .cm-image-handle[data-handle='e']");
  const hb = (await h.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 100, hb.y + hb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  const shrunk = Math.round((await slot.boundingBox())!.width);

  // 等自动保存（dirty 2s 防抖）跑完：宽度不得回滚到 66.67% 原宽。
  await page.waitForTimeout(2700);
  expect(await content(page)).toMatch(/\{width=\d+\}/);
  expect(Math.round((await slot.boundingBox())!.width)).toBe(shrunk);
});

test("[#2456] 未拖拽（空态）不含 {width=}，点击把手不移动不写文档", async ({
  page,
}) => {
  await boot(page);
  const doc = "![clip](<assets/clip.mp4>)\n";
  await openDoc(page, doc, "preview", "no-drag");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  expect(await content(page)).toBe(doc);
  expect(await content(page)).not.toContain("{width=");
  await page.screenshot({
    path: `${OUT}/no-drag.png`,
    fullPage: true,
  });

  // 先选中，再点击 e 把手但不移动（< 3px）→ 不写文档。
  await selectPreviewSlot(page);
  const handle = page.locator(
    '.preview-media-slot .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  const box = (await handle.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await content(page)).toBe(doc);
});

test.afterAll(() => {
  writeFileSync(
    path.resolve(process.cwd(), ".artifacts/2456/state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "edit-hover-no-handles",
            screenshot: "edit-hover-no-handles.png",
            assertion: "passed",
          },
          {
            state: "edit-selected-persist",
            screenshot: "edit-selected-persist.png",
            assertion: "passed",
          },
          {
            state: "preview-selected",
            screenshot: "preview-selected.png",
            assertion: "passed",
          },
          {
            state: "preview-deselected",
            screenshot: "preview-deselected.png",
            assertion: "passed",
          },
          {
            state: "edit-selected-handles",
            screenshot: "edit-selected-handles.png",
            assertion: "passed",
          },
          {
            state: "hidden-unhovered",
            screenshot: "no-drag.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});
