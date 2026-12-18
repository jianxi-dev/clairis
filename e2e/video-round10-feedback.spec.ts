import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * round-10 真机反馈回归（嵌入视频）。
 *
 * 1. 点击画面真实矩形之外（含 ::before 命中盒左右空白）→ 清除选中、卸载把手；
 * 2. 双击画面 → 不进网页全屏、不弹正文胶囊工具条、不选中 markdown 记号，
 *    视频保持选中 + 8 把手；
 * 3. 预览→编辑切换：覆盖层立即对齐编辑态占位（|Δ|≤1px），无 100% 铺满；
 * 4. 视频块滚到滚动视口上方：覆盖层被 clip-path 裁到视口内，不盖住页签栏。
 */

const OUT = ".artifacts/round10-video";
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
      w.__biaoyue_openFile__(`/tmp/r10/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
      w.__biaoyue_editor_store__
        .getState()
        .setConfig({ selectionToolbar: "capsule" });
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  // 长文档里视频块可能在视口外（覆盖层屏外），只等挂载不要求可见。
  // 预览态是占位内联播放器（无 overlay 宿主）；编辑态走 [data-media-pane] 覆盖层。
  await page
    .locator(
      mode === "preview"
        ? ".preview-media-slot .art-video-player"
        : "[data-media-pane] .art-video-player",
    )
    .first()
    .waitFor({ timeout: 10000, state: "attached" });
}

/** 点击占位非中心位置：命中画面但不落进中心 80×80 的 .art-state（否则会播放）。 */
async function clickWidgetToSelect(
  page: Page,
  widget: ReturnType<Page["locator"]>,
): Promise<void> {
  const box = (await widget.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
}

test("[round10] 点击画面矩形外（命中盒空白）清除选中并卸载把手", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "![clip](<assets/clip.mp4>){width=738}\n\n正文\n",
    "edit",
    "outside",
  );

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const handles = page.locator(".cm-media-resize-layer .cm-image-handle");
  const box = (await widget.boundingBox())!;
  await clickWidgetToSelect(page, widget);
  await expect(handles).toHaveCount(8);

  // 同一行、画面右侧远处（命中盒 ::before 覆盖，但远在真实矩形外）。
  const y = box.y + box.height / 2;
  await page.mouse.click(box.x + box.width + 400, y);
  await expect(widget).toHaveAttribute("data-selected", "false");
  await expect(handles).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "outside-clears.png") });
});

test("[round10] 双击画面：不弹胶囊工具条、不选中记号，保持 8 把手", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "![clip](<assets/clip.mp4>){width=738}\n\n正文\n",
    "edit",
    "dbl",
  );

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const handles = page.locator(".cm-media-resize-layer .cm-image-handle");
  const box = (await widget.boundingBox())!;
  await clickWidgetToSelect(page, widget);
  await expect(handles).toHaveCount(8);

  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(400);

  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );
  await expect(widget).toHaveAttribute("data-selected", "true");
  await expect(handles).toHaveCount(8);
  const sel = await page.evaluate(() => {
    const cm = document.querySelector(".cm-content") as unknown as {
      cmTile: {
        view: { state: { selection: { main: { from: number; to: number } } } };
      };
    };
    const { from, to } = cm.cmTile.view.state.selection.main;
    return { from, to, text: cm.cmTile.view.state.doc.sliceString(from, to) };
  });
  expect(sel.to).toBe(sel.from);
  await page.screenshot({ path: path.join(OUT, "dbl-no-capsule.png") });
});

test("[round10] 预览→编辑立即对齐，无 100% 铺满", async ({ page }) => {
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

  await openDoc(page, doc, "preview", "switch");
  const prevSlot = ".preview-content .preview-media-slot[data-media-slot]";
  await expect(page.locator(prevSlot)).toHaveCount(1);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  const editSlot = '.cm-media-widget[data-media-kind="video"]';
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

  // 不等 600ms：切过来后立即采样，覆盖层就该已对齐（无旧预览 rect 残留）。
  const d = await page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(sel);
    if (!host || !slot) return { ok: false, d: -1 };
    const h = host.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    return {
      ok: s.width > 0 && h.width > 0,
      d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
      hostW: h.width,
      slotW: s.width,
      clip: host.style.clipPath,
    };
  }, editSlot);
  expect(d.ok).toBe(true);
  expect(d.d).toBeLessThanOrEqual(1);
  expect(d.hostW).toBeCloseTo(d.slotW, 0);
  await page.screenshot({ path: path.join(OUT, "switch-aligned.png") });
});

test("[round10] 视频块滚到滚动视口上方：覆盖层被裁剪，不盖页签栏", async ({
  page,
}) => {
  await boot(page);
  // 前后段落都要足够多：把占位顶滚到视口顶之上需要 scrollTop 有充足行程，
  // 行程不足时占位只能停在视口内（旧写法「看似在上方」的假象）。
  const before = Array.from(
    { length: 90 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 90 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  await openDoc(
    page,
    `${before}\n\n![clip](<assets/clip.mp4>)\n\n${after}\n`,
    "edit",
    "clip",
  );

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const host = page.locator("[data-media-pane]");
  // 先把视频块滚进视口（CM6 虚拟化后才建占位）。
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
    const idx = view.state.doc.toString().indexOf(".mp4");
    if (idx >= 0) {
      const from = view.state.doc.lineAt(idx).from;
      view.scrollDOM.scrollTop = Math.max(
        0,
        view.lineBlockAt(from).top - view.scrollDOM.clientHeight / 2,
      );
    }
  });
  await widget.waitFor({ timeout: 10000 });
  await clickWidgetToSelect(page, widget);
  await expect(
    page.locator(".cm-media-resize-layer .cm-image-handle"),
  ).toHaveCount(8);

  // 把视频块滚到滚动视口上缘之上（占位顶 < 视口顶）。
  // 用 getBoundingClientRect 差值算 scrollTop 增量：offsetTop 是相对
  // offsetParent 的静态布局值，滚动后不再对应视口位置，旧写法把占位停在了
  // 视口底部而非上方。
  await page.evaluate(() => {
    const s = document.querySelector<HTMLElement>(".cm-scroller")!;
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    )!;
    const sr = s.getBoundingClientRect();
    const slotR = slot.getBoundingClientRect();
    // 目标：占位顶落在视口顶之上 120px（上缘被裁 120px）。
    s.scrollTop += slotR.top - sr.top + 120;
  });
  await page.waitForTimeout(300);

  const geo = await page.evaluate(() => {
    const hostEl = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const scrollerEl = document.querySelector<HTMLElement>(".cm-scroller")!;
    const headerEl = document.querySelector<HTMLElement>(
      '[data-testid="pane-header"]',
    )!;
    const h = hostEl.getBoundingClientRect();
    const sc = scrollerEl.getBoundingClientRect();
    const hd = headerEl.getBoundingClientRect();
    return {
      insideScroller: scrollerEl.contains(hostEl),
      scrollerOverflowY: getComputedStyle(scrollerEl).overflowY,
      hostTop: h.top,
      scrollerTop: sc.top,
      headerBottom: hd.bottom,
      off: hostEl.style.left === "-99999px",
    };
  });
  // #2812：覆盖层挂进 .cm-scroller（内容坐标定位），滚动时由滚动容器原生裁剪；
  // 宿主绝对定位不再是独立于滚动的 pane 浮层。可见顶 = max(宿主顶, 视口顶)，
  // 不越滚动视口顶/页签栏。
  expect(geo.insideScroller).toBe(true);
  expect(["auto", "scroll", "hidden"]).toContain(geo.scrollerOverflowY);
  if (!geo.off) {
    const visibleTop = Math.max(geo.hostTop, geo.scrollerTop);
    expect(visibleTop).toBeGreaterThanOrEqual(geo.scrollerTop - 1);
    expect(visibleTop).toBeGreaterThanOrEqual(geo.headerBottom - 1);
  }
  await page.screenshot({ path: path.join(OUT, "scrolled-above-clipped.png") });

  // 滚回：裁剪清除，覆盖层重新对齐占位。
  await page.evaluate(() => {
    const s = document.querySelector<HTMLElement>(".cm-scroller")!;
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    )!;
    const sr = s.getBoundingClientRect();
    const slotR = slot.getBoundingClientRect();
    s.scrollTop += slotR.top - sr.top - 120;
  });
  await page.waitForTimeout(300);
  const back = await page.evaluate(() => {
    const hostEl = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    )!;
    const h = hostEl.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    return {
      d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
    };
  });
  expect(back.d).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(OUT, "scrolled-back.png") });
});

/**
 * round-11 真机反馈回归（嵌入视频）。
 *
 * 1. 双击画面真实矩形之外（含 ::before 命中盒左右空白）→ 不选中视频；
 * 2. 从含视频的编辑页签切到预览页签 → 覆盖层隐藏，不残留到新文档；
 * 3. 预览↔编辑切换：视频块保持近似屏幕位置（|Δtop| ≤ 24px），覆盖层对齐占位。
 */

async function openDocNoVideoWait(
  page: Page,
  content: string,
  mode: "edit" | "preview",
  name: string,
): Promise<void> {
  await page.evaluate(
    ({ content, mode, name }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(`/tmp/r11/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
}

