import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * round-6 视频交互三题回归。
 *
 * 1. 滚动抖动：覆盖层相对占位的位置漂移。滚动事件与绘制同帧，宿主若只走
 *    rAF，本帧仍画旧 top → 漂移一个滚动步长。契约：连续滚动逐帧 |Δ| ≤ 1px。
 * 2. 选中与缩放：点画面选中（描边 + 8 把手），拖 e 把手写回 {width=N}；
 *    点把手 / 点覆盖层画面不应清掉选中（把手在覆盖层里，不在 widget 内）。
 * 3. 右侧命中：块右缘之外、块行盒之内的点击命中块（不再落进行盒选中文字）。
 */

const OUT = ".artifacts/round6-video";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function installRealVideo(page: Page): Promise<void> {
  await page.addInitScript((b64) => {
    const DATA = `data:video/mp4;base64,${b64}`;
    const proto = HTMLMediaElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const desc = Object.getOwnPropertyDescriptor(proto, "src");
    if (!desc?.get || !desc.set) return;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc.get,
      set(this: HTMLMediaElement, value: string) {
        const next =
          typeof value === "string" &&
          (value.startsWith("media://") || value.startsWith("asset:"))
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
    const origSet = proto.setAttribute as (
      this: Element,
      name: string,
      value: string,
    ) => void;
    proto.setAttribute = function (name: string, value: string) {
      if (
        name === "src" &&
        typeof value === "string" &&
        (value.startsWith("media://") || value.startsWith("asset:"))
      ) {
        value = DATA;
      }
      origSet.call(this, name, value);
    } as typeof proto.setAttribute;
  }, TINY_MP4);
}

async function boot(page: Page): Promise<void> {
  await installRealVideo(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string, name: string): Promise<void> {
  await page.evaluate(
    ({ content, name }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(`/tmp/round6/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { content, name },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
}

/** 长文档：视频块夹在足够长的正文之间，滚动行程 > 2 屏。 */
function longDoc(): string {
  const before = Array.from(
    { length: 40 },
    (_, i) => `前面段落 ${i + 1}：这是一段用于撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 40 },
    (_, i) => `后面段落 ${i + 1}：这是一段用于撑开滚动行程的正文。`,
  ).join("\n\n");
  return `${before}\n\n![clip](assets/clip.mp4){width=738}\n\n${after}\n`;
}

test("[round6] 连续滚动逐帧：覆盖层与占位 |Δ| ≤ 1px（编辑态）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, longDoc(), "scroll");

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__jitter = [] as { d: number }[];
    const tick = () => {
      const host = document.querySelector<HTMLElement>("[data-media-pane]");
      const slot = document.querySelector<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      // 占位被 CM6 虚拟化回收（滚出视口）或覆盖层在屏外时无从比对，跳过。
      if (host && slot && host.style.left !== "-99999px") {
        const h = host.getBoundingClientRect();
        const s = slot.getBoundingClientRect();
        if (s.width > 0 && h.width > 0) {
          w.__jitter.push({
            d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
          });
        }
      }
      w.__jitterRaf = requestAnimationFrame(tick);
    };
    w.__jitterRaf = requestAnimationFrame(tick);
  });

  const scroller = page.locator(".cm-scroller");
  const max = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight,
  );
  // 预热：滚过行程让占位进出 DOM，最后停在中段（占位在 DOM 内）。
  await scroller.evaluate((el, m) => {
    const frames = 40;
    let i = 0;
    const step = () => {
      i += 1;
      const t = i / frames;
      const phase = t < 0.5 ? t * 2 : (1 - t) * 2;
      el.scrollTop = Math.round(phase * m);
      if (i < frames) requestAnimationFrame(step);
      else el.scrollTop = Math.round(m * 0.5);
    };
    requestAnimationFrame(step);
  }, max);
  await page.waitForTimeout(500);

  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 160);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);

  const jitter = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    cancelAnimationFrame(w.__jitterRaf as number);
    return w.__jitter as { d: number }[];
  });
  const maxDelta = jitter.length
    ? Math.max(...jitter.map((s) => s.d))
    : 0;
  console.log(
    "[round6 scroll]",
    JSON.stringify({
      frames: jitter.length,
      max: Number(maxDelta.toFixed(2)),
    }),
  );
  expect(jitter.length).toBeGreaterThan(10);
  for (const s of jitter) {
    expect(s.d).toBeLessThanOrEqual(1);
  }
});

