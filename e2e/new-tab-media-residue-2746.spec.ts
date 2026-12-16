import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * #2746 新建文档页签后，上一文档的内嵌视频浮层不得残留。
 *
 * 根因：预览态内嵌视频占位用 `createRoot(slot)` 挂 React root；切页签时
 * `dangerouslySetInnerHTML` 换 HTML 移除旧 slot DOM，但 root 不随 DOM 移除
 * 自动卸载，`MediaPreviewRegistrar` 的 cleanup（`mediaPlayer.minimize`）
 * 不跑 → 媒体源保持可见 → 浮层残留到新文档。
 *
 * 契约：新建页签后 `[data-media-pane]` 覆盖层不可见（无可见播放器画面）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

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
        body: TINY_MP4,
      });
    } catch {
      /* 已取消的请求忽略 */
    }
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  docPath: string,
  content: string,
  mode: "edit" | "preview",
): Promise<void> {
  await page.evaluate(
    ({ docPath, content, mode }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(docPath, content, docPath.split("/").pop() ?? "");
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { docPath, content, mode },
  );
}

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

/** 覆盖层是否可见：存在且 left ≠ -99999（屏外）。 */
async function visibleOverlayCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    return Array.from(
      document.querySelectorAll<HTMLElement>("[data-media-pane]"),
    ).filter((el) => {
      const left = parseFloat(el.style.left || "0");
      return left > -99999;
    }).length;
  });
}

test("[#2746] 预览态内嵌视频后新建页签：浮层不残留、属性区是新文档", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2746/doc.md",
    `---\ntitle: 中汽文档\n---\n\n![clip](assets/clip.mp4)\n\n正文\n`,
    "preview",
  );
  // 预览态内嵌视频挂常驻播放器。
  await expect(
    page.locator("[data-media-pane] .art-video-player").first(),
  ).toBeVisible({ timeout: 10000 });
  expect(await visibleOverlayCount(page)).toBe(1);

  await newDoc(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });

  // 新文档无媒体源：覆盖层全部屏外（无可见画面）。
  await expect
    .poll(async () => visibleOverlayCount(page), { timeout: 5000 })
    .toBe(0);

  // 属性区是新文档：只有托管日期，没有中汽文档的 title 字段。
  const keys = await page.evaluate(() => {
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
    const id = s.activeTabId;
    return id ? s.tabs[id].content : "";
  });
  expect(keys).not.toContain("中汽文档");
  expect(keys).not.toContain("title:");
});