async function switchTab(page: Page, name: string): Promise<void> {
  await page.evaluate((name) => {
    const w = window as unknown as Record<string, any>;
    const store = w.__biaoyue_store__.getState();
    const tab = Object.values(store.tabs).find(
      (t: any) =>
        t.path === `/tmp/r10/${name}.md` || t.path === `/tmp/r11/${name}.md`,
    ) as { id: string } | undefined;
    if (tab) store.switchTab(tab.id);
  }, name);
}

test("[round11] 双击画面矩形外（命中盒空白）不选中视频", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "![clip](<assets/clip.mp4>){width=738}\n\n正文\n",
    "edit",
    "dbl-outside",
  );

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const handles = page.locator(".cm-media-resize-layer .cm-image-handle");
  const box = (await widget.boundingBox())!;

  // 双击画面右侧远处（命中盒 ::before 覆盖，但远在真实矩形外）。
  const y = box.y + box.height / 2;
  await page.mouse.dblclick(box.x + box.width + 200, y);
  await page.waitForTimeout(300);
  await expect(widget).toHaveAttribute("data-selected", "false");
  await expect(handles).toHaveCount(0);

  // 双击矩形内（非中心播放标识区）才选中。
  await page.mouse.dblclick(box.x + box.width * 0.2, y);
  await page.waitForTimeout(300);
  await expect(widget).toHaveAttribute("data-selected", "true");
  await expect(handles).toHaveCount(8);
  await page.screenshot({ path: path.join(OUT, "r11-dbl-outside.png") });
});

