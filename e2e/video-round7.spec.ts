import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * round-7 视频修复回归。
 *
 * 1. 编辑态悬停不出把手（尤其画面右侧），点击选中才出 8 把手；
 * 2. 滚动中 React 重渲染（timeupdate / hover）不回写过期 rect：
 *    覆盖层与占位 |Δ| ≤ 1px 全程成立；
 * 3. 覆盖层宿主与画面盒圆角 = --media-radius（编辑态 / 预览态）；
 * 4. 大纲浮层层级高于媒体覆盖层（z-index 60 > 40）；
 * 5. 快捷键浮层按按钮上方可用高度自适应：不溢出播放器底、末行可完整读到。
 */

const OUT = ".artifacts/round7-video";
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
      w.__biaoyue_openFile__(`/tmp/round7/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  // 长文档里视频块可能在视口外（CM6 虚拟化 → 覆盖层屏外是正确行为），
  // 只等挂载不要求可见。预览态是占位内联播放器（无 overlay 宿主）。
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

test("[round7] 编辑态悬停无把手，点击选中出 8 把手", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "hover");

  // 未选中：无 8 向把手（悬停层只在选中态挂载）。
  const handles = page.locator(".cm-media-resize-layer .cm-image-handle");
  await expect(handles).toHaveCount(0);

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const box = (await widget.boundingBox())!;
  // 画面中心与右侧（真机反馈「右侧悬浮即选中」）都不出把手。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  await expect(handles).toHaveCount(0);
  await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, {
    steps: 4,
  });
  await expect(handles).toHaveCount(0);
  await expect(widget).toHaveAttribute("data-selected", "false");
  await page.screenshot({ path: path.join(OUT, "hover-no-handles.png") });

  // 点击选中：出 8 把手，且 e 把手可命中（fixed 层不被圆角裁切）。
  await clickWidgetToSelect(page, widget);
  const layer = page.locator(".cm-media-resize-layer");
  await expect(layer).toHaveCount(1);
  await expect(handles).toHaveCount(8);
  const e = layer.locator('[data-handle="e"]');
  const eb = (await e.boundingBox())!;
  const hit = await page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return (
        el?.closest(".cm-image-handle")?.getAttribute("data-handle") ?? null
      );
    },
    { x: eb.x + eb.width / 2, y: eb.y + eb.height / 2 },
  );
  expect(hit).toBe("e");
  await page.screenshot({ path: path.join(OUT, "edit-selected.png") });

  // #2745 终版：选中态保持到点外部。点击选中后指针移出视频块**不**取消选中
  // （早先 #2724 的 pointermove 自动清除与 #2745 验收冲突，已移除）。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 3,
  });
  await expect(handles).toHaveCount(8);
  await page.mouse.move(box.x + box.width / 2, box.y - 60, { steps: 4 });
  await expect(handles).toHaveCount(8);
  await expect(widget).toHaveAttribute("data-selected", "true");
  await page.screenshot({
    path: path.join(OUT, "selection-persists-on-leave.png"),
  });

  // 点击块外才取消选中。
  await page.mouse.click(box.x + box.width / 2, box.y - 60);
  await expect(handles).toHaveCount(0);
  await expect(widget).toHaveAttribute("data-selected", "false");
});

test("[round7] 隐藏源后覆盖层保持屏外、把手层卸载；切回恢复", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "hide");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  const host = page.locator("[data-media-pane]");
  await clickWidgetToSelect(page, widget);
  await expect(page.locator(".cm-media-resize-layer")).toHaveCount(1);
  await expect(host).not.toHaveCSS("left", "-99999px");

  // 切走该格的媒体 tab（minimize）：源隐藏，覆盖层须保持屏外，把手层卸载。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    const state = w.__biaoyue_store__.getState();
    const tab = Object.values(state.tabs).find(
      (t: any) => t.path === "/tmp/round7/hide.md",
    ) as any;
    if (tab) state.closeTab(tab.id);
  });
  await expect(host).toHaveCSS("left", "-99999px");
  await expect(page.locator(".cm-media-resize-layer")).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "hidden-offscreen.png") });

  // 切回（重新打开同一文档）：选中态与把手层恢复。
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "hide");
  // 占位由 CM6 虚拟化延迟挂载，等它进 DOM 后覆盖层才定位。
  await widget.waitFor({ timeout: 10000 });
  await expect(host).not.toHaveCSS("left", "-99999px");
  await clickWidgetToSelect(page, widget);
  await expect(page.locator(".cm-media-resize-layer")).toHaveCount(1);
  await expect(
    page.locator(".cm-media-resize-layer .cm-image-handle"),
  ).toHaveCount(8);
});

test("[round7] 滚动中重渲染不回写过期 rect（|Δ|≤1px）", async ({ page }) => {
  await boot(page);
  const before = Array.from(
    { length: 40 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 40 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  await openDoc(
    page,
    `${before}\n\n![clip](<assets/clip.mp4>)\n\n${after}`,
    "edit",
    "scroll",
  );

  // 每帧记录 host / slot rect，并触发 React 重渲染（媒体 timeupdate 常态发生）。
  // `slotW=0` 的回收帧也记录：#2722 之前它们被 `slotW>0` 过滤掉，正是「e2e 绿
  // 但真机抖」的盲区——回收帧里覆盖层被写成 left:-99999 再拉回，肉眼即抖。
  // `seen` 标记占位是否曾进过 DOM：只有「曾定位过再被回收」的帧才是回收帧，
  // 初始态（占位还没进 DOM）覆盖层本就该在屏外。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__r7 = [] as { d: number; off: boolean; slotW: number; seen: boolean }[];
    let seen = false;
    const tick = () => {
      const host = document.querySelector<HTMLElement>("[data-media-pane]");
      const slot = document.querySelector<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      if (slot) seen = true;
      if (host) {
        const h = host.getBoundingClientRect();
        const s = slot?.getBoundingClientRect();
        w.__r7.push({
          d: s
            ? Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top))
            : 0,
          off: host.style.left === "-99999px",
          slotW: s?.width ?? 0,
          seen,
        });
      }
      w.__r7Raf = requestAnimationFrame(tick);
    };
    w.__r7Raf = requestAnimationFrame(tick);
  });

  // 先滚到中段让占位进 DOM（CM6 虚拟化），再回顶；随后连续滚动扫过行程。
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
  for (let i = 0; i < 14; i++) {
    await page.mouse.wheel(0, 160);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);

  const samples = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    cancelAnimationFrame(w.__r7Raf as number);
    return w.__r7 as {
      d: number;
      off: boolean;
      slotW: number;
      seen: boolean;
    }[];
  });
  // 回收帧 = 占位曾进过 DOM（seen）后被回收（slotW=0）。这些帧覆盖层必须
  // 留在原位；被写成屏外再拉回就是真机「视频块颤抖」（#2722）。
  const recycled = samples.filter((s) => s.seen && s.slotW === 0);
  const tracked = samples.filter((s) => !s.off && s.slotW > 0);
  const maxDelta = tracked.length ? Math.max(...tracked.map((s) => s.d)) : 0;
  console.log(
    "[round7 scroll]",
    JSON.stringify({
      frames: samples.length,
      tracked: tracked.length,
      recycled: recycled.length,
      recycledOff: recycled.filter((s) => s.off).length,
      max: Number(maxDelta.toFixed(2)),
    }),
  );
  expect(tracked.length).toBeGreaterThan(10);
  for (const s of tracked) {
    expect(s.d).toBeLessThanOrEqual(1);
  }
  // 回收帧存在（滚动确实让占位进出 DOM）且覆盖层全程未出屏外。
  expect(recycled.length).toBeGreaterThan(0);
  for (const s of recycled) {
    expect(s.off).toBe(false);
  }
});

test("[round7] 覆盖层宿主与画面盒圆角 = --media-radius", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "radius");

  const info = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const player = host.querySelector<HTMLElement>(".art-video-player")!;
    const token = getComputedStyle(document.documentElement)
      .getPropertyValue("--media-radius")
      .trim();
    const clip = host.querySelector<HTMLElement>("[data-media-clip]");
    return {
      token,
      hostRadius: getComputedStyle(host).borderRadius,
      // #2812：原生滚动宿主外盒 overflow:visible 让把手可外探；圆角裁切由
      // 内层 clip 盒负责（视觉契约不变）。
      clipOverflow: clip ? getComputedStyle(clip).overflow : null,
      clipRadius: clip ? getComputedStyle(clip).borderRadius : null,
      playerRadius: getComputedStyle(player).borderRadius,
    };
  });
  expect(info.token).toBe("6px");
  expect(info.hostRadius).toBe(info.token);
  expect(info.clipOverflow).toBe("hidden");
  expect(info.clipRadius).toBe(info.token);
  expect(info.playerRadius).toBe(info.token);
  await page.screenshot({ path: path.join(OUT, "radius-edit.png") });

  // 预览态同一 token（占位内联播放器：宿主是 .preview-media-slot，无 overlay）。
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "preview", "radius-prev");
  const prev = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    const slot = document.querySelector<HTMLElement>(".preview-media-slot")!;
    const player = slot.querySelector<HTMLElement>(".art-video-player")!;
    return {
      overlayHost: !!host,
      hostRadius: getComputedStyle(slot).borderRadius,
      playerRadius: getComputedStyle(player).borderRadius,
    };
  });
  expect(prev.overlayHost).toBe(false);
  expect(prev.hostRadius).toBe("6px");
  expect(prev.playerRadius).toBe("6px");
});

test("[round7] 大纲面板层级高于媒体覆盖层", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "# 标题一\n\n![clip](<assets/clip.mp4>)\n\n## 标题二\n",
    "edit",
    "outline",
  );

  const z = await page.evaluate(() => {
    const outline = document.querySelector<HTMLElement>(".biaoyue-outline");
    const host = document.querySelector<HTMLElement>("[data-media-pane]");
    return {
      outline: outline ? Number(getComputedStyle(outline).zIndex) : null,
      host: host ? Number(getComputedStyle(host).zIndex) : null,
    };
  });
  expect(z.outline).toBe(60);
  expect(z.host).toBe(40);
  expect(z.outline!).toBeGreaterThan(z.host!);

  // 展开面板：按钮与面板在视频之上可点。
  await page.locator('[data-testid="outline-btn"]').hover();
  await expect(page.locator('[data-testid="outline-menu"]')).toBeVisible();
  const btn = page.locator('[data-testid="outline-btn"]');
  const bb = (await btn.boundingBox())!;
  const hit = await page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return el?.closest('[data-testid="outline-btn"]')
        ? "outline-btn"
        : (el?.tagName ?? null);
    },
    { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 },
  );
  expect(hit).toBe("outline-btn");
  await page.screenshot({ path: path.join(OUT, "outline-above-video.png") });
});

test("[round7] 快捷键浮层按可用高度自适应，不溢出播放器底", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "hints");

  const player = page.locator("[data-media-pane] .art-video-player");
  const pb = (await player.boundingBox())!;
  // 滑入显示控制条，再点快捷键按钮。
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height - 20, {
    steps: 3,
  });
  const btn = page.locator("[data-media-pane] .art-control[data-name='hints']");
  await btn.waitFor({ timeout: 3000 });
  const bb = (await btn.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, {
    steps: 3,
  });

  const panel = page.getByTestId("hints-panel");
  await expect(panel).toHaveCount(1);
  const geo = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const panelEl = document.querySelector<HTMLElement>(
      "[data-testid='hints-panel']",
    )!;
    const hostR = host.getBoundingClientRect();
    const pR = panelEl.getBoundingClientRect();
    return {
      host: { t: hostR.top, b: hostR.bottom },
      panel: { t: pR.top, b: pR.bottom, h: pR.height },
      scrollH: panelEl.scrollHeight,
      clientH: panelEl.clientHeight,
      maxHeight: getComputedStyle(panelEl).maxHeight,
    };
  });
  // 面板底不越过播放器底，顶不越过播放器顶。
  expect(geo.panel.b).toBeLessThanOrEqual(geo.host.b + 0.5);
  expect(geo.panel.t).toBeGreaterThanOrEqual(geo.host.t - 0.5);
  // 内容高于可视区时可滚动（末行可滚到，不被裁）。
  expect(geo.scrollH).toBeGreaterThan(geo.clientH);
  // 滚动到末行：最后一行完整落在面板内（不被裁半行）。
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(
      "[data-testid='hints-panel']",
    )!;
    el.scrollTop = el.scrollHeight;
  });
  const last = await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(
      "[data-testid='hints-panel']",
    )!;
    const rows = Array.from(panel.querySelectorAll("span")).filter(
      (s) => s.textContent === "双击",
    );
    const el = rows[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    return {
      rowB: r.bottom,
      panelB: p.bottom,
      fullyVisible: r.bottom <= p.bottom + 0.5,
    };
  });
  expect(last).not.toBeNull();
  expect(last!.fullyVisible).toBe(true);
  await page.screenshot({ path: path.join(OUT, "hints-fit.png") });
});

test("[round7] 短浮层高度=内容实高，不被撑满可用空间（#2723）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "visual");

  const player = page.locator("[data-media-pane] .art-video-player");
  const pb = (await player.boundingBox())!;
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height - 20, {
    steps: 3,
  });
  const btn = page.locator(
    "[data-media-pane] .art-control[data-name='visual']",
  );
  await btn.waitFor({ timeout: 3000 });
  const bb = (await btn.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, {
    steps: 3,
  });

  const panel = page.getByTestId("visual-panel");
  await expect(panel).toHaveCount(1);
  const geo = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const el = document.querySelector<HTMLElement>(
      "[data-testid='visual-panel']",
    )!;
    const hostR = host.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return {
      hostH: hostR.height,
      h: r.height,
      scrollH: el.scrollHeight,
      clientH: el.clientHeight,
      maxHeight: getComputedStyle(el).maxHeight,
    };
  });
  // 短面板高度=内容实高（#2723 回归面）：不滚动、不预留空白、不被撑到播放器全高。
  expect(geo.scrollH).toBeLessThanOrEqual(geo.clientH + 1);
  expect(geo.h).toBeLessThan(geo.hostH * 0.6);
  expect(geo.maxHeight).not.toBe("70%");
  await page.screenshot({ path: path.join(OUT, "visual-fit.png") });
});
