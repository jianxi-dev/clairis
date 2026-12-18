// #2814 编辑态拖动分栏：装饰块百叶窗式闪烁（WKWebView 逐 tile 重绘）。
// v2：拖动期把 .cm-content 冻结在激活瞬间宽度（正文零 reflow、零重绘），
// 纸面锚定左缘；过渡关闭保留为兜底。松手恢复宽度，内容一次性重排。
import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "../helpers/png";

const IMG = makePngDataUrl(1200, 800, [120, 140, 160]);

async function boot(page: Page, md: string) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    (
      window as unknown as Record<string, any>
    ).__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/fb2814/fb2814.md", body, "fb2814.md");
    w.__biaoyue_store__.getState().setEditorMode("edit");
  }, md);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("编辑态拖动分栏时装饰过渡关闭，松手恢复", async ({ page }) => {
  const md = [
    "![img](assets/img.png){width=719 height=427}",
    "",
    "| 表头 | 表头 |",
    "| --- | --- |",
    "| 单元 | 单元 |",
    "",
    "> [!note] 标注标题",
    "> 标注内容",
  ].join("\n");
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, md);
  await page.getByTestId("pane-menu-button").click();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  await page.waitForFunction(() => {
    const imgs = Array.from(
      document.querySelectorAll(".cm-image-widget img"),
    ) as HTMLImageElement[];
    return (
      imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0)
    );
  });

  const readTransition = () =>
    page.evaluate(() => {
      const pane = (
        Array.from(document.querySelectorAll("[data-pane-id]")) as HTMLElement[]
      ).find((p) => p.querySelector(".cm-image-widget"));
      const el = pane?.querySelector<HTMLElement>(".cm-image-widget");
      if (!el) return null;
      return {
        resizing: document.documentElement.dataset.paneResizing ?? null,
        transition: getComputedStyle(el).transition,
        animation: getComputedStyle(el).animationName,
      };
    });

  const readFreeze = () =>
    page.evaluate(() => {
      const pane = (
        Array.from(document.querySelectorAll("[data-pane-id]")) as HTMLElement[]
      ).find((p) => p.querySelector(".cm-image-widget"));
      const content = pane?.querySelector<HTMLElement>(".cm-content");
      if (!pane || !content) return null;
      return {
        frozen: content.dataset.paneFrozen ?? null,
        inlineWidth: content.style.width,
        inlineBoxSizing: content.style.boxSizing,
        flex: content.style.flex,
        flexGrow: getComputedStyle(content).flexGrow,
        flexShrink: getComputedStyle(content).flexShrink,
        paneWidth: Math.round(pane.getBoundingClientRect().width),
        contentWidth: Math.round(content.getBoundingClientRect().width),
        marginInline: getComputedStyle(content).marginInline,
        transform: getComputedStyle(content).transform,
      };
    });

  const before = await readTransition();
  expect(before).not.toBeNull();
  expect(before!.resizing).toBeNull();
  // 非拖动态应保留静态过渡（不为 none），证明我们只做拖动期定向关闭。
  expect(before!.transition).not.toBe("none");
  const beforeFreeze = await readFreeze();
  expect(beforeFreeze).not.toBeNull();
  expect(beforeFreeze!.frozen).toBeNull();
  expect(beforeFreeze!.inlineWidth).toBe("");

  const divider = page.locator('[data-testid="pane-divider"]').first();
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // 位移超过 DRAG_ACTIVATE_PX 后才会进入拖动态。
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2);
  await page.waitForTimeout(80);
  const during = await readTransition();
  expect(during).not.toBeNull();
  expect(during!.resizing).toBe("true");
  expect(during!.transition).toBe("none");
  expect(during!.animation).toBe("none");
  const duringFreeze = await readFreeze();
  expect(duringFreeze).not.toBeNull();
  // v2：拖动期纸面冻结——内联锁宽生效，纸面宽不随格宽变化，锚定左缘。
  expect(duringFreeze!.frozen).toBe("1");
  expect(duringFreeze!.inlineWidth).not.toBe("");
  expect(duringFreeze!.inlineBoxSizing).toBe("border-box");
  expect(duringFreeze!.marginInline).toBe("0px");
  // v3：拖动期纸面提升为独立合成层，主层重画不波及内容纹理。
  expect(duringFreeze!.transform).toBe("matrix(1, 0, 0, 1, 0, 0)");
  // v6：CM6 base 的 flex-grow:2 会把内联 width 当 flex-basis 拉伸——冻结必须
  // 同时关掉 flex（flex:none），内联宽度才是最终宽度。Chromium 会把
  // flex:none + width 序列化成 "0 0 <width>px"，故用 computed 值判定。
  expect(duringFreeze!.flexGrow).toBe("0");
  expect(duringFreeze!.flexShrink).toBe("0");
  const frozenWidth = duringFreeze!.contentWidth;
  const frozenInline = duringFreeze!.inlineWidth;
  // v5：块把手定位冻结——拖动期不再逐帧重定位（layout thrashing 主因）。
  const readHandle = () =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".cm-block-handle");
      if (!el) return null;
      return { top: el.style.top, left: el.style.left };
    });
  const handleBefore = await readHandle();

  // 继续拖窄：格宽减小，冻结的纸面宽度必须纹丝不动（零重排的直接证据）。
  await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2);
  await page.waitForTimeout(80);
  const deeper = await readFreeze();
  expect(deeper).not.toBeNull();
  expect(deeper!.frozen).toBe("1");
  expect(deeper!.paneWidth).toBeLessThan(duringFreeze!.paneWidth);
  expect(deeper!.contentWidth).toBe(frozenWidth);
  // 内联锁定值全程不被清（flex:none 下它是唯一宽度来源）。
  expect(deeper!.inlineWidth).toBe(frozenInline);
  expect(deeper!.flexGrow).toBe("0");
  expect(deeper!.flexShrink).toBe("0");
  const handleDuring = await readHandle();
  if (handleBefore && handleDuring) {
    expect(handleDuring).toEqual(handleBefore);
  }

  await page.mouse.up();
  await page.waitForTimeout(120);
  const after = await readTransition();
  expect(after).not.toBeNull();
  expect(after!.resizing).toBeNull();
  expect(after!.transition).not.toBe("none");
  const afterFreeze = await readFreeze();
  expect(afterFreeze!.frozen).toBeNull();
  expect(afterFreeze!.inlineWidth).toBe("");
  // 松手后纸面回到跟随格宽（宽度 != 冻结值）。
  expect(afterFreeze!.contentWidth).not.toBe(frozenWidth);
});