test("[round6] 点画面选中：描边 + 8 把手；点把手 / 点覆盖层画面不清选中", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    ["第一行", "", "![clip](assets/clip.mp4){width=738}", "", "底部文字", ""].join(
      "\n",
    ),
    "select",
  );

  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  const box = (await slot.boundingBox())!;
  // 点画面非中心（左侧 20%）：中心 80×80 是 .art-state，round-10 起单击它
  // 切播放/暂停而非选中。
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.waitForTimeout(250);

  await expect(slot).toHaveAttribute("data-selected", "true");
  const layer = page.locator(".cm-media-resize-layer");
  await expect(layer).toHaveCount(1);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);

  // 点 e 把手（不拖拽）：选中保持。
  const handle = layer.locator('[data-handle="e"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.waitForTimeout(250);
  await expect(slot).toHaveAttribute("data-selected", "true");
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);

  // 点覆盖层画面（非控件区）：选中保持。
  await page.mouse.click(box.x + box.width * 0.2, box.y + 40);
  await page.waitForTimeout(250);
  await expect(slot).toHaveAttribute("data-selected", "true");

  // 点文档其他区域：取消选中。
  await page.locator(".cm-line").first().click();
  await page.waitForTimeout(250);
  await expect(slot).toHaveAttribute("data-selected", "false");
});

test("[round6] 拖 e 把手写回 {width=N} 且 widget / 覆盖层同步缩放", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    ["第一行", "", "![clip](assets/clip.mp4){width=738}", "", "底部文字", ""].join(
      "\n",
    ),
    "resize",
  );

  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  const box = (await slot.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.waitForTimeout(250);

  const handle = page.locator('.cm-media-resize-layer [data-handle="e"]');
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(hb.x + hb.width / 2 + i * 25, hb.y + hb.height / 2);
  }
  await page.mouse.up();
  await page.waitForTimeout(400);

  const width = await slot.getAttribute("data-width");
  expect(Number(width)).toBeGreaterThan(738);

  // 覆盖层与占位同宽（rect 同步）。
  const paneBox = (await page.locator("[data-media-pane]").boundingBox())!;
  expect(Math.abs(paneBox.width - Number(width!))).toBeLessThanOrEqual(1);

  // 文档已写回 {width=N}。
  const doc = await page.evaluate(() => {
    const tile = document.querySelector(".cm-content");
    const view = (tile as unknown as { cmTile: { view: { state: { doc: { toString(): string } } } } }).cmTile.view;
    return view.state.doc.toString();
  });
  expect(doc).toContain(`{width=${width}`);
});

test("[round6] 块右侧命中：点击与拖选都不选中下方文字", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    [
      "![clip](assets/clip.mp4){width=738}",
      "紧接视频下方的一行文字，点击视频右侧应选中视频而不是这行字。",
      "",
    ].join("\n"),
    "hit",
  );

  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  const box = (await slot.boundingBox())!;

  // 单击块右缘之外、块行盒之内 → 命中块。
  await page.mouse.click(box.x + box.width + 12, box.y + 20);
  await page.waitForTimeout(250);
  await expect(slot).toHaveAttribute("data-selected", "true");

  // 从块右侧起拖 → 不产生文字选区。
  await page.mouse.move(box.x + box.width + 12, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 60, box.y + box.height - 20, {
    steps: 6,
  });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const selection = await page.evaluate(
    () => window.getSelection()?.toString() ?? "",
  );
  expect(selection.trim()).toBe("");
});
