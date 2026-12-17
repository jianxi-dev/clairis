import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2743 预览态切换到编辑态：视频覆盖层与占位对齐，不漂移。
 *
 * 预览态与编辑态对同一视频块共用同一 mediaKey（`paneId@from`），切换时播放器
 * 实例复用、rect 连续；修复前预览源 key=paneId、编辑源 key=paneId@from，切换
 * 时旧播放器卸载、新播放器首帧 slot 未布局 → 覆盖层停在旧 rect / 屏外，真机
 * 表现为「视频画面漂移、浮层错位压住正文」。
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
  // 预览态是占位内联播放器（无 overlay 宿主）；编辑态走 [data-media-pane] 覆盖层。
  await page
    .locator(
      mode === "preview"
        ? ".preview-media-slot .art-video-player"
        : "[data-media-pane] .art-video-player",
    )
    .first()
    .waitFor({ timeout: 10000 });
}

/** 覆盖层与占位的 rect 差（取较大边）。 */
async function delta(page: Page, slotSelector: string): Promise<number> {
  return page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(sel);
    if (!host || !slot) return -1;
    const h = host.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    if (s.width === 0 || h.width === 0) return -1;
    return Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top));
  }, slotSelector);
}

test("[#2743] 预览态切编辑态：覆盖层与占位对齐（|Δ|≤1px）", async ({
  page,
}) => {
  await boot(page);
  const before = Array.from(
    { length: 30 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 30 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const doc = `${before}\n\n![clip](<assets/clip.mp4>){width=738}\n\n${after}\n`;

  await openDoc(page, doc, "preview", "switch-prev");
  const prevSlot = ".preview-content .preview-media-slot[data-media-slot]";
  await expect(page.locator(prevSlot)).toHaveCount(1);
  // 预览内联：无 overlay 宿主；占位自身按 {width=738} 显示、播放器在占位内。
  expect((await page.locator(prevSlot).boundingBox())?.width ?? 0).toBeGreaterThan(700);
  expect(await page.evaluate(() => !!document.querySelector("[data-media-pane]"))).toBe(false);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  const editSlot = '.cm-media-widget[data-media-kind="video"]';
  // 视频块在长文档中段，切到编辑态后需滚进视口 CM6 才建占位。
  await page.evaluate(() => {
    const view = (
      document.querySelector(".cm-content") as unknown as {
        cmTile: {
          view: {
            state: { doc: { toString(): string } };
            lineBlockAt(f: number): { top: number };
            scrollDOM: HTMLElement;
          };
        };
      }
    ).cmTile.view;
    const text = view.state.doc.toString();
    const idx = text.indexOf(".mp4");
    if (idx >= 0) {
      const from = view.state.doc.lineAt(idx).from;
      view.scrollDOM.scrollTop = Math.max(
        0,
        view.lineBlockAt(from).top - view.scrollDOM.clientHeight / 2,
      );
    }
  });
  await page.locator(editSlot).waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);

  const dEdit = await delta(page, editSlot);
  expect(dEdit).toBeGreaterThanOrEqual(0);
  expect(dEdit).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(OUT, "switch-to-edit.png") });

  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(prevSlot).waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  await expect(page.locator(prevSlot)).toBeVisible();
  expect((await page.locator(prevSlot).boundingBox())?.width ?? 0).toBeGreaterThan(700);
  // 切回预览后编辑态覆盖层不得残留可见：不存在或已移出视口。
  const backHost = await page.evaluate(() => {
    const h = document.querySelector<HTMLElement>("[data-media-pane]");
    if (!h) return "none";
    const r = h.getBoundingClientRect();
    return h.style.left === "-99999px" || r.width === 0 || r.right <= 0
      ? "offscreen"
      : "visible";
  });
  expect(["none", "offscreen"]).toContain(backHost);
  await page.screenshot({ path: path.join(OUT, "switch-back-preview.png") });
});

test("[#2743] 切模式时视频块在视口外：覆盖层不得沿用旧模式 rect", async ({
  page,
}) => {
  await boot(page);
  const before = Array.from(
    { length: 30 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 30 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const doc = `${before}\n\n![clip](<assets/clip.mp4>){width=738}\n\n${after}\n`;

  // 预览态：视频块滚出视口（占位仍在 DOM，但覆盖层已定位）。
  await openDoc(page, doc, "preview", "switch-out");
  const prevSlot = ".preview-content .preview-media-slot[data-media-slot]";
  await expect(page.locator(prevSlot)).toHaveCount(1);
  await page.locator(".content-scroll").evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.waitForTimeout(400);

  // 切编辑态：视频块在视口外，CM6 不建占位 → 覆盖层必须移出视口，
  // 不得停在预览态 rect（#2743 真机「画面漂移、浮层错位压住正文」）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
  // 占位在视口外（CM6 未建 widget）→ 不得有可见的覆盖层停在预览态 rect：
  // 宿主不存在，或已移出视口（left -99999 / 零宽）。
  const outHost = await page.evaluate(() => {
    const h = document.querySelector<HTMLElement>("[data-media-pane]");
    if (!h) return "none";
    const r = h.getBoundingClientRect();
    return h.style.left === "-99999px" || r.width === 0 ? "offscreen" : `left=${h.style.left},w=${r.width}`;
  });
  expect(["none", "offscreen"]).toContain(outHost);
  await page.screenshot({ path: path.join(OUT, "switch-out-offscreen.png") });
});
