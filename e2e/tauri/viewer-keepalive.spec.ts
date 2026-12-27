import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #3115 查看器页签 keep-alive（真实浏览器 DOM）。
 * 切走再切回同一页签：查看器 DOM 节点保持同一引用（未重建/未重载/未重新解码），
 * 非活动页签 display:none，关闭页签才释放。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3115");
mkdirSync(ART, { recursive: true });

interface StoreWindow {
  __biaoyue_openFile__: (p: string, c: string, t: string) => void;
  __biaoyue_store__: {
    getState: () => {
      tabs: Record<string, { id: string; path: string | null }>;
      switchTab: (id: string) => void;
      closeTab: (id: string) => void;
      setScene: (s: string) => void;
    };
  };
  __keepAliveNode__?: Element | null;
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (window as unknown as StoreWindow).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

async function openFile(
  page: Page,
  filePath: string,
  content = "",
): Promise<string> {
  return page.evaluate(
    ([p, c]) => {
      const w = window as unknown as StoreWindow;
      w.__biaoyue_openFile__(p, c, p.split("/").pop() ?? p);
      const st = w.__biaoyue_store__.getState();
      const tab = Object.values(st.tabs).find((t) => t.path === p);
      return tab?.id ?? "";
    },
    [filePath, content],
  );
}

async function switchTab(page: Page, id: string): Promise<void> {
  await page.evaluate((tabId) => {
    (window as unknown as StoreWindow).__biaoyue_store__
      .getState()
      .switchTab(tabId);
  }, id);
}

async function closeTab(page: Page, id: string): Promise<void> {
  await page.evaluate((tabId) => {
    (window as unknown as StoreWindow).__biaoyue_store__
      .getState()
      .closeTab(tabId);
  }, id);
}

function keepAlive(page: Page, id: string) {
  return page.locator(`[data-keep-alive-tab="${id}"]`);
}

test("markdown 切页签保持同一查看器 DOM 节点（不重算）", async ({ page }) => {
  await boot(page);
  const idA = await openFile(page, "/Users/test/ka-a.md", "# 甲\n\n正文甲");
  const idB = await openFile(page, "/Users/test/ka-b.md", "# 乙\n\n正文乙");

  // 先访问 A，再访问 B：两者都应常驻，B 活动 / A 隐藏。
  await switchTab(page, idA);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  await page.evaluate(() => {
    const w = window as unknown as StoreWindow;
    w.__keepAliveNode__ = document.querySelector(
      '[data-keep-alive-tab][data-keep-alive-active="true"] .preview-prose',
    );
  });
  await switchTab(page, idB);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  const hiddenDisplay = await keepAlive(page, idA).evaluate(
    (el) => getComputedStyle(el).display,
  );
  expect(hiddenDisplay).toBe("none");
  await page.screenshot({ path: path.join(ART, "01-keepalive-hidden.png") });

  await switchTab(page, idA);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  const same = await page.evaluate(() => {
    const w = window as unknown as StoreWindow;
    const now = document.querySelector(
      '[data-keep-alive-tab][data-keep-alive-active="true"] .preview-prose',
    );
    return now !== null && now === w.__keepAliveNode__;
  });
  expect(same).toBe(true);
  await expect(keepAlive(page, idB)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  await page.screenshot({ path: path.join(ART, "02-keepalive-restored.png") });

  // 关闭 B → 常驻壳释放。
  await closeTab(page, idB);
  await expect(keepAlive(page, idB)).toHaveCount(0);
  await expect(keepAlive(page, idA)).toHaveCount(1);
});

test("docx 查看器切走再切回不重建（同一 viewer 节点）", async ({ page }) => {
  await boot(page);
  const idDocx = await openFile(page, "/Users/test/ka-docx.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
    { timeout: 20000 },
  );
  const idMd = await openFile(page, "/Users/test/ka-other.md", "# 其他");
  await page.evaluate((tabId) => {
    (window as unknown as StoreWindow).__keepAliveNode__ =
      document.querySelector(
        `[data-keep-alive-tab="${tabId}"] [data-testid="docx-viewer"]`,
      );
  }, idDocx);

  await switchTab(page, idMd);
  await expect(keepAlive(page, idDocx)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  await expect(page.getByTestId("docx-viewer")).toHaveCount(1);

  await switchTab(page, idDocx);
  await expect(keepAlive(page, idDocx)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  const same = await page.evaluate((tabId) => {
    const w = window as unknown as StoreWindow;
    const now = document.querySelector(
      `[data-keep-alive-tab="${tabId}"] [data-testid="docx-viewer"]`,
    );
    return now !== null && now === w.__keepAliveNode__;
  }, idDocx);
  expect(same).toBe(true);
  await page.screenshot({ path: path.join(ART, "03-docx-keepalive.png") });
});

test("图片查看器切走再切回复用同一 img 节点；HTML iframe 不重载", async ({
  page,
}) => {
  await boot(page);
  const idImg = await openFile(page, "/Users/test/ka-pic.png");
  const img = page.getByTestId("image-preview-img");
  await expect(img).toHaveCount(1);
  const idHtml = await openFile(
    page,
    "/Users/test/ka-page.html",
    "<!DOCTYPE html><html><body><p>keep-alive html</p></body></html>",
  );
  const frame = page
    .locator('[data-testid="pane-idle"] iframe, iframe')
    .first();
  await expect(frame).toHaveCount(1, { timeout: 10000 });
  // #3192：非活动图片层按需卸载原图释放 35MP 位图，切回重挂；常驻的是查看器壳，
  // 不是原图 img 节点。记录壳节点（keep-alive 层）作同一性断言。
  await page.evaluate(
    (tabId) => {
      (window as unknown as StoreWindow).__keepAliveNode__ = document.querySelector(
        `[data-keep-alive-tab="${tabId}"] [data-testid="image-preview-scroll"]`,
      );
    },
    idImg,
  );

  await switchTab(page, idImg);
  await expect(keepAlive(page, idImg)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  const sameShell = await page.evaluate(() => {
    const w = window as unknown as StoreWindow;
    return (
      document.querySelector(
        '[data-testid="image-preview-scroll"]',
      ) === w.__keepAliveNode__
    );
  });
  expect(sameShell).toBe(true);

  // 图片页签活动时，HTML 页签帧仍在 DOM（隐藏未卸载）。
  await expect(keepAlive(page, idHtml)).toHaveCount(1);
  await expect(keepAlive(page, idHtml)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  await page.screenshot({
    path: path.join(ART, "04-image-html-keepalive.png"),
  });
});

test("docx 切走后暂停后续分片挂载，切回只预取下一片，滚动再补齐（#3156/#3203 视口驱动）", async ({
  page,
}) => {
  const slices = Array.from({ length: 10 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_docx_stream_manifest_override__ = s;
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_docx_stream_slice_delay_ms__ = 120;
  }, slices);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (window as unknown as StoreWindow).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
  const idDocx = await openFile(page, "/Users/test/ka-pause.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
    { timeout: 20000 },
  );
  const sliceCount = () =>
    page.locator('[data-docx-layer] .docx-slice[data-slice]').count();
  // 打开只预取片 1（片 0 首帧 + 下一片），不后台全量。
  await expect.poll(sliceCount, { timeout: 8000 }).toBe(2);

  // 切到其它页签：后台分片停住（不再后台续挂）。
  const idMd = await openFile(page, "/Users/test/ka-pause-other.md", "# 别处");
  await expect(keepAlive(page, idDocx)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  await page.waitForTimeout(300);
  const paused = await sliceCount();
  expect(paused).toBe(2);
  await page.waitForTimeout(700);
  expect(await sliceCount()).toBe(paused);
  await page.screenshot({
    path: path.join(ART, "05-docx-paused-background.png"),
  });

  // 切回：只预取下一片（恰好多挂 1 片，不是全部）。
  await switchTab(page, idDocx);
  await expect.poll(sliceCount, { timeout: 8000 }).toBe(paused + 1);
  await page.waitForTimeout(600);
  expect(await sliceCount()).toBe(paused + 1);

  // 滚动近底才继续逐片补齐（视口驱动）。
  for (let expected = paused + 2; expected <= paused + 3; expected += 1) {
    await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>(".docx-body");
      let cur: HTMLElement | null = body?.parentElement ?? null;
      while (cur) {
        if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
          cur.scrollTop = cur.scrollHeight;
          cur.dispatchEvent(new Event("scroll"));
          return;
        }
        cur = cur.parentElement;
      }
    });
    await expect.poll(sliceCount, { timeout: 8000 }).toBe(expected);
  }
  // 同时确保 md 页签仍在（keep-alive 未受损）。
  await expect(keepAlive(page, idMd)).toHaveCount(1);
});

test("docx 不被 LRU 挤出（切多个查看器页签后仍常驻不重载）", async ({
  page,
}) => {
  await boot(page);
  const idDocx = await openFile(page, "/Users/test/ka-pin.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
    { timeout: 20000 },
  );
  // 记录 docx 层与 viewer 节点身份（重挂会换节点）。
  await page.evaluate(
    (tabId) => {
      const w = window as unknown as StoreWindow;
      w.__keepAliveNode__ = document.querySelector(
        `[data-keep-alive-tab="${tabId}"] [data-testid="docx-viewer"]`,
      );
    },
    idDocx,
  );

  // 再访问 4 个查看器页签：超过每面板 4 个上限，LRU 必须挤掉最旧的非 docx，
  // docx 保持常驻（#3199：docx 重挂 = 19 万节点重建 + 回首页）。
  const others: string[] = [];
  others.push(
    await openFile(page, "/Users/test/ka-pin-1.md", "# 一"),
    await openFile(page, "/Users/test/ka-pin-2.md", "# 二"),
    await openFile(page, "/Users/test/ka-pin-3.md", "# 三"),
    await openFile(page, "/Users/test/ka-pin-4.md", "# 四"),
  );
  for (const id of others) {
    await switchTab(page, id);
    await expect(keepAlive(page, id)).toHaveCount(1);
  }

  await switchTab(page, idDocx);
  await expect(keepAlive(page, idDocx)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  const same = await page.evaluate((tabId) => {
    const w = window as unknown as StoreWindow;
    const now = document.querySelector(
      `[data-keep-alive-tab="${tabId}"] [data-testid="docx-viewer"]`,
    );
    return now !== null && now === w.__keepAliveNode__;
  }, idDocx);
  expect(same).toBe(true);
  await page.screenshot({ path: path.join(ART, "06-docx-lru-pin.png") });
});

test("图片层也不被 LRU 挤出（切多个 md 页签后图片层节点同一）", async ({
  page,
}) => {
  await boot(page);
  const idImg = await openFile(page, "/Users/test/ka-pin-pic.png");
  await expect(
    page.getByTestId("image-preview-scroll"),
  ).toBeVisible({ timeout: 15000 });
  await page.evaluate(
    (tabId) => {
      const w = window as unknown as StoreWindow;
      w.__keepAliveNode__ = document.querySelector(
        `[data-keep-alive-tab="${tabId}"] [data-testid="image-preview-scroll"]`,
      );
    },
    idImg,
  );

  // 再访问 4 个 md 查看器页签：超过每面板 4 个上限。#3201：图片层与 docx 一样
  // 免 LRU 淘汰（重挂 = 占位 + 预览/全图解码窗口），应挤掉最旧的 md 预览。
  const others: string[] = [];
  others.push(
    await openFile(page, "/Users/test/ka-pin-pic-1.md", "# 一"),
    await openFile(page, "/Users/test/ka-pin-pic-2.md", "# 二"),
    await openFile(page, "/Users/test/ka-pin-pic-3.md", "# 三"),
    await openFile(page, "/Users/test/ka-pin-pic-4.md", "# 四"),
  );
  for (const id of others) {
    await switchTab(page, id);
    await expect(keepAlive(page, id)).toHaveCount(1);
  }

  await switchTab(page, idImg);
  await expect(keepAlive(page, idImg)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  const same = await page.evaluate((tabId) => {
    const w = window as unknown as StoreWindow;
    const now = document.querySelector(
      `[data-keep-alive-tab="${tabId}"] [data-testid="image-preview-scroll"]`,
    );
    return now !== null && now === w.__keepAliveNode__;
  }, idImg);
  expect(same).toBe(true);
  await page.screenshot({ path: path.join(ART, "07-image-lru-pin.png") });
});

test("md 页签轮番切换各自保留滚动位置（#3205 每次激活都恢复）", async ({
  page,
}) => {
  await boot(page);
  const tall = `# 长文\n\n${"这一段用于验证切走再切回仍停在原处。\n\n".repeat(400)}`;
  const idA = await openFile(page, "/Users/test/ka-scroll-a.md", tall);
  // 等 A 的预览正文渲染出来（此时 A 活动）。
  await expect(
    keepAlive(page, idA).locator(".preview-prose"),
  ).not.toHaveCount(0, { timeout: 15000 });

  // A 仍在活动态时滚到中部：程序设 scrollTop + 派发 scroll，走 200ms 防抖写 store。
  // 必须在切走前滚——A 一旦 display:none，容器高度塌陷，设 scrollTop 会被钳 0。
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".content-scroll");
    if (!el) throw new Error("content-scroll 未布局");
    el.scrollTop = 1500;
    el.dispatchEvent(new Event("scroll"));
  });
  const readSaved = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __biaoyue_store__: {
              getState: () => {
                scrollPositions: Record<
                  string,
                  { scrollPos: number; contentHeight: number }
                >;
              };
            };
          }
        ).__biaoyue_store__.getState().scrollPositions[
          "/Users/test/ka-scroll-a.md"
        ]?.scrollPos ?? 0,
    );
  await expect.poll(readSaved, { timeout: 3000 }).toBeGreaterThan(1000);
  const saved = await readSaved();

  const idB = await openFile(page, "/Users/test/ka-scroll-b.md", "# 短\n\n正文");

  // 切到 B 再切回 A：旧实现（每页签只恢复一次）会停在顶部。
  await switchTab(page, idB);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );
  await switchTab(page, idA);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  // restoreScrollWhenReady 等容器高度落定，轮询到恢复完成。
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.querySelector<HTMLElement>(".content-scroll")?.scrollTop ??
            0,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThan(1000);
  const restored = await page.evaluate(
    () => document.querySelector<HTMLElement>(".content-scroll")?.scrollTop ?? 0,
  );
  expect(Math.abs(restored - saved)).toBeLessThanOrEqual(50);
  await page.screenshot({ path: path.join(ART, "08-md-scroll-restore.png") });
});

