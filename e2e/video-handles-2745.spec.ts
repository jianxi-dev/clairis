import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2745 点击选中后 8 把手稳定显示，直到点击外部；悬停不出把手。
 *
 * 修复前 document pointermove 按块 rect 判定「指针是否还在块上」，而把手
 * 外探块缘 5px（`resizeHandles.ts`），指针一移到把手上即被判「离开块」清掉
 * 选中 → 真机「鼠标稍移即消失」。修复后指针在把手上不清除。
 */

const OUT = ".artifacts/r4-video";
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

async function openDoc(
  page: Page,
  content: string,
  mode: "edit" | "preview",
  name: string,
): Promise<void> {
  await page.evaluate(
    ({ content, mode, name }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(`/tmp/r4/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
}

/** 点击占位非中心位置：命中画面但不落进中心 80×80 的 .art-state（否则会播放）。 */
async function clickWidgetToSelect(page: Page, widget: ReturnType<Page["locator"]>): Promise<void> {
  const box = (await widget.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
}

test("[#2745] 点击选中后把手稳定：指针移到把手不消失，点击外部才清除", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>){width=738}\n\n正文\n", "edit", "handles");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const handles = page.locator(".cm-media-resize-layer .cm-image-handle");
  const box = (await widget.boundingBox())!;

  // 悬停不出把手。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  await expect(handles).toHaveCount(0);

  // 点击选中出 8 把手。
  await clickWidgetToSelect(page, widget);
  await expect(handles).toHaveCount(8);
  await expect(widget).toHaveAttribute("data-selected", "true");

  // 指针移到 e 把手（块外缘）→ 把手保持。
  const e = page.locator('.cm-media-resize-layer [data-handle="e"]');
  const eb = (await e.boundingBox())!;
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2, {
    steps: 4,
  });
  await expect(handles).toHaveCount(8);
  await expect(widget).toHaveAttribute("data-selected", "true");

  // 指针移到把手稍外（块外）→ 仍保持（把手热区外缘）。
  await page.mouse.move(eb.x + eb.width + 6, eb.y + eb.height / 2, {
    steps: 4,
  });
  await expect(handles).toHaveCount(8);

  // 点击文档其他区域 → 清除选中、把手卸载。
  await page.locator(".cm-content").click({ position: { x: 20, y: 40 } });
  await page.mouse.move(20, 700, { steps: 3 });
  await expect(widget).toHaveAttribute("data-selected", "false");
  await expect(handles).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "handles-cleared-outside.png") });
});