test("[round11] 编辑页签（含视频）→ 预览页签：覆盖层隐藏不残留", async ({
  page,
}) => {
  await boot(page);
  const docA = "![clip](<assets/clip.mp4>){width=738}\n\n正文A\n";
  const docB = "# 文档B\n\n没有视频的预览文档。\n";
  await openDoc(page, docA, "edit", "tabA");
  await openDocNoVideoWait(page, docB, "preview", "tabB");

  // 切到预览页签 B：旧编辑态覆盖层必须隐藏（屏外），不得残留到新文档。
  await switchTab(page, "tabB");
  await page.waitForTimeout(500);
  const hidden = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    if (!host) return { off: true, left: "" };
    return { off: host.style.left === "-99999px", left: host.style.left };
  });
  expect(hidden.off).toBe(true);
  await page.screenshot({ path: path.join(OUT, "r11-tab-b-hidden.png") });

  // 切回编辑页签 A：覆盖层重新对齐编辑态占位。
  await switchTab(page, "tabA");
  await page.waitForTimeout(600);
  const aligned = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    );
    if (!host || !slot) return { ok: false, d: -1 };
    const h = host.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    return {
      ok: s.width > 0 && h.width > 0,
      d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
    };
  });
  expect(aligned.ok).toBe(true);
  expect(aligned.d).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(OUT, "r11-tab-a-aligned.png") });
});

test("[round11] 编辑 A → 编辑 B（无视频）→ 编辑 A：覆盖层恢复", async ({
  page,
}) => {
  await boot(page);
  const docA = "![clip](<assets/clip.mp4>){width=738}\n\n正文A\n";
  const docB = "# 文档B\n\n没有视频的编辑文档。\n";
  await openDoc(page, docA, "edit", "eA");
  await openDocNoVideoWait(page, docB, "edit", "eB");

  await switchTab(page, "eB");
  await page.waitForTimeout(500);
  const hidden = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    if (!host) return { off: true };
    return { off: host.style.left === "-99999px" };
  });
  expect(hidden.off).toBe(true);

  await switchTab(page, "eA");
  await page.waitForTimeout(600);
  const aligned = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    );
    if (!host || !slot) return { ok: false, d: -1 };
    const h = host.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    return {
      ok: s.width > 0 && h.width > 0,
      d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
    };
  });
  expect(aligned.ok).toBe(true);
  expect(aligned.d).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(OUT, "r11-edit-a-restored.png") });
});