test("md → 图片 → md 仍恢复滚动位置（#3209）", async ({ page }) => {
  await boot(page);
  const tall = `# 长文\n\n${"这一段用于验证被图片页签隔开后仍停在原处。\n\n".repeat(400)}`;
  const idA = await openFile(page, "/Users/test/ka-img-cycle-a.md", tall);
  await expect(
    keepAlive(page, idA).locator(".preview-prose"),
  ).not.toHaveCount(0, { timeout: 15000 });

  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".content-scroll");
    if (!el) throw new Error("content-scroll 未布局");
    el.scrollTop = 1500;
    el.dispatchEvent(new Event("scroll"));
  });
  const readSaved = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __biaoyue_store__: {
              getState: () => {
                scrollPositions: Record<
                  string,
                  { scrollPos: number; contentHeight: number }
                >;
              };
            };
          }
        ).__biaoyue_store__.getState().scrollPositions[
          "/Users/test/ka-img-cycle-a.md"
        ]?.scrollPos ?? 0,
    );
  await expect.poll(readSaved, { timeout: 3000 }).toBeGreaterThan(1000);
  const saved = await readSaved();

  // 打开图片页签并切过去：其激活让共享容器塌陷钳 0。
  const idImg = await openFile(page, "/Users/test/ka-img-cycle.png");
  await expect(
    page.getByTestId("image-preview-scroll"),
  ).toBeVisible({ timeout: 15000 });
  await switchTab(page, idImg);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "false",
  );

  // 切回 A：必须重新恢复（旧守卫因记录未随图片激活更新而误判同页签 → 顶部）。
  await switchTab(page, idA);
  await expect(keepAlive(page, idA)).toHaveAttribute(
    "data-keep-alive-active",
    "true",
  );
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.querySelector<HTMLElement>(".content-scroll")?.scrollTop ??
            0,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThan(1000);
  const restored = await page.evaluate(
    () => document.querySelector<HTMLElement>(".content-scroll")?.scrollTop ?? 0,
  );
  expect(Math.abs(restored - saved)).toBeLessThanOrEqual(50);
  await page.screenshot({ path: path.join(ART, "11-md-img-md-restore.png") });
});

test("两个 docx 轮番切换各自保留滚动位置（#3207 每面板常驻上限 2）", async ({
  page,
}) => {
  await boot(page);
  const idA = await openFile(page, "/Users/test/ka-docx-a.docx");
  await expect(
    page.locator(`[data-docx-layer="${idA}"]`).getByTestId("docx-viewer-content"),
  ).toContainText("Sample Fidelity Document", { timeout: 20000 });
  const idB = await openFile(page, "/Users/test/ka-docx-b.docx");
  await expect(
    page.locator(`[data-docx-layer="${idB}"]`).getByTestId("docx-viewer-content"),
  ).toContainText("Sample Fidelity Document", { timeout: 20000 });
  // 两个 docx 各有独立专用层，同时挂载。
  await expect(page.locator("[data-docx-layer]")).toHaveCount(2);
  await expect(page.locator(`[data-docx-layer="${idA}"]`)).toHaveCount(1);
  await expect(page.locator(`[data-docx-layer="${idB}"]`)).toHaveCount(1);

  const scrollLayer = (id: string, ratio: number) =>
    page.evaluate(
      ([tabId, r]) => {
        const el = document.querySelector<HTMLElement>(
          `[data-docx-layer="${tabId}"]`,
        );
        if (!el) throw new Error(`docx 层缺失: ${tabId}`);
        // 滚到层可滚动区间的给定比例（夹具高度小，绝对值会被钳）。
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = Math.round(max * r);
        el.dispatchEvent(new Event("scroll"));
      },
      [id, ratio] as const,
    );

  const layerTop = (id: string) =>
    page.evaluate(
      (tabId) =>
        document.querySelector<HTMLElement>(`[data-docx-layer="${tabId}"]`)
          ?.scrollTop ?? -1,
      id,
    );

  // A 活动时滚到中部，等防抖写 store。
  await switchTab(page, idA);
  await expect(
    page.locator(`[data-docx-layer="${idA}"]`),
  ).toHaveAttribute("data-keep-alive-active", "true");
  await scrollLayer(idA, 0.8);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __biaoyue_store__: {
                  getState: () => {
                    scrollPositions: Record<
                      string,
                      { scrollPos: number; contentHeight: number }
                    >;
                  };
                };
              }
            ).__biaoyue_store__.getState().scrollPositions[
              "/Users/test/ka-docx-a.docx"
            ]?.scrollPos ?? 0,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThan(100);
  const topA = await layerTop(idA);

  // 切到 B 滚到另一处，再切回 A：A 的层应仍在原处（未被 B 的层挤掉重挂）。
  await switchTab(page, idB);
  await scrollLayer(idB, 0.4);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                __biaoyue_store__: {
                  getState: () => {
                    scrollPositions: Record<
                      string,
                      { scrollPos: number; contentHeight: number }
                    >;
                  };
                };
              }
            ).__biaoyue_store__.getState().scrollPositions[
              "/Users/test/ka-docx-b.docx"
            ]?.scrollPos ?? 0,
        ),
      { timeout: 3000 },
    )
    .toBeGreaterThan(50);

  await switchTab(page, idA);
  await expect
    .poll(() => layerTop(idA), { timeout: 3000 })
    .toBe(topA);
  // 两层仍在（#3207 修复前会互相淘汰 → 只剩 1 层）。
  await expect(page.locator("[data-docx-layer]")).toHaveCount(2);

  await switchTab(page, idB);
  const topB = await layerTop(idB);
  expect(topB).toBeGreaterThan(50);
  await expect(page.locator("[data-docx-layer]")).toHaveCount(2);
  await page.screenshot({ path: path.join(ART, "09-docx-two-layers.png") });
});