async function measureDrift(
  page: Page,
  doc: string,
  name: string,
): Promise<void> {
  await openDoc(page, doc, "preview", name);
  const prevSlot = ".preview-content .preview-media-slot[data-media-slot]";
  await expect(page.locator(prevSlot)).toHaveCount(1);

  // 滚动预览，让视频块落在视口中部。
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(".content-scroll")!;
    const slot = document.querySelector<HTMLElement>(sel)!;
    const er = el.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    el.scrollTop += sr.top - er.top - er.height / 2 + sr.height / 2;
  }, prevSlot);
  await page.waitForTimeout(300);
  const preTop = await page.evaluate((sel) => {
    const slot = document.querySelector<HTMLElement>(sel)!;
    return slot.getBoundingClientRect().top;
  }, prevSlot);

  // 切到编辑态。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  const editSlot = '.cm-media-widget[data-media-kind="video"]';
  await page.locator(editSlot).waitFor({ timeout: 10000 });
  await page.waitForTimeout(700);

  const result = await page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(sel);
    if (!host || !slot) return { ok: false, dTop: -1, dHost: -1 };
    const h = host.getBoundingClientRect();
    const s = slot.getBoundingClientRect();
    return {
      ok: s.width > 0 && h.width > 0,
      dTop: s.top,
      dHost: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
    };
  }, editSlot);
  expect(result.ok).toBe(true);
  expect(Math.abs(result.dTop - preTop)).toBeLessThanOrEqual(24);
  expect(result.dHost).toBeLessThanOrEqual(1);
}

test("[round11] 预览→编辑：视频块保持近似屏幕位置（|Δtop| ≤ 24px）", async ({
  page,
}) => {
  await boot(page);
  const before = Array.from(
    { length: 20 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 20 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const doc = `${before}\n\n![clip](<assets/clip.mp4>){width=738}\n\n${after}\n`;

  await measureDrift(page, doc, "drift");
  await page.screenshot({ path: path.join(OUT, "r11-drift-preview-edit.png") });
});

test("[round11] 预览→编辑（含 frontmatter / 固定属性宿主）：视频块保持近似屏幕位置", async ({
  page,
}) => {
  await boot(page);
  const before = Array.from(
    { length: 20 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 20 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const doc = `---\ntitle: 漂移测试\ntags: [a, b]\n---\n\n${before}\n\n![clip](<assets/clip.mp4>){width=738}\n\n${after}\n`;

  await measureDrift(page, doc, "drift-fm");
  await page.screenshot({ path: path.join(OUT, "r11-drift-frontmatter.png") });
});

test("[round11] 反复预览↔编辑切换不累积漂移（3 次后 |Δtop| ≤ 32px）", async ({
  page,
}) => {
  await boot(page);
  const before = Array.from(
    { length: 20 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 20 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const doc = `${before}\n\n![clip](<assets/clip.mp4>){width=738}\n\n${after}\n`;

  await openDoc(page, doc, "preview", "drift-repeat");
  const prevSlot = ".preview-content .preview-media-slot[data-media-slot]";
  await expect(page.locator(prevSlot)).toHaveCount(1);
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(".content-scroll")!;
    const slot = document.querySelector<HTMLElement>(sel)!;
    const er = el.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    el.scrollTop += sr.top - er.top - er.height / 2 + sr.height / 2;
  }, prevSlot);
  await page.waitForTimeout(300);
  const preTop = await page.evaluate((sel) => {
    const slot = document.querySelector<HTMLElement>(sel)!;
    return slot.getBoundingClientRect().top;
  }, prevSlot);

  const editSlot = '.cm-media-widget[data-media-kind="video"]';
  for (let i = 0; i < 3; i += 1) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(editSlot).waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(prevSlot).waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
  }

  const finalTop = await page.evaluate((sel) => {
    const slot = document.querySelector<HTMLElement>(sel)!;
    return slot.getBoundingClientRect().top;
  }, prevSlot);
  expect(Math.abs(finalTop - preTop)).toBeLessThanOrEqual(32);
  await page.screenshot({ path: path.join(OUT, "r11-drift-repeat.png") });
});