test("防抖保存不覆盖新页签位置（#3207 竞态回归）", async ({ page }) => {
  await boot(page);
  const tall = `# 长文\n\n${"这一段用于验证切页签后旧定时器不覆盖新页签位置。\n\n".repeat(
    400,
  )}`;
  const idA = await openFile(page, "/Users/test/ka-race-a.md", tall);
  await expect(
    keepAlive(page, idA).locator(".preview-prose"),
  ).not.toHaveCount(0, { timeout: 15000 });

  const readSaved = (p: string) =>
    page.evaluate(
      (path) =>
        (
          window as unknown as {
            __biaoyue_store__: {
              getState: () => {
                scrollPositions: Record<
                  string,
                  { scrollPos: number; contentHeight: number }
                >;
              };
            };
          }
        ).__biaoyue_store__.getState().scrollPositions[path]?.scrollPos ?? 0,
      p,
    );

  // A 活动时滚到中部，等防抖把 A 的位置落盘（与 #3205 同口径）。
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".content-scroll");
    if (!el) throw new Error("content-scroll 未布局");
    el.scrollTop = 2000;
    el.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(() => readSaved("/Users/test/ka-race-a.md"), {
    timeout: 3000,
  }).toBeGreaterThan(1500);

  // 切到 B 再切回 A：A 的保存值必须仍是自己事件时快照的 ~2000，
  // 不得被「新页签 id + 旧容器钳 0 位置」覆盖。
  const idB = await openFile(page, "/Users/test/ka-race-b.md", "# 短\n\n正文");
  await switchTab(page, idB);
  await page.waitForTimeout(400);
  const savedA = await readSaved("/Users/test/ka-race-a.md");
  expect(savedA).toBeGreaterThan(1500);
  // B 的位置不应被写成 A 的值（旧实现会把 A 的定时器写到 B 上）。
  const savedB = await readSaved("/Users/test/ka-race-b.md");
  expect(savedB).toBe(0);
  await page.screenshot({ path: path.join(ART, "10-race-no-clobber.png") });
});
